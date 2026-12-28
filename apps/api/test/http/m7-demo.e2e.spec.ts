import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import { demoSetup } from '../../src/cli/demo-data';
import { DATABASE, type DatabaseConnection } from '../../src/core/db/database.module';
import { FakeClock } from '../helpers/fake-clock';
import { forceOrder } from '../helpers/races';
import { api, startM2aHttp, type M2aHttp } from '../helpers/m2a-http';

const day = new Date('2031-04-02T18:25:00Z');
const tomorrow = new Date('2031-04-02T18:35:00Z');
const password = randomUUID();
const directory = resolve('../../database/seed/synthea');
let http: M2aHttp;
let db: DatabaseConnection;
const seed = (at: Date, pass: string = password, slugs?: string[]) =>
  demoSetup(db, directory, pass, at, slugs);
const query = async (text: string) => (await http.harness.adminPool.query(text)).rows;
describe('D69 disposable demo', () => {
  beforeAll(async () => {
    http = await startM2aHttp(new FakeClock(day));
    db = http.app.get(DATABASE);
  }, 180000);
  afterAll(async () => http?.close());
  it('refuses non-demo targets before writing', async () => {
    await expect(seed(day, password, ['live-clinic'])).rejects.toThrow('non-demo');
    expect(await query('select id from organizations')).toEqual([]);
  });
  it('refuses weak passwords and production', async () => {
    await expect(seed(day, 'short')).rejects.toThrow('12–128');
    vi.stubEnv('NODE_ENV', 'production');
    try {
      await expect(seed(day)).rejects.toThrow('production');
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('creates exactly two clinics, preserves logins and roles, tops up at local midnight and books as the verified patient', async () => {
    expect(await seed(day)).toBe(10);
    const counts = () =>
      query(`select
      (select count(*)::int from organizations) orgs,
      (select count(*)::int from branches) branches,
      (select count(*)::int from users) users,
      (select count(*)::int from users where email_verified_at is not null and email like '%@example.test') verified,
      (select count(*)::int from patients where email is not null and email not like '%@example.test') unsafe,
      (select count(*)::int from patient_accounts) links,
      (select count(*)::int from doctors) doctors,
      (select count(*)::int from availability_rules where visit_mode='both') rules,
      (select count(*)::int from service_codes) codes,
      (select count(*)::int from patients where source_system='synthea') imported,
      (select count(*)::int from appointments) visits,
      (select count(*)::int from video_sessions) video,
      (select count(*)::int from encounters e join observations o on o.encounter_id=e.id where e.status='closed' and e.source_system='native' and o.released_to_patient_at is not null) released,
      (select count(*)::int from insurance_claims) claims,
      (select count(*)::int from payments) payments,
      (select count(*)::int from audit_logs) audits`);
    const [first] = await counts();
    expect(first).toMatchObject({
      orgs: 2,
      branches: 4,
      users: 8,
      verified: 8,
      unsafe: 0,
      links: 2,
      doctors: 4,
      rules: 28,
      codes: 4,
      imported: 12,
      visits: 10,
      video: 4,
      released: 2,
      claims: 2,
      payments: 4,
    });
    expect(
      await query('select status,count(*)::int n from invoices group by status order by status'),
    ).toEqual(['draft', 'issued', 'paid', 'partially_paid'].map((status) => ({ status, n: 2 })));
    const snapshot = () =>
      query(
        "select md5(string_agg(row(u.password_hash,u.is_platform_admin,r.role,r.branch_id)::text,',' order by u.id,r.id)) as fingerprint from users u left join staff_role_assignments r on r.user_id=u.id",
      );
    const accounts = await snapshot();
    expect(await seed(day, randomUUID())).toBe(0);
    expect(await counts()).toEqual([first]);
    expect(await seed(tomorrow)).toBe(4);
    expect(await counts()).toEqual([{ ...first, visits: 14, video: 6 }]);
    expect(await snapshot()).toEqual(accounts);
    const login = await http
      .call('post', api + '/auth/login')
      .send({ email: 'demo-patient@example.test', password })
      .expect(200);
    const cookie = String(login.headers['set-cookie'][0]).split(';')[0];
    const profiles = await http.call('get', api + '/portal/profiles', cookie).expect(200);
    expect(profiles.body.map((p: { verified: boolean }) => p.verified)).toEqual([true, true]);
    const profile = profiles.body[0];
    const clinic = await http.call('get', api + '/portal/orgs/' + profile.slug).expect(200);
    const branch = clinic.body.branches[0];
    await http
      .call('post', api + '/portal/profiles/' + profile.patientId + '/appointments', cookie)
      .set('Idempotency-Key', randomUUID())
      .send({
        branchId: branch.id,
        doctorId: branch.doctors[0].id,
        visitMode: 'video',
        startsAt: '2031-04-03T06:30:00.000Z',
      })
      .expect(201);
  }, 180000);
  it('R7-G3 a crash halfway leaves nothing, and two concurrent runs provision once in both orders', async () => {
    const wipe = () => query('truncate users, organizations, audit_logs restart identity cascade');
    const rows = () =>
      query(`select (select count(*)::int from organizations) orgs,
        (select count(*)::int from users) users, (select count(*)::int from patients) patients`);
    await wipe();
    const broken = await mkdtemp(join(tmpdir(), 'clinik-demo-'));
    const small = await mkdtemp(join(tmpdir(), 'clinik-demo-'));
    try {
      const bundles: { name: string; size: number }[] = [];
      for (const name of await readdir(directory)) {
        if (!name.endsWith('.json')) continue;
        await copyFile(join(directory, name), join(broken, name));
        const { size } = await stat(join(directory, name));
        const { entry } = JSON.parse(await readFile(join(directory, name), 'utf8'));
        if (
          entry.some(
            (e: { resource: { resourceType: string } }) => e.resource.resourceType === 'Patient',
          )
        )
          bundles.push({ name, size });
      }
      await writeFile(join(broken, 'zzz-broken.json'), '{"resourceType":"Bundle","entry":[{');
      await expect(demoSetup(db, broken, password, day)).rejects.toThrow();
      expect(await rows()).toEqual([{ orgs: 0, users: 0, patients: 0 }]);
      // The waiting run must get the lock within the 10 s statement timeout, also on a loaded
      // machine. The smallest patient bundle keeps the first run short.
      bundles.sort((a, b) => a.size - b.size);
      await copyFile(join(directory, bundles[0]!.name), join(small, bundles[0]!.name));
      const run = () => demoSetup(db, small, password, day);
      const seen: string[] = [];
      const provisionedOnce = async (runs: number[]) => {
        seen.push(runs.join('/'));
        expect([...runs].sort((a, b) => a - b)).toEqual([0, 10]);
        expect(await rows()).toEqual([{ orgs: 2, users: 8, patients: 4 }]);
        await wipe();
      };
      for (let round = 0; round < 10; round += 1)
        await provisionedOnce(await Promise.all([run(), run()]));
      console.info('R7-G3 outcomes', seen.join(', '));
      const lock = { text: 'select pg_advisory_xact_lock(7140069)' };
      const { adminPool } = http.harness;
      // Label the two runs, then let each one reach the setup lock first.
      const [a, b] = await forceOrder(adminPool, lock, run, run);
      expect([a, b]).toEqual([10, 0]);
      await provisionedOnce([a, b]);
      const [second, first] = await forceOrder(adminPool, lock, run, run);
      expect([first, second]).toEqual([0, 10]);
      await provisionedOnce([first, second]);
      expect(new Set(seen)).toEqual(new Set(['10/0', '0/10']));
    } finally {
      for (const path of [broken, small]) await rm(path, { recursive: true, force: true });
    }
  }, 300_000);
});

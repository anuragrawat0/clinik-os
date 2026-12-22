// M7 independent review probes (as-built/audits/2026-12-22-m7-review.md). Synthetic data only.
// Ids `R7-…` match the report. Tests named "current behaviour" record what the code does today.
import { randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { demoSetup } from '../../src/cli/demo-data';
import { DATABASE, type DatabaseConnection } from '../../src/core/db/database.module';
import { PAYMENTS, type FakePaymentsProvider } from '../../src/modules/billing/stripe';
import { ClientIpResolver, SessionService } from '../../src/modules/identity/core';
import { AuthMailer } from '../../src/modules/notifications/auth-mailer';
import { DAILY, type FakeDailyClient } from '../../src/modules/telehealth/daily';
import { organizationA, organizationB } from '../db/harness';
import { FakeClock, HOUR, MINUTE } from '../helpers/fake-clock';
import {
  api,
  orgPath,
  pendingPatient,
  primaryBranch,
  secondaryBranch,
  startM2aHttp,
  type M2aHttp,
} from '../helpers/m2a-http';
import { issuedInvoice, portalUser, useFakeStripe, verifiedPatient } from '../helpers/m5-billing';

const start = new Date('2031-06-02T10:00Z');
const clock = new FakeClock(start);
const org = orgPath();
const synthea = resolve('../../database/seed/synthea');
let http: M2aHttp;
let owner: Awaited<ReturnType<M2aHttp['member']>>;
let desk: typeof owner;
let doctor: typeof owner;
let doctorId: string;
let ip = 0;

const query = async (text: string, params: unknown[] = []) =>
  (await http.harness.adminPool.query(text, params)).rows;
const post = (path: string, cookie = owner.cookie) => http.call('post', org + path, cookie);
const deactivate = (patient: string, cookie = owner.cookie) =>
  post('/patients/' + patient + '/deactivate', cookie).send({ reasonCode: 'other' });
const book = (patient: string, hours: number, visitMode = 'in_person', branchId = primaryBranch) =>
  post('/appointments')
    .set('Idempotency-Key', randomUUID())
    .send({
      doctorId,
      patientId: patient,
      branchId,
      visitMode,
      startsAt: new Date(clock.now().getTime() + hours * HOUR),
      override: { durationMinutes: 15 },
    });
const draft = (patient: string) =>
  post('/invoices').send({
    branchId: primaryBranch,
    patientId: patient,
    discountMinor: 0,
    items: [{ description: 'Synthetic', quantity: 1, unitPriceMinor: 10000 }],
  });
async function newDoctor() {
  const member = await http.member([
    { role: 'doctor', branchId: primaryBranch },
    { role: 'doctor', branchId: secondaryBranch },
  ]);
  const [{ id }] = await query(
    "insert into doctors(organization_id,user_id,display_name) values($1,$2,'Synthetic Review') returning id",
    [organizationA, member.id],
  );
  return { member, id: id as string };
}
const statuses = (patient: string) =>
  query('select id,status from appointments where patient_id=$1 order by id', [patient]);
function freshIp() {
  ip += 1;
  vi.spyOn(http.app.get(ClientIpResolver), 'resolve').mockReturnValue(`198.51.100.${ip}`);
}

describe('M7 review probes', () => {
  beforeAll(async () => {
    useFakeStripe();
    http = await startM2aHttp(clock);
  }, 180_000);
  afterAll(async () => http?.close());
  beforeEach(async () => {
    clock.set(start);
    vi.restoreAllMocks();
    await http.seed();
    owner = await http.member([{ role: 'org_owner', branchId: null }]);
    desk = await http.member([{ role: 'receptionist', branchId: primaryBranch }]);
    ({ member: doctor, id: doctorId } = await newDoctor());
  });

  describe('D67', () => {
    it('R7-A1 current behaviour: a branch A receptionist previews and cancels a branch B visit through mark-duplicate', async () => {
      const existing = await verifiedPatient(http);
      const target = await pendingPatient(http.harness);
      const visit = await book(target, 48, 'in_person', secondaryBranch).expect(201);
      // The receptionist has no branch B scope for the visit itself.
      const direct = await http.call('get', org + '/appointments/' + visit.body.id, desk.cookie);
      expect([403, 404]).toContain(direct.status);
      await post('/appointments/' + visit.body.id + '/cancel', desk.cookie)
        .send({ reasonCode: 'clinic_request' })
        .expect((res) => expect([403, 404]).toContain(res.status));
      // The preview still discloses the branch B visit time, zone and mode.
      const preview = await http
        .call('get', org + '/patients/' + target, desk.cookie)
        .query({ previewCancellation: 'true' })
        .expect(200);
      expect(preview.body.cancellationVisits).toEqual([
        {
          startsAt: new Date(start.getTime() + 48 * HOUR).toISOString(),
          timezone: 'UTC',
          visitMode: 'in_person',
        },
      ]);
      await post('/patients/' + target + '/mark-duplicate', desk.cookie)
        .send({ existingPatientId: existing })
        .expect(200);
      expect(await statuses(target)).toEqual([{ id: visit.body.id, status: 'cancelled' }]);
      expect(
        await query(
          "select actor_user_id from audit_logs where action='appointment.cancelled' and resource_id=$1",
          [visit.body.id],
        ),
      ).toEqual([{ actor_user_id: desk.id }]);
    });

    it('R7-A2 races deactivation against booking, issue, payment and encounter start four times each', async () => {
      const seen: string[] = [];
      for (let round = 0; round < 4; round += 1) {
        // Booking.
        let patient = await verifiedPatient(http);
        const [visit, off] = await Promise.all([book(patient, 48 + round), deactivate(patient)]);
        seen.push(`book ${visit.status}/${off.status}`);
        expect([201, 422]).toContain(visit.status);
        expect(off.status).toBe(200);
        expect(
          await query("select id from appointments where patient_id=$1 and status<>'cancelled'", [
            patient,
          ]),
        ).toEqual([]);

        // Invoice issue.
        patient = await verifiedPatient(http);
        const bill = await draft(patient).expect(201);
        const [issued, off2] = await Promise.all([
          post('/invoices/' + bill.body.id + '/issue'),
          deactivate(patient),
        ]);
        seen.push(`issue ${issued.status}/${off2.status}`);
        expect([
          [200, 409],
          [422, 200],
        ]).toContainEqual([issued.status, off2.status]);

        // Manual payment of the full balance.
        patient = await verifiedPatient(http);
        const open = await issuedInvoice(http, owner.cookie, patient);
        const [paid, off3] = await Promise.all([
          post('/invoices/' + open.id + '/payments').send({
            method: 'cash',
            amountMinor: open.totalMinor,
          }),
          deactivate(patient),
        ]);
        seen.push(`pay ${paid.status}/${off3.status}`);
        expect(paid.status).toBe(201);
        expect([200, 409]).toContain(off3.status);
        if (off3.status === 200)
          expect(await query('select status from invoices where id=$1', [open.id])).toEqual([
            { status: 'paid' },
          ]);

        // Encounter start on a joinable video visit, with a fresh doctor each round.
        const fresh = await newDoctor();
        doctorId = fresh.id;
        patient = await verifiedPatient(http);
        const video = await book(patient, 1, 'video').expect(201);
        const now = clock.now().getTime();
        await query('update appointments set starts_at=$2, ends_at=$3 where id=$1', [
          video.body.id,
          new Date(now + 5 * MINUTE),
          new Date(now + 20 * MINUTE),
        ]);
        await query(
          "update video_sessions set opens_at=$2::timestamptz-interval '15 minutes', closes_at=$2::timestamptz+interval '50 minutes' where appointment_id=$1",
          [video.body.id, new Date(now)],
        );
        const [started, off4] = await Promise.all([
          http.call(
            'post',
            org + '/appointments/' + video.body.id + '/encounter',
            fresh.member.cookie,
          ),
          deactivate(patient),
        ]);
        seen.push(`encounter ${started.status}/${off4.status}`);
        expect([
          [201, 409],
          [422, 200],
          [409, 200],
        ]).toContainEqual([started.status, off4.status]);
        expect(
          await query(
            `select p.status, a.status as visit, e.status as encounter from patients p
               join appointments a on a.patient_id=p.id left join encounters e on e.appointment_id=a.id
              where p.id=$1 and p.status='inactive' and (a.status='in_progress' or e.status='open')`,
            [patient],
          ),
        ).toEqual([]);
      }
      console.info('R7-A2 outcomes', seen.join(', '));
    }, 120_000);

    it('R7-A3 cancels series, video and other-branch visits with one notice and one audit row each', async () => {
      const patient = await verifiedPatient(http);
      await query("update patients set email='r7-a3@example.test' where id=$1", [patient]);
      await query(
        `insert into availability_rules(organization_id,doctor_id,branch_id,iso_weekday,start_minute,end_minute,slot_minutes,visit_mode,effective_from)
         select $1,$2,$3,n,540,1080,15,'both','2020-01-01' from generate_series(1,7) n`,
        [organizationA, doctorId, primaryBranch],
      );
      await post('/appointment-series')
        .set('Idempotency-Key', randomUUID())
        .send({
          doctorId,
          patientId: patient,
          branchId: primaryBranch,
          visitMode: 'in_person',
          firstStartsAt: '2031-06-04T10:00:00Z',
          frequency: 'weekly',
          occurrences: 3,
        })
        .expect(201);
      await book(patient, 49, 'video').expect(201);
      await book(patient, 51, 'in_person', secondaryBranch).expect(201);
      const before = await statuses(patient);
      expect(before).toHaveLength(5);
      const provider = http.app.get<FakeDailyClient>(DAILY);
      const calls = provider.calls.length;
      await deactivate(patient).expect(200);
      expect((await statuses(patient)).map(({ status }) => status)).toEqual(
        Array(5).fill('cancelled'),
      );
      const notices = await query(
        "select related_id from notifications where template='appointment.cancellation' order by related_id",
      );
      expect(notices.map(({ related_id }) => related_id)).toEqual(before.map(({ id }) => id));
      expect(
        await query(
          "select distinct status,last_error from notifications where template='appointment.reminder_24h'",
        ),
      ).toEqual([{ status: 'cancelled', last_error: 'PATIENT_INACTIVE' }]);
      const audits = await query(
        "select resource_id from audit_logs where action='appointment.cancelled' order by resource_id",
      );
      expect(audits.map(({ resource_id }) => resource_id)).toEqual(before.map(({ id }) => id));
      expect(
        provider.calls.slice(calls).filter((call: { step: string }) => call.step === 'delete'),
      ).toHaveLength(1);
    });

    it('R7-A4 one failing cancellation rolls back the chart, visits, notices, audits and room cleanup', async () => {
      const patient = await verifiedPatient(http);
      await query("update patients set email='r7-a4@example.test' where id=$1", [patient]);
      await book(patient, 48, 'video').expect(201);
      await book(patient, 50).expect(201);
      await book(patient, 52).expect(201);
      const visits = await statuses(patient);
      const last = visits.at(-1)!.id as string;
      const snapshot = async () =>
        JSON.stringify({
          patient: await query('select status,updated_at from patients where id=$1', [patient]),
          visits: await query(
            'select id,status,updated_at,cancelled_at from appointments order by id',
          ),
          notifications: await query(
            'select template,related_id,status,last_error from notifications order by id',
          ),
          video: await query('select status,ended_at from video_sessions'),
          audits: await query('select count(*)::int n from audit_logs'),
        });
      const before = await snapshot();
      const provider = http.app.get<FakeDailyClient>(DAILY);
      const calls = provider.calls.length;
      await query(`create or replace function r7_review_fail() returns trigger language plpgsql as $$
        begin if new.status = 'cancelled' and new.id = '${last}' then raise exception 'r7 probe'; end if; return new; end $$`);
      await query(
        'create trigger r7_review_fail before update on appointments for each row execute function r7_review_fail()',
      );
      try {
        const failed = await deactivate(patient);
        expect(failed.status).toBe(500);
      } finally {
        await query('drop trigger r7_review_fail on appointments');
        await query('drop function r7_review_fail()');
      }
      expect(await snapshot()).toBe(before);
      expect(provider.calls.slice(calls)).toEqual([]);
    });
  });

  describe('D68', () => {
    it('R7-B1 twelve parallel self-action denials neither hang nor starve the pool, and all are audited', async () => {
      const patient = await pendingPatient(http.harness);
      await query(
        'insert into patient_accounts(organization_id,user_id,patient_id) values($1,$2,$3)',
        [organizationA, owner.id, patient],
      );
      const started = Date.now();
      const results = await Promise.all(
        Array.from({ length: 12 }, () => post('/patients/' + patient + '/verify')),
      );
      expect(results.map(({ status, body }) => [status, body.code])).toEqual(
        Array(12).fill([403, 'SELF_ACTION_FORBIDDEN']),
      );
      expect(Date.now() - started).toBeLessThan(15_000);
      await http.call('get', api + '/health').expect(200);
      await vi.waitFor(async () =>
        expect(
          await query(
            "select count(*)::int n from audit_logs where action='staff.self_action.denied' and patient_id=$1",
            [patient],
          ),
        ).toEqual([{ n: 12 }]),
      );
      const pool = http.app.get<DatabaseConnection>(DATABASE).pool;
      expect(pool.totalCount - pool.idleCount).toBe(0);
      expect(
        await query(
          "select verification_status, status from patients where id=$1 and verification_status='pending'",
          [patient],
        ),
      ).toHaveLength(1);
    }, 60_000);

    it('R7-B2 the denial row carries the operation only, no patient details', async () => {
      const patient = await pendingPatient(http.harness, organizationA, 'Leaky', 'Surname');
      await query(
        'insert into patient_accounts(organization_id,user_id,patient_id) values($1,$2,$3)',
        [organizationA, owner.id, patient],
      );
      await post('/patients/' + patient + '/verify').expect(403);
      const rows = await query(
        "select actor_roles, resource_type, metadata, changed_fields from audit_logs where action='staff.self_action.denied'",
      );
      expect(rows).toEqual([
        {
          actor_roles: ['org_owner'],
          resource_type: 'patient',
          metadata: { operation: 'patient.verify' },
          changed_fields: null,
        },
      ]);
      expect(JSON.stringify(rows)).not.toMatch(/Leaky|Surname/);
    });
  });

  describe('R6-13', () => {
    const claimPassword = 'Claimant-Review-8823!!';
    async function pendingLogin(email: string) {
      const mailer = http.app.get(AuthMailer);
      const send = vi.spyOn(mailer, 'send').mockResolvedValue();
      vi.spyOn(mailer, 'registrationReminder').mockResolvedValue();
      const invitation = vi.spyOn(mailer, 'sendInvitation').mockResolvedValue('sent');
      freshIp();
      await http
        .call('post', api + '/portal/orgs/m2a-a/register')
        .send({
          firstName: 'Synthetic',
          lastName: 'Claimant',
          dateOfBirth: '1991-03-04',
          email,
          password: 'Pending-Review-5521!!',
        })
        .expect(202);
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      const [{ id }] = await query('select id from users where email=$1', [email]);
      const { rawToken } = await http.app
        .get(SessionService)
        .create(id, { ip: null, userAgent: null });
      return { invitation, earlier: `__Host-session=${rawToken}` };
    }
    const claim = (token: string) =>
      http
        .call('post', api + '/auth/invitations/' + token + '/accept')
        .send({ fullName: 'Synthetic Claimant', password: claimPassword });
    const cookieOf = (headers: Record<string, unknown>) =>
      (headers['set-cookie'] as string[])[0]!.split(';')[0]!;

    it('R7-C1 a patient invitation claim revokes the earlier session and authenticates the claimant', async () => {
      const email = 'r7-c1@example.test';
      const { invitation, earlier } = await pendingLogin(email);
      const chart = await verifiedPatient(http);
      await query('update patients set email=$1 where id=$2', [email, chart]);
      await post('/portal-invitations').send({ patientId: chart }).expect(201);
      const accepted = await claim(invitation.mock.calls.at(-1)![2] as string).expect(204);
      await http.call('get', api + '/auth/me', earlier).expect(401);
      await http.call('get', api + '/auth/me', cookieOf(accepted.headers)).expect(200);
      expect(
        await query(
          'select count(*)::int n from sessions s join users u on u.id=s.user_id where u.email=$1 and s.revoked_at is null',
          [email],
        ),
      ).toEqual([{ n: 1 }]);
    });

    it('R7-C2 a staff invitation claim revokes the earlier session and authenticates the claimant', async () => {
      const email = 'r7-c2@example.test';
      const { invitation, earlier } = await pendingLogin(email);
      await post('/invitations')
        .send({ role: 'receptionist', email, branchId: primaryBranch })
        .expect(201);
      const accepted = await claim(invitation.mock.calls.at(-1)![2] as string).expect(204);
      await http.call('get', api + '/auth/me', earlier).expect(401);
      await http.call('get', api + '/auth/me', cookieOf(accepted.headers)).expect(200);
    });
  });

  describe('F05', () => {
    type Case = [string, string, number, number, number | null, string | null, number];
    // [status, mode, start offset min, end offset s, close offset s, session status, expected]
    const cases: Case[] = [
      ['scheduled', 'in_person', 1, 960, null, null, 409],
      ['scheduled', 'in_person', -15, 1, null, null, 409],
      ['scheduled', 'in_person', -15, 0, null, null, 204],
      ['confirmed', 'in_person', -15, 1, null, null, 409],
      ['confirmed', 'in_person', -15, -1, null, null, 204],
      ['scheduled', 'video', -15, 1, 1801, 'scheduled', 409],
      ['scheduled', 'video', -30, -1, 1, 'scheduled', 409],
      ['confirmed', 'video', -30, -1, 1, 'live', 409],
      ['confirmed', 'video', -30, -1, 0, 'live', 204],
      ['confirmed', 'video', -45, -1, -1, 'scheduled', 204],
      ['confirmed', 'video', -30, -1, 60, 'ended', 204],
      ['completed', 'in_person', -15, 60, null, null, 204],
    ];
    it.each(cases)(
      'R7-D %s %s start %i min end %i s close %s s session %s → %i',
      async (status, mode, startMin, endSec, closeSec, session, expected) => {
        const patient = await verifiedPatient(http);
        const visit = await book(patient, 2, mode).expect(201);
        const now = clock.now().getTime();
        await query('update appointments set status=$2, starts_at=$3, ends_at=$4 where id=$1', [
          visit.body.id,
          status,
          new Date(now + startMin * MINUTE),
          new Date(now + endSec * 1000),
        ]);
        if (closeSec !== null)
          await query(
            "update video_sessions set status=$2, ended_at=case when $2='ended' then now() end, opens_at=$3, closes_at=$4 where appointment_id=$1",
            [
              visit.body.id,
              session,
              new Date(now + startMin * MINUTE - 10 * MINUTE),
              new Date(now + closeSec * 1000),
            ],
          );
        const result = await http
          .call('put', org + '/members/' + doctor.id + '/roles', owner.cookie)
          .send({ roles: [{ role: 'receptionist', branchId: primaryBranch }] });
        expect(result.status).toBe(expected);
        if (expected === 409) expect(result.body.code).toBe('DOCTOR_HAS_SCHEDULE');
      },
    );
  });

  describe('Checkout', () => {
    it('R7-E1 parallel retries after expiry leave exactly one open session, with the same and with different keys', async () => {
      const patient = await verifiedPatient(http);
      const user = await portalUser(http, patient);
      const provider = http.app.get<FakePaymentsProvider>(PAYMENTS);
      const invoice = await issuedInvoice(http, owner.cookie, patient);
      const pay = (key: string) =>
        http
          .call('post', api + '/portal/invoices/' + invoice.id + '/checkout', user.cookie)
          .set('Idempotency-Key', key)
          .send({ amountMinor: invoice.totalMinor });
      const payments = () =>
        query(
          "select status, stripe_checkout_session_id as session from payments where invoice_id=$1 and method='stripe' order by created_at",
          [invoice.id],
        );
      const key = randomUUID();
      await pay(key).expect(201);
      const pool = http.app.get<DatabaseConnection>(DATABASE).pool;
      for (const keys of [
        [key, key],
        [randomUUID(), randomUUID()],
      ]) {
        const live = (await payments()).filter(({ status }) => status === 'pending');
        expect(live).toHaveLength(1);
        provider.setStatus(live[0]!.session as string, 'expired');
        const results = await Promise.all(keys.map(pay));
        expect(results.map(({ status }) => status)).toEqual([201, 201]);
        expect(new Set(results.map(({ body }) => body.checkoutUrl)).size).toBe(1);
        const after = await payments();
        expect(after.filter(({ status }) => status === 'pending')).toHaveLength(1);
        const open = after.find(({ status }) => status === 'pending')!.session as string;
        expect((await provider.checkoutSession(open)).status).toBe('open');
      }
      // A sequential replacement makes its provider calls with no checked-out connection.
      const busy: number[] = [];
      provider.onCreate = () => busy.push(pool.totalCount - pool.idleCount);
      provider.onSession = () => busy.push(pool.totalCount - pool.idleCount);
      const [current] = (await payments()).filter(({ status }) => status === 'pending');
      provider.setStatus(current!.session as string, 'expired');
      await pay(randomUUID()).expect(201);
      provider.onCreate = undefined;
      provider.onSession = undefined;
      expect(busy.length).toBeGreaterThanOrEqual(2);
      expect(busy.every((n) => n === 0)).toBe(true);
    }, 60_000);
  });

  describe('Portal home', () => {
    it('R7-F1 unknown and suspended clinics answer identically, and the directory holds only name and branches', async () => {
      await query("update organizations set status='suspended' where id=$1", [organizationB]);
      const strip = ({ status, body }: { status: number; body: Record<string, unknown> }) => {
        // instance echoes the requested path and requestId is per request.
        const rest = Object.fromEntries(
          Object.entries(body).filter(([key]) => key !== 'instance' && key !== 'requestId'),
        );
        return { status, rest };
      };
      const suspended = await http.call('get', api + '/portal/orgs/m2a-b');
      const unknown = await http.call('get', api + '/portal/orgs/no-such-clinic');
      expect(strip(suspended)).toEqual(strip(unknown));
      expect(suspended.status).toBe(404);
      const active = await http.call('get', api + '/portal/orgs/m2a-a').expect(200);
      console.info('R7-F1 directory keys', JSON.stringify(active.body));
      expect(Object.keys(active.body).sort()).toEqual(['branches', 'name']);
    });
  });

  describe('D69', () => {
    const db = () => http.app.get<DatabaseConnection>(DATABASE);
    const demoRows = () =>
      query(`select
        (select count(*)::int from organizations where slug like 'demo-%') orgs,
        (select count(*)::int from users where email like 'demo-%') users,
        (select count(*)::int from patients p join organizations o on o.id=p.organization_id where o.slug like 'demo-%') patients`);

    it('R7-G1 a password containing a seeded login stem writes nothing and is not echoed', async () => {
      const secret = 'Zq7!demo-desk-Rv93';
      const error = await demoSetup(db(), synthea, secret, start).catch((e: unknown) => e);
      expect(String((error as Error).message)).toContain('PASSWORD_CONTAINS_EMAIL');
      expect(String((error as Error).message)).not.toContain(secret);
      expect(await demoRows()).toEqual([{ orgs: 0, users: 0, patients: 0 }]);
    });

    it('R7-G2 an existing platform admin login aborts provisioning and keeps its password and flag', async () => {
      await query(
        "insert into users(email,full_name,password_hash,status,is_platform_admin) values('demo-platform@example.test','Real Admin','keep-hash','active',true)",
      );
      const error = await demoSetup(db(), synthea, randomUUID(), start).catch((e: unknown) => e);
      expect(String((error as Error).message)).toContain('already exists');
      expect(
        await query(
          "select password_hash,is_platform_admin,full_name from users where email like 'demo-%'",
        ),
      ).toEqual([{ password_hash: 'keep-hash', is_platform_admin: true, full_name: 'Real Admin' }]);
      expect(await query("select id from organizations where slug like 'demo-%'")).toEqual([]);
    });

    it('R7-G3 a crash halfway leaves nothing, a rerun succeeds, and two concurrent runs provision once', async () => {
      const broken = await mkdtemp(join(tmpdir(), 'clinik-r7-'));
      try {
        for (const name of await readdir(synthea))
          if (name.endsWith('.json')) await copyFile(join(synthea, name), join(broken, name));
        await writeFile(join(broken, 'zzz-broken.json'), '{"resourceType":"Bundle","entry":[{');
        await expect(demoSetup(db(), broken, randomUUID(), start)).rejects.toThrow();
        expect(await demoRows()).toEqual([{ orgs: 0, users: 0, patients: 0 }]);
      } finally {
        await rm(broken, { recursive: true, force: true });
      }
      const pass = randomUUID();
      const runs = await Promise.all([
        demoSetup(db(), synthea, pass, start),
        demoSetup(db(), synthea, pass, start),
      ]);
      expect([...runs].sort((a, b) => a - b)).toEqual([0, 10]);
      expect(await demoRows()).toEqual([{ orgs: 2, users: 8, patients: 14 }]);
    }, 300_000);
  });
});

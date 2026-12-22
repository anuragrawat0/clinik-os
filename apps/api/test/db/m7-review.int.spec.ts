// M7 independent review probes for D66 (as-built/audits/2026-12-22-m7-review.md). Synthetic ids only.
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/core/db/migrate';
import {
  migrationsDirectory,
  organizationA,
  organizationB,
  startDatabaseHarness,
  type DatabaseHarness,
} from './harness';

const id = (n: number) => `70000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const [branch, staff, doctor, patient, valid, other, code, foreignCode, foreignBranch] = [
  1, 2, 3, 4, 5, 6, 7, 8, 9,
].map(id);
const foreignStaff = id(10),
  foreignDoctor = id(11),
  foreignPatient = id(12),
  foreignVisit = id(13);

let db: DatabaseHarness;
let pinned: string;
const sql = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await db.adminPool.query(text, values)).rows as T[];
const url = () => db.connectionString('clinic_migrator');

/** Every tenant table's RLS (the system webhook event table has no tenant policy by design) and FORCE flags plus the 0014 key, for exact comparison. */
async function state() {
  return {
    rls: await sql(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity FROM pg_class c
         JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind='r' AND c.relname <> 'stripe_webhook_events'
          AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='organization_id' AND NOT a.attisdropped)
        ORDER BY c.relname`,
    ),
    key: await sql(
      `SELECT conname, convalidated, pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conname='appointments_service_code_fkey'`,
    ),
    rows: await sql('SELECT id, service_code_id FROM appointments ORDER BY id'),
    head: await sql('SELECT name FROM clinik_meta.schema_migrations ORDER BY name DESC LIMIT 1'),
  };
}

describe('R7 · D66 from a populated 0013', () => {
  beforeAll(async () => {
    pinned = await mkdtemp(join(tmpdir(), 'clinik-r7-migrations-'));
    for (const name of await readdir(migrationsDirectory))
      if (name < '0014') await copyFile(join(migrationsDirectory, name), join(pinned, name));
    db = await startDatabaseHarness(pinned);
    await sql(
      "INSERT INTO organizations (id,name,slug) VALUES ($1,'R7 A','r7-a'), ($2,'R7 B','r7-b')",
      [organizationA, organizationB],
    );
    await sql(
      `INSERT INTO users (id,email,full_name,password_hash,status) VALUES
        ($1,'r7-staff@example.test','Synthetic Staff','x','active'),
        ($2,'r7-foreign@example.test','Synthetic Foreign','x','active')`,
      [staff, foreignStaff],
    );
    await sql(
      `INSERT INTO branches (id,organization_id,name,code,timezone) VALUES
        ($1,$2,'R7','R7A','UTC'), ($3,$4,'R7B','R7B','UTC')`,
      [branch, organizationA, foreignBranch, organizationB],
    );
    await sql(
      'INSERT INTO organization_members (organization_id,user_id) VALUES ($1,$2), ($3,$4)',
      [organizationA, staff, organizationB, foreignStaff],
    );
    await sql(
      `INSERT INTO doctors (id,organization_id,user_id,display_name) VALUES
        ($1,$2,$3,'Synthetic Doctor'), ($4,$5,$6,'Synthetic Foreign Doctor')`,
      [doctor, organizationA, staff, foreignDoctor, organizationB, foreignStaff],
    );
    await sql(
      `INSERT INTO patients (id,organization_id,mrn,first_name,last_name,date_of_birth) VALUES
        ($1,$2,'R7-1','Synthetic','One','2000-01-01'), ($3,$4,'R7-2','Synthetic','Two','2000-01-02')`,
      [patient, organizationA, foreignPatient, organizationB],
    );
    await sql(
      `INSERT INTO service_codes (id,organization_id,code,name,unit_price_minor) VALUES
        ($1,$2,'R7','Synthetic',100), ($3,$4,'R7B','Synthetic',100)`,
      [code, organizationA, foreignCode, organizationB],
    );
    await sql(
      `INSERT INTO appointments (id,organization_id,doctor_id,patient_id,branch_id,booked_by,booking_channel,visit_mode,starts_at,ends_at,service_code_id) VALUES
        ($1,$4,$5,$6,$7,$8,'staff','in_person','2031-06-01T08:00Z','2031-06-01T08:30Z',$9),
        ($2,$4,$5,$6,$7,$8,'staff','in_person','2031-06-02T08:00Z','2031-06-02T08:30Z',NULL),
        ($3,$10,$11,$12,$13,$14,'staff','in_person','2031-06-03T08:00Z','2031-06-03T08:30Z',$15)`,
      [
        valid,
        other,
        foreignVisit,
        organizationA,
        doctor,
        patient,
        branch,
        staff,
        code,
        organizationB,
        foreignDoctor,
        foreignPatient,
        foreignBranch,
        foreignStaff,
        foreignCode,
      ],
    );
  }, 180_000);

  afterAll(async () => {
    try {
      await db?.stop();
    } finally {
      if (pinned) await rm(pinned, { recursive: true, force: true });
    }
  });

  it('R7-H1 valid links in two tenants survive up/down/up as clinic_migrator with identical flags, key and rows', async () => {
    const at0013 = await state();
    expect(at0013.head).toEqual([{ name: '0013_m5_billing' }]);
    expect(at0013.rls.filter((row) => !row.relrowsecurity || !row.relforcerowsecurity)).toEqual([]);
    await runMigrations(url(), 'up', migrationsDirectory);
    const up = await state();
    expect(up.head).toEqual([{ name: '0014_m7_validate_service_code' }]);
    expect({ ...up, head: [] }).toEqual({ ...at0013, head: [] });
    await runMigrations(url(), 'down', migrationsDirectory);
    expect(await state()).toEqual(at0013);
    await runMigrations(url(), 'up', migrationsDirectory);
    expect(await state()).toEqual(up);
    // FORCE is on for every tenant table afterwards, including the two lifted ones.
    const unforced = up.rls.filter((row) => !row.relrowsecurity || !row.relforcerowsecurity);
    expect(unforced).toEqual([]);
    expect(up.rls.length).toBeGreaterThan(30);
  });

  it('R7-H2 a crossed-tenant link (child in B pointing at a code in A) is rejected and FORCE stays on', async () => {
    await runMigrations(url(), 'up', migrationsDirectory);
    await runMigrations(url(), 'down', migrationsDirectory);
    // 0013's key compares (organization_id, service_code_id): drop it to plant a cross-tenant link.
    await db.migratorPool.query(
      'ALTER TABLE appointments DROP CONSTRAINT appointments_service_code_fkey',
    );
    await sql('UPDATE appointments SET service_code_id=$2 WHERE id=$1', [foreignVisit, code]);
    await db.migratorPool
      .query(`ALTER TABLE appointments ADD CONSTRAINT appointments_service_code_fkey
      FOREIGN KEY (organization_id, service_code_id) REFERENCES service_codes (organization_id, id) NOT VALID`);
    const before = await state();
    await expect(runMigrations(url(), 'up', migrationsDirectory)).rejects.toMatchObject({
      cause: { code: '23503', constraint: 'appointments_service_code_fkey' },
    });
    expect(await state()).toEqual(before);
    await sql('UPDATE appointments SET service_code_id=$2 WHERE id=$1', [
      foreignVisit,
      foreignCode,
    ]);
    await runMigrations(url(), 'up', migrationsDirectory);
    const after = await state();
    expect(after.key).toEqual([
      {
        conname: 'appointments_service_code_fkey',
        convalidated: true,
        def: 'FOREIGN KEY (organization_id, service_code_id) REFERENCES service_codes(organization_id, id)',
      },
    ]);
    expect(after.rls.every((row) => row.relforcerowsecurity)).toBe(true);
  });
});

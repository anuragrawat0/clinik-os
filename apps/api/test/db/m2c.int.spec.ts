import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/core/db/migrate';
import { withTenantTransaction } from '../../src/core/db/transaction-context';
import {
  createM2bFinalMigrationFixture,
  createM2cMigrationFixture,
  organizationA,
  organizationB,
  startDatabaseHarness,
  type DatabaseHarness,
} from './harness';

const migration = '0007_m2c_appointments';
const tenantTables = ['appointment_series', 'appointments', 'idempotency_keys', 'notifications'];
let fixture: Awaited<ReturnType<typeof createM2bFinalMigrationFixture>>;
let m2cFixture: Awaited<ReturnType<typeof createM2cMigrationFixture>>;
let harness: DatabaseHarness;
const a = { user: randomUUID(), branch: randomUUID(), doctor: randomUUID(), patient: randomUUID() };
const b = { user: randomUUID(), branch: randomUUID(), doctor: randomUUID(), patient: randomUUID() };
const anotherDoctor = randomUUID();
const anotherPatient = randomUUID();
const series = randomUUID();

async function catalog(db: Pool) {
  const queries = [
    'SELECT name, checksum FROM clinik_meta.schema_migrations ORDER BY name',
    `SELECT relname, relkind, relrowsecurity, relforcerowsecurity, relacl::text, pg_get_userbyid(relowner)
       FROM pg_class WHERE relnamespace = 'public'::regnamespace ORDER BY relname`,
    `SELECT c.relname, t.tgname, pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal ORDER BY 1, 2`,
    `SELECT c.relname, con.conname, pg_get_constraintdef(con.oid) FROM pg_constraint con
       JOIN pg_class c ON c.oid = con.conrelid WHERE c.relnamespace = 'public'::regnamespace ORDER BY 1, 2`,
    "SELECT * FROM pg_policies WHERE schemaname = 'public' ORDER BY tablename, policyname",
    "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname",
    "SELECT table_name, grantor, grantee, privilege_type FROM information_schema.table_privileges WHERE table_schema = 'public' ORDER BY 1, 2, 3, 4",
    'SELECT pg_get_userbyid(defaclrole), defaclnamespace, defaclobjtype, defaclacl::text FROM pg_default_acl ORDER BY 1, 2, 3, 4',
  ];
  const result = [];
  for (const query of queries) result.push((await db.query(query)).rows);
  return result;
}

describe('0007 M2c PostgreSQL schema', () => {
  let baseline: Awaited<ReturnType<typeof catalog>>;

  beforeAll(async () => {
    fixture = await createM2bFinalMigrationFixture();
    harness = await startDatabaseHarness(fixture.directory);
    baseline = await catalog(harness.migratorPool);
    m2cFixture = await createM2cMigrationFixture();
    await runMigrations(harness.connectionString('clinic_migrator'), 'up', m2cFixture.directory);
  }, 180_000);

  afterAll(async () => {
    try {
      await harness?.stop();
    } finally {
      await Promise.all([fixture?.dispose(), m2cFixture?.dispose()]);
    }
  });

  it('applies 0007, restores the exact 0006 catalogue and grants on down, and reapplies identically', async () => {
    const url = harness.connectionString('clinic_migrator');
    const applied = await catalog(harness.migratorPool);
    expect(applied[0].at(-1)?.name).toBe(migration);
    expect(baseline[0].at(-1)?.name).toBe('0006_canonical_time_zones');
    await runMigrations(url, 'down', m2cFixture.directory);
    try {
      expect(await catalog(harness.migratorPool)).toEqual(baseline);
    } finally {
      await runMigrations(url, 'up', m2cFixture.directory);
    }
    expect(await catalog(harness.migratorPool)).toEqual(applied);
    console.info('0007 up/down/up: 0006 catalog restored, 0007 catalog and grants reproduced');
  });

  it('enforces both exclusion constraints, composite references and fail-closed tenant policies', async () => {
    const { adminPool, appPool, workerPool } = harness;
    const policies = await adminPool.query(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, p.polname,
       pg_get_userbyid(c.relowner) AS owner,
       has_table_privilege('clinic_app', c.oid, 'SELECT') AND has_table_privilege('clinic_app', c.oid, 'INSERT')
        AND has_table_privilege('clinic_app', c.oid, 'UPDATE') AND has_table_privilege('clinic_app', c.oid, 'DELETE') AS app_dml,
       has_table_privilege('clinic_worker', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS worker_access
       FROM pg_class c JOIN pg_policy p ON p.polrelid = c.oid WHERE c.relname = ANY($1) ORDER BY c.relname`,
      [tenantTables],
    );
    expect(policies.rows).toEqual(
      tenantTables.map((relname) => ({
        relname,
        relrowsecurity: true,
        relforcerowsecurity: true,
        polname: 'tenant_isolation',
        owner: 'clinic_migrator',
        app_dml: true,
        worker_access: false,
      })),
    );
    for (const [org, row, suffix] of [
      [organizationA, a, 'a'],
      [organizationB, b, 'b'],
    ] as const) {
      await adminPool.query('INSERT INTO organizations (id, name, slug) VALUES ($1, $2, $2)', [
        org,
        `tenant-${suffix}`,
      ]);
      await adminPool.query(
        "INSERT INTO branches (id, organization_id, name, code, timezone) VALUES ($1, $2, 'Branch', 'MAIN', 'UTC')",
        [row.branch, org],
      );
      await adminPool.query(
        "INSERT INTO users (id, email, full_name) VALUES ($1, $2, 'Test Staff')",
        [row.user, `${suffix}@example.test`],
      );
      await adminPool.query(
        'INSERT INTO organization_members (organization_id, user_id) VALUES ($1, $2)',
        [org, row.user],
      );
      await adminPool.query(
        "INSERT INTO doctors (id, organization_id, user_id, display_name) VALUES ($1, $2, $3, 'Test Doctor')",
        [row.doctor, org, row.user],
      );
      await adminPool.query(
        "INSERT INTO patients (id, organization_id, mrn, first_name, last_name, date_of_birth) VALUES ($1, $2, 'MRN-000017', 'Test', 'Patient', '1990-01-01')",
        [row.patient, org],
      );
    }
    const nextUser = randomUUID();
    await adminPool.query(
      "INSERT INTO users (id, email, full_name) VALUES ($1, 'next@example.test', 'Other Doctor')",
      [nextUser],
    );
    await adminPool.query(
      'INSERT INTO organization_members (organization_id, user_id) VALUES ($1, $2)',
      [organizationA, nextUser],
    );
    await adminPool.query(
      "INSERT INTO doctors (id, organization_id, user_id, display_name) VALUES ($1, $2, $3, 'Other Doctor')",
      [anotherDoctor, organizationA, nextUser],
    );
    await adminPool.query(
      "INSERT INTO patients (id, organization_id, mrn, first_name, last_name, date_of_birth) VALUES ($1, $2, 'MRN-000018', 'Other', 'Patient', '1990-01-01')",
      [anotherPatient, organizationA],
    );
    await adminPool.query(
      `INSERT INTO appointment_series (id, organization_id, branch_id, doctor_id, patient_id, frequency, occurrences,
        first_starts_at, duration_minutes, visit_mode, created_by)
       VALUES ($1, $2, $3, $4, $5, 'weekly', 2, '2026-12-01T09:00Z', 30, 'in_person', $6)`,
      [series, organizationB, b.branch, b.doctor, b.patient, b.user],
    );
    await adminPool.query(
      `INSERT INTO notifications (organization_id, recipient_email, template, dedupe_key, scheduled_for)
       VALUES ($1, 'other@example.test', 'appointment.confirmation', 'm2c-test', now())`,
      [organizationB],
    );
    await adminPool.query(
      `INSERT INTO idempotency_keys (organization_id, user_id, idempotency_key, route, request_hash, response_status, response_body, expires_at)
       VALUES ($1, $2, 'm2c-test', 'POST /appointments', decode('00', 'hex'), 201, '{}', now() + interval '24 hours')`,
      [organizationB, b.user],
    );
    const query = (
      startsAt: string,
      endsAt: string,
      {
        branch = a.branch,
        doctor = a.doctor,
        patient = a.patient,
        seriesId = null as string | null,
        status = 'scheduled',
      } = {},
    ) => sql`
      INSERT INTO appointments (organization_id, branch_id, doctor_id, patient_id, series_id, status, visit_mode,
        starts_at, ends_at, booking_channel, booked_by, cancelled_at)
      VALUES (${organizationA}, ${branch}, ${doctor}, ${patient}, ${seriesId}, ${status}, 'in_person',
        ${startsAt}, ${endsAt}, 'staff', ${a.user}, CASE WHEN ${status} = 'cancelled' THEN now() END)
    `;
    const database = drizzle(appPool);
    const insert = (startsAt: string, endsAt: string, options?: Parameters<typeof query>[2]) =>
      withTenantTransaction(database, { orgId: organizationA }, (tx) =>
        tx.execute(query(startsAt, endsAt, options)),
      );
    await expect(
      database.execute(query('2026-12-01T09:00Z', '2026-12-01T09:30Z')),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
    await insert('2026-12-01T09:00Z', '2026-12-01T09:30Z');
    await insert('2026-12-01T09:30Z', '2026-12-01T10:00Z');
    await expect(
      insert('2026-12-01T09:00Z', '2026-12-01T09:30Z', { patient: anotherPatient }),
    ).rejects.toMatchObject({
      cause: { code: '23P01', constraint: 'appointments_no_doctor_overlap' },
    });
    await expect(
      insert('2026-12-01T09:00Z', '2026-12-01T09:30Z', { doctor: anotherDoctor }),
    ).rejects.toMatchObject({
      cause: { code: '23P01', constraint: 'appointments_no_patient_overlap' },
    });
    for (const status of ['cancelled', 'no_show']) {
      await insert('2026-12-01T09:00Z', '2026-12-01T09:30Z', { status });
    }
    for (const foreign of [
      { branch: b.branch },
      { doctor: b.doctor },
      { patient: b.patient },
      { seriesId: series },
    ]) {
      await expect(insert('2026-12-01T10:00Z', '2026-12-01T10:30Z', foreign)).rejects.toMatchObject(
        { cause: { code: '23503' } },
      );
    }
    for (const table of tenantTables) {
      const select = sql`SELECT * FROM ${sql.identifier(table)}`;
      expect((await database.execute(select)).rows).toEqual([]);
      const visibleToA = await withTenantTransaction(database, { orgId: organizationA }, (tx) =>
        tx.execute(select),
      );
      expect(visibleToA.rows).toHaveLength(table === 'appointments' ? 4 : 0);
      await expect(workerPool.query(`SELECT * FROM ${table}`)).rejects.toMatchObject({
        code: '42501',
      });
    }
  });
});

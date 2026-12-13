// M3a review probes (Opus, 2026-12-12): 0009 on a database upgraded from 0008, catalog
// restoration on rollback, and SQL-level integrity under clinic_app. Synthetic data only.
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrationCommand } from '../../src/core/db/migrate';
import { withTenantTransaction } from '../../src/core/db/transaction-context';
import { assertExpectedSqlState } from '../../src/core/db/trigger-test-helper';
import {
  createM2dMigrationFixture,
  createM3aMigrationFixture,
  organizationA,
  startDatabaseHarness,
  type DatabaseHarness,
} from './harness';

const clinical = [
  'encounters',
  'soap_notes',
  'diagnoses',
  'allergies',
  'prescriptions',
  'prescription_items',
];
let db: DatabaseHarness;
let branch: string;
let author: string;
let colleague: string;
let patient: string;
let appointment: string;

async function tenantSql(statement: SQL) {
  return withTenantTransaction(drizzle(db.appPool), { orgId: organizationA }, (tx) =>
    tx.execute(statement),
  );
}

async function rejected(statement: SQL, state = '23514') {
  try {
    await tenantSql(statement);
  } catch (error) {
    assertExpectedSqlState(error, [state]);
    return;
  }
  throw new Error(`Expected SQLSTATE ${state}, but the statement succeeded.`);
}

// Everything a migration can change that a later one could depend on.
async function catalog() {
  const q = async (text: string) => (await db.adminPool.query(text)).rows;
  return {
    relations: await q(`SELECT relname, relkind, relrowsecurity, relforcerowsecurity, relacl::text
      FROM pg_class WHERE relnamespace = 'public'::regnamespace ORDER BY relname`),
    columns: await q(`SELECT table_name, column_name, data_type, is_nullable, column_default
      FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, 2`),
    constraints:
      await q(`SELECT conrelid::regclass::text AS rel, conname, pg_get_constraintdef(oid) AS def
      FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2`),
    triggers: await q(`SELECT tgrelid::regclass::text AS rel, tgname, pg_get_triggerdef(oid) AS def
      FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1, 2`),
    functions: await q(`SELECT proname, md5(prosrc) AS src, proacl::text
      FROM pg_proc WHERE pronamespace = 'public'::regnamespace ORDER BY 1, 2`),
    policies: await q(`SELECT polrelid::regclass::text AS rel, polname, polroles::text,
        pg_get_expr(polqual, polrelid) AS q, pg_get_expr(polwithcheck, polrelid) AS c
      FROM pg_policy ORDER BY 1, 2`),
    defaults: await q(`SELECT defaclrole::regrole::text, defaclobjtype, defaclacl::text
      FROM pg_default_acl ORDER BY 1, 2`),
  };
}

describe('M3a review: 0009 upgrade path and SQL integrity', () => {
  let snapshot0008: Awaited<ReturnType<typeof catalog>>;

  beforeAll(async () => {
    const m2d = await createM2dMigrationFixture();
    try {
      db = await startDatabaseHarness(m2d.directory);
    } finally {
      await m2d.dispose();
    }
    const admin = db.adminPool;
    await admin.query(
      "INSERT INTO organizations (id, name, slug) VALUES ($1, 'Synthetic R3a', 'r3a-db')",
      [organizationA],
    );
    branch = (
      await admin.query<{ id: string }>(
        "INSERT INTO branches (organization_id, name, code, timezone) VALUES ($1, 'Synthetic', 'R3A', 'UTC') RETURNING id",
        [organizationA],
      )
    ).rows[0].id;
    const addDoctor = async (email: string) => {
      const user = (
        await admin.query<{ id: string }>(
          "INSERT INTO users (email, full_name, password_hash, status) VALUES ($1, 'Synthetic', 'fixture', 'active') RETURNING id",
          [email],
        )
      ).rows[0].id;
      await admin.query(
        'INSERT INTO organization_members (organization_id, user_id) VALUES ($1, $2)',
        [organizationA, user],
      );
      return {
        user,
        id: (
          await admin.query<{ id: string }>(
            "INSERT INTO doctors (organization_id, user_id, display_name) VALUES ($1, $2, 'Synthetic') RETURNING id",
            [organizationA, user],
          )
        ).rows[0].id,
      };
    };
    const first = await addDoctor('r3a-db-1@example.test');
    author = first.id;
    colleague = (await addDoctor('r3a-db-2@example.test')).id;
    patient = (
      await admin.query<{ id: string }>(
        `INSERT INTO patients (organization_id, mrn, first_name, last_name, date_of_birth, verification_status, verified_at)
         VALUES ($1, 'R3A-1', 'Synthetic', 'Person', '1990-01-01', 'verified', now()) RETURNING id`,
        [organizationA],
      )
    ).rows[0].id;
    appointment = (
      await admin.query<{ id: string }>(
        `INSERT INTO appointments (organization_id, branch_id, patient_id, doctor_id, booked_by, booking_channel,
           status, visit_mode, starts_at, ends_at)
         VALUES ($1, $2, $3, $4, $5, 'staff', 'checked_in', 'in_person', '2025-03-01T09:00Z', '2025-03-01T09:30Z')
         RETURNING id`,
        [organizationA, branch, patient, author, first.user],
      )
    ).rows[0].id;
    snapshot0008 = await catalog();
  }, 180_000);

  afterAll(async () => {
    await db?.stop();
  });

  it('R3a-D1 applies 0009 to a populated 0008 database, rolls back to the identical 0008 catalog and reapplies', async () => {
    const url = db.connectionString('clinic_migrator');
    const { directory, dispose } = await createM3aMigrationFixture();
    try {
      expect(await runMigrationCommand(url, 'up', directory)).toBe(0);
      const applied = await catalog();
      expect(applied).not.toEqual(snapshot0008);
      expect(await runMigrationCommand(url, 'down', directory)).toBe(0);
      expect(await catalog()).toEqual(snapshot0008);
      expect(await runMigrationCommand(url, 'up', directory)).toBe(0);
      expect(await catalog()).toEqual(applied);
    } finally {
      await dispose();
    }
  }, 120_000);

  it('R3a-D2 clinic_worker has no privilege on any clinical table', async () => {
    for (const table of clinical) {
      await expect(
        db.workerPool.query(`SELECT 1 FROM ${table} LIMIT 1`),
        table,
      ).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('R3a-D3 authorship: notes and prescriptions need the encounter doctor; diagnoses do not (design §7)', async () => {
    const encounter = randomUUID();
    await tenantSql(sql`INSERT INTO encounters (id, organization_id, branch_id, patient_id, doctor_id, appointment_id, encounter_type, started_at)
      VALUES (${encounter}, ${organizationA}, ${branch}, ${patient}, ${author}, ${appointment}, 'in_person', now())`);
    await rejected(
      sql`INSERT INTO soap_notes (organization_id, encounter_id, author_doctor_id, version)
        VALUES (${organizationA}, ${encounter}, ${colleague}, 1)`,
      '23503',
    );
    await rejected(
      sql`INSERT INTO prescriptions (organization_id, patient_id, encounter_id, prescriber_doctor_id)
        VALUES (${organizationA}, ${patient}, ${encounter}, ${colleague})`,
      '23503',
    );
    // Documented gap: DATABASE_DESIGN §7 gives diagnoses no (encounter, doctor) FK, so the
    // database accepts a diagnosis recorded by another doctor on this encounter.
    await tenantSql(sql`INSERT INTO diagnoses (organization_id, patient_id, encounter_id, code_system, code, display, recorded_by_doctor_id)
      VALUES (${organizationA}, ${patient}, ${encounter}, 'icd10', 'I10', 'Synthetic', ${colleague})`);
    // A second encounter for the same appointment is refused.
    await rejected(
      sql`INSERT INTO encounters (organization_id, branch_id, patient_id, doctor_id, appointment_id, encounter_type, started_at)
        VALUES (${organizationA}, ${branch}, ${patient}, ${author}, ${appointment}, 'in_person', now())`,
      '23505',
    );
  });

  it('R3a-D4 signed prescriptions: only status changes; a cancelled unsigned draft can be reopened in SQL', async () => {
    const encounter = (
      await db.adminPool.query<{ id: string }>(
        'SELECT id FROM encounters WHERE appointment_id = $1',
        [appointment],
      )
    ).rows[0].id;
    const signed = randomUUID();
    await tenantSql(sql`INSERT INTO prescriptions (id, organization_id, patient_id, encounter_id, prescriber_doctor_id)
      VALUES (${signed}, ${organizationA}, ${patient}, ${encounter}, ${author})`);
    await tenantSql(
      sql`UPDATE prescriptions SET status = 'active', signed_at = now() WHERE id = ${signed}`,
    );
    await rejected(
      sql`UPDATE prescriptions SET signed_at = now() - interval '1 day' WHERE id = ${signed}`,
    );
    await rejected(
      sql`UPDATE prescriptions SET patient_id = patient_id, notes = 'x' WHERE id = ${signed}`,
    );
    await tenantSql(sql`UPDATE prescriptions SET status = 'completed' WHERE id = ${signed}`);
    await rejected(sql`UPDATE prescriptions SET status = 'draft' WHERE id = ${signed}`);

    const unsigned = randomUUID();
    await tenantSql(sql`INSERT INTO prescriptions (id, organization_id, patient_id, encounter_id, prescriber_doctor_id)
      VALUES (${unsigned}, ${organizationA}, ${patient}, ${encounter}, ${author})`);
    await tenantSql(sql`UPDATE prescriptions SET status = 'cancelled' WHERE id = ${unsigned}`);
    await rejected(sql`INSERT INTO prescription_items (organization_id, prescription_id, medication_display)
      VALUES (${organizationA}, ${unsigned}, 'Synthetic')`);
    // Only the service blocks cancelled -> draft for an unsigned prescription (a service rule per §10).
    await tenantSql(sql`UPDATE prescriptions SET status = 'draft' WHERE id = ${unsigned}`);
  });

  it('R3a-D5 signed SOAP rows are frozen even for status-only and same-value updates', async () => {
    const encounter = (
      await db.adminPool.query<{ id: string }>(
        'SELECT id FROM encounters WHERE appointment_id = $1',
        [appointment],
      )
    ).rows[0].id;
    const note = randomUUID();
    await tenantSql(sql`INSERT INTO soap_notes (id, organization_id, encounter_id, author_doctor_id, version)
      VALUES (${note}, ${organizationA}, ${encounter}, ${author}, 1)`);
    await tenantSql(
      sql`UPDATE soap_notes SET status = 'signed', signed_at = now() WHERE id = ${note}`,
    );
    await rejected(
      sql`UPDATE soap_notes SET status = 'draft', signed_at = NULL WHERE id = ${note}`,
    );
    await rejected(sql`UPDATE soap_notes SET plan = plan WHERE id = ${note}`);
    await rejected(sql`DELETE FROM soap_notes WHERE id = ${note}`);
  });
});

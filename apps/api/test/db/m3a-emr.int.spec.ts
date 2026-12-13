import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/core/db/migrate';
import { withTenantTransaction } from '../../src/core/db/transaction-context';
import { assertExpectedSqlState } from '../../src/core/db/trigger-test-helper';
import {
  createM3aMigrationFixture,
  organizationA,
  organizationB,
  startDatabaseHarness,
  type DatabaseHarness,
} from './harness';

const tables = [
  'encounters',
  'soap_notes',
  'diagnoses',
  'allergies',
  'prescriptions',
  'prescription_items',
];
let db: DatabaseHarness;
let fixture: Awaited<ReturnType<typeof createM3aMigrationFixture>>;
let branch: string;
let author: string;
let colleague: string;
let patient: string;
let pending: string;
let encounter: string;

async function tenantSql(statement: SQL, orgId = organizationA) {
  return withTenantTransaction(drizzle(db.appPool), { orgId }, (tx) => tx.execute(statement));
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

async function insertNativeEncounter() {
  await tenantSql(sql`INSERT INTO encounters (id, organization_id, branch_id, patient_id, doctor_id, encounter_type, started_at)
    VALUES (${encounter}, ${organizationA}, ${branch}, ${patient}, ${author}, 'in_person', now())`);
}

describe('M3a clinical database guarantees', () => {
  beforeAll(async () => {
    fixture = await createM3aMigrationFixture();
    db = await startDatabaseHarness(fixture.directory);
    await db.adminPool.query(
      "INSERT INTO organizations (id, name, slug) VALUES ($1, 'Synthetic A', 'm3a-db-a'), ($2, 'Synthetic B', 'm3a-db-b')",
      [organizationA, organizationB],
    );
    const createdBranch = await db.adminPool.query<{ id: string }>(
      "INSERT INTO branches (organization_id, name, code, timezone) VALUES ($1, 'Synthetic branch', 'EMR', 'UTC') RETURNING id",
      [organizationA],
    );
    branch = createdBranch.rows[0].id;
    async function addDoctor(email: string) {
      const user = await db.adminPool.query<{ id: string }>(
        "INSERT INTO users (email, full_name, password_hash, status) VALUES ($1, 'Synthetic clinician', 'fixture', 'active') RETURNING id",
        [email],
      );
      await db.adminPool.query(
        'INSERT INTO organization_members (organization_id, user_id) VALUES ($1, $2)',
        [organizationA, user.rows[0].id],
      );
      const { rows } = await db.adminPool.query<{ id: string }>(
        "INSERT INTO doctors (organization_id, user_id, display_name) VALUES ($1, $2, 'Synthetic doctor') RETURNING id",
        [organizationA, user.rows[0].id],
      );
      return rows[0].id;
    }
    author = await addDoctor('m3a-db-a@example.test');
    colleague = await addDoctor('m3a-db-b@example.test');
    const patients = await db.adminPool.query<{ id: string }>(
      `INSERT INTO patients (organization_id, mrn, first_name, last_name, date_of_birth, verification_status, verified_at)
       VALUES ($1, 'M3A-1', 'Synthetic', 'Verified', '1995-01-01', 'verified', now()),
              ($1, 'M3A-2', 'Synthetic', 'Pending', '1995-01-01', 'pending', NULL)
       RETURNING id`,
      [organizationA],
    );
    [patient, pending] = patients.rows.map(({ id }) => id);
    encounter = randomUUID();
    await insertNativeEncounter();
  }, 180_000);

  afterAll(async () => {
    try {
      await db?.stop();
    } finally {
      await fixture?.dispose();
    }
  });

  it('replays 0009 up/down/up with FORCE RLS and no worker grants', async () => {
    const url = db.connectionString('clinic_migrator');
    const catalog = async () =>
      (
        await db.adminPool.query(
          `SELECT relname, relrowsecurity, relforcerowsecurity,
        has_table_privilege('clinic_worker', oid, 'SELECT,INSERT,UPDATE,DELETE') as worker
       FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1)
       ORDER BY relname`,
          [tables],
        )
      ).rows;
    const before = await catalog();
    expect(before).toEqual(
      [...tables].sort().map((relname) => ({
        relname,
        relrowsecurity: true,
        relforcerowsecurity: true,
        worker: false,
      })),
    );
    await runMigrations(url, 'down', fixture.directory);
    expect(await catalog()).toEqual([]);
    await runMigrations(url, 'up', fixture.directory);
    expect(await catalog()).toEqual(before);
    await insertNativeEncounter();
    expect((await tenantSql(sql`SELECT id FROM encounters`)).rows).toEqual([{ id: encounter }]);
    expect((await tenantSql(sql`SELECT id FROM encounters`, organizationB)).rows).toEqual([]);
    expect((await db.appPool.query('SELECT id FROM encounters')).rows).toEqual([]);
  });

  it('enforces R2 signed SOAP immutability and the authorship foreign keys', async () => {
    const noteId = randomUUID();
    await rejected(
      sql`INSERT INTO soap_notes (organization_id, encounter_id, author_doctor_id, version)
      VALUES (${organizationA}, ${encounter}, ${colleague}, 1)`,
      '23503',
    );
    await rejected(
      sql`INSERT INTO prescriptions (organization_id, encounter_id, patient_id, prescriber_doctor_id)
      VALUES (${organizationA}, ${encounter}, ${patient}, ${colleague})`,
      '23503',
    );
    await tenantSql(sql`INSERT INTO soap_notes (id, organization_id, encounter_id, author_doctor_id, version, status, signed_at)
      VALUES (${noteId}, ${organizationA}, ${encounter}, ${author}, 1, 'signed', now())`);
    await rejected(sql`UPDATE soap_notes SET plan = 'synthetic change' WHERE id = ${noteId}`);
    await rejected(sql`DELETE FROM soap_notes WHERE id = ${noteId}`);
    await tenantSql(sql`INSERT INTO soap_notes
      (organization_id, encounter_id, author_doctor_id, version, status, signed_at, amendment_reason)
      VALUES (${organizationA}, ${encounter}, ${author}, 2, 'signed', now(), 'synthetic correction')`);
  });

  it('enforces R3 signed prescription and item freeze but allows status changes', async () => {
    const id = randomUUID();
    const item = randomUUID();
    await tenantSql(sql`INSERT INTO prescriptions (id, organization_id, encounter_id, patient_id, prescriber_doctor_id)
      VALUES (${id}, ${organizationA}, ${encounter}, ${patient}, ${author})`);
    await tenantSql(sql`INSERT INTO prescription_items (id, organization_id, prescription_id, medication_display)
      VALUES (${item}, ${organizationA}, ${id}, 'Synthetic medication')`);
    await tenantSql(
      sql`UPDATE prescriptions SET status = 'active', signed_at = now() WHERE id = ${id}`,
    );
    await rejected(sql`UPDATE prescriptions SET notes = 'synthetic edit' WHERE id = ${id}`);
    await rejected(sql`DELETE FROM prescriptions WHERE id = ${id}`);
    await rejected(sql`UPDATE prescription_items SET dose = 'synthetic dose' WHERE id = ${item}`);
    await rejected(sql`DELETE FROM prescription_items WHERE id = ${item}`);
    await rejected(sql`INSERT INTO prescription_items (organization_id, prescription_id, medication_display)
      VALUES (${organizationA}, ${id}, 'Synthetic added medication')`);
    await tenantSql(sql`UPDATE prescriptions SET status = 'cancelled' WHERE id = ${id}`);
    await rejected(sql`UPDATE prescriptions SET status = 'draft' WHERE id = ${id}`);
  });

  it('enforces R5 verified native patients and R6 soft-deletion rules', async () => {
    await rejected(sql`INSERT INTO encounters (organization_id, branch_id, patient_id, doctor_id, encounter_type, started_at)
      VALUES (${organizationA}, ${branch}, ${pending}, ${author}, 'in_person', now())`);
    await tenantSql(sql`INSERT INTO encounters (organization_id, patient_id, encounter_type, started_at, source_system)
      VALUES (${organizationA}, ${pending}, 'imported', now(), 'synthea')`);
    const allergy = randomUUID();
    const diagnosis = randomUUID();
    await tenantSql(sql`INSERT INTO diagnoses (id, organization_id, patient_id, encounter_id, code_system, code, display, recorded_by_doctor_id)
      VALUES (${diagnosis}, ${organizationA}, ${patient}, ${encounter}, 'icd10', 'I10', 'Synthetic diagnosis', ${author})`);
    await tenantSql(sql`INSERT INTO allergies (id, organization_id, patient_id, substance_display)
      VALUES (${allergy}, ${organizationA}, ${patient}, 'Synthetic allergy')`);
    await rejected(sql`DELETE FROM encounters WHERE id = ${encounter}`);
    await rejected(sql`DELETE FROM diagnoses WHERE id = ${diagnosis}`);
    await rejected(sql`DELETE FROM allergies WHERE id = ${allergy}`);
  });
});

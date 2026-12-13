import { copyFile, mkdtemp, readdir, rmdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseConnection } from '../../src/core/db/database.module';
import { runMigrations } from '../../src/core/db/migrate';
import { seedDirectory } from '../../src/modules/fhir-import/seed';
import {
  createM3aMigrationFixture,
  createM3bMigrationFixture,
  organizationA,
  organizationB,
  startDatabaseHarness,
  type DatabaseHarness,
} from './harness';

const tables = ['lab_orders', 'lab_order_tests', 'files', 'observations'];
let db: DatabaseHarness;
let fixture: Awaited<ReturnType<typeof createM3aMigrationFixture>>;
let patientId: string;

async function catalog() {
  const rows = async (query: string) => (await db.adminPool.query(query)).rows;
  return {
    relations:
      await rows(`SELECT relname, relkind, relrowsecurity, relforcerowsecurity, relacl::text
      FROM pg_class WHERE relnamespace = 'public'::regnamespace ORDER BY relname`),
    columns: await rows(`SELECT table_name, column_name, data_type, is_nullable, column_default
      FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`),
    constraints:
      await rows(`SELECT conrelid::regclass::text AS relation, conname, pg_get_constraintdef(oid) AS definition
      FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY relation, conname`),
    indexes: await rows(`SELECT tablename, indexname, indexdef FROM pg_indexes
      WHERE schemaname = 'public' ORDER BY tablename, indexname`),
    triggers:
      await rows(`SELECT tgrelid::regclass::text AS relation, tgname, pg_get_triggerdef(oid) AS definition
      FROM pg_trigger WHERE NOT tgisinternal ORDER BY relation, tgname`),
    functions:
      await rows(`SELECT oid::regprocedure::text AS function, md5(prosrc) AS source, proacl::text
      FROM pg_proc WHERE pronamespace = 'public'::regnamespace ORDER BY function`),
    policies: await rows(`SELECT polrelid::regclass::text AS relation, polname, polroles::text,
        pg_get_expr(polqual, polrelid) AS predicate, pg_get_expr(polwithcheck, polrelid) AS check_expression
      FROM pg_policy ORDER BY relation, polname`),
    defaultGrants:
      await rows(`SELECT defaclrole::regrole::text AS role, defaclobjtype, defaclacl::text
      FROM pg_default_acl ORDER BY role, defaclobjtype`),
  };
}

describe('M3b migration and seed', () => {
  beforeAll(async () => {
    fixture = await createM3aMigrationFixture();
    db = await startDatabaseHarness(fixture.directory);
    await db.adminPool.query(
      `INSERT INTO organizations(id, name, slug) VALUES
      ($1, 'Synthetic M3b', 'm3b-seed'), ($2, 'Synthetic other', 'm3b-other')`,
      [organizationA, organizationB],
    );
    const patient = await db.adminPool.query<{ id: string }>(
      `INSERT INTO patients(organization_id, mrn, first_name, last_name,
      date_of_birth, verification_status, verified_at) VALUES ($1, 'M3B-EXISTING', 'Fixture', 'Patient', '2000-01-01', 'verified', now()) RETURNING id`,
      [organizationA],
    );
    patientId = patient.rows[0].id;
  }, 180_000);
  afterAll(async () => {
    try {
      await db?.stop();
    } finally {
      await fixture?.dispose();
    }
  });

  it('applies 0010 to populated 0009, restores the previous catalog on rollback and reapplies identically', async () => {
    const url = db.connectionString('clinic_migrator');
    const existing = await db.adminPool.query<{ id: string }>(
      `INSERT INTO encounters (organization_id, patient_id, encounter_type, status, started_at, source_system)
       VALUES ($1, $2, 'imported', 'closed', now(), 'synthea') RETURNING id`,
      [organizationA, patientId],
    );
    const encounterId = existing.rows[0].id;
    const { directory, dispose } = await createM3bMigrationFixture();
    const inspect = () =>
      db.adminPool.query(
        `SELECT relname, relrowsecurity, relforcerowsecurity,
      has_table_privilege('clinic_worker', oid, 'SELECT,INSERT,UPDATE,DELETE') AS worker
      FROM pg_class WHERE relname = ANY($1) AND relnamespace = 'public'::regnamespace`,
        [tables],
      );
    try {
      const before = await catalog();
      expect((await inspect()).rows).toEqual([]);
      await runMigrations(url, 'up', directory);
      const applied = await catalog();
      expect(applied).not.toEqual(before);
      expect((await inspect()).rows).toHaveLength(tables.length);
      for (const row of (await inspect()).rows)
        expect(row).toMatchObject({
          relrowsecurity: true,
          relforcerowsecurity: true,
          worker: false,
        });
      await runMigrations(url, 'down', directory);
      expect(await catalog()).toEqual(before);
      await runMigrations(url, 'up', directory);
      expect(await catalog()).toEqual(applied);
      const preserved = await db.adminPool.query(
        'SELECT patient_id FROM encounters WHERE id = $1',
        [encounterId],
      );
      expect(preserved.rows).toEqual([{ patient_id: patientId }]);
    } finally {
      await dispose();
    }
  });

  it('enforces raw SQL authorship, observation checks, R6 and cross-tenant isolation', async () => {
    const client = await db.appPool.connect();
    async function tenant<T>(callback: () => Promise<T>, org = organizationA) {
      await client.query('BEGIN');
      try {
        await client.query("SELECT set_config('app.current_org_id', $1, true)", [org]);
        const result = await callback();
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
    try {
      const {
        rows: [keys],
      } = await db.adminPool.query(
        `WITH staff AS (
        INSERT INTO users(email,full_name,password_hash,status) VALUES
          ('m3b-one@example.test','Synthetic One','fixture','active'), ('m3b-two@example.test','Synthetic Two','fixture','active') RETURNING id
      ), members AS (INSERT INTO organization_members(organization_id,user_id) SELECT $1,id FROM staff RETURNING user_id),
      docs AS (INSERT INTO doctors(organization_id,user_id,display_name) SELECT $1,user_id,'Synthetic clinician' FROM members RETURNING id,user_id),
      branch AS (INSERT INTO branches(organization_id,name,code,timezone) VALUES ($1,'Fixture','M3B','UTC') RETURNING id)
      SELECT (SELECT array_agg(id) FROM docs) AS doctors, (SELECT array_agg(user_id) FROM docs) AS users, (SELECT id FROM branch) AS branch`,
        [organizationA],
      );
      const {
        rows: [visit],
      } = await tenant(() =>
        client.query(
          `INSERT INTO encounters(organization_id,branch_id,patient_id,doctor_id,encounter_type,started_at)
        VALUES ($1,$2,$3,$4,'in_person',now()) RETURNING id`,
          [organizationA, keys.branch, patientId, keys.doctors[0]],
        ),
      );
      const orderInsert =
        'INSERT INTO lab_orders(organization_id,patient_id,encounter_id,ordering_doctor_id) VALUES ($1,$2,$3,$4) RETURNING id';
      await expect(
        tenant(() =>
          client.query(orderInsert, [organizationA, patientId, visit.id, keys.doctors[1]]),
        ),
      ).rejects.toMatchObject({ code: '23503' });
      const {
        rows: [order],
      } = await tenant(() =>
        client.query(orderInsert, [organizationA, patientId, visit.id, keys.doctors[0]]),
      );
      const {
        rows: [test],
      } = await tenant(() =>
        client.query(
          `INSERT INTO lab_order_tests(organization_id,lab_order_id,test_name)
        VALUES ($1,$2,'Fixture') RETURNING id`,
          [organizationA, order.id],
        ),
      );
      const {
        rows: [file],
      } = await tenant(() =>
        client.query(
          `INSERT INTO files(organization_id,patient_id,uploaded_by,storage_key,original_name,content_type,size_bytes,purpose)
        VALUES ($1,$2,$3,'fixture-key','fixture','application/pdf',20,'lab_report') RETURNING id`,
          [organizationA, patientId, keys.users[0]],
        ),
      );
      const observation = `INSERT INTO observations(organization_id,patient_id,lab_order_test_id,category,code,display,effective_at,value_numeric,reference_low,reference_high)
        VALUES ($1,$2,$3,$4,'1234-5','Fixture',now(),$5,$6,$7)`;
      for (const values of [
        ['laboratory', null, null, null],
        ['other', 1, null, null],
        ['laboratory', 1, 5, 2],
      ]) {
        await expect(
          tenant(() => client.query(observation, [organizationA, patientId, test.id, ...values])),
        ).rejects.toMatchObject({ code: '23514' });
      }
      await tenant(() =>
        client.query(`${observation} RETURNING id`, [
          organizationA,
          patientId,
          test.id,
          'laboratory',
          2,
          1,
          3,
        ]),
      );
      expect(file.id).toBeDefined();
      for (const table of tables) {
        await expect(tenant(() => client.query(`DELETE FROM ${table}`))).rejects.toMatchObject({
          code: '23514',
        });
        expect(
          (await tenant(() => client.query(`SELECT id FROM ${table}`), organizationB)).rows,
        ).toEqual([]);
      }
    } finally {
      client.release();
    }
  });

  it('imports all good bundles, skips malformed bundles and inserts zero rows on rerun', async () => {
    const source = resolve(process.cwd(), '../../database/seed/synthea');
    const directory = await mkdtemp(resolve(tmpdir(), 'clinik-synthea-test-'));
    const names = (await readdir(source)).filter((name) => name.endsWith('.json')).sort();
    const copied: string[] = [];
    const connection = new DatabaseConnection(
      db.connectionString('clinic_app'),
      'clinic_app',
      'clinik-test-synthea',
    );
    try {
      for (const [index, name] of names.entries()) {
        const target = resolve(directory, `${index + 2}.json`);
        await copyFile(resolve(source, name), target);
        copied.push(target);
      }
      const bad = resolve(directory, '1.json');
      await writeFile(bad, '{"resourceType":"Bundle"}');
      copied.push(bad);
      const first = await seedDirectory(connection, 'm3b-seed', directory);
      expect(first.failedBundles).toEqual([1]);
      expect(Object.values(first.resources).map(({ inserted }) => inserted)).toEqual([
        6, 362, 207, 9, 194, 2835,
      ]);
      const second = await seedDirectory(connection, 'm3b-seed', directory);
      expect(second.failedBundles).toEqual([1]);
      expect(Object.values(second.resources).every(({ inserted }) => inserted === 0)).toBe(true);
      expect(Object.values(second.resources).map(({ alreadyPresent }) => alreadyPresent)).toEqual([
        6, 362, 207, 9, 194, 2835,
      ]);
      const audit = await db.adminPool
        .query(`SELECT count(DISTINCT patient_id)::int AS patients, count(*)::int AS events
        FROM audit_logs WHERE action = 'synthea.bundle_imported' AND actor_type = 'system'`);
      expect(audit.rows).toEqual([{ patients: 6, events: 12 }]);
      process.stdout.write(
        `Synthea pass 1 ${JSON.stringify(first)}\nSynthea pass 2 ${JSON.stringify(second)}\n`,
      );
    } finally {
      await connection.onModuleDestroy();
      for (const path of copied) await rm(path);
      await rmdir(directory);
    }
  });
});

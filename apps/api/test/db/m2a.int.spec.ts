import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DATABASE } from '../../src/core/db/database.module';
import { runMigrations } from '../../src/core/db/migrate';
import { SessionService } from '../../src/modules/identity/core';
import {
  createM1MigrationFixture,
  createM2aMigrationFixture,
  organizationA,
  organizationB,
  startDatabaseHarness,
  type DatabaseHarness,
} from './harness';
import type { FixtureMeta } from '../helpers/request-meta';

const migration = '0004_m2a_doctors_patients';
const m1Chain = ['0001_foundations', '0002_m1a_identity_tenancy', '0003_v12_alignment'];
const tables = ['doctors', 'insurance_policies', 'patients'] as const;
const doctorUser = '20000000-0000-0000-0000-000000000001';
const branchA = '30000000-0000-0000-0000-000000000001';
const branchB = '30000000-0000-0000-0000-000000000002';
const patientA = '40000000-0000-0000-0000-000000000001';
const patientB = '40000000-0000-0000-0000-000000000002';

async function context<T>(pool: Pool, orgId: string, check: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.current_org_id', $1, true)", [orgId]);
    return await check(client);
  } finally {
    try {
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  }
}

describe('M2a schema and privileges', () => {
  let harness: DatabaseHarness;
  let m1: Awaited<ReturnType<typeof createM1MigrationFixture>>;
  let m2a: Awaited<ReturnType<typeof createM2aMigrationFixture>>;
  beforeAll(async () => {
    m1 = await createM1MigrationFixture();
    m2a = await createM2aMigrationFixture();
    harness = await startDatabaseHarness(m1.directory);
    const { adminPool: db } = harness;
    await db.query(
      "INSERT INTO organizations (id, name, slug) VALUES ($1, 'Test Clinic A', 'test-clinic-a'), ($2, 'Test Clinic B', 'test-clinic-b')",
      [organizationA, organizationB],
    );
    await db.query(
      "INSERT INTO branches (id, organization_id, name, code, timezone) VALUES ($1, $3, 'Branch A', 'BRA', 'UTC'), ($2, $4, 'Branch B', 'BRB', 'UTC')",
      [branchA, branchB, organizationA, organizationB],
    );
    await db.query(
      "INSERT INTO users (id, email, full_name) VALUES ($1, 'migration-doctor@example.test', 'Migration Doctor')",
      [doctorUser],
    );
    await db.query('INSERT INTO organization_members (organization_id, user_id) VALUES ($1, $2)', [
      organizationA,
      doctorUser,
    ]);
    await db.query(
      "INSERT INTO staff_role_assignments (organization_id, user_id, role, branch_id) VALUES ($1, $2, 'doctor', $3)",
      [organizationA, doctorUser, branchA],
    );
  }, 180_000);

  afterAll(async () => {
    try {
      await harness?.stop();
    } finally {
      await Promise.all([m1?.dispose(), m2a?.dispose()]);
    }
  });

  async function catalogue() {
    const { migratorPool: db } = harness;
    const chain = await db.query<{ name: string }>(
      'SELECT name FROM clinik_meta.schema_migrations ORDER BY name',
    );
    const relations = await db.query<{ relname: string; owner: string; acl: string | null }>(
      `SELECT c.relname, r.rolname AS owner, c.relacl::text AS acl
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_roles r ON r.oid = c.relowner
       WHERE n.nspname = 'public' ORDER BY c.relname`,
    );
    const defaults = await db.query(
      `SELECT defaclrole, defaclnamespace, defaclobjtype, defaclacl::text FROM pg_default_acl
       ORDER BY defaclrole, defaclnamespace, defaclobjtype`,
    );
    return {
      chain: chain.rows.map(({ name }) => name),
      relations: relations.rows,
      defaults: defaults.rows,
    };
  }

  it('applies 0001 through 0004, rolls back exactly 0004, and reapplies it', async () => {
    const url = harness.connectionString('clinic_migrator');
    const baseline = await catalogue();
    expect(baseline.chain).toEqual(m1Chain);
    try {
      await runMigrations(url, 'up', m2a.directory);
      expect((await catalogue()).chain).toEqual([...m1Chain, migration]);
      expect(
        await harness.adminPool
          .query('SELECT user_id, display_name, default_slot_minutes, is_active FROM doctors')
          .then((r) => r.rows),
      ).toEqual([
        {
          user_id: doctorUser,
          display_name: 'Migration Doctor',
          default_slot_minutes: 15,
          is_active: true,
        },
      ]);
      await runMigrations(url, 'down', m2a.directory);
      expect(await catalogue()).toEqual(baseline);
      const {
        rows: [state],
      } = await harness.migratorPool.query(`
        SELECT to_regclass('public.doctors') AS doctors, to_regclass('public.patients') AS patients,
               to_regclass('public.insurance_policies') AS insurance, to_regclass('public.mrn_seq') AS mrn,
               has_sequence_privilege('clinic_app','audit_logs_id_seq','USAGE') AS usage,
               has_sequence_privilege('clinic_app','audit_logs_id_seq','SELECT') AS "select",
               has_sequence_privilege('clinic_app','audit_logs_id_seq','UPDATE') AS "update"
      `);
      expect(state).toEqual({
        doctors: null,
        patients: null,
        insurance: null,
        mrn: null,
        usage: true,
        select: false,
        update: false,
      });
    } finally {
      await runMigrations(url, 'up', m2a.directory);
    }
    expect((await catalogue()).chain).toEqual([...m1Chain, migration]);
  });

  it('forces tenant RLS, uses migrator ownership, and restricts the worker', async () => {
    const { adminPool, appPool, workerPool } = harness;
    const { rows } = await adminPool.query(
      `SELECT c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
              pg_get_userbyid(c.relowner) AS owner, p.polname,
              has_table_privilege('clinic_worker', c.oid, 'SELECT') AS worker_select
       FROM pg_class c JOIN pg_policy p ON p.polrelid = c.oid
       WHERE c.relname = ANY($1) ORDER BY c.relname`,
      [tables],
    );
    expect(rows).toEqual(
      tables.map((relname) => ({
        relname,
        rls: true,
        forced: true,
        owner: 'clinic_migrator',
        polname: 'tenant_isolation',
        worker_select: relname === 'doctors',
      })),
    );
    for (const table of tables) {
      expect((await appPool.query('SELECT * FROM ' + table)).rowCount).toBe(0);
    }
    await expect(
      appPool.query(
        "INSERT INTO patients (organization_id, mrn, first_name, last_name, date_of_birth) VALUES ($1, 'MRN-000100', 'Synthetic', 'Person', '1990-01-01')",
        [organizationA],
      ),
    ).rejects.toMatchObject({ code: '42501' });
    expect((await workerPool.query('SELECT * FROM doctors')).rowCount).toBe(0);
    await context(workerPool, organizationA, async (tx) => {
      expect((await tx.query('SELECT user_id FROM doctors')).rows).toEqual([
        { user_id: doctorUser },
      ]);
    });
    for (const table of ['patients', 'insurance_policies']) {
      await expect(
        context(workerPool, organizationA, (tx) => tx.query('SELECT * FROM ' + table)),
      ).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('rejects a preferred branch or insurance patient in another tenant', async () => {
    const { adminPool, appPool } = harness;
    await adminPool.query(
      `INSERT INTO patients (id, organization_id, mrn, first_name, last_name, date_of_birth) VALUES
        ($1, $3, 'MRN-000101', 'Synthetic', 'Person', '1990-01-01'),
        ($2, $4, 'MRN-000102', 'Synthetic', 'Person', '1990-01-01')`,
      [patientA, patientB, organizationA, organizationB],
    );
    await expect(
      context(appPool, organizationA, (tx) =>
        tx.query('UPDATE patients SET preferred_branch_id = $1 WHERE id = $2', [branchB, patientA]),
      ),
    ).rejects.toMatchObject({ code: '23503' });
    await expect(
      context(appPool, organizationA, (tx) =>
        tx.query(
          "INSERT INTO insurance_policies (organization_id, patient_id, payer_name, member_id) VALUES ($1, $2, 'Fixture', 'MEMBER')",
          [organizationA, patientB],
        ),
      ),
    ).rejects.toMatchObject({ code: '23503' });
    await adminPool.query(
      "INSERT INTO insurance_policies (organization_id, patient_id, payer_name, member_id) VALUES ($1, $2, 'Fixture', 'MEMBER')",
      [organizationA, patientA],
    );
    expect((await appPool.query('SELECT id FROM patients')).rows).toEqual([]);
    expect((await appPool.query('SELECT id FROM insurance_policies')).rows).toEqual([]);
    await context(appPool, organizationA, async (tx) => {
      expect((await tx.query('SELECT id FROM patients')).rows).toEqual([{ id: patientA }]);
      expect((await tx.query('SELECT patient_id FROM insurance_policies')).rows).toEqual([
        { patient_id: patientA },
      ]);
    });
  });

  it('leaves the pg_trgm similarity threshold at its default after registry queries', async () => {
    await runMigrations(harness.connectionString('clinic_migrator'), 'up', m2a.directory);
    const target = randomUUID();
    const candidate = randomUUID();
    await harness.adminPool.query(
      "UPDATE users SET status = 'active', password_hash = 'unused-fixture-hash' WHERE id = $1",
      [doctorUser],
    );
    await harness.adminPool.query(
      "INSERT INTO staff_role_assignments (organization_id, user_id, role, branch_id) VALUES ($1, $2, 'receptionist', $3)",
      [organizationA, doctorUser, branchA],
    );
    await harness.adminPool.query(
      `INSERT INTO patients (id, organization_id, mrn, first_name, last_name, date_of_birth)
       VALUES ($1, $3, 'MRN-000201', 'Threshold', 'Fixture', '1994-02-17'),
              ($2, $3, 'MRN-000202', 'Threshold', 'Fixture', '1994-02-17')`,
      [target, candidate, organizationA],
    );
    const connectionString = harness.connectionString('clinic_app');
    const pool = new Pool({ connectionString, max: 1 });
    process.env.DATABASE_URL = connectionString;
    async function pooledState() {
      const client = await pool.connect();
      try {
        // Load pg_trgm so SHOW sees its registered session setting even before a request.
        const {
          rows: [session],
        } = await client.query<{ pid: number }>(
          "SELECT pg_backend_pid() AS pid, similarity('fixture', 'fixture')",
        );
        const {
          rows: [settings],
        } = await client.query<{ 'pg_trgm.similarity_threshold': string }>(
          'SHOW pg_trgm.similarity_threshold',
        );
        return { pid: session.pid, threshold: settings['pg_trgm.similarity_threshold'] };
      } finally {
        client.release();
      }
    }

    try {
      const { AppModule } = await import('../../src/app.module');
      const { configureHttpApp } = await import('../../src/http-app');
      const testing = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(DATABASE)
        .useValue({ pool, db: drizzle(pool) })
        .compile();
      const app = testing.createNestApplication();
      try {
        configureHttpApp(app);
        await app.init();
        const { rawToken } = await app.get(SessionService).create(doctorUser, {
          ip: null,
          userAgent: null,
          requestId: 'threshold-regression',
        } as FixtureMeta);
        const cookie = `__Host-session=${rawToken}`;
        const path = `/api/v1/orgs/${organizationA}/patients`;
        const api = request(app.getHttpServer());
        const before = await pooledState();
        expect(before.threshold).toBe('0.3');
        const conflict = await api
          .post(path)
          .set('Cookie', cookie)
          .set('X-Requested-With', 'XMLHttpRequest')
          .send({ firstName: 'Threshold', lastName: 'Fixture', dateOfBirth: '1994-02-17' })
          .expect(409);
        expect(conflict.body.code).toBe('POSSIBLE_DUPLICATE');
        const afterConflict = await pooledState();
        const list = await api
          .get(`${path}/${target}/possible-duplicates`)
          .set('Cookie', cookie)
          .expect(200);
        expect(list.body.items.map(({ id }: { id: string }) => id)).toEqual([candidate]);
        const afterList = await pooledState();
        expect([afterConflict.pid, afterList.pid]).toEqual([before.pid, before.pid]);
        expect(afterConflict.threshold).toBe('0.3');
        expect(afterList.threshold).toBe('0.3');
      } finally {
        await app.close();
      }
    } finally {
      await pool.end();
    }
  });
});

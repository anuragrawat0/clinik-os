import { randomUUID } from 'node:crypto';
import { canonicalTimeZone } from '@clinik/shared';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/core/db/migrate';
import { withTenantTransaction } from '../../src/core/db/transaction-context';
import {
  createM2aMigrationFixture,
  createM2bFinalMigrationFixture,
  createM2bMigrationFixture,
  organizationA,
  organizationB,
  startDatabaseHarness,
  type DatabaseHarness,
} from './harness';

const migration = '0005_m2b_availability';
const tables = ['availability_exceptions', 'availability_rules'];
const branchA = randomUUID();
const otherA = randomUUID();
const branchB = randomUUID();
const doctorA = randomUUID();
const doctorB = randomUUID();
const userA = randomUUID();
const userB = randomUUID();

describe('M2b schema and privileges', () => {
  let harness: DatabaseHarness;
  let m2a: Awaited<ReturnType<typeof createM2aMigrationFixture>>;
  let m2b: Awaited<ReturnType<typeof createM2bMigrationFixture>>;
  let finalM2b: Awaited<ReturnType<typeof createM2bFinalMigrationFixture>>;
  let baseline: Awaited<ReturnType<typeof catalogue>>;

  async function catalogue() {
    const { migratorPool: db } = harness;
    const chain = await db.query<{ name: string; checksum: string }>(
      'SELECT name, checksum FROM clinik_meta.schema_migrations ORDER BY name',
    );
    const relations =
      await db.query(`SELECT c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity,
      pg_get_userbyid(c.relowner) AS owner, c.relacl::text AS acl
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' ORDER BY c.relname`);
    const grants = await db.query(`SELECT table_name, grantor, grantee, privilege_type, is_grantable
      FROM information_schema.table_privileges WHERE table_schema = 'public' ORDER BY 1, 2, 3, 4, 5`);
    const defaults =
      await db.query(`SELECT pg_get_userbyid(defaclrole), defaclnamespace, defaclobjtype, defaclacl::text
      FROM pg_default_acl ORDER BY 1, 2, 3, 4`);
    const policies = await db.query(
      `SELECT * FROM pg_policies WHERE schemaname = 'public' ORDER BY tablename, policyname`,
    );
    const constraints =
      await db.query(`SELECT c.relname, con.conname, pg_get_constraintdef(con.oid) AS definition
      FROM pg_constraint con JOIN pg_class c ON con.conrelid = c.oid
      JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' ORDER BY 1, 2`);
    const triggers =
      await db.query(`SELECT c.relname, t.tgname, pg_get_triggerdef(t.oid) AS definition
      FROM pg_trigger t JOIN pg_class c ON t.tgrelid = c.oid
      JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND NOT t.tgisinternal ORDER BY 1, 2`);
    return {
      chain: chain.rows,
      relations: relations.rows,
      grants: grants.rows,
      defaults: defaults.rows,
      policies: policies.rows,
      constraints: constraints.rows,
      triggers: triggers.rows,
    };
  }

  beforeAll(async () => {
    m2a = await createM2aMigrationFixture();
    m2b = await createM2bMigrationFixture();
    finalM2b = await createM2bFinalMigrationFixture();
    harness = await startDatabaseHarness(m2a.directory);
    baseline = await catalogue();
    await runMigrations(harness.connectionString('clinic_migrator'), 'up', m2b.directory);
    const { adminPool: db } = harness;
    await db.query(
      `INSERT INTO organizations (id, name, slug) VALUES ($1, 'Fixture A', 'fixture-a'), ($2, 'Fixture B', 'fixture-b')`,
      [organizationA, organizationB],
    );
    await db.query(
      `INSERT INTO branches (id, organization_id, name, code, timezone) VALUES
      ($1, $4, 'Primary', 'PRI', 'UTC'), ($2, $4, 'Other', 'OTH', 'UTC'), ($3, $5, 'Foreign', 'FOR', 'UTC')`,
      [branchA, otherA, branchB, organizationA, organizationB],
    );
    await db.query(
      `INSERT INTO users (id, email, full_name) VALUES ($1, 'a@example.test', 'Synthetic A'), ($2, 'b@example.test', 'Synthetic B')`,
      [userA, userB],
    );
    await db.query(
      `INSERT INTO organization_members (organization_id, user_id) VALUES ($1, $3), ($2, $4)`,
      [organizationA, organizationB, userA, userB],
    );
    await db.query(
      `INSERT INTO doctors (id, organization_id, user_id, display_name) VALUES ($1, $3, $5, 'Synthetic A'), ($2, $4, $6, 'Synthetic B')`,
      [doctorA, doctorB, organizationA, organizationB, userA, userB],
    );
  }, 180_000);

  afterAll(async () => {
    try {
      await harness?.stop();
    } finally {
      await m2a?.dispose();
      await m2b?.dispose();
      await finalM2b?.dispose();
    }
  });

  it('applies 0005, restores the exact 0004 catalogue and grants on down, and reapplies identically', async () => {
    const url = harness.connectionString('clinic_migrator');
    expect(baseline.chain.at(-1)?.name).toBe('0004_m2a_doctors_patients');
    const upgraded = await catalogue();
    expect(upgraded.chain.map(({ name }) => name)).toEqual([
      ...baseline.chain.map(({ name }) => name),
      migration,
    ]);
    await runMigrations(url, 'down', m2b.directory);
    try {
      expect(await catalogue()).toEqual(baseline);
    } finally {
      await runMigrations(url, 'up', m2b.directory);
    }
    expect(await catalogue()).toEqual(upgraded);
  });

  it('canonicalizes legacy organization and branch zones across tenants on 0006 up/down/up', async () => {
    const aliases = [
      'ASIA/CALCUTTA',
      'Europe/Kiev',
      'Asia/Saigon',
      'Asia/Katmandu',
      'Asia/Rangoon',
      'America/Buenos_Aires',
      'Etc/UTC',
      'Etc/GMT',
      'Asia/Kolkata',
      'Europe/London',
    ];
    const { adminPool } = harness;
    await adminPool.query(
      `INSERT INTO organizations (name, slug, default_timezone, status)
       SELECT 'Alias fixture', 'zone-' || n, zone, CASE WHEN n = 1 THEN 'suspended' ELSE 'active' END
       FROM unnest($1::text[]) WITH ORDINALITY AS fixture(zone, n)`,
      [aliases],
    );
    await adminPool.query(
      `INSERT INTO branches (organization_id, name, code, timezone, status)
       SELECT id, 'Alias fixture', 'ZONE', default_timezone, 'inactive'
       FROM organizations WHERE slug LIKE 'zone-%'`,
    );
    const zones = async () =>
      (
        await adminPool.query<{ org_zone: string; branch_zone: string }>(
          `SELECT default_timezone AS org_zone, timezone AS branch_zone
           FROM organizations JOIN branches ON organizations.id = branches.organization_id
          WHERE slug LIKE 'zone-%' ORDER BY length(slug), slug`,
        )
      ).rows;
    const expected = aliases.map((alias) => ({
      org_zone: canonicalTimeZone(alias),
      branch_zone: canonicalTimeZone(alias),
    }));
    const url = harness.connectionString('clinic_migrator');
    const name = '0006_canonical_time_zones';
    expect(await zones()).toEqual(
      aliases.map((alias) => ({ org_zone: alias, branch_zone: alias })),
    );
    await runMigrations(url, 'up', finalM2b.directory);
    expect((await catalogue()).chain.at(-1)?.name).toBe(name);
    expect(await zones()).toEqual(expected);
    await runMigrations(url, 'down', finalM2b.directory);
    expect((await catalogue()).chain.at(-1)?.name).toBe(migration);
    expect(await zones()).toEqual(expected);
    await runMigrations(url, 'up', finalM2b.directory);
    expect((await catalogue()).chain.at(-1)?.name).toBe(name);
    expect(await zones()).toEqual(expected);
  });

  it('forces fail-closed tenant policies, independent of runtime grants and migration ownership', async () => {
    const { adminPool, appPool, workerPool, migratorPool } = harness;
    const { rows } = await adminPool.query(
      `SELECT c.relname, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
      pg_get_userbyid(c.relowner) AS owner, p.polname,
      has_table_privilege('clinic_app', c.oid, 'SELECT') AND has_table_privilege('clinic_app', c.oid, 'INSERT')
        AND has_table_privilege('clinic_app', c.oid, 'UPDATE') AND has_table_privilege('clinic_app', c.oid, 'DELETE') AS app_dml,
      has_table_privilege('clinic_worker', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS worker_access
      FROM pg_class c JOIN pg_policy p ON p.polrelid = c.oid WHERE c.relname = ANY($1) ORDER BY c.relname`,
      [tables],
    );
    expect(rows).toEqual(
      tables.map((relname) => ({
        relname,
        enabled: true,
        forced: true,
        owner: 'clinic_migrator',
        polname: 'tenant_isolation',
        app_dml: true,
        worker_access: false,
      })),
    );
    await adminPool.query(
      `INSERT INTO availability_rules (organization_id, doctor_id, branch_id, iso_weekday, start_minute, end_minute, slot_minutes, effective_from)
      VALUES ($1, $2, $3, 1, 540, 600, 15, '2026-10-01')`,
      [organizationA, doctorA, branchA],
    );
    await adminPool.query(
      `INSERT INTO availability_exceptions (organization_id, doctor_id, kind, starts_at, ends_at, created_by)
      VALUES ($1, $2, 'unavailable', '2026-10-01T09:00Z', '2026-10-01T10:00Z', $3)`,
      [organizationA, doctorA, userA],
    );
    for (const table of tables) {
      expect((await appPool.query(`SELECT * FROM ${table}`)).rows).toEqual([]);
      expect((await migratorPool.query(`SELECT * FROM ${table}`)).rows).toEqual([]);
      await expect(workerPool.query(`SELECT * FROM ${table}`)).rejects.toMatchObject({
        code: '42501',
      });
      const inA = await withTenantTransaction(drizzle(appPool), { orgId: organizationA }, (tx) =>
        tx.execute(sql`SELECT id FROM ${sql.identifier(table)}`),
      );
      expect(inA.rows).toHaveLength(1);
      const inB = await withTenantTransaction(drizzle(appPool), { orgId: organizationB }, (tx) =>
        tx.execute(sql`SELECT id FROM ${sql.identifier(table)}`),
      );
      expect(inB.rows).toEqual([]);
    }
    await expect(
      appPool.query(
        `INSERT INTO availability_exceptions (organization_id, doctor_id, kind, starts_at, ends_at, created_by)
      VALUES ($1, $2, 'unavailable', '2026-10-01T09:00Z', '2026-10-01T10:00Z', $3)`,
        [organizationA, doctorA, userA],
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('rejects foreign doctors and branches on both tables and overlapping rules even across branches', async () => {
    const { appPool } = harness;
    function rule(
      doctorId: string,
      branchId: string,
      start: number,
      end: number,
      date: string,
      isoWeekday = 2,
    ) {
      return withTenantTransaction(drizzle(appPool), { orgId: organizationA }, (tx) =>
        tx.execute(sql`
        INSERT INTO availability_rules (organization_id, doctor_id, branch_id, iso_weekday, start_minute, end_minute, slot_minutes, effective_from, effective_to)
        VALUES (${organizationA}, ${doctorId}, ${branchId}, ${isoWeekday}, ${start}, ${end}, 15, ${date}, ${date})
      `),
      );
    }
    function exception(doctorId: string, branchId: string) {
      return withTenantTransaction(drizzle(appPool), { orgId: organizationA }, (tx) =>
        tx.execute(sql`
        INSERT INTO availability_exceptions (organization_id, doctor_id, branch_id, kind, starts_at, ends_at, created_by)
        VALUES (${organizationA}, ${doctorId}, ${branchId}, 'extra', '2026-10-02T10:00Z', '2026-10-02T11:00Z', ${userA})
      `),
      );
    }
    for (const [doctorId, branchId] of [
      [doctorB, branchA],
      [doctorA, branchB],
    ]) {
      await expect(rule(doctorId, branchId, 540, 600, '2026-10-02')).rejects.toMatchObject({
        cause: { code: '23503' },
      });
      await expect(exception(doctorId, branchId)).rejects.toMatchObject({
        cause: { code: '23503' },
      });
    }
    await rule(doctorA, branchA, 540, 600, '2026-10-02');
    for (const branch of [branchA, otherA]) {
      await expect(rule(doctorA, branch, 570, 630, '2026-10-02')).rejects.toMatchObject({
        cause: { code: '23P01', constraint: 'availability_rules_no_overlap' },
      });
    }
    await rule(doctorA, otherA, 600, 660, '2026-10-02');
    await rule(doctorA, otherA, 540, 600, '2026-10-03');
    await rule(doctorA, otherA, 540, 600, '2026-10-02', 3);
  });
});

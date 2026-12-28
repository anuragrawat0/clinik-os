import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/core/db/migrate';
import { runInTenant } from '../../src/core/jobs/run-in-tenant';
import type { DrizzleDatabase } from '../../src/core/db/database.module';
import { withTenantTransaction } from '../../src/core/db/transaction-context';
import { assertExpectedSqlState } from '../../src/core/db/trigger-test-helper';
import {
  type DatabaseHarness,
  migratorPassword,
  migrationsDirectory,
  organizationA,
  organizationB,
  startDatabaseHarness,
  tenantRows,
} from './harness';

let harness: DatabaseHarness;
let appDatabase: DrizzleDatabase;
let workerDatabase: DrizzleDatabase;

describe('M0 PostgreSQL foundation', () => {
  beforeAll(async () => {
    harness = await startDatabaseHarness();
    appDatabase = drizzle(harness.appPool);
    workerDatabase = drizzle(harness.workerPool);
  }, 120_000);

  afterAll(async () => {
    await harness?.stop();
  });

  it('connects as non-superuser, non-BYPASSRLS runtime roles', async () => {
    const identities = await Promise.all([
      harness.appPool.query(
        'SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
      ),
      harness.workerPool.query(
        'SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
      ),
    ]);
    expect(identities[0].rows[0]).toMatchObject({
      current_user: 'clinic_app',
      rolsuper: false,
      rolbypassrls: false,
    });
    expect(identities[1].rows[0]).toMatchObject({
      current_user: 'clinic_worker',
      rolsuper: false,
      rolbypassrls: false,
    });
    const owner = await harness.adminPool.query(
      `SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'test_tenant_rows'`,
    );
    expect(owner.rows[0]?.tableowner).toBe('clinic_migrator');
  });

  it.each<[string, () => Pool]>([
    ['clinic_app', () => harness.appPool],
    ['clinic_worker', () => harness.workerPool],
  ])('%s sees no tenant rows without transaction context (W1)', async (_role, getPool) => {
    const result = await getPool().query(`SELECT id FROM ${tenantRows}`);
    expect(result.rowCount).toBe(0);
  });

  it('rejects a worker insert without transaction-local tenant context (W1)', async () => {
    try {
      await harness.workerPool.query(
        `INSERT INTO ${tenantRows} (id, organization_id) VALUES (3, $1)`,
        [organizationA],
      );
      throw new Error('Expected RLS to reject an insert without tenant context.');
    } catch (error) {
      assertExpectedSqlState(error, ['42501']);
    }
  });

  it('scopes rows and clears tenant context after commit on a reused connection (W3)', async () => {
    const visibleRows = await withTenantTransaction(
      appDatabase,
      { orgId: organizationA },
      async (tx) => {
        const result = await tx.execute(sql`SELECT id, organization_id FROM test_tenant_rows`);
        return result.rows;
      },
    );
    expect(visibleRows).toHaveLength(1);
    expect(visibleRows[0]?.organization_id).toBe(organizationA);

    const afterCommit = await withTenantTransaction(
      workerDatabase,
      { orgId: organizationA },
      async (tx) => {
        const result = await tx.execute(sql`SELECT public.app_current_org() AS org_id`);
        return result.rows[0]?.org_id;
      },
    );
    expect(afterCommit).toBe(organizationA);

    const nextJobContext = await harness.workerPool.query(
      'SELECT public.app_current_org() AS org_id, current_setting($1, true) AS setting',
      ['app.current_org_id'],
    );
    expect(nextJobContext.rows[0]).toEqual({ org_id: null, setting: '' });
  });

  it('allows runInTenant through clinic_worker and limits it to the supplied organization', async () => {
    const visibleRows = await runInTenant(workerDatabase, organizationB, async (tx) => {
      const result = await tx.execute(sql`SELECT id, organization_id FROM test_tenant_rows`);
      return result.rows;
    });
    expect(visibleRows).toHaveLength(1);
    expect(visibleRows[0]?.organization_id).toBe(organizationB);
  });

  it('attaches the shared updated-at trigger to tables that have the column (T1)', async () => {
    const before = await harness.adminPool.query(
      `SELECT updated_at FROM ${tenantRows} WHERE organization_id = $1`,
      [organizationA],
    );
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 5));
    await withTenantTransaction(appDatabase, { orgId: organizationA }, async (tx) => {
      await tx.execute(
        sql`UPDATE test_tenant_rows SET id = id WHERE organization_id = ${organizationA}`,
      );
    });
    const after = await harness.adminPool.query(
      `SELECT updated_at FROM ${tenantRows} WHERE organization_id = $1`,
      [organizationA],
    );
    expect(after.rows[0]?.updated_at.getTime()).toBeGreaterThan(
      before.rows[0]?.updated_at.getTime(),
    );
  });

  it('applies, rolls back and reapplies migrations on a clean database', async () => {
    const scratchDatabase = 'clinik_migration_roundtrip';
    await harness.adminPool.query(`CREATE DATABASE ${scratchDatabase} OWNER clinic_migrator`);
    const host = harness.container.getHost();
    const port = harness.container.getMappedPort(5432);
    const scratchUrl = `postgresql://clinic_migrator:${migratorPassword}@${host}:${port}/${scratchDatabase}`;
    let pool: Pool | undefined;
    let testError: unknown;
    let testFailed = false;
    const cleanupErrors: unknown[] = [];

    try {
      await runMigrations(scratchUrl, 'up', migrationsDirectory);
      await runMigrations(scratchUrl, 'down', migrationsDirectory);
      await runMigrations(scratchUrl, 'up', migrationsDirectory);

      pool = new Pool({ connectionString: scratchUrl, max: 1 });
      const helpers = await pool.query<{ count: number }>(
        `SELECT count(*)::int AS count
             FROM pg_proc
            WHERE proname IN ('attach_tenant_rls', 'attach_set_updated_at')`,
      );
      expect(helpers.rows[0]?.count).toBe(2);
    } catch (error) {
      testFailed = true;
      testError = error;
    } finally {
      if (pool) {
        try {
          await pool.end();
        } catch (error) {
          cleanupErrors.push(error);
        }
      }

      let remainingConnections: Array<{
        pid: number;
        usename: string;
        application_name: string;
        state: string | null;
      }> = [];
      let connectionCheckSucceeded = false;
      const maxConnectionChecks = 40;
      for (let attempt = 0; attempt < maxConnectionChecks; attempt++) {
        try {
          const result = await harness.adminPool.query<{
            pid: number;
            usename: string;
            application_name: string;
            state: string | null;
          }>(
            `SELECT pid, usename, application_name, state
               FROM pg_stat_activity
              WHERE datname = $1 AND pid <> pg_backend_pid()`,
            [scratchDatabase],
          );
          connectionCheckSucceeded = true;
          remainingConnections = result.rows;
        } catch (error) {
          cleanupErrors.push(error);
          break;
        }

        if (remainingConnections.length === 0) break;
        if (attempt < maxConnectionChecks - 1) {
          await new Promise((resolveDelay) => setTimeout(resolveDelay, 25));
        }
      }

      if (connectionCheckSucceeded) {
        if (remainingConnections.length > 0) {
          const connections = remainingConnections
            .map(
              ({ pid, usename, application_name, state }) =>
                `${pid}:${usename}/${application_name}/${state ?? 'unknown'}`,
            )
            .join(', ');
          cleanupErrors.push(
            new Error(
              `Scratch database still has ${remainingConnections.length} open connection(s) after polling: ${connections}`,
            ),
          );
        } else {
          try {
            await harness.adminPool.query(`DROP DATABASE IF EXISTS ${scratchDatabase}`);
          } catch (error) {
            cleanupErrors.push(error);
          }
        }
      }
    }

    if (cleanupErrors.length > 0) {
      throw new AggregateError(
        testFailed ? [testError, ...cleanupErrors] : cleanupErrors,
        'Scratch database cleanup failed.',
      );
    }
    if (testFailed) throw testError;
  });
});

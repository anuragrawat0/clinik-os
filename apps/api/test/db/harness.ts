import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { copyFile, mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { runMigrations } from '../../src/core/db/migrate';

export const databaseName = 'clinik_test';
export const migratorPassword = 'test_migrator_password';
export const appPassword = 'test_app_password';
export const workerPassword = 'test_worker_password';
export const organizationA = '10000000-0000-0000-0000-000000000001';
export const organizationB = '10000000-0000-0000-0000-000000000002';
export const tenantRows = 'public.test_tenant_rows';
export const bootstrapScriptPath = resolve(process.cwd(), '../../database/bootstrap/001-roles.sh');
export const migrationsDirectory = resolve(process.cwd(), 'migrations');

const m1Migrations = ['0001_foundations', '0002_m1a_identity_tenancy', '0003_v12_alignment'];
const m2aMigrations = [...m1Migrations, '0004_m2a_doctors_patients'];
const m2bMigrations = [...m2aMigrations, '0005_m2b_availability'];
const m2bFinalMigrations = [...m2bMigrations, '0006_canonical_time_zones'];
const m2cMigrations = [...m2bFinalMigrations, '0007_m2c_appointments'];
const m2dMigrations = [...m2cMigrations, '0008_m2d_notification_worker'];
const m3aMigrations = [...m2dMigrations, '0009_m3a_emr'];

export function createM1MigrationFixture() {
  return createMigrationFixture(m1Migrations);
}

export function createM2aMigrationFixture() {
  return createMigrationFixture(m2aMigrations);
}

export function createM2bMigrationFixture() {
  return createMigrationFixture(m2bMigrations);
}

export function createM2bFinalMigrationFixture() {
  return createMigrationFixture(m2bFinalMigrations);
}

export function createM2cMigrationFixture() {
  return createMigrationFixture(m2cMigrations);
}

export function createM2dMigrationFixture() {
  return createMigrationFixture(m2dMigrations);
}

export function createM3aMigrationFixture() {
  return createMigrationFixture(m3aMigrations);
}

export function createM3bMigrationFixture() {
  return createMigrationFixture([...m3aMigrations, '0010_m3b_labs_files']);
}

export function createM4MigrationFixture() {
  return createMigrationFixture([...m3aMigrations, '0010_m3b_labs_files', '0011_m4_telehealth']);
}

export function createM4ProvisioningMigrationFixture() {
  return createMigrationFixture([
    ...m3aMigrations,
    '0010_m3b_labs_files',
    '0011_m4_telehealth',
    '0012_m4_room_provisioning',
  ]);
}

async function createMigrationFixture(migrations: readonly string[]) {
  const directory = await mkdtemp(resolve(tmpdir(), 'clinik-migrations-'));
  const copied: string[] = [];
  const dispose = async () => {
    for (const path of copied) await unlink(path);
    await rmdir(directory);
  };
  try {
    for (const name of migrations) {
      for (const direction of ['up', 'down']) {
        const filename = `${name}.${direction}.sql`;
        const target = resolve(directory, filename);
        await copyFile(resolve(migrationsDirectory, filename), target);
        copied.push(target);
      }
    }
  } catch (error) {
    await dispose();
    throw error;
  }
  return { directory, dispose };
}

export interface DatabaseHarness {
  container: StartedPostgreSqlContainer;
  adminPool: Pool;
  migratorPool: Pool;
  appPool: Pool;
  workerPool: Pool;
  connectionString(role: 'clinic_migrator' | 'clinic_app' | 'clinic_worker'): string;
  resetTenantRows(): Promise<void>;
  stop(): Promise<void>;
}

async function stopDatabaseResources(
  container: StartedPostgreSqlContainer,
  pools: readonly Pool[],
): Promise<void> {
  const errors: unknown[] = [];
  const poolResults = await Promise.allSettled(pools.map((pool) => pool.end()));
  for (const result of poolResults) {
    if (result.status === 'rejected') errors.push(result.reason);
  }

  try {
    await container.stop();
  } catch (error) {
    errors.push(error);
  }

  if (errors.length > 0) {
    throw new AggregateError(errors, 'Failed to cleanly stop the PostgreSQL test harness.');
  }
}

function rolePassword(role: 'clinic_migrator' | 'clinic_app' | 'clinic_worker'): string {
  if (role === 'clinic_migrator') return migratorPassword;
  if (role === 'clinic_app') return appPassword;
  return workerPassword;
}

export async function startDatabaseHarness(
  directory = migrationsDirectory,
): Promise<DatabaseHarness> {
  const container = await new PostgreSqlContainer('postgres:16-alpine')
    .withDatabase(databaseName)
    .withUsername('postgres')
    .withPassword('postgres')
    .withEnvironment({
      DB_NAME: databaseName,
      CLINIC_MIGRATOR_PASSWORD: migratorPassword,
      CLINIC_APP_PASSWORD: appPassword,
      CLINIC_WORKER_PASSWORD: workerPassword,
    })
    .withCopyFilesToContainer([
      { source: bootstrapScriptPath, target: '/tmp/001-roles.sh', mode: 0o755 },
    ])
    .start();

  const bootstrap = await container.exec(['bash', '/tmp/001-roles.sh'], {
    env: {
      POSTGRES_USER: 'postgres',
      DB_NAME: databaseName,
      CLINIC_MIGRATOR_PASSWORD: migratorPassword,
      CLINIC_APP_PASSWORD: appPassword,
      CLINIC_WORKER_PASSWORD: workerPassword,
    },
  });
  if (bootstrap.exitCode !== 0) {
    await container.stop();
    throw new Error(`Role bootstrap failed (${bootstrap.exitCode}): ${bootstrap.output}`);
  }

  const host = container.getHost();
  const port = container.getMappedPort(5432);
  const connectionString = (role: 'clinic_migrator' | 'clinic_app' | 'clinic_worker'): string =>
    `postgresql://${role}:${rolePassword(role)}@${host}:${port}/${databaseName}`;

  const adminPool = new Pool({ connectionString: container.getConnectionUri(), max: 2 });
  const migratorPool = new Pool({
    connectionString: connectionString('clinic_migrator'),
    max: 2,
    application_name: 'clinik-test-migrator',
  });
  const pools: Pool[] = [adminPool, migratorPool];

  try {
    await runMigrations(connectionString('clinic_migrator'), 'up', directory);

    await migratorPool.query(`
      CREATE TABLE ${tenantRows} (
        id integer PRIMARY KEY,
        organization_id uuid NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      SELECT public.attach_tenant_rls('${tenantRows}'::regclass);
      SELECT public.attach_set_updated_at('${tenantRows}'::regclass);
      GRANT SELECT, INSERT, UPDATE ON ${tenantRows} TO clinic_worker;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ${tenantRows} TO clinic_app;
    `);

    const appPool = new Pool({
      connectionString: connectionString('clinic_app'),
      max: 2,
      application_name: 'clinik-test-app',
    });
    pools.push(appPool);
    const workerPool = new Pool({
      connectionString: connectionString('clinic_worker'),
      max: 2,
      application_name: 'clinik-test-worker',
    });
    pools.push(workerPool);

    async function resetTenantRows(): Promise<void> {
      await adminPool.query(`TRUNCATE ${tenantRows}`);
      await adminPool.query(
        `INSERT INTO ${tenantRows} (id, organization_id) VALUES (1, $1), (2, $2)`,
        [organizationA, organizationB],
      );
    }

    async function stop(): Promise<void> {
      await stopDatabaseResources(container, pools);
    }

    await resetTenantRows();

    return {
      container,
      adminPool,
      migratorPool,
      appPool,
      workerPool,
      connectionString,
      resetTenantRows,
      stop,
    };
  } catch (error) {
    try {
      await stopDatabaseResources(container, pools);
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        'Database harness setup failed and cleanup also reported errors.',
      );
    }
    throw error;
  }
}

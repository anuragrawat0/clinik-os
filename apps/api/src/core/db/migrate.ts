import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DatabaseError, Pool, type PoolClient } from 'pg';
import { connectWithRetry } from './connect-with-retry';
import { logger } from '../logging/logger';
import { errorClass, errorCode, systemErrorCode } from '../logging/startup-failure';

const migrationSchema = 'clinik_meta';
const advisoryLockKey = 1_947_120_026;

type Direction = 'up' | 'down';
type ConfigField = 'MIGRATOR_DATABASE_URL' | 'direction';
type MigrationStep =
  'config' | 'connect' | 'identity' | 'lock' | 'read' | 'history' | 'verify' | 'apply' | 'rollback';

class MigrationFailure extends Error {
  constructor(
    readonly step: MigrationStep,
    readonly migration: string | null,
    readonly reason?: 'checksum_mismatch' | 'migration_missing' | 'invalid_role',
    readonly configFields: readonly ConfigField[] = [],
    cause?: unknown,
  ) {
    super('Database migration failed', { cause });
  }
}

async function atStep<T>(
  step: MigrationStep,
  migration: string | null,
  operation: () => Promise<T>,
) {
  try {
    return await operation();
  } catch (cause) {
    throw new MigrationFailure(step, migration, undefined, [], cause);
  }
}

interface MigrationFiles {
  name: string;
  up: string;
  down: string;
  checksum: string;
}

function migrationChecksum(up: string, down: string): string {
  return createHash('sha256').update(up).update('\0').update(down).digest('hex');
}

async function readMigrations(directory: string): Promise<MigrationFiles[]> {
  const filenames = await atStep('read', null, () => readdir(directory));
  const upFiles = filenames
    .filter((filename) => /^\d+_[a-z0-9_-]+\.up\.sql$/.test(filename))
    .sort((left, right) => left.localeCompare(right));

  return Promise.all(
    upFiles.map(async (upFilename) => {
      const name = upFilename.replace(/\.up\.sql$/, '');
      const downFilename = `${name}.down.sql`;
      const up = await atStep('read', upFilename, () =>
        readFile(resolve(directory, upFilename), 'utf8'),
      );
      const down = await atStep('read', downFilename, () =>
        readFile(resolve(directory, downFilename), 'utf8'),
      );
      return { name, up, down, checksum: migrationChecksum(up, down) };
    }),
  );
}

async function ensureMigrationTable(client: PoolClient): Promise<void> {
  await client.query(
    `CREATE SCHEMA IF NOT EXISTS ${migrationSchema} AUTHORIZATION clinic_migrator`,
  );
  await client.query(`
    CREATE TABLE IF NOT EXISTS ${migrationSchema}.schema_migrations (
      name text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
}

async function runUp(client: PoolClient, migrations: MigrationFiles[]): Promise<void> {
  const applied = await atStep('history', null, async () => {
    await ensureMigrationTable(client);
    return client.query<{ name: string; checksum: string }>(
      `SELECT name, checksum FROM ${migrationSchema}.schema_migrations ORDER BY name`,
    );
  });
  const appliedByName = new Map(applied.rows.map((row) => [row.name, row.checksum]));

  for (const migration of migrations) {
    const existingChecksum = appliedByName.get(migration.name);
    if (existingChecksum) {
      if (existingChecksum !== migration.checksum) {
        throw new MigrationFailure('verify', `${migration.name}.up.sql`, 'checksum_mismatch');
      }
      continue;
    }

    await atStep('apply', `${migration.name}.up.sql`, () =>
      inTransaction(client, async () => {
        await client.query(migration.up);
        await client.query(
          `INSERT INTO ${migrationSchema}.schema_migrations (name, checksum) VALUES ($1, $2)`,
          [migration.name, migration.checksum],
        );
      }),
    );
    logger.info({ migration: migration.name }, 'Database migration applied');
  }
}

async function runDown(client: PoolClient, migrations: MigrationFiles[]): Promise<void> {
  const latest = await atStep('history', null, async () => {
    await ensureMigrationTable(client);
    return client.query<{ name: string; checksum: string }>(
      `SELECT name, checksum FROM ${migrationSchema}.schema_migrations ORDER BY name DESC LIMIT 1`,
    );
  });
  const appliedMigration = latest.rows[0];
  if (!appliedMigration) {
    logger.info('No migration to roll back');
    return;
  }

  const migration = migrations.find((item) => item.name === appliedMigration.name);
  if (!migration) throw new MigrationFailure('verify', null, 'migration_missing');
  const migrationFile = `${migration.name}.down.sql`;
  if (migration.checksum !== appliedMigration.checksum)
    throw new MigrationFailure('verify', migrationFile, 'checksum_mismatch');

  await atStep('rollback', migrationFile, () =>
    inTransaction(client, async () => {
      await client.query(migration.down);
      await client.query(`DELETE FROM ${migrationSchema}.schema_migrations WHERE name = $1`, [
        migration.name,
      ]);
    }),
  );
  logger.info({ migration: migration.name }, 'Database migration rolled back');
}

async function inTransaction(client: PoolClient, operation: () => Promise<void>) {
  await client.query('BEGIN');
  try {
    await operation();
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

export async function runMigrations(
  connectionString: string,
  direction: Direction = 'up',
  migrationsDirectory = resolve(process.cwd(), 'migrations'),
): Promise<void> {
  const pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 3_000,
    application_name: 'clinik-migrator',
  });
  let client: PoolClient | undefined;
  try {
    const connection = await atStep('connect', null, () =>
      connectWithRetry(() => pool.connect(), {
        onRetry: (attempt, code) =>
          logger.warn(
            { attempt, maxAttempts: 12, databaseErrorCode: code },
            'PostgreSQL is not ready; retrying migration connection',
          ),
      }),
    );
    client = connection;
    const identity = await atStep('identity', null, () =>
      connection.query<{ current_user: string; rolsuper: boolean }>(
        `SELECT current_user, roles.rolsuper
         FROM pg_roles AS roles
        WHERE roles.rolname = current_user`,
      ),
    );
    if (identity.rows[0]?.current_user !== 'clinic_migrator' || identity.rows[0].rolsuper) {
      throw new MigrationFailure('identity', null, 'invalid_role');
    }

    await atStep('lock', null, () =>
      connection.query('SELECT pg_advisory_lock($1)', [advisoryLockKey]),
    );
    const migrations = await readMigrations(migrationsDirectory);
    if (direction === 'up') {
      await runUp(client, migrations);
    } else {
      await runDown(client, migrations);
    }
  } finally {
    if (client) {
      await client.query('SELECT pg_advisory_unlock($1)', [advisoryLockKey]).catch(() => undefined);
      client.release();
    }
    await pool.end();
  }
}

function isDatabaseUrl(value: string | undefined): value is string {
  if (!value || !/^postgres(?:ql)?:\/\//i.test(value.trim()) || !URL.canParse(value)) return false;
  try {
    decodeURI(value);
    return true;
  } catch {
    return false;
  }
}

export async function runMigrationCommand(
  connectionString: string | undefined,
  direction: string,
  migrationsDirectory?: string,
): Promise<number> {
  try {
    const validUrl = isDatabaseUrl(connectionString);
    const validDirection = direction === 'up' || direction === 'down';
    if (!validUrl || !validDirection) {
      const configFields: ConfigField[] = [];
      if (!validUrl) configFields.push('MIGRATOR_DATABASE_URL');
      if (!validDirection) configFields.push('direction');
      throw new MigrationFailure('config', null, undefined, configFields);
    }
    await runMigrations(connectionString, direction, migrationsDirectory);
    return 0;
  } catch (error) {
    const failure = error instanceof MigrationFailure ? error : undefined;
    const cause = failure?.cause ?? error;
    logger.fatal(
      {
        step: failure?.step ?? 'cleanup',
        migration: failure?.migration ?? null,
        errorClass: errorClass(cause),
        code: cause instanceof DatabaseError ? (errorCode(cause) ?? null) : null,
        systemCode: systemErrorCode(cause) ?? null,
        configFields: failure?.configFields ?? [],
        ...(failure?.reason ? { reason: failure.reason } : {}),
      },
      'Database migration failed',
    );
    return 1;
  }
}

if (process.argv[1]?.endsWith('migrate.js')) {
  void runMigrationCommand(process.env.MIGRATOR_DATABASE_URL, process.argv[2] ?? 'up').then(
    (code) => {
      process.exitCode = code;
    },
  );
}

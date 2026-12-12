import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { runMigrationCommand } from '../../src/core/db/migrate';
import { logger } from '../../src/core/logging/logger';
import {
  createM2cMigrationFixture,
  createM2dMigrationFixture,
  startDatabaseHarness,
  type DatabaseHarness,
} from './harness';

const seventh = '0007_m2c_appointments';
const eighth = '0008_m2d_notification_worker';
const crlfChecksum = '8696bd849a563f10ad0a511f903996b42e04d9139c863952a307340219c18480';
const lfChecksum = 'c4e74d7f55ed7e11dfb527a63b51f900692d9333808d0f1a753471c4fd1622dc';
let harness: DatabaseHarness;
let m2d: Awaited<ReturnType<typeof createM2dMigrationFixture>>;

beforeAll(async () => {
  const fixture = await createM2cMigrationFixture();
  try {
    for (const direction of ['up', 'down']) {
      const file = join(fixture.directory, `${seventh}.${direction}.sql`);
      await writeFile(file, (await readFile(file, 'utf8')).replace(/\r?\n/g, '\r\n'));
    }
    harness = await startDatabaseHarness(fixture.directory);
    m2d = await createM2dMigrationFixture();
  } finally {
    await fixture.dispose();
  }
}, 180_000);

afterAll(async () => {
  await harness?.stop();
  await m2d?.dispose();
});

it('identifies the CRLF checksum mismatch before applying the pending migration', async () => {
  const databaseUrl = harness.connectionString('clinic_migrator');
  const { migratorPool } = harness;
  const readHistory = () =>
    migratorPool.query('SELECT name, checksum FROM clinik_meta.schema_migrations ORDER BY name');
  const before = await readHistory();
  expect(before.rows).toHaveLength(7);
  expect(before.rows.at(-1)).toEqual({ name: seventh, checksum: crlfChecksum });
  const fatal = vi.spyOn(logger, 'fatal').mockImplementation(() => undefined);
  try {
    expect(await runMigrationCommand(databaseUrl, 'up', m2d.directory)).toBe(1);
    expect(fatal.mock.calls).toEqual([
      [
        {
          step: 'verify',
          migration: `${seventh}.up.sql`,
          reason: 'checksum_mismatch',
          errorClass: 'Error',
          code: null,
          systemCode: null,
          configFields: [],
        },
        'Database migration failed',
      ],
    ]);
    expect((await readHistory()).rows).toEqual(before.rows);
  } finally {
    fatal.mockRestore();
  }
  const normalized = await migratorPool.query(
    'UPDATE clinik_meta.schema_migrations SET checksum = $1 WHERE name = $2 AND checksum = $3',
    [lfChecksum, seventh, crlfChecksum],
  );
  expect(normalized.rowCount).toBe(1);
  expect(await runMigrationCommand(databaseUrl, 'up', m2d.directory)).toBe(0);
  expect((await readHistory()).rows.at(-1)?.name).toBe(eighth);
  expect(await runMigrationCommand(databaseUrl, 'down', m2d.directory)).toBe(0);
  expect((await readHistory()).rows.at(-1)).toEqual({ name: seventh, checksum: lfChecksum });
  expect(await runMigrationCommand(databaseUrl, 'up', m2d.directory)).toBe(0);
  expect((await readHistory()).rows.at(-1)?.name).toBe(eighth);
});

it('logs the failing SQL filename and SQLSTATE without the PostgreSQL message or detail', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'clinik-migration-failure-'));
  const up = '0009_diagnostic_fixture.up.sql';
  const down = '0009_diagnostic_fixture.down.sql';
  const fatal = vi.spyOn(logger, 'fatal').mockImplementation(() => undefined);
  try {
    await writeFile(
      join(directory, up),
      `DO $$ BEGIN
      RAISE EXCEPTION 'synthetic private message' USING ERRCODE = '23514', DETAIL = 'synthetic private detail';
      END $$;`,
    );
    await writeFile(join(directory, down), 'SELECT 1;');
    expect(
      await runMigrationCommand(harness.connectionString('clinic_migrator'), 'up', directory),
    ).toBe(1);
    expect(fatal.mock.calls).toEqual([
      [
        {
          step: 'apply',
          migration: up,
          errorClass: 'DatabaseError',
          code: '23514',
          systemCode: null,
          configFields: [],
        },
        'Database migration failed',
      ],
    ]);
  } finally {
    fatal.mockRestore();
    for (const filename of [up, down]) await unlink(join(directory, filename));
    await rmdir(directory);
  }
});

it('logs the authentication SQLSTATE without the connection string', async () => {
  const url = new URL(harness.connectionString('clinic_migrator'));
  url.password = 'synthetic-wrong-password';
  const fatal = vi.spyOn(logger, 'fatal').mockImplementation(() => undefined);
  try {
    expect(await runMigrationCommand(url.href, 'up')).toBe(1);
    expect(fatal.mock.calls).toEqual([
      [
        {
          step: 'connect',
          migration: null,
          errorClass: 'DatabaseError',
          code: '28P01',
          systemCode: null,
          configFields: [],
        },
        'Database migration failed',
      ],
    ]);
  } finally {
    fatal.mockRestore();
  }
});

import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { runMigrationCommand } from '../../src/core/db/migrate';
import { logger } from '../../src/core/logging/logger';
import {
  createM2cMigrationFixture,
  createM2dMigrationFixture,
  organizationA,
  startDatabaseHarness,
} from './harness';
import type { DatabaseHarness } from './harness';

// M2 audit probe: replay the owner's upgrade path. The database reached 0007 first, then
// pg-boss 12.38.2 created its schema as clinic_worker and notifications were written,
// and only afterwards is 0008 applied.
const seventh = '0007_m2c_appointments';
const eighth = '0008_m2d_notification_worker';
let harness: DatabaseHarness;
let m2d: Awaited<ReturnType<typeof createM2dMigrationFixture>>;

beforeAll(async () => {
  const fixture = await createM2cMigrationFixture();
  try {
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

it('applies 0008 to a 0007 database that already holds a pg-boss schema and notifications', async () => {
  const { adminPool, migratorPool } = harness;
  const history = () =>
    migratorPool.query<{ name: string }>(
      'SELECT name FROM clinik_meta.schema_migrations ORDER BY name',
    );
  expect((await history()).rows.at(-1)?.name).toBe(seventh);

  const boss = new PgBoss({
    connectionString: harness.connectionString('clinic_worker'),
    schema: 'pgboss',
    createSchema: false,
    instanceName: 'clinik-audit-upgrade',
    max: 2,
    supervise: false,
    schedule: false,
  });
  boss.on('error', () => undefined);
  await boss.start();
  try {
    await boss.createQueue('appointment-notifications');
    await boss.send('appointment-notifications', { probe: true });
  } finally {
    await boss.stop({ graceful: false, close: true });
  }
  const pgbossTables = await adminPool.query<{ count: string }>(
    "SELECT count(*) FROM pg_tables WHERE schemaname = 'pgboss'",
  );
  expect(Number(pgbossTables.rows[0].count)).toBeGreaterThan(0);

  await adminPool.query(
    "INSERT INTO organizations (id, name, slug) VALUES ($1, 'Upgrade Clinic', 'upgrade-clinic')",
    [organizationA],
  );
  await adminPool.query(
    `INSERT INTO notifications (organization_id, recipient_email, template, dedupe_key, scheduled_for)
     SELECT $1, 'probe-' || n || '@example.test', 'appointment.reminder_24h',
       'audit-upgrade-' || n, now() - interval '1 minute'
     FROM generate_series(1, 3) n`,
    [organizationA],
  );

  const fatal = vi.spyOn(logger, 'fatal').mockImplementation(() => undefined);
  try {
    const exitCode = await runMigrationCommand(
      harness.connectionString('clinic_migrator'),
      'up',
      m2d.directory,
    );
    expect(fatal.mock.calls).toEqual([]);
    expect(exitCode).toBe(0);
  } finally {
    fatal.mockRestore();
  }
  expect((await history()).rows.at(-1)?.name).toBe(eighth);

  const due = await harness.workerPool.query<{ count: string }>(
    "SELECT count(*) FROM notifications WHERE dedupe_key LIKE 'audit-upgrade-%'",
  );
  expect(Number(due.rows[0].count)).toBe(3);

  expect(
    await runMigrationCommand(harness.connectionString('clinic_migrator'), 'down', m2d.directory),
  ).toBe(0);
  expect((await history()).rows.at(-1)?.name).toBe(seventh);
  expect(
    await runMigrationCommand(harness.connectionString('clinic_migrator'), 'up', m2d.directory),
  ).toBe(0);
  expect((await history()).rows.at(-1)?.name).toBe(eighth);
}, 120_000);

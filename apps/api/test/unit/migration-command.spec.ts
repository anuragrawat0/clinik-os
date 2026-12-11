import { afterEach, expect, it, vi } from 'vitest';
import { connectWithRetry } from '../../src/core/db/connect-with-retry';
import { runMigrationCommand } from '../../src/core/db/migrate';
import { logger } from '../../src/core/logging/logger';

vi.mock('../../src/core/db/connect-with-retry');

afterEach(() => vi.restoreAllMocks());

it.each([
  [undefined, 'up', ['MIGRATOR_DATABASE_URL']],
  [
    'http://synthetic-value@localhost/example',
    'invalid-value',
    ['MIGRATOR_DATABASE_URL', 'direction'],
  ],
  ['postgresql://user:invalid%ZZ@localhost/example', 'up', ['MIGRATOR_DATABASE_URL']],
])('logs only invalid configuration field names', async (url, direction, configFields) => {
  const fatal = vi.spyOn(logger, 'fatal').mockImplementation(() => undefined);
  expect(await runMigrationCommand(url, direction)).toBe(1);
  expect(fatal.mock.calls).toEqual([
    [
      {
        step: 'config',
        migration: null,
        errorClass: 'Error',
        code: null,
        systemCode: null,
        configFields,
      },
      'Database migration failed',
    ],
  ]);
});

it('logs the allowlisted connection code without copying the error', async () => {
  vi.mocked(connectWithRetry).mockRejectedValueOnce(
    Object.assign(new Error('synthetic private connection message'), {
      code: 'ECONNREFUSED',
      detail: 'synthetic private connection detail',
    }),
  );
  const fatal = vi.spyOn(logger, 'fatal').mockImplementation(() => undefined);
  expect(await runMigrationCommand('postgresql://clinic_migrator@127.0.0.1:1/example', 'up')).toBe(
    1,
  );
  expect(fatal.mock.calls).toEqual([
    [
      {
        step: 'connect',
        migration: null,
        errorClass: 'Error',
        code: null,
        systemCode: 'ECONNREFUSED',
        configFields: [],
      },
      'Database migration failed',
    ],
  ]);
});

import { describe, expect, it } from 'vitest';
import { runEntry } from '../helpers/run-entry';

const secret = 'synthetic-private-value';
const database = `postgresql://clinic_app:${secret}@127.0.0.1:1/synthetic`;
const storageFields = [
  'STORAGE_INTERNAL_ORIGIN',
  'STORAGE_BUCKET',
  'STORAGE_ACCESS_KEY',
  'STORAGE_SECRET_KEY',
];

describe('API and worker configuration failures', () => {
  it.each([
    ['src/main.ts', {}, 'config.load', ['DATABASE_URL']],
    [
      'src/main.ts',
      { DATABASE_URL: secret, API_PORT: secret, APP_BASE_URL: secret, LOG_LEVEL: secret },
      'config.load',
      ['LOG_LEVEL', 'API_PORT', 'DATABASE_URL', 'APP_BASE_URL'],
    ],
    ['src/main.ts', { DATABASE_URL: database }, 'storage.config', storageFields],
    [
      'src/worker.ts',
      { WORKER_DATABASE_URL: database, LOG_LEVEL: secret, MAIL_FROM: secret },
      'config.load',
      ['LOG_LEVEL', 'MAIL_FROM'],
    ],
  ] as const)(
    '%s names every rejected variable and no value (%#)',
    async (entry, environment, step, fields) => {
      const { exitCode, output, fatal } = await runEntry(entry, environment);
      expect(exitCode, output).toBe(1);
      expect(fatal, output).toHaveLength(1);
      expect(fatal[0]).toMatchObject({ step, systemCode: null });
      expect(fatal[0]).toHaveProperty('errorClass');
      expect(fatal[0]).toHaveProperty('code');
      expect([...(fatal[0].configFields as string[])].sort()).toEqual([...fields].sort());
      expect(output).not.toContain(secret);
    },
    60_000,
  );
});

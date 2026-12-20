import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  loadApiConfig,
  loadWorkerConfig,
  stripeConfigFields,
  stripeIsReal,
} from '../../src/core/config/config';
import { configuredStorage } from '../../src/modules/files/storage';

const root = resolve(process.cwd(), '../..');
type Service = { environment: Record<string, string>; build?: { args?: Record<string, string> } };

/** Compose's own view of a fresh clone: `.env.example` only, with no variable from this terminal. */
function freshCloneServices() {
  const names = readFileSync(resolve(root, 'docker-compose.yml'), 'utf8').matchAll(/\$\{(\w+)/g);
  const env = { ...process.env };
  for (const [, name] of names) delete env[name];
  const output = execFileSync(
    'docker',
    ['compose', '--env-file', '.env.example', 'config', '--format', 'json'],
    { cwd: root, env, encoding: 'utf8' },
  );
  return (JSON.parse(output) as { services: Record<string, Service> }).services;
}

describe('Compose from a fresh clone without provider keys', () => {
  it('passes empty provider settings, and the API and worker start on the fakes', () => {
    const { api, worker, web } = freshCloneServices();
    for (const field of ['DAILY_MODE', 'DAILY_API_KEY', 'DAILY_DOMAIN', ...stripeConfigFields])
      expect(api.environment[field], field).toBe('');
    const config = loadApiConfig(api.environment);
    expect(config.NODE_ENV).toBe('development');
    expect(config.DAILY_API_KEY).toBeUndefined();
    expect(config.DAILY_DOMAIN).toBeUndefined();
    expect(stripeIsReal(config)).toBe(false);
    for (const field of stripeConfigFields) expect(config[field], field).toBeUndefined();
    const storage = configuredStorage(api.environment);
    expect(storage).not.toBeNull();
    storage?.onModuleDestroy();
    expect(() => loadWorkerConfig(worker.environment)).not.toThrow();
    for (const values of [web.environment, web.build?.args ?? {}])
      expect(values).toMatchObject({ DAILY_MODE: '', DAILY_DOMAIN: '' });
  }, 30_000);

  it('still requires complete keys in real mode and refuses the fakes in production', () => {
    const blank = Object.fromEntries(
      ['DAILY_API_KEY', 'DAILY_DOMAIN', ...stripeConfigFields].map((field) => [field, '']),
    );
    const base = { ...blank, DATABASE_URL: 'postgresql://clinic_app:local@127.0.0.1/synthetic' };
    const rejected = (env: Record<string, string>) => {
      try {
        loadApiConfig({ ...base, ...env });
        return [];
      } catch (error) {
        return (error as { issues: { path: string[] }[] }).issues.map(({ path }) => path[0]);
      }
    };
    const keys = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'DAILY_API_KEY', 'DAILY_DOMAIN'];
    expect(rejected({ DAILY_MODE: 'real', STRIPE_MODE: 'real' })).toEqual(keys);
    expect(rejected({ NODE_ENV: 'production', DAILY_MODE: '' })).toEqual(keys);
    expect(rejected({ STRIPE_SECRET_KEY: 'sk_test_synthetic' })).toEqual(['STRIPE_WEBHOOK_SECRET']);
    expect(rejected({ DAILY_API_KEY: 'synthetic' })).toEqual(['DAILY_DOMAIN']);
    expect(rejected({ NODE_ENV: 'production', DAILY_MODE: 'fake', STRIPE_MODE: 'fake' })).toEqual([
      'STRIPE_MODE',
      'DAILY_MODE',
    ]);
  });
});

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Host development environment', () => {
  it.each([
    ['./package.json', 'start:dev'],
    ['./package.json', 'worker:dev'],
    ['../web/package.json', 'dev'],
  ])('%s %s loads the base env and the host override in order', (manifest, name) => {
    const { scripts } = JSON.parse(readFileSync(manifest, 'utf8')) as {
      scripts: Record<string, string>;
    };
    const flags = scripts[name].match(/--env-file(?:-if-exists)?=\S+/g) ?? [];
    const root = mkdtempSync(join(tmpdir(), 'clinik-dev-env-'));
    try {
      const cwd = join(root, 'apps', 'app');
      mkdirSync(cwd, { recursive: true });
      writeFileSync(join(root, '.env'), 'SMTP_HOST=mailpit\nCLINIK_ENV_TEST=base\n');
      const env = { ...process.env };
      delete env.SMTP_HOST;
      delete env.CLINIK_ENV_TEST;
      const probe = () => {
        const child = spawnSync(
          process.execPath,
          [...flags, '-p', 'JSON.stringify([process.env.SMTP_HOST, process.env.CLINIK_ENV_TEST])'],
          { cwd, env, encoding: 'utf8' },
        );
        expect(child.status, child.stderr).toBe(0);
        return JSON.parse(child.stdout) as string[];
      };
      expect(probe()).toEqual(['mailpit', 'base']);
      writeFileSync(join(root, '.env.host'), 'SMTP_HOST=127.0.0.1\n');
      expect(probe()).toEqual(['127.0.0.1', 'base']);
    } finally {
      rmSync(root, { recursive: true });
    }
  });
});

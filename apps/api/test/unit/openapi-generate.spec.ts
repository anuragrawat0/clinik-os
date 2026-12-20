import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runEntry } from '../helpers/run-entry';

const committed = readFileSync('openapi/openapi.json');
const entry = 'src/core/openapi/generate.ts';
let directories: string[] = [];

/** The generator writes below its working directory, so the tracked snapshot is never touched. */
function workingDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'clinik-openapi-'));
  directories.push(directory);
  return directory;
}

beforeEach(() => {
  directories = [];
});
afterEach(() => {
  for (const directory of directories) rmSync(directory, { recursive: true });
});

describe('openapi:generate', () => {
  it('writes the committed bytes with an empty environment, and ignores exported variables', async () => {
    const environments: Record<string, string>[] = [
      {},
      {
        NODE_ENV: 'production',
        LOG_LEVEL: 'loud',
        DATABASE_URL: 'not-a-url',
        DAILY_MODE: 'real',
        STRIPE_SECRET_KEY: 'sk_live_synthetic',
        STORAGE_INTERNAL_ORIGIN: 'http://127.0.0.1:1',
        SMTP_PORT: 'x',
      },
    ];
    await Promise.all(
      environments.map(async (environment) => {
        const directory = workingDirectory();
        const { exitCode, output } = await runEntry(entry, environment, directory);
        expect(exitCode, output).toBe(0);
        const generated = readFileSync(join(directory, 'openapi', 'openapi.json'));
        expect(generated.equals(committed)).toBe(true);
      }),
    );
  }, 60_000);

  it('logs the structured fields when it fails', async () => {
    const directory = workingDirectory();
    writeFileSync(join(directory, 'openapi'), 'a file where the folder belongs');
    const { exitCode, output, fatal } = await runEntry(entry, {}, directory);
    expect(exitCode, output).toBe(1);
    expect(fatal, output).toEqual([
      expect.objectContaining({
        step: 'openapi.write',
        errorClass: 'Error',
        code: null,
        systemCode: null,
        configFields: [],
        msg: 'OpenAPI generation failed',
      }),
    ]);
  }, 60_000);
});

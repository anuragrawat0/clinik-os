// The CI check that keeps merged migrations unchanged, run on a temporary Git repository.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../../../scripts/check-migrations.mjs', import.meta.url));
const workflow = new URL('../../../../.github/workflows/ci.yml', import.meta.url);
const directory = 'apps/api/migrations';

describe('merged migration check', () => {
  let repository: string;
  let base: string;

  // The user's own Git settings must not change line endings, modes or signing here.
  const env = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(tmpdir(), 'no-such-git-config'),
    GIT_AUTHOR_NAME: 'Synthetic',
    GIT_AUTHOR_EMAIL: 'synthetic@example.test',
    GIT_COMMITTER_NAME: 'Synthetic',
    GIT_COMMITTER_EMAIL: 'synthetic@example.test',
  };
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repository, env, encoding: 'utf8' }).trim();
  const file = (name: string) => join(repository, directory, name);
  const commit = () => {
    git('add', '--all');
    git('commit', '--quiet', '--allow-empty', '--message', 'Synthetic change');
    return git('rev-parse', 'HEAD');
  };
  const check = (from = base) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, from], {
      cwd: repository,
      env,
      encoding: 'utf8',
    });
    return { status, output: stdout + stderr };
  };

  beforeEach(() => {
    repository = mkdtempSync(join(tmpdir(), 'clinik-migrations-'));
    git('init', '--quiet');
    git('config', 'core.autocrlf', 'false');
    git('config', 'core.filemode', 'false');
    mkdirSync(join(repository, directory), { recursive: true });
    for (const name of ['0001_first', '0002_second'])
      for (const direction of ['up', 'down'])
        writeFileSync(file(`${name}.${direction}.sql`), `SELECT '${name} ${direction}';\n`);
    writeFileSync(join(repository, 'other.txt'), 'one\n');
    base = commit();
  });
  afterEach(() => rmSync(repository, { recursive: true, force: true }));

  it('allows no change, changes elsewhere and new up and down pairs', () => {
    expect(check()).toMatchObject({ status: 0 });
    writeFileSync(join(repository, 'other.txt'), 'two\n');
    writeFileSync(file('0003_third.up.sql'), 'SELECT 3;\n');
    writeFileSync(file('0003_third.down.sql'), 'SELECT -3;\n');
    commit();
    expect(check()).toEqual({
      status: 0,
      output: '4 existing migration files unchanged, 2 new.\n',
    });
  });

  it('refuses an edit, even of white space or line endings', () => {
    const original = readFileSync(file('0001_first.up.sql'), 'utf8');
    for (const text of ['SELECT 9;\n', `${original}\n`, original.replaceAll('\n', '\r\n')]) {
      writeFileSync(file('0001_first.up.sql'), text);
      commit();
      const { status, output } = check();
      expect(status, JSON.stringify(text)).toBe(1);
      expect(output).toContain(`${directory}/0001_first.up.sql: edited`);
    }
    writeFileSync(file('0001_first.up.sql'), original);
    commit();
    expect(check().status).toBe(0);
  });

  it('refuses a deleted file or pair', () => {
    rmSync(file('0002_second.down.sql'));
    commit();
    expect(check()).toMatchObject({ status: 1 });
    rmSync(file('0002_second.up.sql'));
    commit();
    const { status, output } = check();
    expect(status).toBe(1);
    for (const direction of ['up', 'down'])
      expect(output).toContain(`0002_second.${direction}.sql: deleted or renamed`);
  });

  it('refuses a renamed pair, although the new names form a pair', () => {
    for (const direction of ['up', 'down'])
      renameSync(file(`0002_second.${direction}.sql`), file(`0003_second.${direction}.sql`));
    commit();
    const { status, output } = check();
    expect(status).toBe(1);
    expect(output).toContain('0002_second.up.sql: deleted or renamed');
  });

  it('refuses a mode change without an edit, and a file turned into a link', () => {
    const path = `${directory}/0001_first.up.sql`;
    git('update-index', '--chmod=+x', path);
    git('commit', '--quiet', '--message', 'Synthetic mode');
    expect(check()).toMatchObject({ status: 1 });
    expect(check().output).toContain(`${path}: mode changed from 100644 to 100755`);
    const hash = git('rev-parse', `HEAD:${path}`);
    git('update-index', '--cacheinfo', `120000,${hash},${path}`);
    git('commit', '--quiet', '--message', 'Synthetic link');
    expect(check().output).toContain(`${path}: mode changed from 100644 to 120000`);
  });

  it('refuses a new migration that is not an up and down pair', () => {
    writeFileSync(file('0003_third.up.sql'), 'SELECT 3;\n');
    commit();
    expect(check().output).toContain(`added without ${directory}/0003_third.down.sql`);
    writeFileSync(file('0003_third.down.sql'), 'SELECT -3;\n');
    writeFileSync(file('notes.sql'), 'SELECT 0;\n');
    commit();
    const { status, output } = check();
    expect(status).toBe(1);
    expect(output).toContain(`${directory}/notes.sql: a new file must be named`);
  });

  it('fails instead of passing when the base commit is missing or unknown', () => {
    for (const unknown of ['', 'HEAD', '0'.repeat(40)])
      expect(check(unknown).status, unknown).not.toBe(0);
  });

  it('runs in CI against the base commit of the pull request, before anything is installed', () => {
    const steps = readFileSync(workflow, 'utf8').replaceAll('\r\n', '\n');
    const step = steps.indexOf('node scripts/check-migrations.mjs "$BASE_SHA"');
    expect(step).toBeGreaterThan(-1);
    expect(step).toBeLessThan(steps.indexOf('pnpm install'));
    expect(steps).toContain('BASE_SHA: ${{ github.event.pull_request.base.sha }}');
    expect(steps).toContain('git fetch --no-tags --depth=1 origin "$BASE_SHA"');
  });
});

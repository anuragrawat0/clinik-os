// The CI check that keeps merged migrations unchanged, run on a temporary Git repository.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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

  const pair = (name: string) => {
    for (const direction of ['up', 'down'])
      writeFileSync(file(`${name}.${direction}.sql`), `SELECT '${name} ${direction}';\n`);
  };

  it('allows gaps in the numbers and several new pairs', () => {
    pair('0005_fifth');
    pair('0009_ninth');
    commit();
    expect(check()).toEqual({
      status: 0,
      output: '4 existing migration files unchanged, 4 new.\n',
    });
  });

  it('refuses a number that is used, or not above the latest one', () => {
    pair('0005_fifth');
    base = commit();
    for (const name of ['0005_other', '0004_gap', '0001_again', '0000_zero']) {
      pair(name);
      commit();
      const { status, output } = check();
      expect(status, name).toBe(1);
      for (const direction of ['up', 'down'])
        expect(output).toContain(
          `${directory}/${name}.${direction}.sql: the number must be higher than 0005`,
        );
      for (const direction of ['up', 'down']) rmSync(file(`${name}.${direction}.sql`));
    }
    pair('0006_sixth');
    pair('0006_also');
    commit();
    const { status, output } = check();
    expect(status).toBe(1);
    expect(output).toContain('0006_also.up.sql: another new migration also has the number 0006');
    expect(output).toContain('0006_sixth.up.sql: another new migration also has the number 0006');
  });

  it('refuses a new pair in a subfolder', () => {
    mkdirSync(file('nested'));
    pair('nested/0003_third');
    commit();
    const { status, output } = check();
    expect(status).toBe(1);
    expect(output).toContain(`${directory}/nested/0003_third.up.sql: a new file must be named`);
    expect(output).toContain(`directly in ${directory}`);
  });

  it('reads a name with a tab in full and refuses it', () => {
    // Windows cannot hold these names on disk, so they are added to the index only.
    const hash = git('rev-parse', `HEAD:${directory}/0001_first.up.sql`);
    const add = (name: string) =>
      execFileSync('git', ['-c', 'core.protectNTFS=false', 'update-index', '--index-info'], {
        cwd: repository,
        env,
        input: `100644 ${hash}\t${JSON.stringify(`${directory}/${name}`)}\n`,
      });
    // Cut at the second tab, both would look like a valid pair.
    add('0003_third.up.sql\tx');
    add('0003_third.down.sql\tx');
    git('commit', '--quiet', '--message', 'Synthetic tab');
    const { status, output } = check();
    expect(status).toBe(1);
    expect(output).toContain(`${directory}/0003_third.up.sql\\tx: a new file must be named`);
    expect(output).toContain(`${directory}/0003_third.down.sql\\tx: a new file must be named`);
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

  describe('on a push', () => {
    const lines = readFileSync(workflow, 'utf8').replaceAll('\r\n', '\n').split('\n');
    const start = lines.indexOf('      - name: Check that pushed migrations are unchanged');
    const length = lines.slice(start).indexOf('');
    const step = lines.slice(start, start + length);
    const run = step.slice(step.indexOf('        run: |') + 1).join('\n');
    // On Windows, plain `bash` can be the one from WSL. Git brings its own.
    const gitBash = () =>
      resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin');
    const bash = process.platform === 'win32' ? join(gitBash(), 'bash.exe') : 'bash';
    let runner: string;

    /** Runs the step's own script in a shallow clone, as actions/checkout leaves one. */
    const push = (before: string) => {
      rmSync(runner, { recursive: true, force: true });
      const head = git('rev-parse', 'HEAD');
      const url = pathToFileURL(repository).href;
      execFileSync('git', ['clone', '--quiet', '--depth=1', url, runner], { env });
      mkdirSync(join(runner, 'scripts'));
      cpSync(script, join(runner, 'scripts/check-migrations.mjs'));
      const { status, stdout, stderr } = spawnSync(bash, ['-e', '-c', run], {
        cwd: runner,
        env: { ...env, BEFORE_SHA: before, GITHUB_SHA: head },
        encoding: 'utf8',
      });
      return { status, output: stdout + stderr };
    };
    beforeEach(() => {
      runner = `${repository}-runner`;
    });
    afterEach(() => rmSync(runner, { recursive: true, force: true }));

    it('runs before anything is installed, with the commit before the push', () => {
      expect(start).toBeGreaterThan(-1);
      expect(start).toBeLessThan(lines.findIndex((line) => line.includes('pnpm install')));
      expect(step).toContain("        if: github.event_name == 'push'");
      expect(step).toContain('          BEFORE_SHA: ${{ github.event.before }}');
      if (process.platform === 'win32') expect(existsSync(bash)).toBe(true);
    });

    it('compares with the commit before the push, over several commits', () => {
      writeFileSync(file('0001_first.up.sql'), 'SELECT 9;\n');
      commit();
      writeFileSync(join(repository, 'other.txt'), 'two\n');
      commit();
      const { status, output } = push(base);
      expect(status).not.toBe(0);
      expect(output).toContain(`${directory}/0001_first.up.sql: edited`);
      git('checkout', '--quiet', base, '--', directory);
      commit();
      expect(push(base)).toMatchObject({ status: 0 });
    });

    it('compares with the parent commit when the hash is all zero', () => {
      writeFileSync(file('0002_second.down.sql'), 'SELECT 9;\n');
      commit();
      const { status, output } = push('0'.repeat(40));
      expect(status).not.toBe(0);
      expect(output).toContain(`${directory}/0002_second.down.sql: edited`);
      writeFileSync(join(repository, 'other.txt'), 'two\n');
      commit();
      expect(push('0'.repeat(40)).output).toContain('4 existing migration files unchanged, 0 new.');
    });

    it('passes for the first commit and fails for a hash that is not there', () => {
      expect(push('0'.repeat(40))).toMatchObject({ status: 0 });
      expect(push('1'.repeat(40)).status).not.toBe(0);
    });
  });
});

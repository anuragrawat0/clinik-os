// Fails when a commit edits, deletes, renames or changes the mode of a migration that its base
// commit already has. New migrations are allowed as complete up and down pairs, directly in the
// folder, with a number of their own above the latest one in the base commit. Gaps are fine.
// Usage: node scripts/check-migrations.mjs <base-commit>
import { execFileSync } from 'node:child_process';

const directory = 'apps/api/migrations';
const migrationName = /^(\d{4})_[a-z0-9_-]+\.(up|down)\.sql$/;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });

/** Every file under the migrations directory in a commit, by path, with its mode, type and hash. */
function migrationsAt(commit) {
  const entries = git('ls-tree', '-r', '-z', '--full-tree', commit, '--', directory).split('\0');
  return new Map(
    entries.filter(Boolean).map((entry) => {
      // Only the first tab is a separator. A file name can hold more of them.
      const tab = entry.indexOf('\t');
      const [mode, type, hash] = entry.slice(0, tab).split(' ');
      return [entry.slice(tab + 1), { mode, type, hash }];
    }),
  );
}

const [base] = process.argv.slice(2);
if (!/^[0-9a-f]{40}$/.test(base ?? '')) {
  console.error('Give the full hash of the base commit.');
  process.exit(2);
}

const before = migrationsAt(base);
const after = migrationsAt('HEAD');
const problems = [];
if (!before.size) problems.push(`${directory}: the base commit has no migrations`);
for (const [path, old] of before) {
  const current = after.get(path);
  if (!current) problems.push(`${path}: deleted or renamed`);
  else if (current.mode !== old.mode)
    problems.push(`${path}: mode changed from ${old.mode} to ${current.mode}`);
  else if (current.hash !== old.hash) problems.push(`${path}: edited`);
}

/** The parts of a valid migration name, or null. A file in a subfolder has none. */
const parse = (path) => migrationName.exec(path.slice(directory.length + 1));
const numbers = (paths) => paths.flatMap((path) => parse(path)?.[1] ?? []);

const latest =
  numbers([...before.keys()])
    .sort()
    .at(-1) ?? '';
const added = [...after.keys()].filter((path) => !before.has(path));
for (const path of added) {
  const shown = JSON.stringify(path).slice(1, -1);
  const [, number, direction] = parse(path) ?? [];
  if (!number) {
    problems.push(
      `${shown}: a new file must be named NNNN_name.up.sql or .down.sql, directly in ${directory}`,
    );
    continue;
  }
  const partner = path.replace(/(up|down)\.sql$/, `${direction === 'up' ? 'down' : 'up'}.sql`);
  if (after.get(path).mode !== '100644') problems.push(`${path}: not a regular file`);
  else if (!added.includes(partner)) problems.push(`${path}: added without ${partner}`);
  if (number <= latest) problems.push(`${path}: the number must be higher than ${latest}`);
  else if (added.some((other) => ![path, partner].includes(other) && parse(other)?.[1] === number))
    problems.push(`${path}: another new migration also has the number ${number}`);
}

if (problems.length) {
  console.error('Merged migrations must not change. Add a new up and down pair instead.');
  for (const problem of problems) console.error(`- ${problem}`);
  process.exit(1);
}
console.log(`${before.size} existing migration files unchanged, ${added.length} new.`);

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';

const tsx = resolve(process.cwd(), 'node_modules/tsx/dist/cli.mjs');

/** Runs a real entry point with only the given variables and returns its output and fatal logs. */
export async function runEntry(
  entry: string,
  overrides: Record<string, string>,
  cwd = process.cwd(),
) {
  const child = spawn(
    process.execPath,
    [tsx, '--tsconfig', resolve('tsconfig.json'), resolve(entry)],
    {
      cwd,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        ...overrides,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 50_000,
    },
  );
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const [exitCode] = (await once(child, 'close')) as [number | null];
  const fatal = output
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter(({ level }) => level === 60);
  return { exitCode, output, fatal };
}

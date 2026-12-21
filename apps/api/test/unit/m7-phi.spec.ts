import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect } from 'vitest';

it('counts sensitive patterns without echoing matches or flagging service addresses', () => {
  const directory = mkdtempSync(join(tmpdir(), 'clinik-scan-'));
  const file = join(directory, 'fixture.log');
  try {
    const scan = (lines: string[]) => {
      writeFileSync(file, lines.join('\n'));
      return spawnSync(process.execPath, ['../../scripts/phi-log-scan.mjs', file], {
        encoding: 'utf8',
      });
    };
    const service = 'no-reply@clinik.test mail@example.test';
    expect(scan([service]).status).toBe(0);
    const result = scan([
      service + ' unexpected+person@example.test',
      '?t=opaque',
      '&t=opaque',
      'https://fixture.daily.co/room',
      'eyJabcd.efgh.ijkl',
      service,
    ]);
    expect(result.status).toBe(1);
    expect(result.stdout.trim()).toBe('Log 1: 6 lines, 5 matching lines');
  } finally {
    unlinkSync(file);
    rmdirSync(directory);
  }
});

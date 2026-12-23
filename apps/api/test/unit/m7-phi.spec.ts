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

it('decodes percent-encoded and JSON-escaped at signs before matching addresses', () => {
  const directory = mkdtempSync(join(tmpdir(), 'clinik-scan-'));
  const file = join(directory, 'fixture.log');
  try {
    const scan = (lines: string[]) => {
      writeFileSync(file, lines.join('\n'));
      return spawnSync(process.execPath, ['../../scripts/phi-log-scan.mjs', file], {
        encoding: 'utf8',
      });
    };
    const service = ['to=no-reply%40clinik.test', '{"from":"mail\\u0040example.test"}'];
    const clean = scan(service);
    expect(clean.stdout.trim()).toBe('Log 1: 2 lines, 0 matching lines');
    expect(clean.status).toBe(0);
    const leaked = [
      'GET /x?email=synthetic.person%40example.com 200',
      'GET /x?next=%2Fy%3Femail%3Dsynthetic.person%2540example.com 200',
      '{"to":"synthetic.person\\u0040example.com"}',
      '{"msg":"{\\"to\\":\\"synthetic.person\\\\u0040example.com\\"}"}',
    ];
    for (const line of leaked) expect(scan([line]).status, line).toBe(1);
    const all = scan([...service, ...leaked]);
    expect(all.stdout.trim()).toBe('Log 1: 6 lines, 4 matching lines');
    expect(all.stdout + all.stderr).not.toContain('synthetic.person');
  } finally {
    unlinkSync(file);
    rmdirSync(directory);
  }
});

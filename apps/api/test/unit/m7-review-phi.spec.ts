// M7 independent review probe for scripts/phi-log-scan.mjs (as-built/audits/2026-12-22-m7-review.md).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

function scan(lines: string[]) {
  const directory = mkdtempSync(join(tmpdir(), 'clinik-r7-scan-'));
  const file = join(directory, 'fixture.log');
  try {
    writeFileSync(file, lines.join('\n'));
    const result = spawnSync(process.execPath, ['../../scripts/phi-log-scan.mjs', file], {
      encoding: 'utf8',
    });
    return { status: result.status, out: result.stdout.trim() + result.stderr.trim() };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const caught = [
  // Realistic structured request and mail lines.
  '{"level":30,"req":{"method":"POST","url":"/api/v1/auth/invitations/x/accept"},"msg":"to Jane.Doe@Example.COM"}',
  'api-1  | [Nest] 41  - mail queued for synthetic.person@gmail.com',
  '{"msg":"join","url":"https://clinic.daily.co/abc?t=eyJhbGciOiJIUzI1NiJ9.eyJyIjoxfQ.sig"}',
  'worker-1 | mailpit delivered "Appointment reminder" To: <someone@hospital.org>',
  // The allowlist must not hide a real address next to or around a service address.
  'from no-reply@clinik.test to patient+mail@example.test',
  'reply evil-no-reply@clinik.test',
  'host no-reply@clinik.test.attacker.io',
  'Cc: mail@example.test, real.person@example.org',
];
const service = ['no-reply@clinik.test sent', 'mail@example.test ok', 'NOREPLY@CLINIK.TEST ok'];

it('R7-I1 catches realistic leaks and service addresses cannot mask a real one', () => {
  expect(scan(service)).toEqual({ status: 0, out: 'Log 1: 3 lines, 0 matching lines' });
  for (const line of caught) expect(scan([line]).status, line).toBe(1);
  const all = scan([...service, ...caught]);
  expect(all.out).toBe(
    `Log 1: ${service.length + caught.length} lines, ${caught.length} matching lines`,
  );
  for (const line of caught) expect(all.out).not.toContain(line);
});

it('R7-I2 current behaviour: percent-encoded and JSON-escaped addresses are not caught', () => {
  expect(scan(['GET /api/v1/x?email=jane.doe%40example.com 200']).status).toBe(0);
  expect(scan(['{"to":"jane.doe\\u0040example.com"}']).status).toBe(0);
});

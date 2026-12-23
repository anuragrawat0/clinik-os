import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

// Synthetic clinical values used by WF-3 and the M3 HTTP audit suites.
const sentinels = [
  'audit-sentinel-',
  'synthetic-private-',
  'review-private-',
  'synthetic-invalid-quantity',
  'synthetic-invalid-file',
  'synthetic fern',
  '1990-05-09',
  'synthetic wf3 note',
  'synthetic wf3 medicine',
  'synthetic wf3 second medicine',
  'synthetic edit after signing',
  'synthetic wf3 correction',
  'synthetic wf3 amended plan',
  'synthetic wf3 visit summary',
  'synthetic-wf4-private-chat',
  'synthetic wf4 medicine',
  'synthetic wf4 note',
  'wf4patient',
  'synthetic-invalid.pdf',
  'synthetic-report.pdf',
  'x-amz-credential=',
  'x-amz-signature=',
  // M5: synthetic WF-5 patient, the fixture customer email, and Stripe secrets or signatures.
  'wf5patient',
  'wf6patient',
  'wf6-patient-',
  'synthetic wf6',
  '1993-07-19',
  'm6-fixture@example.test',
  'hidden summary',
  'private soap',
  'synthetic-customer@example.test',
  'whsec_',
  'sk_test_',
  'sk_live_',
  ',v1=',
].flatMap((value) => [value, encodeURIComponent(value).toLowerCase(), value.replaceAll(' ', '+')]);

const services = new Set(['no-reply@clinik.test', 'mail@example.test', 'noreply@clinik.test']);
const email = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
// Logged URLs and JSON strings can carry an encoded or repeatedly escaped at sign.
const encodedAt = /%(?:25)*40|\\+u0040/gi;
const sensitive = /[?&]t=|daily\.co\/|eyJ[\w-]*\.[\w-]+\.[\w-]+/i;

function matchesLine(line) {
  const candidate = line.toLowerCase();
  return (
    sentinels.some((value) => candidate.includes(value)) ||
    sensitive.test(line) ||
    (candidate.replace(encodedAt, '@').match(email) ?? []).some((address) => !services.has(address))
  );
}
async function scan(file) {
  const log = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
  let lines = 0;
  let matches = 0;
  for await (const line of log) {
    lines++;
    if (matchesLine(line)) matches++;
  }
  return { lines, matches };
}

const files = process.argv.slice(2);
if (!files.length) {
  console.error('Usage: pnpm phi:log-scan <captured-log> [<captured-log> ...]');
  process.exitCode = 1;
}
for (const [index, file] of files.entries()) {
  try {
    const { lines, matches } = await scan(file);
    console.log(`Log ${index + 1}: ${lines} lines, ${matches} matching lines`);
    if (!lines || matches) process.exitCode = 1;
  } catch {
    console.error(`Log ${index + 1} could not be read`);
    process.exitCode = 1;
  }
}

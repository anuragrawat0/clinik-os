import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type { components } from '../src/lib/api-client/schema';

const web = process.env.WF2_WEB_URL ?? 'http://127.0.0.1:3000';
const mailpit = process.env.WF2_MAILPIT_URL ?? 'http://127.0.0.1:8025';
const api = `${web}/api/v1`;
const writeHeaders = { 'X-Requested-With': 'XMLHttpRequest' };
const run = randomBytes(6).toString('hex');
const password = randomBytes(24).toString('base64url');
const slug = `wf3-${run}`;
const clinic = `${web}/o/${slug}`;
const email = (role: string) => `wf3-${role}-${run}@clinik.test`;
const check = expect.configure({ timeout: 15_000 });
type Schema = components['schemas'];
const composeArgs = ['compose', '-p', 'clinik-smoke', '--env-file', '.env.example'];

function compose(args: string[]) {
  return execFileSync('docker', [...composeArgs, ...args], {
    encoding: 'utf8',
    timeout: 60_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function loadSynthea(orgId: string) {
  const fixturePath = `/tmp/clinik-synthea-${run}`;
  compose([
    'cp',
    process.env.WF3_SYNTHEA_DIRECTORY ?? 'database/seed/synthea',
    `api:${fixturePath}`,
  ]);
  function runSeed() {
    const result: {
      bundles: number;
      failedBundles: number[];
      resources: Record<string, { inserted: number; alreadyPresent: number }>;
    } = JSON.parse(
      compose([
        'exec',
        '-T',
        'api',
        'node',
        'dist/cli/seed-synthea.js',
        '--org',
        slug,
        fixturePath,
      ]),
    );
    expect(result.bundles).toBe(6);
    expect(result.failedBundles).toEqual([]);
    console.info(`WF-3 Synthea counts ${JSON.stringify(result)}`);
    return result.resources;
  }
  expect(runSeed().Patient.inserted).toBe(6);
  expect(Object.values(runSeed()).map(({ inserted }) => inserted)).toEqual([0, 0, 0, 0, 0, 0]);
  expect(orgId).toMatch(/^[\da-f-]{36}$/);
  const result = compose([
    'exec',
    '-T',
    'postgres',
    'psql',
    '-U',
    'postgres',
    '-d',
    process.env.DB_NAME ?? 'clinik_os',
    '-At',
    '-c',
    `SELECT count(*), min(p.id::text) FROM patients p WHERE p.organization_id = '${orgId}' AND p.source_system = 'synthea'
      AND EXISTS (SELECT 1 FROM encounters e WHERE e.patient_id = p.id AND e.organization_id = p.organization_id)
      AND EXISTS (SELECT 1 FROM diagnoses d WHERE d.patient_id = p.id AND d.organization_id = p.organization_id)
      AND EXISTS (SELECT 1 FROM observations o WHERE o.patient_id = p.id AND o.organization_id = p.organization_id AND o.category = 'vital_signs')`,
  ]);
  const [count, importedId] = result.split('|');
  expect(Number(count)).toBe(6);
  expect(Boolean(importedId)).toBe(true);
  return importedId;
}

test.skip(
  process.env.GITHUB_ACTIONS !== 'true' || process.env.COMPOSE_PROJECT_NAME !== 'clinik-smoke',
  'WF-3 uses the fresh stack in the compose-smoke CI job.',
);
test.use({ screenshot: 'off', trace: 'off', video: 'off', timezoneId: 'UTC' });

async function write(
  page: Page,
  method: 'POST' | 'PUT' | 'PATCH',
  path: string,
  status: number,
  data?: object,
  headers: Record<string, string> = {},
) {
  const response = await page.request.fetch(api + path, {
    method,
    data,
    headers: { ...writeHeaders, ...headers },
  });
  // Stable action labels keep credentials and clinical inputs out of failure output.
  expect(response.status(), `WF-3 ${method} request status`).toBe(status);
  return response;
}

async function accept(browser: Browser, role: string, fullName: string) {
  let token: string | undefined;
  await expect
    .poll(
      async () => {
        const response = await fetch(`${mailpit}/api/v1/messages`, {
          signal: AbortSignal.timeout(3000),
        });
        if (!response.ok) return false;
        const inbox: { messages?: { ID: string; Subject: string; To: { Address: string }[] }[] } =
          await response.json();
        const invitation = inbox.messages?.find(
          (message) =>
            message.Subject === 'Your Clinik OS invitation' &&
            message.To.some(({ Address }) => Address === email(role)),
        );
        if (!invitation) return false;
        const message = await fetch(`${mailpit}/api/v1/message/${invitation.ID}`, {
          signal: AbortSignal.timeout(3000),
        });
        if (!message.ok) return false;
        const body: { Text: string } = await message.json();
        token = body.Text.match(/\/invite\/([a-f0-9-]{36}\.[a-z0-9_-]{43})/i)?.[1];
        return !!token;
      },
      { timeout: 80_000 },
    )
    .toBe(true);
  const page = await browser.newPage({ timezoneId: 'UTC' });
  await page.goto(`${web}/invite/${token}`);
  await page.getByLabel('Full name', { exact: true }).fill(fullName);
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account and accept' }).click();
  await check(page).toHaveURL(role === 'owner' ? clinic : `${clinic}/today`);
  return page;
}

test('WF-3 doctors document and complete a visit, then the owner verifies chart access', async ({
  browser,
  page: admin,
}) => {
  test.setTimeout(240_000);
  execFileSync(
    'docker',
    [
      'compose',
      '-p',
      'clinik-smoke',
      '--env-file',
      '.env.example',
      'exec',
      '-T',
      'api',
      'node',
      'dist/cli/create-admin.js',
      '--email',
      email('admin'),
      '--name',
      'WF3 Admin',
    ],
    { input: `${password}\n`, timeout: 45_000, stdio: ['pipe', 'pipe', 'pipe'] },
  );

  await admin.goto(`${web}/login`);
  await admin.getByLabel('Email', { exact: true }).fill(email('admin'));
  await admin.getByLabel('Password', { exact: true }).fill(password);
  await admin.getByRole('button', { name: 'Sign in', exact: true }).click();
  await check(admin).toHaveURL(`${web}/admin/organizations`);
  const clinicResponse = await write(admin, 'POST', '/admin/organizations', 201, {
    name: 'WF3 Clinic',
    slug,
    defaultTimezone: 'UTC',
    ownerEmail: email('owner'),
    ownerFullName: 'WF3 Owner',
  });
  const { id: orgId }: { id: string } = await clinicResponse.json();
  const org = `/orgs/${orgId}`;
  const importedId = loadSynthea(orgId);
  const owner = await accept(browser, 'owner', 'WF3 Owner');
  const branchResponse = await write(owner, 'POST', `${org}/branches`, 201, {
    name: 'WF3 Branch B',
    code: 'BRB',
    timezone: 'UTC',
  });
  const { id: branchId }: { id: string } = await branchResponse.json();
  const readerBranch = await write(owner, 'POST', `${org}/branches`, 201, {
    name: 'WF3 Branch A',
    code: 'BRA',
    timezone: 'UTC',
  });
  const { id: readerBranchId } = (await readerBranch.json()) as { id: string };
  await write(owner, 'POST', `${org}/invitations`, 201, {
    role: 'doctor',
    branchId,
    email: email('author'),
  });
  await write(owner, 'POST', `${org}/invitations`, 201, {
    role: 'doctor',
    branchId: readerBranchId,
    email: email('reader'),
  });
  const doctor = await accept(browser, 'author', 'WF3 Author');
  const reader = await accept(browser, 'reader', 'WF3 Reader');
  const profiles = await doctor.request.get(
    `${api}${org}/doctors?branchId=${branchId}&active=true`,
  );
  expect(profiles.status()).toBe(200);
  const { items }: Schema['DoctorPageDto'] = await profiles.json();
  const author = items.find(({ displayName }) => displayName === 'WF3 Author');
  expect(author?.id).toBeTruthy();
  const doctorId = author!.id;

  const starts = new Date(Date.now() + 86_400_000);
  starts.setUTCHours(9, 30, 0, 0);
  const date = starts.toISOString().slice(0, 10);
  await write(doctor, 'PUT', `${org}/doctors/${doctorId}/availability-rules`, 204, {
    branchId,
    effectiveFrom: date,
    rules: [
      {
        isoWeekday: starts.getUTCDay() || 7,
        startMinute: 570,
        endMinute: 600,
        slotMinutes: 30,
        visitMode: 'in_person',
      },
    ],
  });
  const patientResponse = await write(owner, 'POST', `${org}/patients`, 201, {
    firstName: 'Synthetic',
    lastName: 'Fern',
    dateOfBirth: '1990-05-09',
  });
  const { id: patientId }: Schema['PatientDto'] = await patientResponse.json();
  const booked = await write(
    owner,
    'POST',
    `${org}/appointments`,
    201,
    {
      branchId,
      doctorId,
      patientId,
      startsAt: starts.toISOString(),
      visitMode: 'in_person',
    },
    { 'Idempotency-Key': randomUUID() },
  );
  const { id: appointmentId }: Schema['BookingResultDto'] = await booked.json();

  await doctor.goto(`${clinic}/calendar`);
  await doctor.getByLabel('Calendar date', { exact: true }).fill(date);
  await doctor.getByRole('button', { name: /Synthetic Fern/ }).click();
  const detail = doctor.getByRole('dialog', { name: 'Appointment' });
  await detail.getByRole('button', { name: 'Check in', exact: true }).click();
  await detail.getByRole('button', { name: 'Start visit', exact: true }).click();
  await check(doctor.getByRole('heading', { name: 'Encounter workspace' })).toBeVisible();
  await check(doctor).toHaveTitle('Clinik OS');
  await doctor.goto(`${clinic}/today`);
  const openVisits = doctor.getByLabel('My open visits');
  await check(openVisits.getByText(/Unsigned note/)).toBeVisible();
  await openVisits.getByRole('link').click();
  await check(doctor.getByRole('heading', { name: 'Encounter workspace' })).toBeVisible();
  const complete = doctor.getByRole('button', { name: 'Complete visit' });
  await check(complete).toHaveAccessibleDescription(
    'Sign the SOAP note before completing the visit.',
  );
  await doctor.getByLabel('Subjective').fill('Synthetic WF3 note');
  await check(doctor.getByText('Draft saved', { exact: true })).toBeVisible();
  await doctor.getByRole('button', { name: 'Sign SOAP note' }).click();
  await check(doctor.getByRole('heading', { name: 'Signed note · Version 1' })).toBeVisible();

  const visitResponse = await doctor.request.get(
    `${api}${org}/appointments/${appointmentId}/encounter`,
  );
  expect(visitResponse.status()).toBe(200);
  const visit: Schema['WorkspaceDto'] = await visitResponse.json();
  const visitApi = `${api}${org}/encounters/${visit.id}`;
  const diagnosisLabel = 'Essential (primary) hypertension (I10)';
  await doctor.getByLabel('ICD-10 diagnosis').selectOption('I10');
  const diagnosisWrite = doctor.waitForResponse(
    (response) =>
      response.url() === `${visitApi}/diagnoses` && response.request().method() === 'POST',
  );
  await doctor.getByRole('button', { name: 'Add diagnosis' }).click();
  const writtenDiagnosis = await diagnosisWrite;
  expect(writtenDiagnosis.status()).toBe(201);
  const diagnosis: Schema['DiagnosisDto'] = await writtenDiagnosis.json();
  expect(diagnosis).toMatchObject({ code: 'I10', encounterId: visit.id });
  const diagnosisRow = doctor.getByRole('listitem').filter({ hasText: diagnosisLabel });
  await check(diagnosisRow).toHaveCount(1);
  await check(diagnosisRow).toBeVisible();
  await check(diagnosisRow.getByRole('button', { name: 'Resolve diagnosis' })).toBeVisible();
  await doctor.getByRole('button', { name: 'New prescription' }).click();
  await doctor
    .getByRole('group', { name: 'Medication 1' })
    .getByLabel('Medication', { exact: true })
    .fill('Synthetic WF3 medicine');
  await doctor.getByRole('button', { name: 'Add medication' }).click();
  await doctor
    .getByRole('group', { name: 'Medication 2' })
    .getByLabel('Medication', { exact: true })
    .fill('Synthetic WF3 second medicine');
  const prescriptionWrite = doctor.waitForResponse(
    (response) =>
      response.url() === `${visitApi}/prescriptions` && response.request().method() === 'POST',
  );
  await doctor.getByRole('button', { name: 'Save prescription draft' }).click();
  const writtenPrescription = await prescriptionWrite;
  expect(writtenPrescription.status()).toBe(201);
  const prescription: Schema['PrescriptionDto'] = await writtenPrescription.json();
  expect(prescription.status).toBe('draft');
  expect(prescription.items).toHaveLength(2);
  const draft = doctor.getByRole('region', { name: 'Prescription draft', exact: true });
  await check(draft.getByText('Synthetic WF3 medicine', { exact: true })).toBeVisible();
  await check(draft.getByText('Synthetic WF3 second medicine', { exact: true })).toBeVisible();
  await draft.getByRole('button', { name: 'Sign prescription' }).click();
  await check(
    doctor.getByRole('region', { name: 'Prescription active', exact: true }),
  ).toBeVisible();

  const refused = await write(
    doctor,
    'PATCH',
    `${org}/encounters/${visit.id}/soap-note`,
    409,
    { subjective: 'Synthetic edit after signing', objective: null, assessment: null, plan: null },
    { 'If-Match': visit.currentNote!.etag },
  );
  expect((await refused.json()).code).toBe('NOTE_NOT_DRAFT');
  await doctor.getByRole('button', { name: 'Amend note' }).click();
  const amend = doctor.getByRole('dialog', { name: 'Amend SOAP note' });
  await amend.getByLabel('Amendment reason').fill('Synthetic WF3 correction');
  await amend.getByRole('button', { name: 'Create amendment draft' }).click();
  await doctor.getByLabel('Plan').fill('Synthetic WF3 amended plan');
  await doctor.getByRole('button', { name: 'Sign SOAP note' }).click();
  await check(doctor.getByRole('heading', { name: 'Signed note · Version 2' })).toBeVisible();
  const labs = doctor.getByLabel('Lab orders', { exact: true });
  await labs.getByLabel('Hemoglobin A1c').check();
  await labs.getByRole('button', { name: 'Order tests' }).click();
  await check(labs.getByText('Hemoglobin A1c · Pending')).toBeVisible();
  await doctor.goto(`${clinic}/today`);
  await doctor.getByLabel('My open visits').getByRole('link').click();
  await check(doctor.getByRole('heading', { name: 'Encounter workspace' })).toBeVisible();
  await complete.click();
  await check(doctor.getByText('Visit completed')).toBeVisible();
  await labs.getByRole('button', { name: 'Enter result' }).click();
  await labs.getByLabel('Numeric result').fill('5.4');
  await labs.getByLabel('Unit', { exact: true }).fill('%');
  const picker = labs.getByLabel('Lab report (PDF, PNG or JPEG)');
  await picker.setInputFiles({
    name: 'synthetic-invalid.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('<html>fixture</html>'),
  });
  await labs.getByRole('button', { name: 'Save result' }).click();
  await check(labs.getByRole('alert')).toContainText('Upload rejected');
  await check(labs.getByLabel('Numeric result')).toHaveValue('5.4');
  await picker.setInputFiles({
    name: 'synthetic-report.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n%%EOF\n'),
  });
  await labs.getByRole('button', { name: 'Save result' }).click();
  await check(labs.getByText('Hemoglobin A1c · Resulted')).toBeVisible();
  await labs.getByRole('button', { name: 'Release result' }).click();
  await check(labs.getByText(/^Released ·/)).toBeVisible();
  await doctor.getByLabel('Summary for the patient').fill('Synthetic WF3 visit summary');
  await doctor.getByRole('button', { name: 'Save summary' }).click();
  await check(doctor.getByText('Summary saved')).toBeVisible();
  await doctor.getByRole('button', { name: 'Release summary' }).click();
  await doctor.getByRole('button', { name: 'Confirm release' }).click();
  await check(
    doctor.getByLabel('Visit summary').getByText('Synthetic WF3 visit summary'),
  ).toBeVisible();
  await check(doctor.getByLabel('Summary for the patient')).toHaveCount(0);

  const chart = `${clinic}/patients/${patientId}/chart`;
  const chartRead = reader.waitForResponse(
    (response) =>
      response.url() === `${api}${org}/patients/${patientId}/chart` &&
      response.request().method() === 'GET',
  );
  await reader.goto(chart);
  const readChart = await chartRead;
  expect(readChart.status()).toBe(200);
  const clinicalChart: Schema['ChartDto'] = await readChart.json();
  expect(clinicalChart.problems).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: diagnosis.id, code: 'I10', encounterId: visit.id }),
    ]),
  );
  await check(reader.getByRole('heading', { name: 'Patient chart' })).toBeVisible();
  await check(reader.getByText(`${diagnosisLabel} · active`, { exact: true })).toBeVisible();
  await check(reader.getByText('Synthetic WF3 medicine', { exact: true })).toBeVisible();
  await check(reader.getByRole('heading', { name: 'Labs' })).toBeVisible();
  await check(reader.getByRole('button', { name: 'Download lab report' })).toBeVisible();
  const downloaded = reader.waitForEvent('download');
  await reader.getByRole('button', { name: 'Download lab report' }).click();
  expect((await downloaded).suggestedFilename()).toMatch(/^lab-report-[\da-f-]{36}\.pdf$/);
  await reader.goto(`${clinic}/patients/${importedId}/chart`);
  await check(reader.getByRole('heading', { name: 'Vitals' })).toBeVisible();
  await check(reader.getByText('Blood pressure', { exact: true })).toBeVisible();
  await check(reader.getByText(/Imported · closed/).first()).toBeVisible();
  await check(reader.getByRole('heading', { name: 'Problems' })).toBeVisible();
  expect((await owner.request.get(`${api}${org}/patients/${patientId}/chart`)).status()).toBe(403);
  await owner.goto(chart);
  const panel = owner.getByLabel('Who accessed this record');
  await check(panel.getByText('WF3 Reader', { exact: true })).toBeVisible();
  await check(panel.getByText(/Patient chart/).first()).toBeVisible();
  await panel.getByLabel('Clinical access filter').selectOption('all');
  await check(panel.getByText(/Blocked \d+ times?$/).first()).toBeVisible();
  await check(
    panel
      .getByRole('listitem')
      .filter({ hasText: 'WF3 Reader' })
      .getByText(/^(?=.*File download)(?=.*Patient chart).*Opened (?:[2-9]|\d{2,}) times$/),
  ).toBeVisible();
  await check(owner.getByLabel('Allergy banner')).toHaveCount(0);
});

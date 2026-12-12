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
  const owner = await accept(browser, 'owner', 'WF3 Owner');
  const branchResponse = await write(owner, 'POST', `${org}/branches`, 201, {
    name: 'WF3 Clinic Main',
    code: 'MAIN',
    timezone: 'UTC',
  });
  const { id: branchId }: { id: string } = await branchResponse.json();
  await write(owner, 'POST', `${org}/invitations`, 201, {
    role: 'doctor',
    branchId,
    email: email('author'),
  });
  await write(owner, 'POST', `${org}/invitations`, 201, {
    role: 'doctor',
    branchId,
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
  const { id: patientId, mrn }: Schema['PatientDto'] = await patientResponse.json();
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
  await check(doctor).toHaveTitle(mrn);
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
  await complete.click();
  await check(doctor.getByText('Visit completed')).toBeVisible();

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
  expect((await owner.request.get(`${api}${org}/patients/${patientId}/chart`)).status()).toBe(403);
  await owner.goto(chart);
  const panel = owner.getByLabel('Who accessed this record');
  await check(panel.getByText('WF3 Reader', { exact: true })).toBeVisible();
  await check(panel.getByText('Patient chart', { exact: true })).toBeVisible();
  await check(owner.getByLabel('Allergy banner')).toHaveCount(0);
});

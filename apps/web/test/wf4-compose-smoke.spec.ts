import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type { components } from '../src/lib/api-client/schema';

const web = process.env.WF2_WEB_URL ?? 'http://127.0.0.1:3000';
const mailpit = process.env.WF2_MAILPIT_URL ?? 'http://127.0.0.1:8025';
const api = `${web}/api/v1`;
const run = randomBytes(6).toString('hex');
const password = randomBytes(24).toString('base64url');
const slug = `wf4-${run}`;
const email = (role: string) => `wf4-${role}-${run}@clinik.test`;
const check = expect.configure({ timeout: 15_000 });
type Schema = components['schemas'];

test.skip(
  process.env.COMPOSE_PROJECT_NAME !== 'clinik-smoke' ||
    (process.env.GITHUB_ACTIONS !== 'true' && process.env.WF4_LOCAL_SMOKE !== '1'),
  'WF-4 requires the disposable clinik-smoke stack.',
);
test.use({
  screenshot: 'off',
  trace: 'off',
  video: 'off',
  timezoneId: 'UTC',
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

function compose(args: string[], input?: string) {
  return execFileSync(
    'docker',
    ['compose', '-p', 'clinik-smoke', '--env-file', '.env.example', ...args],
    {
      encoding: 'utf8',
      input,
      timeout: 45_000,
      stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    },
  );
}

async function post(page: Page, path: string, status: number, body?: object, headers = {}) {
  const response = await page.request.post(api + path, {
    data: body,
    headers: { ...headers, 'X-Requested-With': 'XMLHttpRequest' },
  });
  expect(response.status(), `WF-4 POST expected status ${status}`).toBe(status);
  return response;
}

async function signIn(page: Page, role: string) {
  await page.goto(`${web}/login`);
  await page.getByLabel('Email', { exact: true }).fill(email(role));
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function accept(browser: Browser, role: string, destination: string) {
  let token: string | undefined;
  await expect
    .poll(
      async () => {
        const inbox = await fetch(`${mailpit}/api/v1/messages`, {
          signal: AbortSignal.timeout(3000),
        });
        if (!inbox.ok) return false;
        const payload: { messages?: { ID: string; Subject: string; To: { Address: string }[] }[] } =
          await inbox.json();
        const invitation = payload.messages?.find(
          (message) =>
            message.Subject === 'Your Clinik OS invitation' &&
            message.To.some(({ Address }) => Address === email(role)),
        );
        if (!invitation) return false;
        const reply = await fetch(`${mailpit}/api/v1/message/${invitation.ID}`, {
          signal: AbortSignal.timeout(3000),
        });
        if (!reply.ok) return false;
        const message: { Text: string } = await reply.json();
        token = message.Text.match(/\/invite\/([a-f0-9-]{36}\.[a-z0-9_-]{43})/i)?.[1];
        return !!token;
      },
      { timeout: 45_000 },
    )
    .toBe(true);
  const page = await browser.newPage({ timezoneId: 'UTC' });
  const credential = `/invite/${token}`;
  await page.goto(web + credential);
  await page.getByLabel('Full name', { exact: true }).fill(`Synthetic WF4 ${role}`);
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account and accept' }).click();
  await check(page).toHaveURL(destination);
  return page;
}

test('WF-4 doctor and linked patient hold a private video visit with chat and complete it', async ({
  browser,
  page: admin,
}) => {
  test.setTimeout(210_000);
  compose(
    [
      'exec',
      '-T',
      'api',
      'node',
      'dist/cli/create-admin.js',
      '--email',
      email('admin'),
      '--name',
      'Synthetic WF4 Admin',
    ],
    `${password}\n`,
  );
  await signIn(admin, 'admin');
  await check(admin).toHaveURL(`${web}/admin/organizations`);
  const created = await post(admin, '/admin/organizations', 201, {
    name: 'WF4 Clinic',
    slug,
    defaultTimezone: 'UTC',
    ownerEmail: email('owner'),
  });
  const { id: orgId }: { id: string } = await created.json();
  const org = `/orgs/${orgId}`;
  const clinic = `${web}/o/${slug}`;
  const owner = await accept(browser, 'owner', clinic);
  const branchResponse = await post(owner, `${org}/branches`, 201, {
    name: 'WF4 Branch',
    code: 'WFV',
    timezone: 'UTC',
  });
  const { id: branchId }: { id: string } = await branchResponse.json();
  for (const role of ['doctor', 'colleague'])
    await post(owner, `${org}/invitations`, 201, { role: 'doctor', email: email(role), branchId });
  const doctor = await accept(browser, 'doctor', `${clinic}/today`);
  const colleague = await accept(browser, 'colleague', `${clinic}/today`);
  const doctors = await doctor.request.get(`${api}${org}/doctors?branchId=${branchId}&active=true`);
  expect(doctors.status()).toBe(200);
  const { items }: Schema['DoctorPageDto'] = await doctors.json();
  const doctorId = items.find(({ displayName }) => displayName === 'Synthetic WF4 doctor')?.id;
  expect(doctorId).toBeTruthy();
  const registered = await post(owner, `${org}/patients`, 201, {
    firstName: 'Synthetic',
    lastName: 'WF4patient',
    dateOfBirth: '1990-05-10',
    email: email('patient'),
  });
  const { id: patientId }: Schema['PatientDto'] = await registered.json();
  const booked = await post(
    owner,
    `${org}/appointments`,
    201,
    {
      patientId,
      branchId,
      doctorId,
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
      visitMode: 'video',
      override: { durationMinutes: 5 },
    },
    { 'Idempotency-Key': randomUUID() },
  );
  const { id: appointmentId }: Schema['BookingResultDto'] = await booked.json();
  await owner.goto(`${clinic}/patients/${patientId}`);
  await owner.getByRole('button', { name: 'Invite to portal' }).click();
  await check(owner.getByText('Portal invitation sent.')).toBeVisible();
  const invited = await accept(browser, 'patient', `${web}/portal`);
  await invited.context().close();
  const patient = await browser.newPage({ timezoneId: 'UTC' });
  await signIn(patient, 'patient');
  await check(patient).toHaveURL(`${web}/portal`);
  await patient.getByRole('link', { name: 'Open video visit' }).click();
  const appointment = `${org}/appointments/${appointmentId}`;
  await doctor.goto(`${clinic}/appointments/${appointmentId}/room`);
  for (const page of [patient, doctor])
    await check(page.getByText('Waiting for the video visit')).toBeVisible();
  await patient.getByRole('button', { name: 'Check camera and microphone' }).click();
  await check(patient.getByText('Camera and microphone are ready.')).toBeVisible();
  const roomResponse = await doctor.request.get(`${api}${appointment}/video-session`);
  expect(roomResponse.status()).toBe(200);
  const room: Schema['VideoVisitDto'] = await roomResponse.json();
  const token = `${org}/video-sessions/${room.id}/token`;
  await post(doctor, token, 409);
  console.info('WF-4 booking, portal invite, login and waiting passed');

  await post(
    owner,
    `${appointment}/reschedule`,
    200,
    {
      startsAt: new Date(Date.now() + 4 * 60_000).toISOString(),
      override: { durationMinutes: 5 },
    },
    { 'If-Match': '1' },
  );
  await doctor.getByRole('button', { name: 'Start visit', exact: true }).click();
  await check(doctor.getByRole('region', { name: 'SOAP note' })).toBeVisible();
  await post(colleague, token, 403);
  for (const page of [patient, doctor]) {
    await page.getByRole('button', { name: 'Join video' }).click();
    await check(page.getByText('Video unavailable (test mode)')).toBeVisible();
  }
  const fromDoctor = 'synthetic-wf4-private-chat doctor';
  const fromPatient = 'synthetic-wf4-private-chat patient';
  await doctor.getByLabel('Message', { exact: true }).fill(fromDoctor);
  await doctor.getByRole('button', { name: 'Send message' }).click();
  await check(patient.getByText(fromDoctor, { exact: true })).toBeVisible();
  await patient.getByLabel('Message', { exact: true }).fill(fromPatient);
  await patient.getByRole('button', { name: 'Send message' }).click();
  await check(doctor.getByText(fromPatient, { exact: true })).toBeVisible();
  await check(doctor.getByRole('region', { name: 'Chart summary' })).toBeVisible();
  console.info('WF-4 participant tokens, colleague denial, chart and bidirectional chat passed');

  await doctor.getByRole('button', { name: 'New prescription' }).click();
  await doctor.getByLabel('Medication', { exact: true }).fill('Synthetic WF4 medicine');
  await doctor.getByRole('button', { name: 'Save prescription draft' }).click();
  await doctor
    .getByRole('region', { name: 'Prescription draft', exact: true })
    .getByRole('button', { name: 'Sign prescription' })
    .click();
  await check(doctor.getByRole('region', { name: 'Prescription active' })).toBeVisible();
  await doctor.getByLabel('Subjective').fill('Synthetic WF4 note');
  await check(doctor.getByText('Draft saved', { exact: true })).toBeVisible();
  await doctor.getByRole('button', { name: 'Sign SOAP note' }).click();
  await doctor.getByRole('button', { name: 'End call' }).click();
  for (const page of [patient, doctor])
    await check(page.getByText('The call has ended.')).toBeVisible();
  await doctor.getByRole('button', { name: 'Complete visit' }).click();
  await check(doctor.getByText('Visit completed')).toBeVisible();

  expect(room.id).toMatch(/^[a-f0-9-]{36}$/);
  compose([
    'exec',
    '-T',
    'postgres',
    'psql',
    '-U',
    'postgres',
    '-d',
    process.env.DB_NAME ?? 'clinik_os',
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `UPDATE video_sessions SET opens_at = now() - interval '1 hour',
      closes_at = now() - interval '1 second' WHERE id = '${room.id}'`,
  ]);
  await post(doctor, token, 409);
  expect(await patient.title()).toBe('Join video visit | Clinik OS');
  expect(await doctor.title()).toBe('Consultation room | Clinik OS');
  console.info(
    'WF-4 prescription and SOAP signed, call ended, visit completed and expired token refused',
  );
});

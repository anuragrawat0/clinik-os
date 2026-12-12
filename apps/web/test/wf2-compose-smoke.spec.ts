import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test, type APIResponse, type Browser, type Page } from '@playwright/test';
import { branchDate, localInstant } from '../src/features/doctors/availability-time';
import { problemMessage } from '../src/lib/api-client/problems';
import type { components } from '../src/lib/api-client/schema';

const web = process.env.WF2_WEB_URL ?? 'http://127.0.0.1:3000';
const mailpit = process.env.WF2_MAILPIT_URL ?? 'http://127.0.0.1:8025';
const api = `${web}/api/v1`;
const timeout = 80_000;
const writeHeaders = { 'X-Requested-With': 'XMLHttpRequest' };
const run = randomBytes(6).toString('hex');
const password = randomBytes(24).toString('base64url');
const slug = `wf2-${run}`;
const clinic = `${web}/o/${slug}`;
const email = (role: string) => `wf2-${role}-${run}@clinik.test`;
const patientName = 'Synthetic Orchid';
const reason = 'Synthetic scheduling note';
const day = 86_400_000;
const halfHour = 1_800_000;
const check = expect.configure({ timeout: 12_000 });

test.skip(
  process.env.GITHUB_ACTIONS !== 'true' || process.env.COMPOSE_PROJECT_NAME !== 'clinik-smoke',
  'WF-2 uses the fresh stack in the compose-smoke CI job.',
);
test.use({ screenshot: 'off', trace: 'off', video: 'off', timezoneId: 'UTC' });

interface MailSummary {
  ID: string;
  Subject: string;
  To: { Address: string }[];
}

function bootstrapAdmin() {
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
      'WF2 Admin',
    ],
    {
      encoding: 'utf8',
      timeout: 45_000,
      stdio: ['pipe', 'pipe', 'pipe'],
      input: `${password}\n`,
    },
  );
}

async function mailText(to: string, subject: string, accepts: (text: string) => boolean) {
  let found = '';
  await expect
    .poll(
      async () => {
        try {
          const list = await fetch(`${mailpit}/api/v1/messages`, {
            signal: AbortSignal.timeout(3_000),
          });
          if (!list.ok) return false;
          const inbox: { messages?: MailSummary[] } = await list.json();
          const messages = inbox.messages?.filter(
            (message) =>
              message.Subject === subject && message.To.some(({ Address }) => Address === to),
          );
          for (const message of messages ?? []) {
            const response = await fetch(
              `${mailpit}/api/v1/message/${encodeURIComponent(message.ID)}`,
              {
                signal: AbortSignal.timeout(3_000),
              },
            );
            if (!response.ok) continue;
            const mail: { Text: string } = await response.json();
            if (accepts(mail.Text)) {
              found = mail.Text;
              return true;
            }
          }
          return false;
        } catch {
          return false;
        }
      },
      { timeout, intervals: [250, 500, 1_000, 2_000] },
    )
    .toBe(true);
  return found;
}

async function signIn(page: Page, role: string, landing: string) {
  await page.goto(`${web}/login`);
  await page.getByLabel('Email', { exact: true }).fill(email(role));
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await check(page).toHaveURL(landing);
}

async function accept(browser: Browser, role: string, landing: string) {
  const pattern = /\/invite\/[a-f0-9-]{36}\.[a-z0-9_-]{43}/i;
  const message = await mailText(email(role), 'Your Clinik OS invitation', (text) =>
    pattern.test(text),
  );
  const path = message.match(pattern)?.[0];
  if (!path) throw new Error('Invitation missing');
  const page = await browser.newPage({ timezoneId: 'UTC' });
  await page.goto(web + path);
  await page.getByLabel('Full name', { exact: true }).fill(`WF2 ${role}`);
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account and accept' }).click();
  await check(page).toHaveURL(landing);
  return page;
}

async function safeProblemDetails(response: APIResponse) {
  if (!response.headers()['content-type']?.startsWith('application/problem+json')) {
    return 'No problem details returned.';
  }
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== 'object') return 'Problem details could not be read.';

  const { type, detail, code } = body as Record<string, unknown>;
  // Only include values the API emits as fixed messages. Other fields can carry patient data.
  return JSON.stringify({
    type: type === 'about:blank' ? type : '[redacted]',
    detail:
      detail === 'The request could not be completed.' || detail === 'An unexpected error occurred.'
        ? detail
        : '[redacted]',
    code: typeof code === 'string' && problemMessage(body, '') ? code : undefined,
  });
}

async function write(
  page: Page,
  method: 'POST' | 'PUT',
  path: string,
  data: object,
  status: number,
  headers: Record<string, string> = writeHeaders,
) {
  const response = await page.request.fetch(api + path, { method, data, headers });
  if (response.status() !== status) {
    throw new Error(
      `${method} /api/v1${path} expected HTTP ${status}, got ${response.status()}. ${await safeProblemDetails(response)}`,
    );
  }
  return response;
}

function todaySlots() {
  const now = new Date();
  const start = Math.ceil((now.getTime() + 3_600_000) / halfHour) * halfHour;
  const ends = new Date(start + 2 * halfHour);
  // Keep both bookable times on the branch's current date around UTC midnight.
  const timezone = branchDate(now, 'UTC') === branchDate(ends, 'UTC') ? 'UTC' : 'Asia/Kolkata';
  const starts = new Date(start);
  const date = branchDate(starts, timezone);
  const midnight = localInstant(`${date}T00:00`, timezone);
  if (!midnight) throw new Error('Invalid branch date');
  return { starts, date, timezone, minute: (start - midnight.getTime()) / 60_000 };
}

function clockLabel(date: Date, timezone: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

async function calendar(page: Page, date: string) {
  await page.getByRole('link', { name: 'Calendar', exact: true }).click();
  await page.getByLabel('Calendar date', { exact: true }).fill(date);
}

async function seriesDialog(page: Page, mrn: string, starts: Date, timezone: string) {
  await page.getByRole('button', { name: 'Book appointment', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Book appointment' });
  const submit = dialog.getByRole('button', { name: 'Book appointment', exact: true });
  await check(submit).toBeDisabled();
  await check(submit).toHaveAccessibleDescription('Select a patient');
  await dialog.getByRole('textbox', { name: 'Name or MRN' }).fill(mrn);
  await dialog.getByRole('button', { name: 'Search', exact: true }).click();
  await dialog.getByRole('button', { name: `Select ${mrn}`, exact: true }).click();
  await check(submit).toHaveAccessibleDescription('Select a time');
  await dialog.getByRole('button', { name: clockLabel(starts, timezone), exact: true }).click();
  await dialog.getByLabel('Repeat', { exact: true }).selectOption('weekly');
  await dialog.getByLabel('Occurrences', { exact: true }).fill('6');
  await dialog.getByLabel('Reason (optional)', { exact: true }).fill(reason);
  return dialog;
}

test('WF-2 receptionist books and moves a series, then the doctor completes the visit', async ({
  browser,
  page: admin,
}) => {
  test.setTimeout(240_000);
  let step = 'bootstrap administrators and clinic';
  try {
    bootstrapAdmin();
    await signIn(admin, 'admin', `${web}/admin/organizations`);
    const created = await write(
      admin,
      'POST',
      '/admin/organizations',
      {
        name: 'WF2 Clinic',
        slug,
        defaultTimezone: 'UTC',
        ownerEmail: email('owner'),
        ownerFullName: 'WF2 owner',
      },
      201,
    );
    const { id: orgId }: { id: string } = await created.json();
    const org = `/orgs/${orgId}`;
    const owner = await accept(browser, 'owner', clinic);
    const { starts, date, timezone, minute } = todaySlots();
    const branch = await write(
      owner,
      'POST',
      `${org}/branches`,
      {
        name: 'WF2 Main',
        code: 'WF2',
        timezone,
      },
      201,
    );
    const { id: branchId }: { id: string } = await branch.json();

    step = 'set up branch staff and availability';
    for (const role of ['receptionist', 'doctor']) {
      await write(owner, 'POST', `${org}/invitations`, { email: email(role), role, branchId }, 201);
    }
    const acceptedReceptionist = await accept(browser, 'receptionist', `${clinic}/today`);
    await acceptedReceptionist.context().close();
    const setupDoctor = await accept(browser, 'doctor', `${clinic}/today`);
    const session = await setupDoctor.request.get(`${api}/auth/me`);
    expect(session.status()).toBe(200);
    const { user, memberships }: components['schemas']['MeResponseDto'] = await session.json();
    expect(memberships.find(({ organizationId }) => organizationId === orgId)?.roles).toEqual([
      { role: 'doctor', branchId },
    ]);

    const doctors = await setupDoctor.request.get(
      `${api}${org}/doctors?branchId=${branchId}&active=true`,
    );
    expect(doctors.status()).toBe(200);
    const { items }: components['schemas']['DoctorPageDto'] = await doctors.json();
    expect(items).toHaveLength(1);
    const [{ id: doctorId, userId: doctorUserId }] = items;
    expect(doctorUserId).toBe(user.id);
    const next = new Date(starts.getTime() + halfHour);
    await write(
      setupDoctor,
      'PUT',
      `${org}/doctors/${doctorId}/availability-rules`,
      {
        branchId,
        effectiveFrom: date,
        rules: [
          {
            isoWeekday: new Date(`${date}T00:00:00Z`).getUTCDay() || 7,
            startMinute: minute,
            endMinute: minute + 60,
            slotMinutes: 30,
            visitMode: 'in_person',
          },
        ],
      },
      204,
    );
    await setupDoctor.context().close();

    step = 'register a synthetic patient as receptionist';
    const reception = await browser.newPage({ timezoneId: 'UTC' });
    await signIn(reception, 'receptionist', `${clinic}/today`);
    await check(reception.getByRole('heading', { name: 'Today' })).toBeVisible();
    await reception.getByRole('link', { name: 'Patients', exact: true }).click();
    await reception.getByRole('link', { name: 'Register patient', exact: true }).click();
    await reception.getByLabel('First name', { exact: true }).fill('Synthetic');
    await reception.getByLabel('Last name', { exact: true }).fill('Orchid');
    await reception.getByLabel('Date of birth', { exact: true }).fill('1992-02-14');
    await reception.getByLabel('Email', { exact: true }).fill(email('patient'));
    const registered = reception.waitForResponse(
      (response) =>
        response.url() === `${api}${org}/patients` && response.request().method() === 'POST',
    );
    await reception.getByRole('button', { name: 'Register patient', exact: true }).click();
    const patient = await registered;
    expect(patient.status()).toBe(201);
    const { id: patientId, mrn }: { id: string; mrn: string } = await patient.json();
    await check(reception.getByRole('heading', { name: mrn })).toBeVisible();

    step = 'warn and acknowledge a possible duplicate';
    await reception.getByRole('link', { name: 'Patients', exact: true }).click();
    await reception.getByRole('link', { name: 'Register patient', exact: true }).click();
    await reception.getByLabel('First name', { exact: true }).fill('Synthetic');
    await reception.getByLabel('Last name', { exact: true }).fill('Orchids');
    await reception.getByLabel('Date of birth', { exact: true }).fill('1992-02-14');
    await reception.getByLabel('Email', { exact: true }).fill(email('patient'));
    const registrationResult = () =>
      reception.waitForResponse(
        (response) =>
          response.url() === `${api}${org}/patients` && response.request().method() === 'POST',
      );
    const duplicateWarning = registrationResult();
    await reception.getByRole('button', { name: 'Register patient', exact: true }).click();
    const duplicate = await duplicateWarning;
    expect(duplicate.status()).toBe(409);
    expect((await duplicate.json()).code).toBe('POSSIBLE_DUPLICATE');
    const warning = reception.getByRole('alertdialog', {
      name: 'Possible duplicate patients',
      exact: true,
    });
    await check(warning).toBeVisible();
    const patientLink = reception.getByRole('link', { name: `Open existing ${mrn}`, exact: true });
    const existing = warning.getByRole('listitem').filter({ has: patientLink });
    await check(existing).toBeVisible();
    await check(existing).toContainText(mrn);
    await check(existing.getByRole('link')).toHaveAttribute(
      'href',
      `/o/${slug}/patients/${patientId}`,
    );
    const acknowledged = registrationResult();
    await warning.getByRole('button', { name: 'Create anyway' }).click();
    const secondPatient = await acknowledged;
    expect(secondPatient.request().postDataJSON()).toMatchObject({ acknowledgeDuplicates: true });
    expect(secondPatient.status()).toBe(201);
    const { id: secondPatientId, mrn: secondMrn }: { id: string; mrn: string } =
      await secondPatient.json();
    expect(secondPatientId).not.toBe(patientId);
    await check(reception.getByRole('heading', { name: secondMrn })).toBeVisible();

    step = 'race two single bookings for the same slot';
    const second = new Date(starts.getTime() + 7 * day);
    const competingBookings = await Promise.all(
      [patientId, secondPatientId].map((id) =>
        reception.request.post(`${api}${org}/appointments`, {
          data: {
            branchId,
            doctorId,
            patientId: id,
            visitMode: 'in_person',
            startsAt: second.toISOString(),
          },
          headers: { ...writeHeaders, 'Idempotency-Key': randomUUID() },
        }),
      ),
    );
    const [blocker, slotConflict] = competingBookings.sort((a, b) => a.status() - b.status());
    expect(competingBookings.map((response) => response.status())).toEqual([201, 409]);
    expect((await slotConflict.json()).code).toBe('SLOT_TAKEN');
    const { id: blockerId }: { id: string } = await blocker.json();

    step = 'reject a series with an occupied second occurrence';
    await calendar(reception, date);
    const rejected = await seriesDialog(reception, mrn, starts, timezone);
    const conflictResponse = reception.waitForResponse(
      (response) =>
        response.url() === `${api}${org}/appointment-series` &&
        response.request().method() === 'POST',
    );
    await rejected.getByRole('button', { name: 'Book series', exact: true }).click();
    const conflict = await conflictResponse;
    expect(conflict.status()).toBe(409);
    const conflicts = rejected.getByRole('list', { name: 'Conflicting dates' });
    await check(conflicts.getByRole('listitem')).toHaveCount(1);
    await check(conflicts).toContainText('Time already booked');
    await check(conflicts).toContainText(
      new Intl.DateTimeFormat('en', {
        timeZone: timezone,
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }).format(second),
    );
    await rejected.getByRole('button', { name: 'Close', exact: true }).click();
    await write(
      reception,
      'POST',
      `${org}/appointments/${blockerId}/cancel`,
      {
        reasonCode: 'other',
      },
      200,
    );

    step = 'book six weekly occurrences';
    const dialog = await seriesDialog(reception, mrn, starts, timezone);
    const booking = reception.waitForResponse(
      (response) =>
        response.url() === `${api}${org}/appointment-series` &&
        response.request().method() === 'POST',
    );
    await dialog.getByRole('button', { name: 'Book series', exact: true }).click();
    const booked = await booking;
    expect(booked.status()).toBe(201);
    const series: { appointments: { id: string }[] } = await booked.json();
    expect(series.appointments).toHaveLength(6);
    await check(dialog).toBeHidden();

    step = 'verify the series confirmation in Mailpit';
    const hasVisit = (body: string) => body.includes('WF2 Main') && body.includes('WF2 doctor');
    const confirmation = await mailText(email('patient'), 'Appointment series booked', hasVisit);
    expect(
      confirmation
        .split('\n')
        .filter((line) => line.includes(` at ${clockLabel(starts, timezone)}`)),
    ).toHaveLength(6);
    expect(confirmation.includes(reason) || confirmation.includes(patientName)).toBe(false);

    step = 'reschedule one occurrence and check in';
    await reception.getByRole('button', { name: new RegExp(patientName) }).click();
    const detail = reception.getByRole('dialog', { name: 'Appointment' });
    await detail.getByRole('button', { name: 'Reschedule', exact: true }).click();
    const move = detail.getByRole('form', { name: 'Reschedule appointment' });
    await move.getByRole('button', { name: clockLabel(next, timezone), exact: true }).click();
    await move.getByRole('button', { name: 'Save new time', exact: true }).click();
    await check(move).toBeHidden();
    await check(detail).toContainText(clockLabel(next, timezone));
    await check(detail.getByRole('button', { name: 'Start visit', exact: true })).toHaveCount(0);
    await detail.getByRole('button', { name: 'Check in', exact: true }).click();
    await check(detail.getByText(/^Checked in/)).toBeVisible();

    step = 'sign in as doctor and complete the checked-in occurrence from Today';
    const doctor = await browser.newPage({ timezoneId: 'UTC' });
    await signIn(doctor, 'doctor', `${clinic}/today`);
    const visit = doctor.getByRole('listitem').filter({
      has: doctor.getByRole('button', { name: patientName, exact: true }),
    });
    await check(visit.getByText('Checked in', { exact: true })).toBeVisible();
    await visit.getByRole('button', { name: 'Start visit', exact: true }).click();
    await check(doctor.getByRole('heading', { name: 'Encounter workspace' })).toBeVisible();
    await doctor.getByRole('button', { name: 'Sign SOAP note' }).click();
    await doctor.getByRole('button', { name: 'Complete visit' }).click();
    await check(doctor.getByText('Visit completed', { exact: true })).toBeVisible();
    await doctor.getByRole('link', { name: 'Today', exact: true }).click();
    await check(visit.getByText('Completed', { exact: true })).toBeVisible();
  } catch (cause) {
    throw new Error(`WF-2 failed while trying to ${step}.`, { cause });
  }
});

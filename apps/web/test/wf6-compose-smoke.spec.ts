import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';

const web = process.env.WF2_WEB_URL ?? 'http://127.0.0.1:3000';
const mailpit = process.env.WF2_MAILPIT_URL ?? 'http://127.0.0.1:8025';
const api = `${web}/api/v1`;
const run = randomBytes(6).toString('hex');
const password = randomBytes(24).toString('base64url');
const slug = `wf6-${run}`;
const email = (role: string) => `wf6-${role}-${run}@clinik.test`;
const check = expect.configure({ timeout: 15_000 });
// A test-only signing secret shared with the clinik-smoke API container. Never a real secret.
const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET ?? '';

test.skip(
  process.env.COMPOSE_PROJECT_NAME !== 'clinik-smoke' ||
    (process.env.GITHUB_ACTIONS !== 'true' && process.env.WF6_LOCAL_SMOKE !== '1'),
  'WF-6 requires the disposable clinik-smoke stack.',
);
test.use({
  screenshot: 'off',
  trace: 'off',
  video: 'off',
  timezoneId: 'UTC',
  actionTimeout: 15_000,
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

function sql(query: string): string {
  return compose([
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
    '-At',
    '-c',
    query,
  ]).trim();
}

/** Stripe's scheme: HMAC-SHA256 over `${t}.${payload}` keyed by the whole signing secret. */
function sign(payload: string, timestamp = Math.floor(Date.now() / 1000)) {
  const signature = createHmac('sha256', webhookSecret)
    .update(`${timestamp}.${payload}`)
    .digest('hex');
  return `t=${timestamp},v1=${signature}`;
}

async function webhook(payload: string, signature: string) {
  return fetch(`${api}/webhooks/stripe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Stripe-Signature': signature },
    body: payload,
    signal: AbortSignal.timeout(10_000),
  });
}

async function post(page: Page, path: string, status: number, body?: object) {
  const response = await page.request.post(api + path, {
    data: body,
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
  });
  expect(response.status(), `WF-6 POST expected status ${status}`).toBe(status);
  return response;
}

async function signIn(page: Page, role: string) {
  await page.goto(`${web}/login`);
  await page.getByLabel('Email', { exact: true }).fill(email(role));
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function mailToken(role: string, verification = false) {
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
            message.Subject ===
              (verification ? 'Verify your Clinik OS email' : 'Your Clinik OS invitation') &&
            message.To.some(({ Address }) => Address === email(role)),
        );
        if (!invitation) return false;
        const reply = await fetch(`${mailpit}/api/v1/message/${invitation.ID}`, {
          signal: AbortSignal.timeout(3000),
        });
        if (!reply.ok) return false;
        const message: { Text: string } = await reply.json();
        token = verification
          ? message.Text.match(/verify-email\?token=([a-z0-9_-]+)/i)?.[1]
          : message.Text.match(/\/invite\/([a-f0-9-]{36}\.[a-z0-9_-]{43})/i)?.[1];
        return !!token;
      },
      { timeout: 45_000 },
    )
    .toBe(true);
  return token;
}
async function accept(browser: Browser, role: string, destination: string) {
  const token = await mailToken(role);
  const page = await browser.newPage({ timezoneId: 'UTC' });
  await page.goto(`${web}/invite/${token}`);
  await page.getByLabel('Full name', { exact: true }).fill(`Synthetic WF6 ${role}`);
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account and accept' }).click();
  await check(page).toHaveURL(destination);
  return page;
}

test('WF-6 self-registration through settlement on a mobile portal', async ({
  browser,
  page: admin,
}) => {
  test.setTimeout(240_000);
  expect(webhookSecret.startsWith('whsec_'), 'WF-6 needs the smoke webhook secret').toBe(true);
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
      'Synthetic WF6 Admin',
    ],
    `${password}\n`,
  );
  await signIn(admin, 'admin');
  await check(admin).toHaveURL(`${web}/admin/organizations`);
  const created = await post(admin, '/admin/organizations', 201, {
    name: 'WF6 Clinic',
    slug,
    defaultTimezone: 'UTC',
    ownerEmail: email('owner'),
  });
  const { id: orgId }: { id: string } = await created.json();
  const org = `/orgs/${orgId}`;
  const clinic = `${web}/o/${slug}`;
  const owner = await accept(browser, 'owner', clinic);
  const createdBranch = await post(owner, org + '/branches', 201, {
    name: 'WF6 Branch',
    code: 'WFS',
    timezone: 'UTC',
  });
  const { id: branchId } = await createdBranch.json();
  for (const role of ['doctor', 'receptionist'])
    await post(owner, org + '/invitations', 201, { role, branchId, email: email(role) });
  const doctor = await accept(browser, 'doctor', clinic + '/today');
  const desk = await accept(browser, 'receptionist', clinic + '/today');
  const patient = await enroll(browser, 'patient');
  const queue = await (
    await post(desk, org + '/patients/search', 200, { verification: 'pending' })
  ).json();
  expect(queue.items.length).toBe(1);
  const patientId = queue.items[0].id;
  await post(desk, org + '/patients/' + patientId + '/verify', 200);
  console.info('WF-6 registration, Mailpit verification, login and desk verification passed');
  const self = await (await patient.request.get(api + '/portal/profiles')).json();
  expect(self[0].verified).toBe(true);
  const path = '/portal/profiles/' + self[0].patientId;
  const stranger = await enroll(browser, 'other');
  for (const resource of [
    'visits',
    'diagnoses',
    'prescriptions',
    'lab-results',
    'invoices',
    'appointments',
  ]) {
    expect((await stranger.request.get(api + path + '/' + resource)).status()).toBe(404);
  }
  const pending = await (
    await post(desk, org + '/patients/search', 200, { verification: 'pending' })
  ).json();
  expect(pending.items).toHaveLength(1);
  await post(owner, org + '/patients/' + pending.items[0].id + '/deactivate', 200, {
    reasonCode: 'patient_request',
  });
  await stranger.reload();
  await check(stranger.getByText('No active profiles. Contact your clinic.')).toBeVisible();
  await stranger.close();
  const [location] = (await (await patient.request.get(api + '/portal/orgs/' + slug)).json())
    .branches;
  const doctorId = location.doctors[0].id;
  const start = new Date(Date.now() + 3600000);
  start.setUTCMinutes(0, 0, 0);
  if (start.getTime() - Date.now() < 15 * 60000) start.setUTCHours(start.getUTCHours() + 1);
  const later = new Date(start.getTime() + 48 * 3600000);
  for (const time of [start, later])
    await post(doctor, org + '/doctors/' + doctorId + '/availability-exceptions', 201, {
      kind: 'extra',
      branchId,
      startsAt: time.toISOString(),
      endsAt: new Date(time.getTime() + 15 * 60000).toISOString(),
    });
  const button = (name: string) => patient.getByRole('button', { name, exact: true });
  await patient.reload();
  await check(patient.getByText('No upcoming appointments.')).toBeVisible();
  await accessible(patient, 'dashboard');
  async function book(index: number) {
    await button('Book').click();
    await patient.getByRole('combobox', { name: 'Branch', exact: true }).selectOption(branchId);
    await patient.getByRole('combobox', { name: 'Doctor', exact: true }).selectOption(doctorId);
    await patient
      .getByRole('combobox', { name: 'Visit mode', exact: true })
      .selectOption('in_person');
    const slots = patient.getByRole('button', { name: /\d+:\d\d (AM|PM)$/ });
    await check(slots.nth(index)).toBeVisible();
    await accessible(patient, 'booking');
    await slots.nth(index).click();
    const saved = patient.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/appointments'),
    );
    await button('Confirm booking').click();
    const response = await saved;
    expect(response.status()).toBe(201);
    await check(patient.getByText('Appointment booked.')).toBeVisible();
    return (await response.json()).id as string;
  }
  await book(1);
  await button('Cancel appointment').click();
  await button('Yes, cancel').click();
  await check(patient.getByText('cancelled', { exact: true })).toBeVisible();
  const appointmentId = await book(0);
  await check(patient.getByText(/Contact the clinic to cancel/)).toBeVisible();
  const denied = await post(patient, '/portal/appointments/' + appointmentId + '/cancel', 422);
  expect((await denied.json()).code).toBe('CANCELLATION_WINDOW_CLOSED');
  console.info('WF-6 patient isolation, portal booking, cancellation and 24-hour refusal passed');
  const appointment = org + '/appointments/' + appointmentId;
  await post(desk, appointment + '/check-in', 200);
  const opened = await post(doctor, appointment + '/encounter', 201);
  const visit = org + '/encounters/' + (await opened.json()).id;
  const draft = (await (await doctor.request.get(api + visit)).json()).draft;
  const note = await doctor.request.patch(api + visit + '/soap-note', {
    headers: { 'X-Requested-With': 'XMLHttpRequest', 'If-Match': draft.etag },
    data: { subjective: 'Synthetic WF6 note', objective: null, assessment: null, plan: null },
  });
  expect(note.status()).toBe(200);
  expect(
    (
      await doctor.request.post(api + visit + '/soap-note/sign', {
        headers: { 'X-Requested-With': 'XMLHttpRequest', 'If-Match': (await note.json()).etag },
      })
    ).status(),
  ).toBe(200);
  await post(doctor, visit + '/diagnoses', 201, {
    codeSystem: 'icd10',
    code: 'I10',
    display: 'Synthetic WF6 diagnosis',
  });
  const prescription = await post(doctor, visit + '/prescriptions', 201, {
    items: [{ medicationDisplay: 'Synthetic WF6 medicine' }],
  });
  await post(doctor, visit + '/prescriptions/' + (await prescription.json()).id + '/sign', 200);
  await post(doctor, visit + '/lab-orders', 201, {
    tests: [{ loincCode: '4548-4', testName: 'Synthetic WF6 test' }],
  });
  const [order] = await (await doctor.request.get(api + visit + '/lab-orders')).json();
  const results = visit + '/lab-orders/' + order.id + '/tests/' + order.tests[0].id + '/results';
  const result = await post(doctor, results, 201, { valueText: 'Synthetic WF6 result' });
  await post(doctor, results + '/' + (await result.json()).id + '/release', 200);
  const summary = visit + '/patient-summary';
  expect(
    (
      await doctor.request.patch(api + summary, {
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        data: { text: 'Synthetic WF6 summary' },
      })
    ).status(),
  ).toBe(200);
  await post(doctor, appointment + '/complete', 200);
  await post(doctor, summary + '/release', 200);
  await button('Records').click();
  for (const text of ['summary', 'diagnosis', 'medicine', 'result'])
    await check(patient.getByText('Synthetic WF6 ' + text).first()).toBeVisible();
  const visits = await (await patient.request.get(api + path + '/visits')).text();
  expect(
    /"[^"]*(?:subjective|objective|assessment|plan|soap)[^"]*"\s*:|Synthetic WF6 note/i.test(
      visits,
    ),
  ).toBe(false);
  await accessible(patient, 'records');
  console.info(
    'WF-6 closed visit, released summary, confirmed diagnosis, signed prescription, released lab and SOAP exclusion passed',
  );
  const draftBill = await post(desk, org + '/invoices', 201, {
    patientId,
    branchId,
    items: [{ description: 'Consultation', quantity: 1, unitPriceMinor: 200000 }],
  });
  const invoiceId = (await draftBill.json()).id;
  await post(desk, org + '/invoices/' + invoiceId + '/issue', 200);
  await button('Bills').click();
  await check(button('Pay')).toBeVisible();
  await accessible(patient, 'bills');
  await button('Pay').click();
  await check(patient.getByText('Waiting for payment confirmation')).toBeVisible();
  const [paymentId, sessionId] = sql(
    "SELECT id || '|' || stripe_checkout_session_id FROM payments WHERE invoice_id='" +
      invoiceId +
      "' AND method='stripe' AND status='pending'",
  ).split('|');
  expect(/^cs_test_fake_/.test(sessionId)).toBe(true);
  const payload = JSON.stringify({
    id: 'evt_test_wf6_' + run,
    object: 'event',
    type: 'checkout.session.completed',
    livemode: false,
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: sessionId,
        object: 'checkout.session',
        amount_total: 200000,
        currency: 'inr',
        payment_status: 'paid',
        payment_intent: 'pi_test_wf6_' + run,
        metadata: { organization_id: orgId, invoice_id: invoiceId, payment_id: paymentId },
      },
    },
  });
  expect((await webhook(payload, sign(payload))).status).toBe(200);
  await check(patient.getByText('Payment received. Thank you.')).toBeVisible();
  await patient.goto(web + '/portal');
  await button('Bills').click();
  await check(patient.getByLabel('Payment history')).toContainText('stripe · succeeded');
  await accessible(patient, 'paid history');
  console.info('WF-6 fake checkout, signed webhook, payment history and 360 px axe checks passed');
  const secondSlug = slug + '-second';
  await post(admin, '/admin/organizations', 201, {
    name: 'WF6 Second Clinic',
    slug: secondSlug,
    defaultTimezone: 'UTC',
    ownerEmail: email('secondowner'),
  });
  const secondOwner = await accept(browser, 'secondowner', web + '/o/' + secondSlug);
  await secondOwner.close();
  await patient.goto(web + '/portal/' + secondSlug + '/register');
  await check(patient.getByLabel('First name')).toBeVisible();
  await check(patient.locator('input[type=password]')).toHaveCount(0);
  await patient.getByLabel('First name').fill('Synthetic');
  await patient.getByLabel('Last name').fill('WF6patient');
  await patient.getByLabel('Date of birth').fill('1993-07-19');
  await button('Register').click();
  await check(patient.getByText(/Registration received/)).toBeVisible();
  await patient.getByRole('link', { name: 'Open portal' }).click();
  await check(button('WF6 Second Clinic · Synthetic WF6patient')).toBeVisible();
  await check(button('WF6 Clinic · Synthetic WF6patient')).toBeVisible();
  console.info('WF-6 no active profile and signed-in second clinic enrollment passed');
});

async function enroll(browser: Browser, role: string) {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 }, timezoneId: 'UTC' });
  const root = createRequire(process.cwd() + '/package.json');
  const jsx = createRequire(
    createRequire(root.resolve('eslint-config-next')).resolve('eslint-plugin-jsx-a11y'),
  );
  await page.addInitScript({ path: jsx.resolve('axe-core/axe.min.js') });
  await page.goto(web + '/portal/' + slug + '/register');
  await check(page.getByLabel('First name')).toBeVisible();
  await accessible(page, 'register');
  await page.getByLabel('First name').fill('Synthetic');
  await page.getByLabel('Last name').fill('WF6patient');
  await page.getByLabel('Date of birth').fill('1993-07-19');
  await page.getByLabel('Email', { exact: true }).fill(email(role));
  await page.getByLabel('Password (at least 12 characters)').fill(password);
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await check(page.getByText(/Check your email/)).toBeVisible();
  const token = await mailToken(role, true);
  await page.goto(web + '/verify-email?token=' + token);
  await page.getByRole('button', { name: 'Verify email' }).click();
  await check(page.getByText('Your email is verified.')).toBeVisible();
  await signIn(page, role);
  await check(page).toHaveURL(web + '/portal');
  return page;
}

async function accessible(page: Page, step: string) {
  const issues = await page.evaluate(async () => {
    const axe = (
      window as unknown as {
        axe: { run: () => Promise<{ violations: { impact: string; id: string }[] }> };
      }
    ).axe;
    // Measure settled foreground/background pairs after the active nav button changes.
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((animation) => animation instanceof CSSTransition)
        .map((animation) => animation.finished),
    );
    const result = await axe.run();
    return result.violations
      .filter((v) => ['serious', 'critical'].includes(v.impact))
      .map((v) => v.id);
  });
  expect(issues, step).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= 360), step).toBe(true);
  expect(/WF6|Synthetic|@/i.test(await page.title())).toBe(false);
}

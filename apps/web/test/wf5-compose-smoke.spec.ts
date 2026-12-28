import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';

const web = process.env.WF2_WEB_URL ?? 'http://127.0.0.1:3000';
const mailpit = process.env.WF2_MAILPIT_URL ?? 'http://127.0.0.1:8025';
const api = `${web}/api/v1`;
const run = randomBytes(6).toString('hex');
const password = randomBytes(24).toString('base64url');
const slug = `wf5-${run}`;
const email = (role: string) => `wf5-${role}-${run}@clinik.test`;
const check = expect.configure({ timeout: 15_000 });
// A test-only signing secret shared with the clinik-smoke API container. Never a real secret.
const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET ?? '';

test.skip(
  process.env.COMPOSE_PROJECT_NAME !== 'clinik-smoke' ||
    (process.env.GITHUB_ACTIONS !== 'true' && process.env.WF5_LOCAL_SMOKE !== '1'),
  'WF-5 requires the disposable clinik-smoke stack.',
);
test.use({ screenshot: 'off', trace: 'off', video: 'off', timezoneId: 'UTC' });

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
  expect(response.status(), `WF-5 POST expected status ${status}`).toBe(status);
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
  await page.goto(`${web}/invite/${token}`);
  await page.getByLabel('Full name', { exact: true }).fill(`Synthetic WF5 ${role}`);
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account and accept' }).click();
  await check(page).toHaveURL(destination);
  return page;
}

test('WF-5 bill a visit, take a partial payment, and settle the rest through Stripe Checkout', async ({
  browser,
  page: admin,
}) => {
  test.setTimeout(240_000);
  expect(webhookSecret.startsWith('whsec_'), 'WF-5 needs the smoke webhook secret').toBe(true);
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
      'Synthetic WF5 Admin',
    ],
    `${password}\n`,
  );
  await signIn(admin, 'admin');
  await check(admin).toHaveURL(`${web}/admin/organizations`);
  const created = await post(admin, '/admin/organizations', 201, {
    name: 'WF5 Clinic',
    slug,
    defaultTimezone: 'UTC',
    ownerEmail: email('owner'),
  });
  const { id: orgId }: { id: string } = await created.json();
  const org = `/orgs/${orgId}`;
  const clinic = `${web}/o/${slug}`;
  const owner = await accept(browser, 'owner', clinic);
  await post(owner, `${org}/branches`, 201, { name: 'WF5 Branch', code: 'WFB', timezone: 'UTC' });
  const registered = await post(owner, `${org}/patients`, 201, {
    firstName: 'Synthetic',
    lastName: 'WF5patient',
    dateOfBirth: '1991-03-04',
    email: email('patient'),
  });
  const { id: patientId }: { id: string } = await registered.json();
  // R5: only verified patients can be invoiced. Staff registration creates a verified record.
  expect(sql(`SELECT verification_status FROM patients WHERE id = '${patientId}'`)).toBe(
    'verified',
  );

  // Catalogue through the UI.
  await owner.goto(`${clinic}/billing/services`);
  await owner.getByRole('button', { name: 'Add service' }).click();
  const serviceDialog = owner.getByRole('dialog', { name: 'Add service' });
  await serviceDialog.getByLabel('Code').fill('WF5-CONS');
  await serviceDialog.getByLabel('Name').fill('Synthetic consultation');
  await serviceDialog.getByLabel('Unit price').fill('1500');
  await serviceDialog.getByRole('button', { name: 'Add service' }).click();
  await check(owner.getByRole('table', { name: 'Services' })).toContainText('₹1,500.00');

  // Invoice builder: 2 × ₹1,500.00, then issue with confirmation.
  await owner.goto(`${clinic}/billing/invoices/new`);
  await owner.getByLabel('Name or MRN').fill('WF5patient');
  await owner.getByRole('button', { name: 'Search' }).click();
  await owner
    .getByRole('button', { name: /^Select / })
    .first()
    .click();
  await owner.getByLabel('Branch').selectOption({ label: 'WF5 Branch' });
  const line = owner.getByRole('region', { name: 'Line 1' });
  await line.getByLabel('Service').selectOption({ label: 'WF5-CONS · Synthetic consultation' });
  await line.getByLabel('Quantity').fill('2');
  await check(owner.getByLabel('Totals')).toContainText('₹3,000.00');
  await owner.getByRole('button', { name: 'Create draft' }).click();
  await check(owner.getByRole('heading', { name: 'Draft invoice' })).toBeVisible();
  const invoiceId = new URL(owner.url()).pathname.split('/').at(-1)!;
  await owner.getByRole('button', { name: 'Issue', exact: true }).click();
  await owner
    .getByRole('alertdialog', { name: 'Issue invoice' })
    .getByRole('button', { name: 'Issue invoice' })
    .click();
  await check(owner.getByRole('heading', { name: /^Invoice INV-\d{6}$/ })).toBeVisible();

  // A partial cash payment at the front desk.
  await owner.getByRole('button', { name: 'Record payment' }).click();
  const payDialog = owner.getByRole('dialog', { name: 'Record payment' });
  await payDialog.getByLabel('Amount').fill('1000');
  await payDialog.getByRole('button', { name: 'Record payment' }).click();
  await check(owner.getByLabel('Invoice totals')).toContainText('₹2,000.00');
  await check(owner.getByText('Partially paid').first()).toBeVisible();
  console.info('WF-5 catalogue, invoice issue and partial payment passed');

  // Portal: the linked patient pays the balance through (fake) Stripe Checkout.
  await owner.goto(`${clinic}/patients/${patientId}`);
  await owner.getByRole('button', { name: 'Invite to portal' }).click();
  await check(owner.getByText('Portal invitation sent.')).toBeVisible();
  const patient = await accept(browser, 'patient', `${web}/portal`);
  await patient.goto(`${web}/portal/invoices`);
  const card = patient.getByRole('region', { name: /^Invoice INV-/ });
  await check(card).toContainText('Amount due ₹2,000.00');
  await card.getByRole('button', { name: 'Pay' }).click();
  await check(patient).toHaveURL(`${web}/portal/invoices/${invoiceId}/paid`);
  await check(patient.getByText('Waiting for payment confirmation')).toBeVisible();
  expect(sql(`SELECT status FROM invoices WHERE id = '${invoiceId}'`)).toBe('partially_paid');

  const [paymentId, sessionId] = sql(
    `SELECT id || '|' || stripe_checkout_session_id FROM payments
     WHERE invoice_id = '${invoiceId}' AND method = 'stripe' AND status = 'pending'`,
  ).split('|');
  expect(sessionId).toMatch(/^cs_test_fake_[0-9a-f]{24}$/);
  const payload = JSON.stringify({
    id: `evt_test_wf5_${run}`,
    object: 'event',
    type: 'checkout.session.completed',
    livemode: false,
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: sessionId,
        object: 'checkout.session',
        amount_total: 200_000,
        currency: 'inr',
        payment_status: 'paid',
        payment_intent: `pi_test_wf5_${run}`,
        metadata: { organization_id: orgId, invoice_id: invoiceId, payment_id: paymentId },
      },
    },
  });
  const tampered = payload.replace('"amount_total":200000', '"amount_total":1');
  expect((await webhook(tampered, sign(payload))).status).toBe(400);
  expect((await webhook(payload, 't=1,v1=00')).status).toBe(400);
  expect(sql(`SELECT status FROM invoices WHERE id = '${invoiceId}'`)).toBe('partially_paid');
  const signature = sign(payload);
  const accepted = await webhook(payload, signature);
  expect(accepted.status).toBe(200);
  expect(await accepted.json()).toEqual({ received: true });
  const replay = await webhook(payload, signature);
  expect(replay.status).toBe(200);
  await check(patient.getByText('Payment received. Thank you.')).toBeVisible();
  expect(
    sql(`SELECT status || ':' || amount_paid_minor FROM invoices WHERE id = '${invoiceId}'`),
  ).toBe('paid:300000');
  expect(
    sql(
      `SELECT count(*) FROM audit_logs WHERE action = 'payment.succeeded'
       AND actor_type = 'webhook' AND organization_id = '${orgId}'`,
    ),
  ).toBe('1');
  await owner.goto(`${clinic}/billing/invoices/${invoiceId}`);
  await check(owner.getByLabel('Invoice totals')).toContainText('₹0.00');
  await check(owner.getByText('Online (Stripe)').first()).toBeVisible();
  expect(await patient.title()).toBe('Payment status | Clinik OS');
  expect(await owner.title()).toBe('Invoice | Clinik OS');
  console.info('WF-5 checkout, tampered and replayed webhooks, and webhook-only settlement passed');
});

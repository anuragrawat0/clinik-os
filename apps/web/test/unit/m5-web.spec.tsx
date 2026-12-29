import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, type Browser, type Page, type Route } from '@playwright/test';
import { afterAll, beforeAll, describe, expect as vitestExpect, it } from 'vitest';
import { safeCheckoutUrl } from '@/features/billing/portal-billing';
import { problemMessage } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { launchChromiumFixture, skipChromiumFixture } from './chromium-fixture';

type Schema = components['schemas'];
const origin = 'http://127.0.0.1:43195';
const id = (value: number) => `05000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const [org, branchId, userId, patientId, codeId, invoiceId, claimId, policyId, paymentId] =
  Array.from({ length: 9 }, (_, index) => id(index + 1));
const stamp = '2031-07-01T09:00:00.000Z';
const check = expect.configure({ timeout: 12_000 });
const fallback = 'Something went wrong. Please try again.';
const patientName = 'Synthetic Billing';

const me = (roles: Schema['MeResponseDto']['memberships'][number]['roles']) =>
  ({
    user: {
      id: userId,
      email: 'synthetic@example.test',
      fullName: 'Synthetic Front Desk',
      isPlatformAdmin: false,
      emailVerifiedAt: stamp,
    },
    memberships: [
      {
        organizationId: org,
        organizationName: 'Synthetic Clinic',
        organizationSlug: 'fixture',
        status: 'active',
        organizationStatus: 'active',
        roles,
      },
    ],
    patientProfiles: [],
  }) satisfies Schema['MeResponseDto'];

const organization = {
  id: org,
  name: 'Synthetic Clinic',
  status: 'active',
  slug: 'fixture',
  defaultTimezone: 'Asia/Kolkata',
  currency: 'INR',
  createdAt: stamp,
  updatedAt: stamp,
} satisfies Schema['OrganizationDto'];

const branch = {
  id: branchId,
  organizationId: org,
  name: 'Synthetic Branch',
  code: 'SYN',
  timezone: 'Asia/Kolkata',
  status: 'active',
  createdAt: stamp,
  updatedAt: stamp,
} satisfies Schema['BranchDto'];

const patient = {
  id: patientId,
  organizationId: org,
  mrn: 'MRN-000001',
  firstName: 'Synthetic',
  lastName: 'Billing',
  dateOfBirth: '1990-01-01',
  status: 'active',
  verificationStatus: 'verified',
  verifiedAt: stamp,
  verifiedBy: userId,
  sourceSystem: 'manual',
  deceasedAt: null,
  createdAt: stamp,
  updatedAt: stamp,
} satisfies Schema['PatientDto'];

const serviceCode = {
  id: codeId,
  code: 'CONS-01',
  name: 'Consultation',
  description: null,
  category: 'consultation',
  unitPriceMinor: 50_000,
  isActive: true,
} satisfies Schema['ServiceCodeDto'];

function invoice(overrides: Partial<Schema['InvoiceDto']> = {}): Schema['InvoiceDto'] {
  return {
    id: invoiceId,
    branchId,
    branch: 'Synthetic Branch',
    patientId,
    patientName,
    mrn: 'MRN-000001',
    invoiceNumber: 'INV-000007',
    status: 'issued',
    currency: 'INR',
    subtotalMinor: 100_000,
    discountMinor: 0,
    totalMinor: 100_000,
    amountPaidMinor: 0,
    balanceMinor: 100_000,
    overpaidMinor: 0,
    issuedAt: stamp,
    dueDate: null,
    version: 2,
    createdAt: stamp,
    appointmentId: null,
    notes: null,
    voidedAt: null,
    voidReason: null,
    items: [
      {
        id: id(20),
        serviceCodeId: codeId,
        description: 'Consultation',
        quantity: 2,
        unitPriceMinor: 50_000,
        lineSubtotalMinor: 100_000,
      },
    ],
    payments: [],
    claims: [],
    ...overrides,
  };
}

function portalInvoice(overrides: Partial<Schema['PortalInvoiceDto']> = {}) {
  return {
    id: invoiceId,
    organizationId: org,
    clinic: 'Synthetic Clinic',
    timezone: 'Asia/Kolkata',
    invoiceNumber: 'INV-000007',
    status: 'issued',
    issuedAt: stamp,
    dueDate: null,
    subtotalMinor: 123_450,
    discountMinor: 0,
    totalMinor: 123_450,
    amountPaidMinor: 0,
    balanceMinor: 123_450,
    payable: true,
    items: [
      {
        description: 'Consultation',
        quantity: 1,
        unitPriceMinor: 123_450,
        lineSubtotalMinor: 123_450,
      },
    ],
    claims: [],
    payments: [],
    ...overrides,
  } satisfies Schema['PortalInvoiceDto'];
}

interface Captured {
  method: string;
  path: string;
  body: unknown;
  headers: Record<string, string>;
}

type Handler = (
  request: Captured,
  reply: (json: unknown, status?: number) => Promise<void>,
  route: Route,
) => Promise<void> | void | Promise<unknown>;

describe.skipIf(skipChromiumFixture)('M5 Chromium billing and portal payment', () => {
  let browser: Browser;
  let bundle: string;

  beforeAll(async () => {
    ({ browser, bundle } = await launchChromiumFixture('./m5-browser-fixture.tsx'));
  }, 60_000);
  afterAll(async () => browser?.close());

  async function open(path: string, handler: Handler, calls: Captured[] = []): Promise<Page> {
    const page = await browser.newPage({ timezoneId: 'America/Los_Angeles' });
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const request = route.request();
      if (!url.pathname.startsWith('/api/') && url.pathname !== '/fixture.js')
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: '<meta charset="utf-8"><main id="root"></main><script src="/fixture.js"></script>',
        });
      if (url.pathname === '/fixture.js')
        return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: bundle });
      const captured: Captured = {
        method: request.method(),
        path: url.pathname + url.search,
        body: request.postData() ? JSON.parse(request.postData()!) : undefined,
        headers: await request.allHeaders(),
      };
      calls.push(captured);
      const reply = (json: unknown, status = 200) => route.fulfill({ status, json });
      await handler(captured, reply, route);
    });
    await page.goto(origin + path);
    return page;
  }

  const staffBase =
    (roles: Schema['MeResponseDto']['memberships'][number]['roles']) =>
    async (request: Captured, reply: (json: unknown, status?: number) => Promise<void>) => {
      if (request.path === '/api/v1/auth/me') await reply(me(roles));
      else if (request.path === `/api/v1/orgs/${org}`) await reply(organization);
      else if (request.path.startsWith(`/api/v1/orgs/${org}/branches`)) await reply([branch]);
      else return false;
      return true;
    };

  it('builds an invoice with live integer totals, field messages and a single-flight submit', async () => {
    const calls: Captured[] = [];
    let creates = 0;
    const base = staffBase([{ role: 'receptionist', branchId }]);
    const page = await open(
      '/o/fixture/billing/invoices/new',
      async (request, reply) => {
        if (await base(request, reply)) return;
        if (request.path.startsWith(`/api/v1/orgs/${org}/service-codes`))
          return reply([serviceCode] satisfies Schema['ServiceCodeDto'][]);
        if (request.path === `/api/v1/orgs/${org}/patients/search`)
          return reply({ items: [patient], nextCursor: null } satisfies Schema['PatientPageDto']);
        if (request.path === `/api/v1/orgs/${org}/invoices` && request.method === 'POST') {
          creates += 1;
          await new Promise((done) => setTimeout(done, 300));
          if (creates === 1) return reply({ code: 'PATIENT_NOT_VERIFIED' }, 422);
          return reply(invoice({ status: 'draft', invoiceNumber: null, issuedAt: null }), 201);
        }
        if (request.path === `/api/v1/orgs/${org}/invoices/${invoiceId}`)
          return reply(invoice({ status: 'draft', invoiceNumber: null, issuedAt: null }));
        return reply({ code: 'NOT_FOUND' }, 404);
      },
      calls,
    );
    await check(page.getByRole('heading', { name: 'New invoice' })).toBeVisible();
    await page.getByLabel('Name or MRN').fill('Synthetic');
    await page.getByRole('button', { name: 'Search' }).click();
    await page.getByRole('button', { name: 'Select MRN-000001' }).click();
    await page.getByLabel('Branch').selectOption(branchId);
    const line1 = page.getByRole('region', { name: 'Line 1' });
    await line1.getByLabel('Service').selectOption(codeId);
    await line1.getByLabel('Quantity').fill('3');
    await page.getByRole('button', { name: 'Add custom line' }).click();
    const line2 = page.getByRole('region', { name: 'Line 2' });
    await line2.getByLabel('Description').fill('Synthetic dressing');
    await line2.getByLabel('Unit price (₹)').fill('12.5');
    await line2.getByLabel('Quantity').fill('2');
    const totals = page.getByLabel('Totals');
    // 3 × ₹500.00 + 2 × ₹12.50 = ₹1,525.00, all in paise.
    await check(totals).toContainText('₹1,525.00');
    await page.getByLabel('Discount').fill('25');
    await check(totals).toContainText('₹1,500.00');
    await page.getByLabel('Discount').fill('2000');
    await check(
      page.getByText(problemMessage({ code: 'DISCOUNT_EXCEEDS_SUBTOTAL' })),
    ).toBeVisible();
    await page.getByLabel('Discount').fill('25');
    await line2.getByLabel('Quantity').fill('1.5');
    await page.getByRole('button', { name: 'Create draft' }).click();
    await check(line2.getByText(problemMessage({ code: 'INVALID_QUANTITY' }))).toBeVisible();
    vitestExpect(creates).toBe(0);
    await line2.getByLabel('Quantity').fill('2');
    // Double click: one request while the first is in flight.
    await page.getByRole('button', { name: 'Create draft' }).dblclick();
    await check(page.getByText(problemMessage({ code: 'PATIENT_NOT_VERIFIED' }))).toBeVisible();
    vitestExpect(creates).toBe(1);
    // The failed submit kept every value.
    await check(line2.getByLabel('Description')).toHaveValue('Synthetic dressing');
    await check(page.getByLabel('Discount')).toHaveValue('25');
    await page.getByRole('button', { name: 'Create draft' }).click();
    await check
      .poll(() => new URL(page.url()).pathname)
      .toBe(`/o/fixture/billing/invoices/${invoiceId}`);
    const created = calls.filter(
      ({ method, path }) => method === 'POST' && path === `/api/v1/orgs/${org}/invoices`,
    );
    vitestExpect(created.at(-1)!.body).toEqual({
      branchId,
      patientId,
      discountMinor: 2_500,
      items: [
        { serviceCodeId: codeId, quantity: 3 },
        { description: 'Synthetic dressing', unitPriceMinor: 1_250, quantity: 2 },
      ],
    });
    vitestExpect(await page.title()).toBe('New invoice | Clinik OS');
    await page.close();
  }, 60_000);

  it('records a payment with field messages and an overpayment warning, and voids with a reason', async () => {
    const calls: Captured[] = [];
    const base = staffBase([{ role: 'branch_manager', branchId }]);
    let current = invoice();
    const page = await open(
      `/o/fixture/billing/invoices/${invoiceId}`,
      async (request, reply) => {
        if (await base(request, reply)) return;
        const path = `/api/v1/orgs/${org}/invoices/${invoiceId}`;
        if (request.path === path) return reply(current);
        if (request.path === `${path}/payments`) {
          const { amountMinor } = request.body as { amountMinor: number };
          current = invoice({
            status: 'paid',
            amountPaidMinor: amountMinor,
            balanceMinor: 0,
            overpaidMinor: amountMinor - 100_000,
            payments: [
              {
                id: paymentId,
                amountMinor,
                method: 'cash',
                status: 'succeeded',
                insuranceClaimId: null,
                receivedAt: stamp,
                failureReason: null,
                needsRefund: true,
                createdAt: stamp,
              },
            ],
          });
          return reply(
            {
              payment: current.payments[0]!,
              invoice: current,
              overpayment: amountMinor > 100_000,
            } satisfies Schema['PaymentResultDto'],
            201,
          );
        }
        if (request.path === `${path}/void`) return reply({ code: 'INVOICE_HAS_PAYMENTS' }, 409);
        return reply({ code: 'NOT_FOUND' }, 404);
      },
      calls,
    );
    await check(page.getByRole('heading', { name: 'Invoice INV-000007' })).toBeVisible();
    await check(page.getByLabel('Invoice totals')).toContainText('₹1,000.00');
    await page.getByRole('button', { name: 'Void' }).click();
    const voidDialog = page.getByRole('dialog', { name: 'Void invoice' });
    await voidDialog.getByRole('button', { name: 'Void invoice' }).click();
    await check(voidDialog.getByText(problemMessage({ code: 'REASON_REQUIRED' }))).toBeVisible();
    await voidDialog.getByLabel('Reason').fill('Synthetic duplicate');
    await voidDialog.getByRole('button', { name: 'Void invoice' }).click();
    await check(
      voidDialog.getByText(problemMessage({ code: 'INVOICE_HAS_PAYMENTS' })),
    ).toBeVisible();
    await check(voidDialog.getByLabel('Reason')).toHaveValue('Synthetic duplicate');
    await voidDialog.getByRole('button', { name: 'Cancel' }).click();

    await page.getByRole('button', { name: 'Record payment' }).click();
    const dialog = page.getByRole('dialog', { name: 'Record payment' });
    await dialog.getByLabel('Amount').fill('12.345');
    await dialog.getByRole('button', { name: 'Record payment' }).click();
    await check(dialog.getByText(problemMessage({ code: 'INVALID_AMOUNT' }))).toBeVisible();
    await dialog.getByLabel('Amount').fill('1500');
    await check(dialog.getByText('more than the balance')).toContainText('₹500.00');
    await dialog.getByRole('button', { name: 'Record payment' }).click();
    await check(dialog.getByText('Overpaid by')).toContainText('₹500.00');
    vitestExpect(calls.find(({ path }) => path.endsWith('/payments'))!.body).toEqual({
      amountMinor: 150_000,
      method: 'cash',
    });
    await dialog.getByRole('button', { name: 'Done' }).click();
    await check(page.getByText('Refund due.')).toBeVisible();
    await check(page.getByRole('region', { name: 'Payments' })).toContainText('· refund due');
    vitestExpect(await page.title()).toBe('Invoice | Clinik OS');
    vitestExpect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
    await page.close();
  }, 60_000);

  it('shows the claim status timeline and requires a rejection reason', async () => {
    const base = staffBase([{ role: 'receptionist', branchId }]);
    const claim = {
      id: claimId,
      claimNumber: 'CLM-000003',
      invoiceId,
      invoiceNumber: 'INV-000007',
      patientId,
      patientName,
      insurancePolicyId: policyId,
      payerName: 'Synthetic Payer',
      payerReference: null,
      status: 'in_review',
      amountClaimedMinor: 60_000,
      amountApprovedMinor: null,
      overpaidMinor: 5_000,
      submittedAt: stamp,
      decidedAt: null,
      rejectionReason: null,
      notes: null,
      createdAt: stamp,
      timezone: 'Asia/Kolkata',
      timeline: [
        { status: 'draft', at: '2031-07-01T09:00:00.000Z' },
        { status: 'submitted', at: '2031-07-01T09:05:00.000Z' },
        { status: 'in_review', at: '2031-07-01T23:30:00.000Z' },
      ],
    } satisfies Schema['ClaimDto'];
    const calls: Captured[] = [];
    const page = await open(
      `/o/fixture/billing/claims/${claimId}`,
      async (request, reply) => {
        if (await base(request, reply)) return;
        if (request.path === `/api/v1/orgs/${org}/insurance-claims/${claimId}`) return reply(claim);
        return reply({ code: 'NOT_FOUND' }, 404);
      },
      calls,
    );
    const timeline = page.getByRole('region', { name: 'Status timeline' });
    await check(timeline.getByRole('listitem')).toHaveCount(3);
    await check(timeline).toContainText('In review');
    await check(timeline).toContainText('Jul 2, 2031, 5:00 AM');
    await check(page.getByText('The insurer paid ₹50.00 more than it approved.')).toBeVisible();
    await page.getByRole('button', { name: 'Mark rejected' }).click();
    const dialog = page.getByRole('dialog', { name: 'Record rejected' });
    await dialog.getByRole('button', { name: 'Record rejected' }).click();
    await check(dialog.getByText(problemMessage({ code: 'REASON_REQUIRED' }))).toBeVisible();
    vitestExpect(calls.some(({ path }) => path.endsWith('/record-decision'))).toBe(false);
    await page.close();
  }, 60_000);

  it('shows unpaid invoices on the dashboard', async () => {
    const base = staffBase([{ role: 'org_owner', branchId: null }]);
    const page = await open('/o/fixture', async (request, reply) => {
      if (await base(request, reply)) return;
      if (request.path.startsWith(`/api/v1/orgs/${org}/invoices?`)) {
        vitestExpect(request.path).toContain('unpaid=true');
        return reply({
          items: [{ ...invoice(), items: undefined, payments: undefined, claims: undefined }],
          nextCursor: null,
        });
      }
      return reply({ code: 'NOT_FOUND' }, 404);
    });
    const widget = page.getByRole('region', { name: 'Unpaid invoices' });
    await check(widget).toContainText('INV-000007');
    await check(widget).toContainText('₹1,000.00');
    await page.close();
  }, 60_000);

  it('pays from the portal through a checked redirect and polls until the webhook marks it paid', async () => {
    const calls: Captured[] = [];
    let polls = 0;
    const page = await open(
      '/portal/invoices',
      async (request, reply) => {
        if (request.path === '/api/v1/portal/invoices') return reply([portalInvoice()]);
        if (request.path === `/api/v1/portal/invoices/${invoiceId}/checkout`) {
          await new Promise((done) => setTimeout(done, 300));
          return reply(
            {
              checkoutUrl: `${origin}/portal/invoices/${invoiceId}/paid`,
            } satisfies Schema['CheckoutDto'],
            201,
          );
        }
        if (request.path === `/api/v1/portal/invoices/${invoiceId}`) {
          polls += 1;
          return reply(
            polls < 2
              ? portalInvoice()
              : portalInvoice({
                  status: 'paid',
                  amountPaidMinor: 123_450,
                  balanceMinor: 0,
                  payable: false,
                }),
          );
        }
        return reply({ code: 'NOT_FOUND' }, 404);
      },
      calls,
    );
    const card = page.getByRole('region', { name: 'Invoice INV-000007' });
    await check(card).toContainText('Amount due ₹1,234.50');
    await card.getByRole('button', { name: 'Pay' }).dblclick();
    await check.poll(() => new URL(page.url()).pathname).toBe(`/portal/invoices/${invoiceId}/paid`);
    const checkouts = calls.filter(({ path }) => path.endsWith('/checkout'));
    vitestExpect(checkouts).toHaveLength(1);
    vitestExpect(checkouts[0]!.body).toEqual({ amountMinor: 123_450 });
    vitestExpect(checkouts[0]!.headers['idempotency-key']).toMatch(/^\d+-\d+-\d+-\d+$/);
    await check(page.getByText('Waiting for payment confirmation')).toBeVisible();
    await check(page.getByText('Payment received. Thank you.')).toBeVisible();
    // The success page only reads.
    vitestExpect(
      calls.filter(({ method, path }) => method !== 'GET' && !path.endsWith('/checkout')),
    ).toEqual([]);
    vitestExpect(await page.title()).toBe('Payment status | Clinik OS');
    vitestExpect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
    await page.close();
  }, 60_000);

  it('refuses a checkout URL outside Stripe and this app, and maps checkout problems', async () => {
    let attempt = 0;
    const page = await open('/portal/invoices', async (request, reply) => {
      if (request.path === '/api/v1/portal/invoices') return reply([portalInvoice()]);
      if (request.path.endsWith('/checkout')) {
        attempt += 1;
        if (attempt === 1) return reply({ checkoutUrl: 'https://evil.example/pay' }, 201);
        return reply({ code: 'PAYMENT_PROVIDER_UNAVAILABLE' }, 503);
      }
      return reply({ code: 'NOT_FOUND' }, 404);
    });
    const card = page.getByRole('region', { name: 'Invoice INV-000007' });
    await card.getByRole('button', { name: 'Pay' }).click();
    await check(
      card.getByText(problemMessage({ code: 'PAYMENT_PROVIDER_UNAVAILABLE' })),
    ).toBeVisible();
    vitestExpect(new URL(page.url()).pathname).toBe('/portal/invoices');
    await card.getByRole('button', { name: 'Pay' }).click();
    await check(
      card.getByText(problemMessage({ code: 'PAYMENT_PROVIDER_UNAVAILABLE' })),
    ).toBeVisible();
    await page.close();
  }, 60_000);

  it('M7 shows the self-action message when a manual payment on the own chart is refused', async () => {
    const calls: Captured[] = [];
    const base = staffBase([{ role: 'branch_manager', branchId }]);
    const page = await open(
      `/o/fixture/billing/invoices/${invoiceId}`,
      async (request, reply) => {
        if (await base(request, reply)) return;
        const path = `/api/v1/orgs/${org}/invoices/${invoiceId}`;
        if (request.path === path) return reply(invoice());
        if (request.path === `${path}/payments`)
          return reply(
            {
              type: 'about:blank',
              title: 'FORBIDDEN',
              status: 403,
              detail: 'The request could not be completed.',
              instance: `${path}/payments`,
              code: 'SELF_ACTION_FORBIDDEN',
              requestId: 'request-1',
            },
            403,
          );
        return reply({ code: 'NOT_FOUND' }, 404);
      },
      calls,
    );
    await page.getByRole('button', { name: 'Record payment' }).click();
    const dialog = page.getByRole('dialog', { name: 'Record payment' });
    await dialog.getByLabel('Amount').fill('1000');
    await dialog.getByRole('button', { name: 'Record payment' }).click();
    await check(
      dialog.getByText(problemMessage({ code: 'SELF_ACTION_FORBIDDEN' }), { exact: true }),
    ).toBeVisible();
    await check(dialog.getByText("You don't have permission for this action.")).toHaveCount(0);
    vitestExpect(calls.filter(({ path }) => path.endsWith('/payments'))).toHaveLength(1);
    await page.close();
  }, 60_000);

  it('M7 dates portal payment history in the clinic zone, not the browser zone', async () => {
    // 23:30 UTC on 1 July is 16:30 on 1 July in Los Angeles and 05:00 on 2 July in Kolkata.
    const page = await open('/portal/invoices', async (request, reply) => {
      if (request.path === '/api/v1/portal/invoices')
        return reply([
          portalInvoice({
            status: 'partially_paid',
            amountPaidMinor: 50_000,
            balanceMinor: 73_450,
            payments: [
              {
                method: 'cash',
                status: 'succeeded',
                amountMinor: 50_000,
                date: '2031-07-01T23:30:00.000Z',
              },
            ],
          }),
        ] satisfies Schema['PortalInvoiceDto'][]);
      return reply({ code: 'NOT_FOUND' }, 404);
    });
    const history = page
      .getByRole('region', { name: 'Invoice INV-000007' })
      .getByRole('list', { name: 'Payment history' });
    await check(history.getByRole('listitem')).toHaveCount(1);
    await check(history).toContainText('Jul 2, 2031, 5:00 AM · cash · succeeded');
    await check(history).not.toContainText('Jul 1, 2031');
    await page.close();
  }, 60_000);
});

describe('M5 web contracts', () => {
  it('asks a patient who paid not to pay again, without promising a single charge', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/features/billing/portal-billing.tsx'),
      'utf8',
    );
    vitestExpect(source).toContain('If you have already paid, do not pay again.');
    vitestExpect(source).not.toContain('charged twice');
    vitestExpect(problemMessage({ code: 'INVOICE_NOT_PAYABLE_ONLINE' })).toContain(
      '₹0.50 to ₹99,99,999.99',
    );
    vitestExpect(problemMessage({ code: 'PAYMENT_CONFIRMING' })).toContain('Do not pay again');
  });

  it('only follows Stripe Checkout or this origin', () => {
    const here = 'http://127.0.0.1:3000';
    vitestExpect(safeCheckoutUrl('https://checkout.stripe.com/c/pay/cs_test_1', here)).toBe(
      'https://checkout.stripe.com/c/pay/cs_test_1',
    );
    vitestExpect(safeCheckoutUrl(`${here}/portal/invoices/x/paid`, here)).toBe(
      `${here}/portal/invoices/x/paid`,
    );
    for (const bad of [
      'http://checkout.stripe.com/c/pay',
      'https://checkout.stripe.com.evil.example/',
      'https://user:pass@checkout.stripe.com/',
      `${here}/login`,
      'javascript:alert(1)',
      'not a url',
    ])
      vitestExpect(safeCheckoutUrl(bad, here)).toBeNull();
  });

  it('keeps billing data out of storage, titles and logs, with static page titles only', () => {
    const src = resolve(process.cwd(), 'src');
    const walk = (directory: string): string[] =>
      readdirSync(directory).flatMap((name) => {
        const path = join(directory, name);
        return statSync(path).isDirectory() ? walk(path) : /\.tsx?$/.test(name) ? [path] : [];
      });
    const billing = [
      ...walk(join(src, 'features/billing')),
      ...walk(join(src, 'app/portal/invoices')),
      ...walk(join(src, 'app/(workspace)/o/[orgSlug]/billing')),
    ];
    vitestExpect(billing.length).toBeGreaterThanOrEqual(12);
    const titles: string[] = [];
    for (const path of billing) {
      const text = readFileSync(path, 'utf8');
      vitestExpect(text, path).not.toMatch(
        /localStorage|sessionStorage|document\.title|console\.|indexedDB|postMessage|generateMetadata/,
      );
      for (const [, title] of text.matchAll(/metadata = { title: '([^']+)'/g)) titles.push(title);
    }
    vitestExpect(titles.sort()).toEqual(
      [
        'Insurance claim | Clinik OS',
        'Insurance claims | Clinik OS',
        'Invoice | Clinik OS',
        'Invoices | Clinik OS',
        'My invoices | Clinik OS',
        'New invoice | Clinik OS',
        'Payment status | Clinik OS',
        'Services | Clinik OS',
      ].sort(),
    );
  });

  it('maps every billing problem code the API can return', () => {
    const directory = resolve(process.cwd(), '../api/src/modules/billing');
    const files = readdirSync(directory)
      .map((name) => join(directory, name))
      .filter((path) => statSync(path).isFile());
    const codes = new Set<string>();
    for (const path of files) {
      const source = readFileSync(path, 'utf8');
      for (const pattern of [
        /(?:conflict|unprocessable)\('([A-Z][A-Z0-9_]+)'\)/g,
        /code: '([A-Z][A-Z0-9_]+)'/g,
        /fieldError\('[A-Za-z]+', '([A-Z][A-Z0-9_]+)'\)/g,
        /^\s+[A-Za-z]+: '([A-Z][A-Z0-9_]+)',$/gm,
      ])
        for (const [, code] of source.matchAll(pattern)) if (code !== 'INR') codes.add(code);
    }
    vitestExpect(codes.size).toBeGreaterThan(25);
    vitestExpect([...codes].filter((code) => problemMessage({ code }) === fallback).sort()).toEqual(
      [],
    );
  });
});

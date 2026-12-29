// Opus M6 review probes for the web. Synthetic data only. Each `R6-…` id matches
// as-built/audits/2026-12-21-m6-review.md. Probes named "current behaviour" document a CONFIRMED
// finding and must be converted to the acceptance assertion in the report when the fix lands.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Browser, type Page, type Route } from '@playwright/test';
import { afterAll, beforeAll, describe, expect as check, it } from 'vitest';
import { problemMessage } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { launchChromiumFixture, skipChromiumFixture } from './chromium-fixture';

type Schema = components['schemas'];
const origin = 'http://127.0.0.1:43196';
const id = (value: number) => `06000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const [org, branchId, doctorId, appointmentId, invoiceId, patientId, userId] = Array.from(
  { length: 7 },
  (_, index) => id(index + 1),
);
const stamp = '2031-07-01T09:00:00.000Z';
const eventually = expect.configure({ timeout: 12_000 });
const fallback = 'Something went wrong. Please try again.';
// Long unbroken words are the usual cause of sideways scrolling on a phone.
const long = 'Synthetischerfachkrankenhausverbundname'.repeat(2);

// These leave out the clinic's time zone. The test that depends on it adds one.
const profile = (index: number, verified = true): Omit<Schema['LinkedProfileDto'], 'timezone'> => ({
  patientId: `profile-${index}`,
  patientName: `Synthetic Patient ${index}`,
  clinic: index === 1 ? long : 'Second Clinic',
  slug: `clinic-${index}`,
  verified,
});
const directory: Schema['ClinicDirectoryDto'] = {
  name: long,
  branches: [
    {
      id: branchId,
      name: 'Synthetic Branch',
      timezone: 'Asia/Kolkata',
      doctors: [{ id: doctorId, name: 'Synthetic Doctor', specialty: null }],
    },
  ],
};
const appointment: Schema['PortalAppointmentDto'] = {
  id: appointmentId,
  branch: long,
  doctor: 'Synthetic Doctor',
  timezone: 'Asia/Kolkata',
  visitMode: 'in_person',
  status: 'scheduled',
  canCancel: true,
  startsAt: '2031-07-09T04:30:00.000Z',
  endsAt: '2031-07-09T05:00:00.000Z',
  sessionId: null,
  clinicId: org,
};
const diagnosis: Schema['PortalDiagnosisDto'] = {
  display: 'SYNTHETICDIAGNOSIS',
  code: 'I10',
  codeSystem: 'icd10',
  clinicalStatus: 'active',
  onsetDate: null,
};
const prescription: Schema['PortalPrescriptionDto'] = {
  signedAt: stamp,
  status: 'active',
  items: [
    {
      medication: long,
      dose: '5 mg',
      route: 'oral',
      frequency: 'daily',
      durationDays: 5,
      instructions: 'With food',
      quantity: '10.00',
      refills: 0,
    },
  ],
};
const visit: Schema['PortalVisitDto'] = {
  startedAt: stamp,
  visitType: 'in_person',
  doctor: 'Synthetic Doctor',
  branch: 'Synthetic Branch',
  timezone: 'Asia/Kolkata',
  diagnoses: [diagnosis],
  prescriptions: [prescription],
  patientSummary: 'SYNTHETICSUMMARY',
};
const lab: Schema['PortalLabDto'] = {
  display: 'SYNTHETICLAB',
  effectiveAt: stamp,
  valueNumeric: '5.6',
  valueText: null,
  unit: '%',
  interpretation: 'normal',
  referenceLow: '4',
  referenceHigh: '6',
  reportId: id(20),
};
const invoice: Omit<Schema['PortalInvoiceDto'], 'timezone'> = {
  id: invoiceId,
  organizationId: org,
  clinic: long,
  invoiceNumber: 'INV-000007',
  status: 'issued',
  issuedAt: stamp,
  dueDate: null,
  subtotalMinor: 100_000,
  discountMinor: 0,
  totalMinor: 100_000,
  amountPaidMinor: 0,
  balanceMinor: 100_000,
  payable: true,
  items: [{ description: long, quantity: 1, unitPriceMinor: 100_000, lineSubtotalMinor: 100_000 }],
  claims: [],
  payments: [{ method: 'cash', status: 'succeeded', amountMinor: 100, date: stamp }],
};

type Call = { method: string; path: string; body?: unknown; key?: string };
type Reply = (json: unknown, status?: number) => Promise<void>;
type Handler = (call: Call, reply: Reply, route: Route) => Promise<void> | undefined;

const fixture = `
import { createRoot } from 'react-dom/client';
import css from '@/app/globals.css?inline';
import { Providers } from '@/components/providers';
import { PortalPaymentReturn } from '@/features/billing/portal-billing';
import { PatientChart } from '@/features/emr/patient-chart';
import { ClinicShell } from '@/features/m1/shell';
import { Portal } from '@/features/portal/portal';
import { Register } from '@/features/portal/register';
const style = document.createElement('style');
style.textContent = css;
document.head.append(style);
const parts = window.location.pathname.split('/');
const view = parts[1] === 'o'
  ? <ClinicShell slug={parts[2]}><PatientChart patientId={parts[4]} /></ClinicShell>
  : parts[3] === 'register' ? <Register slug={parts[2]} />
  : parts[4] === 'paid' ? <PortalPaymentReturn invoiceId={parts[3]} />
  : <Portal />;
createRoot(document.getElementById('root')!).render(<Providers>{view}</Providers>);
`;

describe('Opus M6 review: problem codes', () => {
  it('R6-W1 every code a portal, registration or verification route can return has a message', () => {
    for (const code of [
      'NOT_FOUND',
      'UNAUTHENTICATED',
      'CSRF_REJECTED',
      'RATE_LIMITED',
      'INVALID_REQUEST',
      'INVALID_TOKEN',
      'INVALID_CREDENTIALS',
      'PASSWORD_TOO_SHORT',
      'PASSWORD_TOO_LONG',
      'PASSWORD_TOO_COMMON',
      'PASSWORD_CONTAINS_EMAIL',
      'INVALID_PATIENT_BIRTH_DATE',
      'INVALID_PATIENT_EMAIL',
      'INVALID_PATIENT_PHONE',
      'IDEMPOTENCY_KEY_REQUIRED',
      'IDEMPOTENCY_KEY_REUSED',
      'APPOINTMENT_IN_PAST',
      'SLOT_TAKEN',
      'PATIENT_DOUBLE_BOOKED',
      'OUTSIDE_AVAILABILITY',
      'BRANCH_INACTIVE',
      'DOCTOR_INACTIVE',
      'DOCTOR_NOT_AT_BRANCH',
      'PATIENT_INACTIVE',
      'CANCELLATION_WINDOW_CLOSED',
      'FILE_NOT_AVAILABLE',
      'STORAGE_UNAVAILABLE',
      'INVOICE_NOT_PAYABLE',
      'INVOICE_NOT_PAYABLE_ONLINE',
      'BALANCE_CHANGED',
      'PAYMENT_CONFIRMING',
      'PAYMENT_PROVIDER_UNAVAILABLE',
      'CONCURRENT_UPDATE',
      'VIDEO_WINDOW_CLOSED',
      'VIDEO_SESSION_UNAVAILABLE',
      'DAILY_UNAVAILABLE',
      'REQUEST_FAILED',
      'SERVICE_UNAVAILABLE',
    ])
      check(problemMessage({ code }), code).not.toBe(fallback);
    check(problemMessage({ code: 'PATIENT_DOUBLE_BOOKED' })).not.toMatch(/^This patient already/);
  });
});

describe.skipIf(skipChromiumFixture)('Opus M6 review: portal in Chromium at 360 px', () => {
  // The browser fixture needs a file on disk that resolves React from this workspace. It exists
  // only while this suite runs, outside version control.
  const directoryPath = resolve(process.cwd(), 'node_modules', `.m6-review-${process.pid}`);
  let browser: Browser;
  let bundle: string;
  let axePath: string;

  beforeAll(async () => {
    mkdirSync(directoryPath, { recursive: true });
    const entry = join(directoryPath, 'fixture.tsx');
    writeFileSync(entry, fixture);
    ({ browser, bundle } = await launchChromiumFixture(pathToFileURL(entry).href));
    const root = createRequire(resolve(process.cwd(), '../../package.json'));
    const jsx = createRequire(
      createRequire(root.resolve('eslint-config-next')).resolve('eslint-plugin-jsx-a11y'),
    );
    axePath = jsx.resolve('axe-core/axe.min.js');
  }, 90_000);
  afterAll(async () => {
    await browser?.close();
    rmSync(directoryPath, { recursive: true, force: true });
  });

  async function open(path: string, handler: Handler, calls: Call[] = [], timezoneId?: string) {
    const page = await browser.newPage({ viewport: { width: 360, height: 740 }, timezoneId });
    await page.addInitScript({ path: axePath });
    await page.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/fixture.js')
        return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: bundle });
      if (!url.pathname.startsWith('/api/'))
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Clinik OS</title></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>',
        });
      const call: Call = {
        method: request.method(),
        path: url.pathname.replace('/api/v1', '') + url.search,
        body: request.postData() ? JSON.parse(request.postData()!) : undefined,
        key: request.headers()['idempotency-key'],
      };
      calls.push(call);
      const reply: Reply = (json, status = 200) => route.fulfill({ status, json });
      await (handler(call, reply, route) ?? portalData(call, reply));
    });
    await page.goto(origin + path);
    return page;
  }

  function portalData({ path }: Call, reply: Reply, profiles = [profile(1)]): Promise<void> {
    if (path === '/portal/profiles') return reply(profiles);
    if (/^\/portal\/orgs\/[^/]+$/.test(path)) return reply(directory);
    if (path.includes('/slots'))
      return reply({
        items: [
          { startsAt: appointment.startsAt, endsAt: appointment.endsAt, visitModes: ['in_person'] },
        ],
      });
    if (path.includes('/appointments'))
      return reply([
        appointment,
        { ...appointment, id: id(30), canCancel: false, visitMode: 'video', sessionId: id(31) },
      ]);
    if (path.endsWith('/visits'))
      return reply([visit, { startedAt: stamp, facility: long, diagnoses: [diagnosis] }]);
    if (path.endsWith('/diagnoses')) return reply([diagnosis]);
    if (path.endsWith('/prescriptions')) return reply([prescription]);
    if (path.endsWith('/lab-results')) return reply([lab]);
    if (path.endsWith('/invoices'))
      return reply([invoice, { ...invoice, id: id(8), status: 'void', payable: false }]);
    return reply({ code: 'NOT_FOUND' }, 404);
  }

  /** axe serious or critical, sideways scrolling, and PHI in the title, URL, history or storage. */
  async function audit(page: Page, step: string) {
    const found = await page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await Promise.allSettled(
        document
          .getAnimations()
          // Dialogs fade in with CSS animations; a skeleton pulses forever and is skipped.
          .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
          .map((animation) => animation.finished),
      );
      const { axe } = window as unknown as {
        axe: {
          run(): Promise<{
            violations: {
              impact: string;
              id: string;
              nodes: { html: string; failureSummary: string }[];
            }[];
          }>;
        };
      };
      const { violations } = await axe.run();
      return {
        serious: violations
          .filter(({ impact }) => impact === 'serious' || impact === 'critical')
          .map(
            ({ id, nodes }) =>
              `${id}: ${nodes.map((node) => node.html + node.failureSummary).join()}`,
          ),
        width: document.documentElement.scrollWidth,
        exposed: [
          document.title,
          window.location.href,
          JSON.stringify(window.history.state),
          JSON.stringify({ ...localStorage }),
          JSON.stringify({ ...sessionStorage }),
          document.cookie,
        ].join('\n'),
        databases: (await indexedDB.databases()).length,
      };
    });
    check(found.serious, step).toEqual([]);
    check(found.width, `${step} width`).toBeLessThanOrEqual(360);
    check(found.exposed, step).not.toMatch(/synthetic|profile-|INV-|I10|example\.test|1992/i);
    check(found.databases, step).toBe(0);
  }

  it('R6-W2 all five views fit 360 px with long names, pass axe, and keep data out of the title, URL and storage', async () => {
    const page = await open('/portal', () => undefined);
    const views = {
      Overview: 'Upcoming appointments',
      Appointments: 'All appointments',
      Records: 'SYNTHETICSUMMARY',
      Bills: 'All bills',
    };
    for (const [name, text] of Object.entries(views)) {
      await page.getByRole('button', { name, exact: true }).click();
      await eventually(page.getByText(text).first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      await audit(page, name);
    }
    await page.getByRole('button', { name: 'Book', exact: true }).click();
    await page.getByLabel('Branch').selectOption(branchId);
    await page.getByLabel('Doctor').selectOption(doctorId);
    await page.getByLabel('Visit mode').selectOption('in_person');
    // 04:30 UTC is 10:00 in the branch time zone, which the page must use and name.
    await eventually(page.getByText('Available times · Asia/Kolkata')).toBeVisible();
    await page.getByRole('button', { name: /10:00 AM$/ }).click();
    await eventually(page.getByRole('dialog')).toContainText('Asia/Kolkata');
    await audit(page, 'confirm');
    await page.close();
  }, 60_000);

  it('R6-W3 registration fits 360 px, sends once on a double click, and keeps typed values after a refusal', async () => {
    const calls: Call[] = [];
    let attempts = 0;
    const page = await open(
      '/portal/clinic-1/register',
      ({ method }, reply) => {
        if (method !== 'POST') return undefined;
        attempts += 1;
        return new Promise((done) => setTimeout(done, 200)).then(() =>
          attempts === 1 ? reply({ code: 'PASSWORD_TOO_COMMON' }, 422) : reply({ accepted: true }),
        );
      },
      calls,
    );
    const values = {
      'First name': 'Synthetic',
      'Last name': 'Reviewer',
      'Date of birth': '1992-02-21',
      Email: 'r6-web@example.test',
      'Phone with country code (optional)': '+919800000000',
      'Password (at least 12 characters)': 'password12345',
    };
    await eventually(page.getByLabel('First name')).toBeEnabled();
    await audit(page, 'register');
    for (const [label, value] of Object.entries(values))
      await page.getByLabel(label, { exact: true }).fill(value);
    await page.getByRole('button', { name: 'Register' }).dblclick();
    await eventually(page.getByRole('alert')).toContainText('Choose a less common password.');
    check(calls.filter(({ method }) => method === 'POST')).toHaveLength(1);
    for (const [label, value] of Object.entries(values))
      await eventually(page.getByLabel(label, { exact: true })).toHaveValue(value);
    await audit(page, 'register refused');
    await page.getByRole('button', { name: 'Register' }).click();
    await eventually(page.getByText(/Check your email for next steps/)).toBeVisible();
    await audit(page, 'register accepted');
    check(await page.getByRole('button', { name: /resend|new link|send again/i }).count()).toBe(1);
    await page.close();
  }, 60_000);

  async function toConfirm(page: Page) {
    await page.getByRole('button', { name: 'Book', exact: true }).click();
    await page.getByLabel('Branch').selectOption(branchId);
    await page.getByLabel('Doctor').selectOption(doctorId);
    await page.getByLabel('Visit mode').selectOption('in_person');
    await page.getByRole('button', { name: /10:00 AM$/ }).click();
  }

  it('R6-W4 booking sends once on a double click, keeps the choice, and retries with the same key', async () => {
    const calls: Call[] = [];
    let attempts = 0;
    const page = await open(
      '/portal',
      ({ method, path }, reply, route) => {
        if (method !== 'POST' || !path.endsWith('/appointments')) return undefined;
        attempts += 1;
        if (attempts === 1)
          return new Promise((done) => setTimeout(done, 200)).then(() => route.abort());
        if (attempts === 2) return reply({ code: 'SLOT_TAKEN' }, 409);
        return reply({ id: appointmentId, status: 'scheduled', version: 1 }, 201);
      },
      calls,
    );
    const posts = () => calls.filter(({ method }) => method === 'POST');
    const slots = () => calls.filter(({ path }) => path.includes('/slots')).length;
    await toConfirm(page);
    const confirm = page.getByRole('button', { name: 'Confirm booking' });
    await confirm.dblclick();
    await eventually(page.getByRole('alert')).toBeVisible();
    check(posts()).toHaveLength(1);
    await confirm.click();
    await eventually(page.getByRole('alert')).toContainText('This time was just booked.');
    check(posts()).toHaveLength(2);
    check(posts()[0]!.key).toMatch(/^[\x21-\x7e]{8,128}$/);
    check(posts()[1]!.key).toBe(posts()[0]!.key);
    check(posts()[0]!.body).toEqual({
      branchId,
      doctorId,
      visitMode: 'in_person',
      startsAt: appointment.startsAt,
    });
    const before = slots();
    await page.keyboard.press('Escape');
    await eventually(page.getByRole('button', { name: /10:00 AM$/ })).toBeHidden();
    await page.waitForTimeout(300);
    check(slots()).toBeGreaterThan(before);
    await eventually(page.getByLabel('Doctor')).toHaveValue(doctorId);
    await page.close();
  }, 60_000);

  it('R6-W5 cancelling sends once on a double click and shows why it was refused', async () => {
    const calls: Call[] = [];
    const page = await open(
      '/portal',
      ({ path }, reply) =>
        path.endsWith('/cancel')
          ? new Promise((done) => setTimeout(done, 200)).then(() =>
              reply({ code: 'CANCELLATION_WINDOW_CLOSED' }, 422),
            )
          : undefined,
      calls,
    );
    await page.getByRole('button', { name: 'Cancel appointment' }).click();
    await audit(page, 'cancel dialog');
    await page.getByRole('button', { name: 'Yes, cancel' }).dblclick();
    await eventually(page.getByRole('alert')).toContainText('Online cancellation is closed.');
    check(calls.filter(({ path }) => path.endsWith('/cancel'))).toHaveLength(1);
    await page.close();
  }, 60_000);

  it('R6-W6 switching clinics drops the previous clinic’s data, and an ended session leaves the portal', async () => {
    const calls: Call[] = [];
    let ended = false;
    const page = await open(
      '/portal',
      ({ path }, reply) => {
        if (ended) return reply({ code: 'UNAUTHENTICATED' }, 401);
        if (path === '/portal/profiles') return reply([profile(1), profile(2, false)]);
        if (path.includes('/profile-2/')) return reply([]);
        return undefined;
      },
      calls,
    );
    await page.getByRole('button', { name: long }).click();
    await page.getByRole('button', { name: 'Records', exact: true }).click();
    await eventually(page.getByText('SYNTHETICSUMMARY')).toBeVisible();
    await page.getByRole('button', { name: 'Switch clinic' }).click();
    await page.getByRole('button', { name: 'Second Clinic' }).click();
    await eventually(page.getByText('Your details will be confirmed')).toBeVisible();
    await page.getByRole('button', { name: 'Records', exact: true }).click();
    await eventually(page.getByText('No completed visits yet.')).toBeVisible();
    check(await page.locator('body').innerText()).not.toMatch(/SYNTHETIC(SUMMARY|LAB|DIAGNOSIS)/);
    ended = true;
    await page.getByRole('button', { name: 'Bills', exact: true }).click();
    await eventually(page).toHaveURL(/\/login\?reason=session-ended$/);
    await page.close();
  }, 60_000);

  it('R6-W7 the payment page keeps the invoice through 304 polls and then shows the settlement', async () => {
    let polls = 0;
    const page = await open(`/portal/invoices/${invoiceId}/paid`, ({ path }, _reply, route) => {
      if (path !== `/portal/invoices/${invoiceId}`) return undefined;
      polls += 1;
      const paid = { ...invoice, status: 'paid', balanceMinor: 0, payable: false } as const;
      if (polls === 2 || polls === 3) {
        check(route.request().headers()['if-none-match']).toBe('rev-1');
        return route.fulfill({ status: 304 });
      }
      return route.fulfill({
        json: polls === 1 ? invoice : paid,
        headers: { 'X-Invoice-Revision': polls === 1 ? 'rev-1' : 'rev-2' },
      });
    });
    await eventually(page.getByText('Waiting for payment confirmation')).toBeVisible();
    await expect(page.getByText('Payment received. Thank you.')).toBeVisible({ timeout: 30_000 });
    check(polls).toBeGreaterThanOrEqual(4);
    await page.close();
  }, 60_000);

  it('M7 dates portal prescriptions, labs and legacy visits in the clinic zone, not the browser zone', async () => {
    // 23:30 UTC on 1 July is 16:30 on 1 July in Los Angeles and 05:00 on 2 July in Kolkata.
    const late = '2031-07-01T23:30:00.000Z';
    const linked = { ...profile(1), timezone: 'Asia/Kolkata' } satisfies Schema['LinkedProfileDto'];
    const page = await open(
      '/portal',
      (call, reply) => {
        if (call.path === '/portal/profiles') return reply([linked]);
        if (call.path.endsWith('/visits'))
          return reply([
            { startedAt: late, facility: 'Synthetic Facility', diagnoses: [] },
          ] satisfies Schema['PortalVisitDto'][]);
        if (call.path.endsWith('/prescriptions'))
          return reply([
            { ...prescription, signedAt: late },
          ] satisfies Schema['PortalPrescriptionDto'][]);
        if (call.path.endsWith('/lab-results'))
          return reply([{ ...lab, effectiveAt: late }] satisfies Schema['PortalLabDto'][]);
        return undefined;
      },
      [],
      'America/Los_Angeles',
    );
    await page.getByRole('button', { name: 'Records', exact: true }).click();
    await eventually(page.getByText('Signed Wed, Jul 2, 2031, 5:00 AM · active')).toBeVisible();
    await eventually(
      page.getByText('SYNTHETICLAB').locator('xpath=..').getByText('Wed, Jul 2, 2031, 5:00 AM'),
    ).toBeVisible();
    await eventually(
      page.getByRole('heading', { level: 3, name: 'Wed, Jul 2, 2031, 5:00 AM' }),
    ).toBeVisible();
    await eventually(page.getByText(/Jul 1, 2031/)).toHaveCount(0);
    await page.close();
  }, 60_000);

  it('R6-04 "Record access" labels a patient’s own read "Patient (self)"', async () => {
    const page = await open(`/o/fixture/patients/${patientId}/record`, ({ path }, reply) => {
      if (path === '/auth/me')
        return reply({
          user: {
            id: userId,
            email: 'synthetic@example.test',
            fullName: 'Synthetic Owner',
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
              roles: [{ role: 'org_owner', branchId: null }],
            },
          ],
          patientProfiles: [],
        } satisfies Schema['MeResponseDto']);
      if (path === `/orgs/${org}`)
        return reply({
          id: org,
          name: 'Synthetic Clinic',
          status: 'active',
          slug: 'fixture',
          defaultTimezone: 'UTC',
          currency: 'INR',
          createdAt: stamp,
          updatedAt: stamp,
        } satisfies Schema['OrganizationDto']);
      if (path === `/orgs/${org}/patients/${patientId}`)
        return reply({ id: patientId, mrn: 'MRN-000001' });
      if (path.startsWith(`/orgs/${org}/audit-logs`))
        return reply({
          nextCursor: null,
          items: [
            {
              id: '1',
              occurredAt: stamp,
              actorUserId: userId,
              actorType: 'user',
              actorLabel: 'Patient (self)',
              actorName: null,
              action: 'clinical.read',
              resourceType: 'video_chat',
              resourceId: null,
              outcome: 'success',
              changedFields: null,
              branchId: null,
            },
          ],
        } satisfies Schema['AuditLogPageDto']);
      return reply([]);
    });
    const panel = page.getByLabel('Who accessed this record');
    await eventually(panel.getByRole('listitem')).toContainText('Patient (self)');
    check(await panel.innerText()).not.toContain('Clinic member');
    await page.close();
  }, 60_000);
});

// Fix verification, 2026-12-21. Appended after the builder's review fixes.
describe('Opus M6 fix verification: problem codes', () => {
  it('R6-V10 staff receive a direct inactive record message', () => {
    const message = problemMessage({ code: 'PATIENT_INACTIVE' });
    check(message).toBe('This patient record is inactive.');
    check(message).not.toMatch(/Contact the clinic/);
    check(problemMessage({ code: 'PENDING_BOOKING_LIMIT' })).toMatch(/three upcoming/);
  });
});

// The redesigned landing page, workspace shell, Dashboard and Today (D71), with the real stylesheet.
// Synthetic data only. The appointment mock applies the API's own range rules.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, type Browser, type Page } from '@playwright/test';
import { afterAll, afterEach, beforeAll, describe, expect as check, it } from 'vitest';
import type { components } from '@/lib/api-client/schema';
import { launchChromiumFixture, skipChromiumFixture } from './chromium-fixture';

type Schema = components['schemas'];
type Appointment = Schema['AppointmentDto'];
type Role = { role: string; branchId: string | null };
type Call = { path: string; query: URLSearchParams };

const origin = 'http://clinik.test';
const id = (value: number) => `07100000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const [org, mainBranch, westBranch, userId, doctorId, colleagueId, invoiceId] = Array.from(
  { length: 7 },
  (_, index) => id(index + 1),
);
const api = `/api/v1/orgs/${org}`;
const maxRangeMs = 31 * 86_400_000;
const owner: Role[] = [{ role: 'org_owner', branchId: null }];
const inMain = (role: string): Role[] => [{ role, branchId: mainBranch }];

let next = 100;
function visit(startsAt: string, values: Partial<Appointment> = {}): Appointment {
  const start = new Date(startsAt);
  return {
    id: id(next++),
    doctorId,
    branchId: mainBranch,
    patientId: id(50),
    seriesId: null,
    patientName: 'Synthetic Orchid',
    doctorName: 'Dr Synthetic Rao',
    branchName: 'Main',
    timezone: 'Asia/Kolkata',
    visitMode: 'in_person',
    status: 'scheduled',
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 15 * 60_000).toISOString(),
    reason: null,
    version: 1,
    ...values,
  };
}

const doctor = (values: Partial<Schema['DoctorDto']> = {}): Schema['DoctorDto'] => ({
  id: doctorId,
  organizationId: org,
  userId,
  displayName: 'Dr Synthetic Rao',
  specialty: null,
  registrationNumber: null,
  bio: null,
  defaultSlotMinutes: 15,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...values,
});

const now = '2026-12-24T04:45:00.000Z';
const encounterId = id(70);
const encounterApi = `${api}/encounters/${encounterId}`;
const visitAnswers = {
  [encounterApi]: {
    id: encounterId,
    patientId: id(50),
    doctorId,
    branchId: mainBranch,
    appointmentId: id(71),
    encounterType: 'in_person',
    status: 'open',
    startedAt: '2026-12-24T04:32:00.000Z',
    endedAt: null,
    closedAt: null,
    timezone: 'Asia/Kolkata',
    mrn: 'MRN-000214',
    canAuthor: true,
    currentNote: null,
    draft: {
      id: id(72),
      version: 1,
      status: 'draft',
      amendmentReason: null,
      signedAt: null,
      updatedAt: now,
      etag: '"1"',
      subjective: 'Synthetic complaint',
      objective: '',
      assessment: '',
      plan: '',
    },
  },
  [`${encounterApi}/diagnoses`]: [
    {
      id: id(73),
      encounterId,
      codeSystem: 'icd10',
      code: 'J30.9',
      display: 'Allergic rhinitis',
      abatementDate: null,
      clinicalStatus: 'active',
      verificationStatus: 'confirmed',
    },
  ],
  [`${encounterApi}/prescriptions`]: [
    {
      id: id(74),
      status: 'draft',
      signedAt: null,
      notes: null,
      items: [
        {
          id: id(75),
          medicationDisplay: 'Synthetic medicine',
          dose: '10 mg',
          route: 'by mouth',
          frequency: 'once a day',
          durationDays: 7,
          quantity: '7',
          refills: 0,
          instructions: null,
        },
      ],
    },
  ],
  [`${encounterApi}/lab-orders`]: [
    {
      id: id(76),
      status: 'ordered',
      priority: 'urgent',
      clinicalNotes: null,
      orderedAt: now,
      tests: [
        {
          id: id(77),
          labOrderId: id(76),
          status: 'pending',
          loincCode: '58410-2',
          testName: 'Complete blood count',
          results: [],
        },
      ],
    },
  ],
  [`${encounterApi}/patient-summary`]: { text: '', releasedAt: null, canEdit: true },
  [`${encounterApi}/soap-notes`]: [],
};

const profileApi = `/api/v1/portal/profiles/${id(50)}`;
const portalVisit = {
  id: id(80),
  branch: 'Main',
  doctor: 'Dr Synthetic Rao',
  timezone: 'Asia/Kolkata',
  visitMode: 'in_person',
  status: 'scheduled',
  canCancel: true,
  startsAt: '2026-12-29T09:30:00.000Z',
  endsAt: '2026-12-29T09:45:00.000Z',
  sessionId: null,
  clinicId: org,
};
const portalAnswers = {
  '/api/v1/portal/profiles': [
    {
      patientId: id(50),
      patientName: 'Synthetic Patient',
      clinic: 'Lotus Clinic',
      timezone: 'Asia/Kolkata',
      slug: 'lotus',
      verified: true,
    },
  ],
  [`${profileApi}/appointments`]: [
    portalVisit,
    {
      ...portalVisit,
      id: id(81),
      visitMode: 'video',
      status: 'confirmed',
      sessionId: id(82),
      startsAt: now,
    },
  ],
  [`${profileApi}/invoices`]: [
    {
      id: invoiceId,
      organizationId: org,
      clinic: 'Lotus Clinic',
      timezone: 'Asia/Kolkata',
      invoiceNumber: 'INV-000038',
      status: 'issued',
      issuedAt: now,
      dueDate: null,
      subtotalMinor: 80_000,
      discountMinor: 0,
      totalMinor: 80_000,
      amountPaidMinor: 30_000,
      balanceMinor: 50_000,
      payable: true,
      items: [
        {
          description: 'Consultation',
          quantity: 1,
          unitPriceMinor: 80_000,
          lineSubtotalMinor: 80_000,
        },
      ],
      claims: [{ claimNumber: 'CLM-000012', status: 'submitted' }],
      payments: [{ method: 'cash', status: 'succeeded', amountMinor: 30_000, date: now }],
    },
  ],
  [`${profileApi}/lab-results`]: [
    {
      display: 'Synthetic test',
      effectiveAt: now,
      valueNumeric: '13.4',
      valueText: null,
      unit: 'g/dL',
      interpretation: 'normal',
      referenceLow: '12',
      referenceHigh: '16',
      reportId: null,
    },
  ],
};

const unpaid = {
  id: invoiceId,
  invoiceNumber: 'INV-000041',
  patientName: 'Synthetic Orchid',
  status: 'partially_paid',
  balanceMinor: 40_000,
};
const settled = [
  { ...unpaid, id: id(86), invoiceNumber: 'INV-000035', status: 'paid', balanceMinor: 0 },
  { ...unpaid, id: id(87), invoiceNumber: null, status: 'draft', balanceMinor: 15_000 },
];

describe.skipIf(skipChromiumFixture)('UI redesign in Chromium', { timeout: 20_000 }, () => {
  let browser: Browser;
  let bundle: string;
  let css: string;
  let axePath: string;
  const pages: Page[] = [];

  beforeAll(async () => {
    ({ browser, bundle, css } = await launchChromiumFixture('./ui-redesign-fixture.tsx'));
    const root = createRequire(resolve(process.cwd(), '../../package.json'));
    const jsx = createRequire(
      createRequire(root.resolve('eslint-config-next')).resolve('eslint-plugin-jsx-a11y'),
    );
    axePath = jsx.resolve('axe-core/axe.min.js');
  }, 90_000);
  afterEach(async () => {
    await Promise.all(pages.splice(0).map((page) => page.close()));
  });
  afterAll(async () => {
    await browser?.close();
  });

  async function open(
    path: string,
    {
      roles = owner,
      platform = false,
      memberships = 1,
      visits = [],
      doctors = [doctor()],
      timezone = 'Asia/Kolkata',
      browserZone = 'UTC',
      now = '2026-12-24T04:45:00.000Z',
      width = 1440,
      height = 900,
      answers = {},
      fail = () => false,
    }: {
      roles?: Role[];
      platform?: boolean;
      memberships?: number;
      visits?: Appointment[];
      doctors?: Schema['DoctorDto'][];
      timezone?: string;
      browserZone?: string;
      now?: string;
      width?: number;
      height?: number;
      /** Response bodies by path, for the pages beyond the Dashboard and Today. */
      answers?: Record<string, unknown>;
      fail?: (call: Call) => boolean;
    } = {},
  ) {
    const calls: Call[] = [];
    const page = await browser.newPage({
      viewport: { width, height },
      timezoneId: browserZone,
      reducedMotion: 'reduce',
    });
    pages.push(page);
    page.setDefaultTimeout(5_000);
    await page.clock.setFixedTime(new Date(now));
    await page.addInitScript({ path: axePath });
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/fixture.js')
        return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: bundle });
      if (url.pathname === '/fixture.css')
        return route.fulfill({ contentType: 'text/css; charset=utf-8', body: css });
      if (!url.pathname.startsWith('/api/'))
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>Clinik OS</title><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>',
        });
      const call = { path: url.pathname, query: url.searchParams };
      calls.push(call);
      if (fail(call)) return route.fulfill({ status: 503, json: { code: 'SERVICE_UNAVAILABLE' } });
      if (Object.hasOwn(answers, url.pathname))
        return route.fulfill({ json: answers[url.pathname] });
      if (url.pathname === '/api/v1/auth/me')
        return route.fulfill({
          json: {
            user: {
              id: userId,
              email: 'staff@example.test',
              fullName: 'Synthetic Staff',
              isPlatformAdmin: platform,
              emailVerifiedAt: now,
            },
            memberships: Array.from({ length: memberships }, (_, index) => ({
              organizationId: index ? id(90 + index) : org,
              organizationName: index ? `Clinic ${index + 1}` : 'Lotus Clinic',
              organizationSlug: index ? `clinic-${index + 1}` : 'lotus',
              status: 'active',
              organizationStatus: 'active',
              roles,
            })),
            patientProfiles: [],
          },
        });
      if (url.pathname === `${api}/branches`)
        return route.fulfill({
          json: [
            { id: mainBranch, name: 'Main', code: 'MAIN', status: 'active', timezone },
            { id: westBranch, name: 'West', code: 'WEST', status: 'active', timezone },
          ],
        });
      if (url.pathname === `${api}/appointments`) {
        const from = Date.parse(url.searchParams.get('from')!);
        const to = Date.parse(url.searchParams.get('to')!);
        if (!(from < to) || to - from > maxRangeMs)
          return route.fulfill({ status: 400, json: { code: 'INVALID_REQUEST' } });
        return route.fulfill({
          json: visits.filter(
            ({ branchId, startsAt, endsAt }) =>
              branchId === url.searchParams.get('branchId') &&
              Date.parse(startsAt) < to &&
              Date.parse(endsAt) > from,
          ),
        });
      }
      const detail = visits.find((item) => url.pathname === `${api}/appointments/${item.id}`);
      if (detail) return route.fulfill({ json: detail });
      if (url.pathname === `${api}/doctors`)
        return route.fulfill({ json: { items: doctors, nextCursor: null } });
      if (url.pathname === `${api}/invoices`)
        return route.fulfill({
          json: {
            // The API's rule for `unpaid`.
            items: [settled[0]!, unpaid, settled[1]!].filter(
              ({ status }) =>
                url.searchParams.get('unpaid') !== 'true' ||
                ['issued', 'partially_paid'].includes(status),
            ),
            nextCursor: null,
          },
        });
      if (url.pathname === `${api}/my-open-visits`) return route.fulfill({ json: [] });
      if (url.pathname === '/api/v1/admin/organizations')
        return route.fulfill({
          json: {
            items: [
              { id: org, name: 'Lotus Clinic', status: 'active' },
              { id: id(98), name: 'Fern Clinic', status: 'suspended' },
            ],
            nextCursor: null,
          },
        });
      return route.fulfill({ status: 404, json: { code: 'NOT_FOUND' } });
    });
    await page.goto(origin + path);
    return { page, calls };
  }

  /** axe serious or critical findings, and sideways page scrolling. */
  async function audit(page: Page, step: string) {
    const found = await page.evaluate(async () => {
      await document.fonts.ready;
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
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    check(found.serious, step).toEqual([]);
    check(found.overflow, `${step} sideways scroll`).toBeLessThanOrEqual(0);
  }

  const appointmentCalls = (calls: Call[]) =>
    calls.filter(({ path }) => path === `${api}/appointments`);
  const spans = (calls: Call[]) =>
    appointmentCalls(calls).map(({ query }) => `${query.get('from')} ${query.get('to')}`);
  const tile = (page: Page, label: string) =>
    page
      .getByRole('region', { name: 'Today at a glance' })
      .locator('div')
      .filter({ has: page.getByText(label, { exact: true }) })
      .last()
      .locator('dd');

  describe('landing page', () => {
    it.each([360, 768, 1440])('makes no API call and links to sign-in at %i px', async (width) => {
      const { page, calls } = await open('/', { width });
      await expect(
        page.getByRole('heading', { level: 1, name: 'Run every branch from one calendar' }),
      ).toBeVisible();
      for (const link of await page.getByRole('link', { name: /sign in/i }).all())
        await expect(link).toHaveAttribute('href', '/login');
      await expect(page.getByRole('link', { name: /sign in/i })).toHaveCount(4);
      await expect(page.locator('body')).not.toContainText(
        /foundation|milestone|\bM0\b|PostgreSQL|API|local development|database/i,
      );
      const branch = page.getByText('Main branch', { exact: true });
      if (width < 640) await expect(branch).toBeHidden();
      else await expect(branch).toBeVisible();
      // The previews are pictures: nothing in them reaches a screen reader.
      const tree = await page.locator('body').ariaSnapshot();
      check(tree).not.toMatch(/Rohan Das|Kavya Iyer|Dev Malhotra|Hello, Dev/);
      await page.getByRole('link', { name: "I'm a patient" }).click();
      await expect(
        page.getByRole('heading', { name: 'Patients can help themselves' }),
      ).toBeInViewport();
      check(calls).toEqual([]);
      await audit(page, `landing ${width}`);
    });
  });

  describe('workspace shell', () => {
    it.each([
      [
        'org_owner',
        ['Dashboard', 'Calendar', 'Patients', 'Verification queue', 'Doctors'],
        ['Invoices', 'Claims', 'Services'],
        ['Branches', 'Members', 'Audit log', 'Settings'],
      ],
      [
        'org_admin',
        ['Dashboard', 'Calendar', 'Patients', 'Verification queue', 'Doctors'],
        ['Invoices', 'Claims', 'Services'],
        ['Branches', 'Members', 'Audit log', 'Settings'],
      ],
      [
        'branch_manager',
        ['Dashboard', 'Calendar', 'Patients', 'Verification queue', 'Doctors'],
        ['Invoices', 'Claims', 'Services'],
        ['Branches', 'Members'],
      ],
      ['doctor', ['Dashboard', 'Today', 'Calendar', 'Patients', 'Doctors'], ['Services'], []],
      [
        'receptionist',
        ['Dashboard', 'Today', 'Calendar', 'Patients', 'Verification queue', 'Doctors'],
        ['Invoices', 'Claims', 'Services'],
        [],
      ],
    ])('groups the sidebar for %s', async (role, daily, billing, clinic) => {
      const { page } = await open('/o/lotus', {
        roles: role.startsWith('org_') ? [{ role, branchId: null }] : inMain(role),
      });
      const nav = page.getByRole('navigation', { name: 'Clinic navigation' });
      await expect(nav.getByRole('link')).toHaveText([...daily, ...billing, ...clinic]);
      await expect(nav.getByRole('group', { name: 'Billing' }).getByRole('link')).toHaveText(
        billing,
      );
      const clinicGroup = nav.getByRole('group', { name: 'Clinic' });
      if (clinic.length) await expect(clinicGroup.getByRole('link')).toHaveText(clinic);
      else {
        await expect(clinicGroup).toHaveCount(0);
        await expect(nav.getByText('Clinic', { exact: true })).toHaveCount(0);
      }
      await expect(nav.getByRole('link', { name: 'Dashboard' })).toHaveAttribute(
        'aria-current',
        'page',
      );
    });

    it('keeps focus inside the phone drawer and returns it on Escape', async () => {
      const { page } = await open('/o/lotus', { width: 390 });
      await expect(page.getByRole('navigation', { name: 'Clinic navigation' })).toHaveCount(0);
      const button = page.getByRole('button', { name: 'Open menu' });
      await button.focus();
      await page.keyboard.press('Enter');
      const drawer = page.getByRole('dialog', { name: 'Menu' });
      await expect(drawer.getByRole('navigation', { name: 'Clinic navigation' })).toBeVisible();
      await audit(page, 'open drawer 390');
      const visited = new Set<string>();
      for (let press = 0; press < 20; press++) {
        await page.keyboard.press('Tab');
        const [inside, name] = await drawer.evaluate((element) => [
          element.contains(document.activeElement),
          document.activeElement?.getAttribute('aria-label') ??
            document.activeElement?.textContent ??
            '',
        ]);
        check(inside, `Tab ${press + 1}`).toBe(true);
        visited.add(String(name));
      }
      check([...visited]).toEqual(expect.arrayContaining(['Close menu', 'Dashboard', 'Settings']));
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();
      await expect(button).toBeFocused();
    });

    it('closes the phone drawer after a link and when the window becomes wide', async () => {
      const { page } = await open('/o/lotus', { width: 390 });
      const button = page.getByRole('button', { name: 'Open menu' });
      const drawer = page.getByRole('dialog', { name: 'Menu' });
      await page.evaluate(() =>
        document.addEventListener('click', (event) => {
          if ((event.target as Element).closest('a')) event.preventDefault();
        }),
      );
      await button.click();
      await drawer.getByRole('link', { name: 'Patients' }).click();
      await expect(drawer).toBeHidden();
      await button.click();
      await expect(drawer).toBeVisible();
      await page.setViewportSize({ width: 1024, height: 900 });
      await expect(drawer).toBeHidden();
      await expect(page.getByRole('navigation', { name: 'Clinic navigation' })).toBeVisible();
    });

    it('keeps every item in the account menu and adds the assigned roles', async () => {
      const { page } = await open('/o/lotus', { roles: inMain('branch_manager') });
      const summary = page.locator('summary').filter({ hasText: 'Synthetic Staff' });
      await summary.click();
      await expect(page.getByText('staff@example.test')).toBeVisible();
      await expect(page.getByRole('list', { name: 'Your roles' })).toHaveText(
        'Branch manager, Main',
      );
      await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
      await audit(page, 'account menu');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: 'Sign out' })).toBeHidden();
      await expect(summary).toBeFocused();
    });

    it.each([0, 1])('shows platform administration with %i clinic memberships', async (count) => {
      const { page } = await open('/admin/organizations', { platform: true, memberships: count });
      const nav = page.getByRole('navigation', { name: 'Platform administration' });
      await expect(nav.getByRole('link')).toHaveText(['Organizations']);
      await expect(page.getByRole('combobox', { name: 'Switch clinic' })).toHaveCount(count);
      const table = page.getByRole('table', { name: 'Organizations' });
      await expect(table.getByRole('row')).toHaveText([
        'NameStatus',
        'Lotus ClinicActive',
        'Fern ClinicSuspended',
      ]);
      // The name and its status sit on one line.
      const [name, status] = await Promise.all(
        [table.getByText('Lotus Clinic'), table.getByText('Active')].map((part) =>
          part.boundingBox(),
        ),
      );
      const middle = (box: typeof name) => box!.y + box!.height / 2;
      check(Math.abs(middle(name) - middle(status))).toBeLessThanOrEqual(1);
      await audit(page, 'platform');
    });
  });

  describe('shared controls', () => {
    it('gives field borders at least 3:1 on white and on the page background', async () => {
      const { page } = await open('/o/lotus');
      const ratios = await page.evaluate(() => {
        const luminance = (token: string) => {
          // A new element each time: changing a colour would start a transition.
          const probe = document.createElement('i');
          probe.style.color = `var(${token})`;
          document.body.append(probe);
          const [red, green, blue] = getComputedStyle(probe)
            .color.match(/\d+/g)!
            .map((channel) => {
              const value = Number(channel) / 255;
              return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
            });
          return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
        };
        const contrast = (one: number, two: number) =>
          (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
        return ['--card', '--background'].map((surface) =>
          contrast(luminance('--input'), luminance(surface)),
        );
      });
      for (const ratio of ratios) check(ratio).toBeGreaterThanOrEqual(3);
      // The branch picker really uses the token.
      await expect(page.getByRole('combobox', { name: 'Branch' })).toHaveCSS(
        'border-top-color',
        'rgb(122, 139, 133)',
      );
    });
  });

  describe('dashboard', () => {
    // 24 December in Kolkata starts at 18:30 UTC on the 23rd. The browser is still on the 23rd.
    const kolkata = {
      now: '2026-12-23T19:00:00.000Z',
      browserZone: 'America/Los_Angeles',
      visits: [
        visit('2026-12-23T18:29:00Z', { status: 'completed' }), // 23:59 on the 23rd
        visit('2026-12-23T18:30:00Z', { status: 'completed' }), // 00:00 on the 24th
        visit('2026-12-23T18:45:00Z', { status: 'checked_in' }),
        visit('2026-12-24T03:30:00Z', { status: 'checked_in', visitMode: 'video' }),
        visit('2026-12-24T05:00:00Z', { status: 'confirmed', visitMode: 'video' }),
        visit('2026-12-24T06:00:00Z', { status: 'cancelled', visitMode: 'video' }),
        visit('2026-12-24T07:00:00Z', { status: 'no_show' }),
        visit('2026-12-24T18:15:00Z', { patientName: 'Synthetic Lotus' }), // 23:45 on the 24th
        visit('2026-12-24T18:30:00Z'), // 00:00 on the 25th
        visit('2026-12-24T05:00:00Z', { branchId: westBranch }),
      ],
    } as const;

    it('counts the branch day near midnight and leaves out cancelled and missed visits', async () => {
      const { page, calls } = await open('/o/lotus', { ...kolkata, visits: [...kolkata.visits] });
      await expect(
        page.getByRole('paragraph').filter({ hasText: /^Thursday, 24 December$/ }),
      ).toBeVisible();
      await expect(tile(page, 'Visits today')).toHaveText('5');
      await expect(tile(page, 'Waiting to be seen')).toHaveText('2');
      await expect(tile(page, 'Completed')).toHaveText('1');
      await expect(tile(page, 'Video visits')).toHaveText('2');
      const week = page.getByRole('table', { name: 'Visits this week' });
      await expect(week.getByRole('row')).toHaveText([
        'DayVisitsIn personVideo',
        'Monday, 21 December000',
        'Tuesday, 22 December000',
        'Wednesday, 23 December110',
        'Thursday, 24 December532',
        'Friday, 25 December110',
        'Saturday, 26 December000',
        'Sunday, 27 December000',
      ]);
      const month = page.getByRole('table', { name: 'Visits per day in December' });
      await expect(month.locator('[aria-current=date]')).toContainText(
        '24 December, 5 visits, Busy',
      );
      await expect(month.getByText('25 December, 1 visit, Quiet')).toHaveCount(1);
      await expect(month.getByText('26 December, 0 visits', { exact: true })).toHaveCount(1);
      // One request covers the month and the week inside it.
      check(spans(calls)).toEqual(['2026-11-30T18:30:00.000Z 2026-12-31T18:30:00.000Z']);
      const upcoming = page.getByRole('region', { name: 'Next visits' }).getByRole('listitem');
      await expect(upcoming).toHaveText([
        /9:00 AM.*Dr Synthetic Rao, video.*Checked in/,
        /10:30 AM.*, video.*Confirmed/,
        /11:45 PM.*Synthetic Lotus/,
      ]);
      await page.getByRole('combobox', { name: 'Branch' }).focus();
      await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'West' });
      await expect(tile(page, 'Visits today')).toHaveText('1');
      await expect(page.getByRole('combobox', { name: 'Branch' })).toBeFocused();
    });

    it('splits a 31-day month that gains an hour, and reads a week that crosses the month', async () => {
      const zone = { timezone: 'Europe/London', now: '2026-10-01T09:00:00.000Z' };
      const { page, calls } = await open('/o/lotus', {
        ...zone,
        browserZone: 'Asia/Kolkata',
        visits: [
          visit('2026-09-28T09:00:00Z', { timezone: zone.timezone }),
          visit('2026-10-01T10:00:00Z', { timezone: zone.timezone }),
          // Starts on the 16th and ends on the 17th, so both halves return it.
          visit('2026-10-16T22:50:00Z', { timezone: zone.timezone }),
          visit('2026-10-31T23:30:00Z', { timezone: zone.timezone }), // GMT again
        ],
      });
      const month = page.getByRole('table', { name: 'Visits per day in October' });
      await expect(month.getByText('16 October, 1 visit, Quiet')).toHaveCount(1);
      await expect(month.getByText('17 October, 0 visits', { exact: true })).toHaveCount(1);
      await expect(month.getByText('31 October, 1 visit, Quiet')).toHaveCount(1);
      const week = page.getByRole('table', { name: 'Visits this week' });
      await expect(week.getByRole('row', { name: 'Monday, 28 September' })).toContainText('110');
      await expect(week.getByRole('row', { name: 'Thursday, 1 October' })).toContainText('110');
      check(spans(calls).sort()).toEqual([
        '2026-09-27T23:00:00.000Z 2026-10-04T23:00:00.000Z',
        '2026-09-30T23:00:00.000Z 2026-10-16T23:00:00.000Z',
        '2026-10-16T23:00:00.000Z 2026-11-01T00:00:00.000Z',
      ]);
      await expect(page.getByRole('alert')).toHaveCount(0);
    });

    it('shows plain totals to a doctor whose colleague has an unknown visit type', async () => {
      const { page } = await open('/o/lotus', {
        roles: inMain('doctor'),
        visits: [
          visit('2026-12-24T05:00:00Z'),
          visit('2026-12-24T05:30:00Z', { visitMode: 'video' }),
          visit('2026-12-24T06:00:00Z', {
            doctorId: colleagueId,
            doctorName: 'Dr Synthetic Nair',
            patientId: null,
            visitMode: null,
            version: null,
          }),
        ],
      });
      await expect(tile(page, 'Visits today')).toHaveText('3');
      await expect(page.getByText('Video visits', { exact: true })).toHaveCount(0);
      const week = page.getByRole('region', { name: 'Visits this week' });
      await expect(week.getByRole('row', { name: 'Thursday, 24 December' })).toHaveText(
        'Thursday, 24 December3',
      );
      await expect(week.getByText(/in person|video/i)).toHaveCount(0);
      await expect(page.getByRole('region', { name: 'Unpaid invoices' })).toHaveCount(0);
    });

    it('keeps the split when only a cancelled visit has an unknown type', async () => {
      const { page } = await open('/o/lotus', {
        roles: inMain('doctor'),
        visits: [
          visit('2026-12-24T05:00:00Z'),
          visit('2026-12-24T06:00:00Z', { visitMode: null, status: 'cancelled' }),
        ],
      });
      await expect(tile(page, 'Visits today')).toHaveText('1');
      await expect(tile(page, 'Video visits')).toHaveText('0');
    });

    it.each([
      ['a member with no staff role', { roles: [] as Role[] }],
      ['a platform administrator with a membership', { platform: true }],
    ])('requests nothing for %s', async (_, options) => {
      const { page, calls } = await open('/o/lotus', options);
      await expect(page.getByRole('heading', { level: 1, name: 'Lotus Clinic' })).toBeVisible();
      await page.waitForLoadState('networkidle');
      check(calls.map(({ path }) => path)).toEqual(['/api/v1/auth/me']);
      for (const name of ['Today at a glance', 'Visits this week', 'Next visits'])
        await expect(page.getByRole('region', { name })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Open calendar' })).toHaveCount(0);
    });

    it('reports a failed week without hiding the other sections', async () => {
      const { page } = await open('/o/lotus', {
        now: '2026-10-01T09:00:00.000Z',
        visits: [visit('2026-10-01T10:00:00Z')],
        fail: ({ path, query }) =>
          path === `${api}/appointments` && query.get('from') === '2026-09-27T18:30:00.000Z',
      });
      const week = page.getByRole('region', { name: 'Visits this week' });
      await expect(week.getByRole('alert')).toBeVisible();
      await expect(page.getByRole('alert')).toHaveCount(1);
      await expect(tile(page, 'Visits today')).toHaveText('1');
      await expect(page.getByRole('region', { name: 'Unpaid invoices' })).toContainText('₹400.00');
    });

    it('describes empty sections', async () => {
      const { page } = await open('/o/lotus');
      for (const text of ['No visits this week.', 'No visits this month.', 'No more visits today.'])
        await expect(page.getByText(text)).toBeVisible();
      await expect(tile(page, 'Visits today')).toHaveText('0');
    });

    it('says that unpaid invoices cover all branches when a branch picker is shown', async () => {
      const label = 'From all branches you can see';
      const { page } = await open('/o/lotus');
      const invoices = page.getByRole('region', { name: 'Unpaid invoices' });
      await expect(invoices.getByText(label)).toBeVisible();
      await expect(invoices.getByRole('heading')).toHaveText('Unpaid invoices');
      const failed = await open('/o/lotus', { fail: ({ path }) => path === `${api}/branches` });
      await expect(failed.page.getByRole('region', { name: 'Unpaid invoices' })).toBeVisible();
      await expect(failed.page.getByText(label)).toHaveCount(0);
    });

    it('asks for unpaid invoices only', async () => {
      const { page, calls } = await open('/o/lotus');
      const table = page.getByRole('table', { name: 'Unpaid invoices' });
      await expect(table.getByRole('link')).toHaveText(['INV-000041']);
      const requests = calls.filter(({ path }) => path === `${api}/invoices`);
      check(requests.length).toBeGreaterThan(0);
      for (const { query } of requests) check(query.get('unpaid')).toBe('true');
    });

    it.each([360, 390])('shows a whole unpaid invoice at %i px', async (width) => {
      const { page } = await open('/o/lotus', { width });
      const table = page.getByRole('table', { name: 'Unpaid invoices' });
      const row = table.getByRole('row').nth(1);
      await expect(table.getByRole('columnheader')).toHaveText([
        'Invoice',
        'Patient',
        'Status',
        'Balance',
      ]);
      await expect(row.getByRole('link', { name: 'INV-000041' })).toHaveAttribute(
        'href',
        `/o/lotus/billing/invoices/${invoiceId}`,
      );
      for (const text of ['INV-000041', 'Synthetic Orchid', 'Partially paid', '₹400.00']) {
        const cell = row.getByRole('cell').filter({ hasText: text });
        await expect(cell).toHaveCount(1);
        const box = (await cell.boundingBox())!;
        check(box.x, text).toBeGreaterThanOrEqual(0);
        check(box.x + box.width, text).toBeLessThanOrEqual(width);
      }
      // Two lines: number and balance, then patient and status.
      const top = async (index: number) =>
        (await row.getByRole('cell').nth(index).boundingBox())!.y;
      const [number, patient, status, balance] = await Promise.all([0, 1, 2, 3].map(top));
      check(Math.max(number!, balance!)).toBeLessThan(Math.min(patient!, status!));
      const scrolls = await table.evaluate(
        ({ parentElement }) => parentElement!.scrollWidth - parentElement!.clientWidth,
      );
      check(scrolls).toBe(0);
    });

    it.each([
      [390, ['Next visits', 'Visits this week', 'Unpaid invoices', 'Visits this month']],
      [1440, ['Visits this week', 'Unpaid invoices', 'Visits this month', 'Next visits']],
    ])(
      'orders the sections the same on screen and in the document at %i px',
      async (width, names) => {
        const { page } = await open('/o/lotus', { width });
        await expect(page.getByRole('link', { name: 'INV-000041' })).toBeVisible();
        const sections = await page.getByRole('main').evaluate((main) =>
          [...main.querySelectorAll('section[aria-label]')].map((section) => ({
            name: section.getAttribute('aria-label'),
            top: section.getBoundingClientRect().top,
          })),
        );
        check(sections.map(({ name }) => name)).toEqual(['Today at a glance', ...names]);
        const tops = sections.map(({ top }) => top);
        if (width === 390) check(tops).toEqual([...tops].sort((one, two) => one - two));
      },
    );

    it.each([360, 390, 768, 1440])('passes axe and fits at %i px', async (width) => {
      const { page } = await open('/o/lotus', { ...kolkata, visits: [...kolkata.visits], width });
      await expect(tile(page, 'Visits today')).toHaveText('5');
      await expect(page.getByRole('link', { name: 'INV-000041' })).toBeVisible();
      await audit(page, `dashboard ${width}`);
    });
  });

  describe('today', () => {
    const visits = [
      visit('2026-12-24T05:00:00Z', { status: 'scheduled', reason: 'Synthetic reason' }),
      visit('2026-12-24T03:30:00Z', { status: 'completed', patientName: 'Synthetic Lotus' }),
      visit('2026-12-24T06:00:00Z', {
        status: 'confirmed',
        visitMode: 'video',
        doctorId: colleagueId,
        doctorName: 'Dr Synthetic Nair',
        patientName: 'Synthetic Marigold',
      }),
    ];

    it('groups rows by doctor in time order with the visit type and status in words', async () => {
      const { page } = await open('/o/lotus/today', { roles: inMain('receptionist'), visits });
      await expect(page.getByRole('heading', { level: 3 })).toHaveText([
        'Dr Synthetic Rao',
        'Dr Synthetic Nair',
      ]);
      await expect(page.getByRole('main').getByRole('listitem')).toHaveText([
        /9:00 AM.*Synthetic Lotus.*In person.*Completed.*Lab status/,
        /10:30 AM.*Synthetic Orchid.*In person.*Scheduled.*Confirm.*Check in/,
        /11:30 AM.*Synthetic Marigold.*Video.*Confirmed/,
      ]);
      await expect(page.getByRole('link', { name: 'Book appointment' })).toHaveAttribute(
        'href',
        '/o/lotus/calendar',
      );
      await page.getByRole('button', { name: 'Synthetic Orchid' }).click();
      const drawer = page.getByRole('dialog', { name: 'Appointment' });
      await expect(drawer).toContainText('Synthetic reason');
      await expect(drawer.getByRole('button')).toHaveText(['Close']);
      await audit(page, 'today drawer');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: 'Synthetic Orchid' })).toBeFocused();
    });

    it('offers booking only to users who can book in the branch', async () => {
      const colleague = doctor({ id: colleagueId, userId: id(60) });
      const roles = inMain('doctor');
      const link = (page: Page) => page.getByRole('link', { name: 'Book appointment' });
      const other = await open('/o/lotus/today', { roles, visits, doctors: [colleague] });
      await expect(other.page.getByRole('heading', { name: 'Dr Synthetic Rao' })).toBeVisible();
      await other.page.waitForLoadState('networkidle');
      await expect(link(other.page)).toHaveCount(0);
      const own = await open('/o/lotus/today', { roles, visits, doctors: [colleague, doctor()] });
      await expect(link(own.page)).toBeVisible();
    });

    it.each([360, 390, 768, 1440])('passes axe and fits at %i px', async (width) => {
      const { page } = await open('/o/lotus/today', {
        roles: inMain('receptionist'),
        visits,
        width,
      });
      await expect(page.getByRole('button', { name: 'Check in' })).toBeVisible();
      await audit(page, `today ${width}`);
    });
  });

  describe('visit workspace', () => {
    it.each([390, 1440])('passes axe and fits at %i px', async (width) => {
      const { page } = await open(`/o/lotus/encounters/${encounterId}`, {
        roles: inMain('doctor'),
        answers: visitAnswers,
        width,
      });
      const main = page.getByRole('main');
      await expect(main.getByText('MRN-000214')).toBeVisible();
      await expect(main.getByText('Synthetic medicine')).toBeVisible();
      await expect(main.getByText('Complete blood count · Pending')).toBeVisible();
      await expect(page.getByRole('textbox', { name: 'Subjective' })).toHaveValue(
        'Synthetic complaint',
      );
      const box = async (name: string) =>
        (await page.getByRole('heading', { name, exact: true }).boundingBox())!;
      const [note, diagnoses, prescriptions, labs, summary] = [
        await box('SOAP note'),
        await box('Diagnoses'),
        await box('Prescriptions'),
        await box('Lab orders'),
        await box('Visit summary'),
      ];
      // The note stands beside the other cards on a wide screen and above them on a phone.
      if (width === 1440) {
        check(diagnoses.x).toBeGreaterThan(note.x + 400);
        check(diagnoses.y).toBeLessThan(note.y + 50);
      } else {
        check(diagnoses.x).toBe(note.x);
        check(diagnoses.y).toBeGreaterThan(note.y);
      }
      const order = [diagnoses, prescriptions, labs, summary].map(({ y }) => y);
      check(order).toEqual([...order].sort((one, two) => one - two));
      await audit(page, `visit ${width}`);
    });

    const openVisit = (width: number, height: number, answers: Record<string, unknown> = {}) =>
      open(`/o/lotus/encounters/${encounterId}`, {
        roles: inMain('doctor'),
        answers: { ...visitAnswers, ...answers },
        width,
        height,
      });
    const noteCard = (page: Page) => page.getByRole('region', { name: 'SOAP note', exact: true });
    const toEnd = (page: Page) =>
      page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));

    it('keeps the whole note in view beside the other cards in a tall window', async () => {
      const { page } = await openVisit(1440, 1000);
      await expect(page.getByRole('heading', { name: 'Visit summary' })).toBeVisible();
      await toEnd(page);
      check(await page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
      await expect(noteCard(page)).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole('button', { name: 'Sign SOAP note' })).toBeInViewport({
        ratio: 1,
      });
    });

    // An amendment shows the signed note above the draft, which is taller than this window.
    const visitBody = visitAnswers[encounterApi] as { draft: Record<string, unknown> };
    const long = 'Synthetic finding. '.repeat(20);
    const amended = {
      [encounterApi]: {
        ...visitBody,
        currentNote: {
          ...visitBody.draft,
          id: id(78),
          status: 'signed',
          signedAt: now,
          subjective: long,
          objective: long,
          assessment: long,
          plan: long,
        },
        draft: { ...visitBody.draft, version: 2, amendmentReason: 'Synthetic reason' },
      },
    };
    it.each([
      ['a draft', {}],
      ['an amendment', amended],
    ])('reaches Sign SOAP note in a 768 px high window with %s', async (_, answers) => {
      const { page } = await openVisit(1440, 768, answers);
      await expect(page.getByRole('heading', { name: 'Visit summary' })).toBeVisible();
      const sign = page.getByRole('button', { name: 'Sign SOAP note' });
      const inPage = (await sign.boundingBox())!;
      // Scroll only as far as the note itself needs, not to the end of the longer column.
      await page.mouse.move(700, 400);
      await page.mouse.wheel(0, Math.max(0, inPage.y + inPage.height + 24 - 768));
      await expect(sign).toBeInViewport({ ratio: 1 });
      await sign.click({ trial: true });
    });

    it('scrolls a note that has grown too tall for the window', async () => {
      const { page } = await openVisit(1440, 1000);
      await expect(noteCard(page)).toHaveCSS('position', 'sticky');
      await page.getByRole('textbox', { name: 'Plan' }).evaluate((field) => {
        field.style.height = '700px';
      });
      await expect(noteCard(page)).toHaveCSS('position', 'static');
      await page.setViewportSize({ width: 1440, height: 1600 });
      await expect(noteCard(page)).toHaveCSS('position', 'sticky');
      await page.setViewportSize({ width: 390, height: 1600 });
      await expect(noteCard(page)).toHaveCSS('position', 'static');
    });

    it.each([360, 390])('shows the diagnosis picker in full at %i px', async (width) => {
      const { page } = await openVisit(width, 844);
      const picker = page.getByRole('combobox', { name: 'ICD-10 diagnosis' });
      await expect(picker.locator('option:checked')).toHaveText('Choose a diagnosis');
      const { text, room } = await picker.evaluate((select: HTMLSelectElement) => {
        const style = getComputedStyle(select);
        const pen = document.createElement('canvas').getContext('2d')!;
        pen.font = style.font;
        return {
          text: pen.measureText(select.selectedOptions[0]!.text).width,
          room: select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        };
      });
      check(text).toBeGreaterThan(80);
      // The arrow takes up to 20 px of the room.
      check(room - 20).toBeGreaterThanOrEqual(text);
      const [select, add, form] = [
        (await picker.boundingBox())!,
        (await page.getByRole('button', { name: 'Add diagnosis' }).boundingBox())!,
        (await page.locator('form').filter({ has: picker }).boundingBox())!,
      ];
      check(select.width).toBe(form.width);
      check(add.y).toBeGreaterThanOrEqual(select.y + select.height);
    });
  });

  describe('video room', () => {
    const roomApi = `${api}/appointments/${id(71)}`;
    const sessionApi = `${api}/video-sessions/${id(82)}`;
    const roomUrl = 'https://synthetic.daily.co/room?t=synthetic';
    const answers = {
      ...visitAnswers,
      [`${roomApi}/video-session`]: {
        id: id(82),
        organizationId: org,
        clinic: 'Lotus Clinic',
        branch: 'Main',
        timezone: 'Asia/Kolkata',
        startsAt: now,
        opensAt: '2026-12-24T04:35:00.000Z',
        closesAt: '2026-12-24T05:30:00.000Z',
        serverNow: now,
        state: 'live',
        videoMode: 'daily',
        canStart: false,
        canChat: true,
        visitStarted: true,
      },
      [`${roomApi}/encounter`]: visitAnswers[encounterApi],
      [`${sessionApi}/token`]: { roomUrl },
      [`${sessionApi}/messages`]: { items: [], nextCursor: null, hasMore: false },
      [`${sessionApi}/chart`]: {
        mrn: 'MRN-000214',
        timezone: 'Asia/Kolkata',
        allergies: [],
        problems: [],
        medications: [],
        timeline: [],
        labs: [],
        vitals: [],
      },
    };

    async function join(width: number, height: number) {
      const { page } = await open(`/o/lotus/appointments/${id(71)}/room`, {
        roles: inMain('doctor'),
        answers,
        width,
        height,
      });
      let loads = 0;
      let reads = 0;
      // A new server time on each read makes the room render again, as it does in use.
      await page.route(`**${roomApi}/video-session`, (route) =>
        route.fulfill({
          json: {
            ...answers[`${roomApi}/video-session`],
            serverNow: new Date(Date.parse(now) + ++reads * 3_000).toISOString(),
          },
        }),
      );
      await page.route('https://synthetic.daily.co/**', (route) => {
        loads++;
        return route.fulfill({ contentType: 'text/html', body: '<title>Synthetic call</title>' });
      });
      await page.getByRole('button', { name: 'Join video' }).click();
      const frame = page.locator('iframe');
      await expect(frame).toHaveAttribute('src', roomUrl);
      await expect(page.getByRole('textbox', { name: 'Subjective' })).toBeVisible();
      return {
        page,
        frame,
        call: page.getByRole('region', { name: 'Video call' }),
        count: () => loads,
      };
    }

    it.each([
      [1440, 900],
      [1024, 768],
      [1440, 480],
    ])('keeps the call in view and the frame untouched at %i by %i px', async (width, height) => {
      const { page, frame, call, count } = await join(width, height);
      const before = (await frame.elementHandle())!;
      await before.evaluate((element) => {
        const seen = window as unknown as { moves: number };
        seen.moves = 0;
        new MutationObserver((changes) => {
          for (const { addedNodes, removedNodes } of changes)
            for (const node of [...addedNodes, ...removedNodes])
              if (node.contains(element)) seen.moves++;
        }).observe(document.body, { childList: true, subtree: true });
      });
      const end = page.getByRole('button', { name: 'Complete visit' });
      const max = await page.evaluate(
        () => document.documentElement.scrollHeight - window.innerHeight,
      );
      check(max).toBeGreaterThan(400);
      await page.evaluate((top) => window.scrollTo(0, top), max / 2);
      await expect(call).toBeInViewport({ ratio: 1 });
      await page.evaluate((top) => window.scrollTo(0, top), max);
      await expect(end).toBeInViewport({ ratio: 1 });
      await expect(call).toBeInViewport({ ratio: 1 });
      await expect(frame).toBeInViewport({ ratio: 1 });
      // The room is read again every three seconds. By the second answer the first is on screen.
      for (let read = 0; read < 2; read++)
        await page.waitForResponse((response) => response.url().endsWith('/video-session'));
      check(await frame.evaluate((element, first) => element === first, before)).toBe(true);
      check(await page.evaluate(() => (window as unknown as { moves: number }).moves)).toBe(0);
      check(count()).toBe(1);
      // The compact note scrolls with the side panel.
      await expect(page.getByRole('region', { name: 'SOAP note', exact: true })).toHaveCSS(
        'position',
        'static',
      );
    });

    it('stacks the call and the side panel on a phone', async () => {
      const { page, call } = await join(390, 844);
      await expect(call).toHaveCSS('position', 'static');
      await audit(page, 'room 390');
    });
  });

  describe('patient portal', () => {
    it.each([390, 1440])('passes axe and fits at %i px', async (width) => {
      const { page } = await open('/portal', { answers: portalAnswers, width });
      await expect(page.getByRole('heading', { level: 1, name: 'Lotus Clinic' })).toBeVisible();
      await expect(page.getByText('₹500.00').first()).toBeVisible();
      const nav = page.getByRole('navigation', { name: 'Patient portal' });
      await expect(nav.getByRole('button')).toHaveText([
        'Overview',
        'Book',
        'Appointments',
        'Records',
        'Bills',
      ]);
      const bar = (await nav.boundingBox())!;
      if (width === 390) check(bar.y + bar.height).toBe(900);
      else check(bar.y).toBeLessThan(200);
      for (const button of await nav.getByRole('button').all())
        check((await button.boundingBox())!.height).toBeGreaterThanOrEqual(56);
      // This patient has one clinic.
      await expect(page.getByRole('button', { name: 'Switch clinic' })).toHaveCount(0);
      await audit(page, `portal ${width}`);
    });

    it('never covers a focused control with the phone tab bar', async () => {
      const { page } = await open('/portal', { answers: portalAnswers, width: 390, height: 500 });
      await expect(page.getByText('₹500.00').first()).toBeVisible();
      const nav = page.getByRole('navigation', { name: 'Patient portal' });
      const top = (await nav.boundingBox())!.y;
      let controls = 0;
      for (let press = 0; press < 30; press++) {
        await page.keyboard.press('Tab');
        const focus = await page.evaluate(() => {
          const element = document.activeElement!;
          return {
            name: element.textContent ?? '',
            inBar: !!element.closest('nav'),
            page: element === document.body,
            bottom: element.getBoundingClientRect().bottom,
          };
        });
        if (focus.inBar || focus.page) break;
        controls++;
        check(focus.bottom, focus.name).toBeLessThanOrEqual(top);
      }
      check(controls).toBeGreaterThan(3);
      // A control that starts behind the bar moves out from under it when it gets focus.
      const hidden = await page.getByRole('main').evaluate((main, barTop) => {
        const covered: string[] = [];
        let tried = 0;
        for (const control of main.querySelectorAll<HTMLElement>('a, button')) {
          (document.activeElement as HTMLElement).blur();
          window.scrollTo(0, 0);
          window.scrollBy(0, control.getBoundingClientRect().top - barTop - 5);
          const before = control.getBoundingClientRect();
          if (before.bottom <= barTop || before.bottom > window.innerHeight) continue;
          tried++;
          control.focus();
          if (control.getBoundingClientRect().bottom > barTop)
            covered.push(control.textContent ?? '');
        }
        return { tried, covered };
      }, top);
      check(hidden.tried).toBeGreaterThan(1);
      check(hidden.covered).toEqual([]);
      // The end of the page is not hidden either.
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      const end = await page
        .getByRole('main')
        .evaluate((main) => main.lastElementChild!.getBoundingClientRect().bottom);
      check(end).toBeLessThanOrEqual(top);
    });
  });

  describe('lists', () => {
    const invoice = {
      ...unpaid,
      branch: 'Main',
      branchId: mainBranch,
      mrn: 'MRN-000214',
      totalMinor: 90_000,
    };
    const answers = {
      [api]: { id: org, name: 'Lotus Clinic', slug: 'lotus', defaultTimezone: 'Asia/Kolkata' },
      [`${api}/invoices`]: { items: [invoice], nextCursor: null },
      [`${api}/insurance-claims`]: [
        {
          id: id(85),
          claimNumber: 'CLM-000012',
          invoiceNumber: 'INV-000041',
          patientName: 'Synthetic Orchid',
          payerName: 'Synthetic Health',
          status: 'submitted',
          amountClaimedMinor: 30_000,
          amountApprovedMinor: null,
        },
      ],
      [`${api}/patients/search`]: {
        items: [
          {
            id: id(50),
            firstName: 'Synthetic',
            lastName: 'Orchid',
            mrn: 'MRN-000214',
            dateOfBirth: '1991-04-12',
            status: 'active',
            verificationStatus: 'pending',
          },
        ],
        nextCursor: null,
      },
    };
    const visits = [visit('2026-12-24T05:00:00Z', { status: 'confirmed' })];

    // 768 px leaves a table beside the sidebar about as much room as a phone does.
    it.each(
      [360, 768].flatMap((width) =>
        [
          ['invoices', 'Invoices', ['INV-000041', 'Synthetic Orchid', 'Partially paid', '₹400.00']],
          [
            'claims',
            'Insurance claims',
            ['CLM-000012', 'Synthetic Orchid', 'Submitted', '₹300.00'],
          ],
          ['patients', 'Patient search results', ['MRN-000214', 'Synthetic Orchid', 'pending']],
          ['calendar', undefined, ['Synthetic Orchid', 'Confirmed', '10:30 AM to 10:45 AM']],
        ].map((list) => [...list, width] as [string, string | undefined, string[], number]),
      ),
    )('shows %s (%s) %j without sideways scrolling at %i px', async (path, name, values, width) => {
      const { page } = await open(`/o/lotus/${path}`, { answers, visits, width });
      const table = page.getByRole('main').getByRole('table', { name });
      const row = table.getByRole('row').nth(1);
      for (const text of values) {
        const value = row.getByText(text).first();
        await expect(value).toBeVisible();
        const box = (await value.boundingBox())!;
        check(box.x, text).toBeGreaterThanOrEqual(0);
        check(box.x + box.width, text).toBeLessThanOrEqual(width);
      }
      const scrolls = await table.evaluate(
        ({ parentElement }) => parentElement!.scrollWidth - parentElement!.clientWidth,
      );
      check(scrolls).toBe(0);
      await audit(page, `${path} ${width}`);
    });

    it('keeps the columns on a wide screen', async () => {
      const { page } = await open('/o/lotus/invoices', { answers });
      const row = page.getByRole('table', { name: 'Invoices' }).getByRole('row').nth(1);
      const [number, balance] = [
        (await row.getByRole('rowheader').boundingBox())!,
        (await row.getByRole('cell').last().boundingBox())!,
      ];
      check(number.y).toBe(balance.y);
      check(balance.x).toBeGreaterThan(number.x + 600);
    });
  });
});

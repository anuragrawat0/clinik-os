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

const unpaid = {
  id: invoiceId,
  invoiceNumber: 'INV-000041',
  patientName: 'Synthetic Orchid',
  status: 'partially_paid',
  balanceMinor: 40_000,
};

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
      fail?: (call: Call) => boolean;
    } = {},
  ) {
    const calls: Call[] = [];
    const page = await browser.newPage({
      viewport: { width, height: 900 },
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
        return route.fulfill({ json: { items: [unpaid], nextCursor: null } });
      if (url.pathname === `${api}/my-open-visits`) return route.fulfill({ json: [] });
      if (url.pathname === '/api/v1/admin/organizations')
        return route.fulfill({
          json: { items: [{ id: org, name: 'Lotus Clinic', status: 'active' }], nextCursor: null },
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
        ['Dashboard', 'Patients', 'Verification queue', 'Doctors', 'Calendar'],
        ['Invoices', 'Claims', 'Services'],
        ['Branches', 'Members', 'Audit log', 'Settings'],
      ],
      [
        'org_admin',
        ['Dashboard', 'Patients', 'Verification queue', 'Doctors', 'Calendar'],
        ['Invoices', 'Claims', 'Services'],
        ['Branches', 'Members', 'Audit log', 'Settings'],
      ],
      [
        'branch_manager',
        ['Dashboard', 'Patients', 'Verification queue', 'Doctors', 'Calendar'],
        ['Invoices', 'Claims', 'Services'],
        ['Branches', 'Members'],
      ],
      ['doctor', ['Dashboard', 'Today', 'Patients', 'Doctors', 'Calendar'], ['Services'], []],
      [
        'receptionist',
        ['Dashboard', 'Today', 'Patients', 'Verification queue', 'Doctors', 'Calendar'],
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
      await expect(page.getByRole('table', { name: 'Organizations' })).toBeVisible();
      await audit(page, 'platform');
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
      await expect(page.getByText('Thursday, 24 December', { exact: true })).toBeVisible();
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
});

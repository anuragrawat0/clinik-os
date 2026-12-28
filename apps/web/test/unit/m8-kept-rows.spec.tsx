// D73: a changed filter, date, tab or branch keeps the old rows, dimmed, until the
// new ones arrive. One patient's, clinic's, profile's or user's rows never show under another.
import { expect, type Browser, type Page } from '@playwright/test';
import { afterAll, afterEach, beforeAll, describe, expect as check, it } from 'vitest';
import { KeptRows } from '@/features/m1/kept-rows';
import { checkResponse } from '@/lib/api-client/problems';
import { launchChromiumFixture, skipChromiumFixture } from './chromium-fixture';
import { openFixture, type Call, type Fixture } from './m8-fixes-server';

const problem = (status: number) => {
  try {
    checkResponse(new Response(null, { status }), undefined);
  } catch (error) {
    return error;
  }
  throw new Error('Expected a problem.');
};

describe('kept rows', () => {
  const kept = { kept: { scope: 'user/clinic', rows: 'old rows' }, busy: false };
  const query = (values: object = {}) => ({
    isPending: true,
    isError: false,
    fetchStatus: 'fetching',
    error: null,
    failureReason: null,
    ...values,
  });
  const next = (values: object, scope = 'user/clinic', children: string | null = null) =>
    KeptRows.getDerivedStateFromProps(
      { scope, queries: [query(values)], loading: 'Loading', children },
      kept,
    );

  it('keeps rows only while the same scope loads', () => {
    check(next({})).toEqual({ kept: kept.kept, busy: true });
    check(next({}, 'user/other')).toEqual({ kept: null, busy: false });
    check(next({ fetchStatus: 'idle' })).toEqual({ kept: null, busy: false });
    check(next({ isPending: false, isError: true, error: problem(500) }).kept).toBeNull();
    check(next({ isPending: false }, 'user/other', 'new rows')).toEqual({
      kept: { scope: 'user/other', rows: 'new rows' },
      busy: false,
    });
  });

  it.each([401, 403, 404])('drops rows at the first %i, before and after a retry', (status) => {
    check(next({ failureReason: problem(status) }).kept).toBeNull();
    const lost = { isPending: false, isError: true, error: problem(status) };
    check(next(lost).kept).toBeNull();
    // Also when the query still holds the rows of an earlier read.
    check(next(lost, 'user/clinic', 'old rows').kept).toBeNull();
  });

  it('keeps rows through a failure that a retry can still repair', () => {
    check(next({ failureReason: problem(503) }).busy).toBe(true);
  });
});

describe.skipIf(skipChromiumFixture)('kept rows in Chromium', { timeout: 20_000 }, () => {
  let browser: Browser;
  let files: { bundle: string; css: string };
  const pages: Page[] = [];
  beforeAll(async () => {
    ({ browser, ...files } = await launchChromiumFixture('./m8-fixes-fixture.tsx'));
  }, 90_000);
  afterEach(async () => {
    await Promise.all(pages.splice(0).map((page) => page.close()));
  });
  afterAll(async () => {
    await browser?.close();
  });
  const open = async (...[path, options]: [string, Parameters<typeof openFixture>[3]?]) => {
    const opened = await openFixture(browser, files, path, options);
    pages.push(opened.page);
    return opened;
  };

  const text = (page: Page, value: string) => page.getByText(value, { exact: false }).first();
  const skeleton = (page: Page) => page.locator('[class*="animate-pulse"]:visible');
  const to = (path: string) => (call: Call) => call.path.endsWith(path);

  type Case = {
    name: string;
    path: string;
    role?: string;
    old: string;
    fresh: string;
    reads: string;
    change: (page: Page) => Promise<unknown>;
  };
  const choose = (label: string, option: string) => (page: Page) =>
    page.getByLabel(label, { exact: true }).selectOption(option);
  const cases: Case[] = [
    {
      name: 'invoice status',
      path: '/o/lotus/invoices',
      old: 'Invoice a all',
      fresh: 'Invoice a paid',
      reads: '/invoices',
      change: choose('Status', 'paid'),
    },
    {
      name: 'claim status',
      path: '/o/lotus/claims',
      old: 'Claim a all',
      fresh: 'Claim a paid',
      reads: '/insurance-claims',
      change: choose('Status', 'paid'),
    },
    {
      name: 'inactive services',
      path: '/o/lotus/services',
      old: 'Service a all',
      fresh: 'Service a true',
      reads: '/service-codes',
      change: (page) => page.getByLabel('Show inactive services').check(),
    },
    {
      name: 'doctor status',
      path: '/o/lotus/doctors',
      old: 'Doctor a all',
      fresh: 'Doctor a false',
      reads: '/doctors',
      change: choose('Status', 'false'),
    },
    {
      name: 'member tab',
      path: '/o/lotus/members',
      old: 'Member a',
      fresh: 'pending-a@example.test',
      reads: '/invitations',
      change: (page) => page.getByRole('button', { name: 'Pending invitations' }).click(),
    },
    {
      name: 'audit filter',
      path: '/o/lotus/audit',
      old: 'event a all',
      fresh: 'event a member.removed',
      reads: '/audit-logs',
      change: async (page) => {
        await page.getByLabel('Action').fill('member.removed');
        await page.getByRole('button', { name: 'Apply filters' }).click();
      },
    },
    {
      name: 'record access filter',
      path: '/o/lotus/chart/p1',
      old: 'Reader a p1 clinical.read',
      fresh: 'Reader a p1 all',
      reads: '/audit-logs',
      change: choose('Clinical access filter', 'all'),
    },
    {
      name: 'patient search',
      path: '/o/lotus/patients',
      old: 'Found a all',
      fresh: 'Found a Orchid',
      reads: '/patients/search',
      change: async (page) => {
        await page.getByLabel('Name or MRN').fill('Orchid');
        await page.getByRole('button', { name: 'Search', exact: true }).click();
      },
    },
    {
      name: 'calendar date',
      path: '/o/lotus/calendar',
      old: 'Visit a-main 2026-12-23',
      fresh: 'Visit a-main 2026-12-24',
      reads: '/appointments',
      change: (page) => page.getByRole('button', { name: 'Next period' }).click(),
    },
    {
      name: 'calendar branch',
      path: '/o/lotus/calendar',
      old: 'Visit a-main',
      fresh: 'Visit a-west',
      reads: '/appointments',
      change: choose('Branch', 'a-west'),
    },
    {
      name: 'Today branch',
      path: '/o/lotus/today',
      role: 'receptionist',
      old: 'Visit a-main',
      fresh: 'Visit a-west',
      reads: '/appointments',
      change: choose('Branch', 'a-west'),
    },
    {
      name: 'weekly hours date',
      path: '/o/lotus/doctors/d1',
      old: ', 24 minutes',
      fresh: ', 28 minutes',
      reads: '/availability-rules',
      change: (page) => page.getByLabel('Hours on').fill('2026-12-28'),
    },
    {
      name: 'weekly hours branch',
      path: '/o/lotus/doctors/d1',
      old: ', 24 minutes',
      fresh: ', 124 minutes',
      reads: '/availability-rules',
      change: choose('Schedule branch', 'a-west'),
    },
    {
      name: 'free slots branch',
      path: '/o/lotus/doctors/d1',
      old: '10:15 PM – 10:30 PM',
      fresh: '11:15 PM – 11:30 PM',
      reads: '/a-west/slots',
      change: choose('Schedule branch', 'a-west'),
    },
  ];

  /** The old rows are on screen, dimmed, announced as busy and out of reach. */
  async function dimmed(page: Page, old: string) {
    const row = text(page, old);
    await expect
      .poll(() =>
        row.evaluate((element) => {
          const box = element.closest<HTMLElement>('[inert]');
          return [
            !!box,
            element.closest('[aria-busy]:not([aria-busy="false"])')?.getAttribute('aria-busy'),
            Number(box && getComputedStyle(box).opacity) < 1,
          ];
        }),
      )
      .toEqual([true, 'true', true]);
    await expect(row).toBeVisible();
    await expect(skeleton(page)).toHaveCount(0);
    await expect(
      page.locator('[aria-busy="true"] > [role="status"]').filter({ hasText: /Loading|Searching/ }),
    ).toHaveCount(1);
    const reached = await row.evaluate((element) => {
      const box = element.closest<HTMLElement>('[inert]')!;
      const { left, top, width, height } = element.getBoundingClientRect();
      const hit = document.elementFromPoint(left + width / 2, top + height / 2);
      const focused = [...box.querySelectorAll<HTMLElement>('a, button, input, select, [tabindex]')]
        .map((control) => {
          control.focus();
          return control === document.activeElement;
        })
        .includes(true);
      return { clicked: !!hit && box.contains(hit), focused };
    });
    check(reached).toEqual({ clicked: false, focused: false });
  }

  it.each(cases)(
    'dims the old rows for a new $name',
    async ({ path, role, old, fresh, reads, change }) => {
      const { page, hold } = await open(path, { role });
      await expect(text(page, old)).toBeVisible();
      await expect(page.locator('[inert]')).toHaveCount(0);
      const release = hold(to(reads));
      await change(page);
      await dimmed(page, old);
      await expect(text(page, fresh)).toHaveCount(0);
      release();
      await expect(text(page, fresh)).toBeVisible();
      await expect(text(page, old)).toHaveCount(0);
      await expect(page.locator('[inert]')).toHaveCount(0);
    },
  );

  it('dims the Dashboard numbers and next visits for a new branch', async () => {
    const { page, hold } = await open('/o/lotus');
    await expect(text(page, 'Visits today')).toBeVisible();
    const release = hold(to('/appointments'));
    await page.getByLabel('Branch', { exact: true }).selectOption('a-west');
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(4);
    await expect(text(page, 'Visits today')).toBeVisible();
    await expect(skeleton(page)).toHaveCount(0);
    release();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  });

  it('keeps the filter usable, so a second change can follow the first', async () => {
    const { page, hold } = await open('/o/lotus/invoices');
    await expect(text(page, 'Invoice a all')).toBeVisible();
    const release = hold(({ query }) => query.get('status') === 'paid');
    await choose('Status', 'paid')(page);
    await dimmed(page, 'Invoice a all');
    await choose('Status', 'draft')(page);
    await expect(text(page, 'Invoice a draft')).toBeVisible();
    release();
    await expect(text(page, 'Invoice a draft')).toBeVisible();
    await expect(text(page, 'Invoice a paid')).toHaveCount(0);
  });

  it('resets the calendar for another branch and closes nothing late', async () => {
    const { page } = await open('/o/lotus/calendar');
    await page.getByLabel('Calendar date').fill('2027-01-04');
    await page.getByLabel('Calendar view').selectOption('7');
    await expect(text(page, 'Visit a-main 2027-01-03')).toBeVisible();
    await choose('Branch', 'a-west')(page);
    await expect(page.getByLabel('Calendar date')).toHaveValue('2026-12-24');
    await expect(page.getByLabel('Calendar view')).toHaveValue('1');
    await expect(text(page, 'Visit a-west 2026-12-23')).toBeVisible();
  });

  /** Counts frames that show a forbidden row after the page has moved on. */
  async function watch(page: Page, old: string) {
    await page.evaluate((value) => {
      const seen = Object.assign(window, { moved: false, leaks: 0 });
      const look = () => {
        if (seen.moved && document.body.innerText.includes(value)) seen.leaks++;
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }, old);
    return {
      moved: () => page.evaluate(() => void Object.assign(window, { moved: true })),
      leaks: () => page.evaluate(() => Reflect.get(window, 'leaks') as number),
    };
  }

  async function neverCrosses(
    opened: Fixture,
    {
      old,
      fresh,
      reads,
      move,
    }: { old: string; fresh: string; reads: string; move: () => Promise<unknown> },
  ) {
    const { page, hold } = opened;
    await expect(text(page, old)).toBeVisible();
    const release = hold(to(reads));
    const { moved, leaks } = await watch(page, old);
    await move();
    await expect(skeleton(page).first()).toBeVisible();
    await moved();
    await expect(text(page, old)).toHaveCount(0);
    await page.waitForTimeout(150);
    release();
    await expect(text(page, fresh)).toBeVisible();
    await expect(text(page, old)).toHaveCount(0);
    check(await leaks()).toBe(0);
  }

  it.each(
    cases
      .filter(({ path, name }) => !/\/(p1|d1)$/.test(path) && !name.endsWith('date'))
      .map(({ path, role, old, reads, name }) => ({
        path,
        role,
        old,
        reads: name === 'member tab' ? '/members' : reads,
      })),
  )(
    "never shows one clinic's rows of $path under another clinic",
    async ({ path, role, old, reads }) => {
      const opened = await open(path, { role });
      await neverCrosses(opened, {
        old,
        fresh: old.replace(/\ba\b/, 'b'),
        reads,
        move: () => opened.visit(path.replace('lotus', 'fern')),
      });
    },
  );

  it("never shows one patient's access rows under another patient", async () => {
    const opened = await open('/o/lotus/chart/p1');
    await neverCrosses(opened, {
      old: 'Reader a p1',
      fresh: 'Reader a p2',
      reads: '/audit-logs',
      move: () => opened.visit('/o/lotus/chart/p2'),
    });
  });

  it("never shows one doctor's hours under another doctor", async () => {
    const opened = await open('/o/lotus/doctors/d1');
    await neverCrosses(opened, {
      old: ', 24 minutes',
      fresh: ', 1024 minutes',
      reads: '/availability-rules',
      move: () => opened.visit('/o/lotus/doctors/d2'),
    });
  });

  it('starts over when another person has signed in from another tab', async () => {
    const opened = await open('/o/lotus/invoices');
    const { page, state, calls } = opened;
    await expect(text(page, 'Invoice a all')).toBeVisible();
    await choose('Status', 'paid')(page);
    await neverCrosses(opened, {
      old: 'Invoice a paid',
      fresh: 'Invoice a all',
      reads: '/invoices',
      move: async () => {
        calls.length = 0;
        state.userId = 'someone-else';
        await page.evaluate(() => {
          window.dispatchEvent(new Event('offline'));
          window.dispatchEvent(new Event('online'));
        });
      },
    });
    // Read again for the new person, not taken from the first person's cache.
    check(calls.filter(({ path }) => path === '/orgs/a/invoices')).not.toEqual([]);
  });

  it('reads the same list again for another person, not from the cache', async () => {
    const opened = await open('/o/lotus/claims');
    const { page, state } = opened;
    await neverCrosses(opened, {
      old: 'Claim a all',
      fresh: 'Claim for someone else',
      reads: '/insurance-claims',
      move: async () => {
        state.userId = 'someone-else';
        state.answer = ({ path }) =>
          path.endsWith('/insurance-claims')
            ? {
                json: [
                  {
                    id: 'claim',
                    claimNumber: 'CLM-2',
                    invoiceNumber: 'INV-2',
                    patientName: 'Claim for someone else',
                    payerName: 'Synthetic Payer',
                    status: 'submitted',
                    amountClaimedMinor: 1,
                    amountApprovedMinor: null,
                  },
                ],
              }
            : undefined;
        await page.evaluate(() => {
          window.dispatchEvent(new Event('offline'));
          window.dispatchEvent(new Event('online'));
        });
      },
    });
  });

  it.each([
    ['/o/lotus/invoices', '/invoices', 'Invoice a', 'paid'],
    ['/o/lotus/claims', '/insurance-claims', 'Claim a', 'paid'],
  ])('reads earlier rows of %s again instead of caching them', async (path, reads, row, other) => {
    const { page, calls } = await open(path);
    const status = page.getByLabel('Status', { exact: true });
    const first = await text(page, row).textContent();
    const initial = await status.inputValue();
    await status.selectOption(other);
    await expect(text(page, `${row} ${other}`)).toBeVisible();
    await status.selectOption(initial);
    await expect(page.getByText(first!, { exact: true }).first()).toBeVisible();
    check(calls.filter((call) => to(reads)(call))).toHaveLength(3);
  });

  it.each([
    [403, 'This page is unavailable for your account.'],
    [404, 'Record not found.'],
  ])('drops the old rows at the first %i', async (status, message) => {
    const { page, hold, state, calls } = await open('/o/lotus/claims');
    await expect(text(page, 'Claim a all')).toBeVisible();
    state.answer = ({ path }) =>
      path.endsWith('/insurance-claims') ? { status, json: {} } : undefined;
    // The first try fails and the retry waits: the rows are already gone.
    const release = hold(() => calls.filter(({ query }) => query.get('status')).length > 1);
    await choose('Status', 'paid')(page);
    await expect(skeleton(page).first()).toBeVisible();
    await expect(text(page, 'Claim a')).toHaveCount(0);
    release();
    await expect(page.getByText(message)).toBeVisible();
    await expect(text(page, 'Claim a')).toHaveCount(0);
  });

  it('leaves for sign-in after a 401, without rows or a question', async () => {
    const { page, state } = await open('/o/lotus/claims');
    await expect(text(page, 'Claim a all')).toBeVisible();
    state.answer = ({ path }) =>
      path.endsWith('/insurance-claims') ? { status: 401, json: {} } : undefined;
    await choose('Status', 'paid')(page);
    await page.waitForURL('**/login?reason=session-ended');
    await expect(text(page, 'Claim a')).toHaveCount(0);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
  });

  it('drops rows that a later read of the same list refuses', async () => {
    const { page, state } = await open('/o/lotus/services');
    await expect(text(page, 'Service a all')).toBeVisible();
    state.answer = ({ path }) =>
      path.endsWith('/service-codes') ? { status: 404, json: {} } : undefined;
    await page.getByRole('button', { name: 'Deactivate' }).click();
    await expect(page.getByText('Record not found.')).toBeVisible();
    await expect(text(page, 'Service a all')).toHaveCount(0);
  });

  it('shows the error, not old rows, when the new rows cannot load', async () => {
    const { page, state } = await open('/o/lotus/claims');
    await expect(text(page, 'Claim a all')).toBeVisible();
    state.answer = ({ path }) =>
      path.endsWith('/insurance-claims') ? { status: 503, json: {} } : undefined;
    await choose('Status', 'paid')(page);
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(text(page, 'Claim a')).toHaveCount(0);
  });

  it('writes nothing to browser storage', async () => {
    const { page } = await open('/o/lotus/claims');
    await expect(text(page, 'Claim a all')).toBeVisible();
    await choose('Status', 'paid')(page);
    await expect(text(page, 'Claim a paid')).toBeVisible();
    const stored = await page.evaluate(async () => [
      { ...localStorage },
      { ...sessionStorage },
      await indexedDB.databases(),
      document.cookie,
    ]);
    check(stored).toEqual([{}, {}, [], '']);
  });

  it('dims free times for a new date and shows none of them for another doctor', async () => {
    const { page, hold } = await open('/o/lotus/calendar', {
      answer: ({ path }) =>
        path === '/orgs/a/doctors'
          ? {
              json: {
                items: ['d1', 'd2'].map((id) => ({
                  id,
                  userId: id,
                  displayName: `Doctor ${id}`,
                  defaultSlotMinutes: 15,
                  isActive: true,
                })),
                nextCursor: null,
              },
            }
          : undefined,
    });
    await page.getByRole('button', { name: 'Book appointment' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Doctor').selectOption('d1');
    const time = dialog.getByRole('button', { name: /^\d+:\d+ [AP]M$/i });
    await expect(time).toBeVisible();
    const release = hold(to('/slots'));
    await dialog.getByLabel('Date', { exact: true }).fill('2026-12-29');
    await expect(dialog.locator('[aria-busy="true"] [inert]')).toHaveCount(1);
    await expect(skeleton(page)).toHaveCount(0);
    await dialog.getByLabel('Doctor').selectOption('d2');
    await expect(skeleton(page).first()).toBeVisible();
    await expect(dialog.getByLabel('Available times')).toHaveCount(0);
    release();
    await expect(time).toBeVisible();
  });

  describe('portal', () => {
    const tab = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
    const enter = async (options?: Parameters<typeof openFixture>[3]) => {
      const opened = await open('/portal', options);
      await opened.page.getByRole('button', { name: 'Lotus Clinic' }).click();
      await expect(text(opened.page, 'Visit p1 upcoming')).toBeVisible();
      return opened;
    };

    it.each([
      ['Records', '/visits', 'Facility p1'],
      ['Appointments', '/appointments', 'Visit p1 any'],
      ['Book', '/portal/orgs/lotus', 'Choose a branch'],
    ])('dims the last tab until %s has loaded', async (name, reads, fresh) => {
      const { page, hold } = await enter();
      const release = hold(to(reads));
      await tab(page, name).click();
      await expect(tab(page, name)).toHaveAttribute('aria-current', 'page');
      await dimmed(page, 'Visit p1 upcoming');
      release();
      await expect(text(page, 'Visit p1 upcoming')).toHaveCount(0);
      await expect(text(page, fresh)).toBeAttached();
      await expect(page.locator('[inert]')).toHaveCount(0);
    });

    it('shows a refused tab at once, without the last one', async () => {
      const { page, hold, state } = await enter();
      state.answer = ({ path }) =>
        path.endsWith('/visits') ? { status: 403, json: {} } : undefined;
      const release = hold(to('/prescriptions'));
      await tab(page, 'Records').click();
      await expect(page.getByRole('heading', { name: 'Visit history' })).toBeVisible();
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(text(page, 'Visit p1 upcoming')).toHaveCount(0);
      release();
    });

    it('goes straight back to the tab still on screen', async () => {
      const { page, hold } = await enter();
      const release = hold(to('/visits'));
      await tab(page, 'Records').click();
      await dimmed(page, 'Visit p1 upcoming');
      await tab(page, 'Overview').click();
      await expect(page.locator('[inert]')).toHaveCount(0);
      await expect(text(page, 'Visit p1 upcoming')).toBeVisible();
      release();
      await expect(page.getByRole('heading', { name: 'Visit history' })).toHaveCount(0);
    });

    it("never shows one profile's rows under another", async () => {
      const opened = await enter();
      const { page, hold } = opened;
      const release = hold(({ path }) => path.startsWith('/portal/profiles/p2/'));
      const { moved, leaks } = await watch(page, 'p1');
      await page.getByRole('button', { name: 'Switch clinic' }).click();
      await page.getByRole('button', { name: 'Fern Clinic' }).click();
      await expect(skeleton(page).first()).toBeVisible();
      await moved();
      for (const name of ['Records', 'Bills', 'Appointments']) {
        await tab(page, name).click();
        await expect(page.getByText(/\bp1\b/)).toHaveCount(0);
      }
      release();
      await expect(text(page, 'Visit p2 any')).toBeVisible();
      check(await leaks()).toBe(0);
    });

    it('dims free times for another week and closes the question after booking', async () => {
      const { page, hold } = await enter();
      await tab(page, 'Book').click();
      await page.getByLabel('Branch').selectOption('main');
      await page.getByLabel('Doctor').selectOption('d1');
      await page.getByLabel('Visit mode').selectOption('in_person');
      const first = page.getByRole('button', { name: /Dec 25, 2026/ });
      await expect(first).toBeVisible();
      const release = hold(to('/slots'));
      await page.getByRole('button', { name: 'Next week' }).click();
      await dimmed(page, 'Dec 25, 2026');
      release();
      const later = page.getByRole('button', { name: /Jan 1, 2027/ });
      await later.click();
      const slow = hold(({ path, method }) => path.endsWith('/appointments') && method === 'GET');
      await page.getByRole('button', { name: 'Confirm booking' }).click();
      await expect(page.getByText('Appointment booked.')).toBeVisible();
      // The new list is still loading behind the dimmed form.
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.locator('[inert]').filter({ has: page.getByLabel('Doctor') })).toHaveCount(
        1,
      );
      slow();
      await expect(text(page, 'Visit p1 any')).toBeVisible();
    });
  });
});

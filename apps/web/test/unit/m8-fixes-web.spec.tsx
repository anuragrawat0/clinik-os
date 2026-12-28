// Milestone 8 slice 3 (D73): ways out of dialogs and portal pages, sign-out, bills, results, record
// access wording and reactivation, in Chromium with the real stylesheet. Synthetic data only.
import { expect, type Browser, type Page } from '@playwright/test';
import { afterAll, afterEach, beforeAll, describe, expect as check, it } from 'vitest';
import { launchChromiumFixture, skipChromiumFixture } from './chromium-fixture';
import {
  invoice,
  lab,
  now,
  openFixture,
  patient,
  read,
  type Answer,
  type Call,
  type Reply,
} from './m8-fixes-server';

/** Answers one path, and leaves the rest to the mock API. */
const reply =
  (end: string, json: unknown, { method = 'GET', status = 200 } = {}): Answer =>
  (call) =>
    call.path.endsWith(end) && call.method === method ? { status, json } : undefined;
const all =
  (...answers: Answer[]): Answer =>
  (call) =>
    answers.reduce<Reply | undefined>((found, answer) => found ?? answer(call), undefined);

describe.skipIf(skipChromiumFixture)('slice 3 fixes in Chromium', { timeout: 20_000 }, () => {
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
  const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
  const sent = (calls: Call[], method: string, end: string) =>
    calls.filter((call) => call.method === method && call.path.endsWith(end));
  const enterPortal = async (options?: Parameters<typeof openFixture>[3]) => {
    const opened = await open('/portal', options);
    await opened.page.getByRole('button', { name: 'Lotus Clinic' }).click();
    await expect(button(opened.page, 'Book')).toBeVisible();
    return opened;
  };

  describe('a way out of every question', () => {
    const chooseTime = async () => {
      const opened = await enterPortal();
      const { page } = opened;
      await button(page, 'Book').click();
      await page.getByLabel('Branch').selectOption('main');
      await page.getByLabel('Doctor').selectOption('d1');
      await page.getByLabel('Visit mode').selectOption('in_person');
      const time = page.getByRole('button', { name: /Dec 25, 2026/ });
      await time.click();
      return { ...opened, time, dialog: page.getByRole('dialog', { name: 'Confirm appointment' }) };
    };

    it('closes "Confirm appointment" without booking', async () => {
      const { page, calls, time, dialog } = await chooseTime();
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(time).toBeFocused();
      check(sent(calls, 'POST', '/appointments')).toEqual([]);
      // The same time can still be booked.
      await time.click();
      await button(page, 'Confirm booking').click();
      await expect(page.getByText('Appointment booked.')).toBeVisible();
      check(sent(calls, 'POST', '/appointments')).toHaveLength(1);
    });

    it('stays open while the booking runs', async () => {
      const { page, hold, dialog } = await chooseTime();
      const release = hold(
        ({ path, method }) => path.endsWith('/appointments') && method === 'POST',
      );
      await button(page, 'Confirm booking').click();
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
      release();
      await expect(dialog).toHaveCount(0);
    });

    it('closes "Mark duplicate" without marking', async () => {
      const visits = [
        { id: 'visit', startsAt: now, timezone: 'Asia/Kolkata', doctorName: 'Dr Rao' },
      ];
      const { page, calls } = await open('/o/lotus/queue', {
        answer: all(
          reply('/possible-duplicates', {
            items: [patient('p9', { reasons: ['name'] })],
            nextCursor: null,
          }),
          ({ path, query }) =>
            path.endsWith('/patients/p1') && query.has('previewCancellation')
              ? { json: patient('p1', { cancellationVisits: visits }) }
              : undefined,
        ),
      });
      await page.getByLabel('Existing patient').selectOption('p9');
      await button(page, 'Mark duplicate').click();
      const dialog = page.getByRole('dialog', { name: 'Mark duplicate' });
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      check(calls.filter(({ path }) => path.endsWith('/mark-duplicate'))).toEqual([]);
    });
  });

  describe('Back to portal', () => {
    const back = (page: Page) => page.getByRole('link', { name: 'Back to portal' });
    const video = reply('/video-sessions/session', {
      id: 'session',
      organizationId: 'a',
      clinic: 'Lotus Clinic',
      branch: 'Main',
      timezone: 'Asia/Kolkata',
      startsAt: now,
      opensAt: now,
      closesAt: '2026-12-24T05:30:00.000Z',
      serverNow: now,
      state: 'waiting',
      videoMode: 'daily',
      canStart: false,
      canChat: false,
      visitStarted: false,
    });

    it.each([
      ['/portal/video-visits', 390],
      ['/portal/video-visits', 1440],
      ['/portal/join', 390],
      ['/portal/join', 1440],
      ['/portal/invoices', 390],
      ['/portal/invoices', 1440],
    ])('is the first control of %s at %i px', async (path, width) => {
      const { page } = await open(path, { width, answer: video });
      await expect(back(page)).toBeInViewport({ ratio: 1 });
      await expect(back(page)).toHaveAttribute('href', '/portal');
      const first = page.locator('main').locator('a, button').first();
      await expect(first).toHaveText('Back to portal');
      check((await back(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(page.getByRole('link', { name: 'My video visits' })).toHaveCount(0);
    });

    it('goes away from selecting Pay until the attempt fails', async () => {
      const { page, hold } = await open('/portal/invoices', {
        answer: reply(
          '/checkout',
          { code: 'PAYMENT_PROVIDER_UNAVAILABLE' },
          {
            method: 'POST',
            status: 503,
          },
        ),
      });
      await expect(back(page)).toBeVisible();
      const release = hold(({ path }) => path.endsWith('/checkout'));
      await button(page, 'Pay').click();
      await expect(back(page)).toHaveCount(0);
      release();
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(back(page)).toBeVisible();
    });

    it('stays away while the payment page opens, and returns with a restored page', async () => {
      const { page } = await open('/portal/invoices', {
        // Never loads, so this page stays as the browser would store it.
        answer: reply(
          '/checkout',
          { checkoutUrl: 'https://checkout.stripe.com/c/synthetic' },
          {
            method: 'POST',
          },
        ),
      });
      await page.route('https://checkout.stripe.com/**', (route) =>
        route.fulfill({ status: 204, body: '' }),
      );
      await button(page, 'Pay').click();
      await expect(button(page, 'Opening secure payment…')).toBeDisabled();
      await expect(back(page)).toHaveCount(0);
      const show = (persisted: boolean) =>
        page.evaluate(
          (value) =>
            window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: value })),
          persisted,
        );
      await show(false);
      await expect(back(page)).toHaveCount(0);
      await show(true);
      await expect(back(page)).toBeVisible();
      await expect(button(page, 'Pay')).toBeEnabled();
    });

    it('waits on the payment result until the payment is confirmed', async () => {
      const { page, state } = await open('/portal/invoices/invoice', {
        answer: reply('/invoices/invoice', invoice()),
      });
      await expect(page.getByText('Waiting for payment confirmation…')).toBeVisible();
      await expect(back(page)).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'My invoices' })).toHaveCount(0);
      state.answer = reply(
        '/invoices/invoice',
        invoice({ status: 'paid', balanceMinor: 0, amountPaidMinor: 80_000, payable: false }),
      );
      await expect(page.getByText('Payment received. Thank you.')).toBeVisible();
      await expect(back(page)).toBeVisible();
      await expect(page.getByRole('link', { name: 'My invoices' })).toBeVisible();
    });

    it('returns on the payment result when the invoice cannot be read', async () => {
      const { page } = await open('/portal/invoices/invoice');
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(back(page)).toBeVisible();
    });
  });

  describe('Sign out', () => {
    const question = (page: Page) => page.getByRole('alertdialog', { name: 'Sign out?' });
    const places: [string, (page: Page) => Promise<unknown>][] = [
      [
        '/o/lotus/patients',
        async (page) => {
          await page.locator('summary', { hasText: 'Your account' }).click();
          await button(page, 'Sign out').click();
        },
      ],
      ['/portal', (page) => button(page, 'Sign out').click()],
      ['/account', (page) => button(page, 'Sign out').click()],
    ];

    it.each(places)('asks first on %s', async (path, ask) => {
      const { page, calls, state } = await open(path);
      await ask(page);
      await question(page).getByRole('button', { name: 'Cancel' }).click();
      await expect(question(page)).toHaveCount(0);
      check(sent(calls, 'POST', '/auth/logout')).toEqual([]);
      await expect(
        path.startsWith('/o/')
          ? page.locator('summary', { hasText: 'Your account' })
          : button(page, 'Sign out'),
      ).toBeFocused();

      state.answer = reply('/auth/logout', {}, { method: 'POST', status: 503 });
      await ask(page);
      const signOut = question(page).getByRole('button', { name: 'Sign out' });
      await signOut.click();
      await expect(question(page).getByRole('alert')).toBeVisible();
      check(new URL(page.url()).pathname).toBe(path);

      state.answer = () => undefined;
      await signOut.click();
      await expect.poll(() => new URL(page.url()).pathname).toBe('/login');
      check(sent(calls, 'POST', '/auth/logout')).toHaveLength(2);
    });

    it.each(['/o/lotus/patients', '/account'])(
      'never asks when the session has ended on %s',
      async (path) => {
        const { page, calls, state, visit } = await open(path);
        await expect(page.getByText('Lotus Clinic').first()).toBeAttached();
        state.answer = reply('/auth/me', { code: 'UNAUTHENTICATED' }, { status: 401 });
        await page.evaluate(() => {
          const seen = Object.assign(window, { asked: false });
          new MutationObserver(() => {
            seen.asked ||= !!document.querySelector('[role="alertdialog"]');
          }).observe(document.body, { childList: true, subtree: true });
        });
        // Opening the page again reads the account again.
        await visit('/elsewhere');
        await visit(path);
        await expect.poll(() => page.url()).toContain('/login?reason=session-ended');
        check(await page.evaluate(() => Reflect.get(window, 'asked'))).toBe(false);
        check(sent(calls, 'POST', '/auth/logout')).toEqual([]);
      },
    );
  });

  describe('bills', () => {
    it.each([
      ['paid', 0, 'Paid in full', ['Amount due', 'Balance', '₹0.00']],
      ['issued', 50_000, 'Amount due ₹500.00', ['Paid in full', 'Balance']],
      ['partially_paid', 50_000, 'Amount due ₹500.00', ['Paid in full', 'Balance']],
      ['void', 0, 'Amount due ₹0.00', ['Paid in full', 'Balance']],
    ])('says what is owed on a %s invoice', async (status, balanceMinor, says, never) => {
      const { page } = await open('/portal/invoices', {
        answer: reply('/portal/invoices', [invoice({ status, balanceMinor, payable: false })]),
      });
      const card = page.getByLabel('Invoice INV-000038');
      await expect(card).toContainText(says);
      for (const text of never) await expect(card).not.toContainText(text);
    });
  });

  describe('lab results', () => {
    it('shows a value with its unit and the label as a badge in the portal', async () => {
      const { page } = await enterPortal({
        answer: reply('/lab-results', [
          lab({ display: 'Synthetic haemoglobin' }),
          lab({
            display: 'Synthetic culture',
            valueNumeric: null,
            valueText: 'No growth',
            unit: null,
            interpretation: null,
          }),
        ]),
      });
      await button(page, 'Records').click();
      await expect(page.getByRole('heading', { name: 'Visit history' })).toBeVisible();
      await expect(page.locator('[inert]')).toHaveCount(0);
      await expect(page.getByText('13.4 g/dL', { exact: true })).toBeVisible();
      await expect(page.getByText('High', { exact: true })).toBeVisible();
      await expect(page.getByText('No growth', { exact: true })).toBeVisible();
      await expect(page.getByText(/13\.4.*high|high.*g\/dL/)).toHaveCount(0);
    });

    it('shows the same on the staff chart', async () => {
      const { page } = await open('/o/lotus/chart/p1', {
        role: 'doctor',
        answer: reply('/patients/p1/chart', {
          patientName: 'Synthetic p1',
          mrn: 'MRN-p1',
          timezone: 'Asia/Kolkata',
          allergies: [],
          problems: [],
          medications: [],
          timeline: [],
          timelineNextCursor: null,
          labs: [
            {
              ...lab({ interpretation: 'critical' }),
              id: 'lab',
              encounterId: null,
              testId: null,
              code: '718-7',
              status: 'final',
              errorReason: null,
              releasedAt: null,
              fileId: null,
              timezone: null,
            },
          ],
          labsNextCursor: null,
          vitals: [],
        }),
      });
      await expect(page.getByText('13.4 g/dL', { exact: true })).toBeVisible();
      await expect(page.getByText('Critical', { exact: true })).toBeVisible();
    });

    const enterResult = async (path = '/o/lotus/lab-form') => {
      const opened = await open(path, {
        role: 'doctor',
        answer: reply('/results', {}, { method: 'POST', status: 201 }),
      });
      const { page } = opened;
      const enter = page.getByRole('button', { name: 'Enter result' });
      await enter.click();
      const fill = async (value: string, low: string, high: string, label: string) => {
        await page.getByLabel('Numeric result').fill(value);
        await page.getByLabel('Reference low').fill(low);
        await page.getByLabel('Reference high').fill(high);
        await page.getByLabel('Interpretation').selectOption(label);
      };
      return { ...opened, fill, warning: page.getByText(/Check the interpretation/) };
    };

    it('warns about a label that disagrees, and stops when it agrees', async () => {
      const { page, fill, warning } = await enterResult();
      await fill('13.4', '12', '13', 'normal');
      await expect(warning).toHaveText(
        'Check the interpretation: this result is above the reference range, but “normal” is selected. You can still save it.',
      );
      await expect(page.getByRole('status').filter({ has: warning })).toHaveCount(1);
      // The warning never picks a label.
      await expect(page.getByLabel('Interpretation')).toHaveValue('normal');
      await page.getByLabel('Interpretation').selectOption('high');
      await expect(warning).toHaveCount(0);
      await page.getByLabel('Numeric result').fill('11');
      await expect(warning).toContainText('below the reference range');
      await page.getByLabel('Numeric result').fill('12.5');
      await expect(warning).toContainText('within the reference range');
      await page.getByLabel('Interpretation').selectOption('');
      await expect(warning).toHaveCount(0);
    });

    it('still saves a result with a label that disagrees', async () => {
      const { page, calls, fill, warning } = await enterResult();
      await fill('13.4', '12', '13', 'normal');
      await expect(warning).toBeVisible();
      await button(page, 'Save result').click();
      await expect(page.getByLabel('Numeric result')).toHaveCount(0);
      check(sent(calls, 'POST', '/results').map(({ body }) => body)).toEqual([
        { valueNumeric: '13.4', referenceLow: '12', referenceHigh: '13', interpretation: 'normal' },
      ]);
    });
  });

  it('counts how often a record was opened and blocked', async () => {
    const denied = { action: 'clinical.read.denied', outcome: 'denied' };
    const rows = (who: string, count: number, values: object = {}) =>
      Array.from({ length: count }, (_, index) =>
        read(`${who}-${index}`, { actorUserId: who, actorName: who, ...values }),
      );
    const { page } = await open('/o/lotus/chart/p1', {
      answer: reply('/audit-logs', {
        items: [
          ...rows('Reader Many', 17),
          ...rows('Reader Once', 1),
          ...rows('Reader Both', 2),
          ...rows('Reader Both', 1, denied),
          ...rows('Reader Never', 3, denied),
        ].map((row, index) => ({ ...row, id: String(index) })),
        nextCursor: null,
      }),
    });
    const panel = page.getByLabel('Who accessed this record');
    const row = (name: string) => panel.getByRole('listitem').filter({ hasText: name });
    await expect(row('Reader Many')).toContainText('chart · Opened 17 times');
    await expect(row('Reader Once')).toContainText('chart · Opened 1 time');
    await expect(row('Reader Once')).not.toContainText('times');
    await expect(row('Reader Both')).toContainText('Opened 2 times · Blocked 1 time');
    await expect(row('Reader Never')).toContainText('chart · Blocked 3 times');
    await expect(row('Reader Never')).not.toContainText('Opened');
    await expect(panel).not.toContainText(/\breads?\b|denied/i);
    check(
      await panel.getByLabel('Clinical access filter').locator('option').allTextContents(),
    ).toEqual(['All', 'Opened', 'Blocked']);
  });

  describe('Reactivate', () => {
    const status = (value: string): Answer =>
      reply('/patients/p1', patient('p1', { status: value }));

    it.each([
      ['org_owner', 'inactive', 1],
      ['org_admin', 'inactive', 1],
      ['receptionist', 'inactive', 0],
      ['org_owner', 'active', 0],
      ['org_owner', 'duplicate', 0],
    ])('is offered to %s on an %s patient %i times', async (role, value, count) => {
      const { page } = await open('/o/lotus/patients/p1', { role, answer: status(value) });
      await expect(page.getByText('Synthetic p1').first()).toBeVisible();
      await expect(button(page, 'Reactivate')).toHaveCount(count);
    });

    it('asks first, says cancelled visits stay cancelled, and shows an active patient', async () => {
      const { page, calls, state } = await open('/o/lotus/patients/p1', {
        answer: status('inactive'),
      });
      const dialog = page.getByRole('alertdialog', { name: 'Reactivate patient?' });
      await button(page, 'Reactivate').click();
      await expect(dialog).toContainText('Visits that were cancelled are not restored.');
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toHaveCount(0);
      check(sent(calls, 'POST', '/reactivate')).toEqual([]);

      state.answer = all(reply('/reactivate', patient('p1'), { method: 'POST' }), status('active'));
      await button(page, 'Reactivate').click();
      await dialog.getByRole('button', { name: 'Reactivate' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(button(page, 'Reactivate')).toHaveCount(0);
      await expect(button(page, 'Deactivate')).toBeVisible();
      check(sent(calls, 'POST', '/reactivate')).toHaveLength(1);
    });

    it('says why the server refused', async () => {
      const { page } = await open('/o/lotus/patients/p1', {
        answer: all(
          reply(
            '/reactivate',
            { code: 'PATIENT_NOT_REACTIVATABLE' },
            {
              method: 'POST',
              status: 409,
            },
          ),
          status('inactive'),
        ),
      });
      await button(page, 'Reactivate').click();
      const dialog = page.getByRole('alertdialog');
      await dialog.getByRole('button', { name: 'Reactivate' }).click();
      await expect(dialog.getByRole('alert')).toContainText('This record cannot be reactivated.');
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    });
  });
});

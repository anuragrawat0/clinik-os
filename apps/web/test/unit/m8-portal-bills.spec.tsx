// Milestone 8 slice 3 (D73): subtotal and discount on portal bills, in Chromium with the real
// stylesheet. Synthetic data only.
import { expect, type Browser, type Page } from '@playwright/test';
import { MAX_INVOICE_SUBTOTAL_MINOR } from '@clinik/shared';
import { afterAll, afterEach, beforeAll, describe, expect as check, it } from 'vitest';
import { launchChromiumFixture, skipChromiumFixture } from './chromium-fixture';
import { invoice, now, openFixture } from './m8-fixes-server';

const line = (description: string, lineSubtotalMinor: number, quantity = 1) => ({
  description,
  quantity,
  unitPriceMinor: lineSubtotalMinor / quantity,
  lineSubtotalMinor,
});
const items = [line('Consultation', 250_000), line('Blood test', 340_000, 2)];
const bill = (values: object = {}) =>
  invoice({
    items,
    subtotalMinor: 590_000,
    discountMinor: 300_000,
    totalMinor: 290_000,
    amountPaidMinor: 0,
    balanceMinor: 290_000,
    ...values,
  });
const plain = bill({ discountMinor: 0, totalMinor: 590_000, balanceMinor: 590_000 });
const discounted = ['Subtotal ₹5,900.00', 'Discount minus ₹3,000.00', 'Total ₹2,900.00'];

describe.skipIf(skipChromiumFixture)('discounts on portal bills', { timeout: 20_000 }, () => {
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
  const open = async (path: string, row: object, width = 1440) => {
    const { page } = await openFixture(browser, files, path, {
      width,
      answer: ({ path: read }) =>
        read.endsWith('/invoices')
          ? { json: [row] }
          : read.endsWith('/invoices/invoice')
            ? { json: row }
            : undefined,
    });
    pages.push(page);
    return page;
  };
  const card = (page: Page) => page.getByLabel('Invoice INV-000038');
  /** Each row as a screen reader gets it: the term, then its value without hidden characters. */
  const spoken = async (page: Page) => {
    await expect(card(page)).toBeVisible();
    return card(page)
      .locator('dl > div')
      .evaluateAll((rows) =>
        rows.map((row) => {
          const copy = row.cloneNode(true) as Element;
          copy.querySelectorAll('[aria-hidden]').forEach((hidden) => hidden.remove());
          return [...copy.querySelectorAll('dt, dd')].map((part) => part.textContent).join(' ');
        }),
      );
  };
  const enter = (page: Page) => page.getByRole('button', { name: 'Lotus Clinic' }).click();
  const places: [string, string, (page: Page) => Promise<unknown>][] = [
    ['Overview', '/portal', enter],
    [
      'Bills',
      '/portal',
      async (page) => {
        await enter(page);
        await page.getByRole('button', { name: 'Bills', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'All bills' })).toBeVisible();
        await expect(page.locator('[inert]')).toHaveCount(0);
      },
    ],
    ['My invoices', '/portal/invoices', async () => undefined],
    ['Payment status', '/portal/invoices/invoice', async () => undefined],
  ];

  it.each(places)('explains the total on %s', async (_name, path, go) => {
    const page = await open(path, bill());
    await go(page);
    check(await spoken(page)).toEqual([...discounted, 'Paid ₹0.00']);
    await expect(card(page).locator('dd').nth(1)).toContainText('−');
  });

  it.each(places)('shows only Total and Paid without a discount on %s', async (_n, path, go) => {
    const page = await open(path, plain);
    await go(page);
    check(await spoken(page)).toEqual(['Total ₹5,900.00', 'Paid ₹0.00']);
    await expect(card(page)).not.toContainText(/Subtotal|Discount/);
  });

  it('shows a partly paid bill, with no discount in the payment history', async () => {
    const page = await open(
      '/portal/invoices',
      bill({
        status: 'partially_paid',
        amountPaidMinor: 100_000,
        balanceMinor: 190_000,
        payments: [{ method: 'cash', status: 'succeeded', amountMinor: 100_000, date: now }],
      }),
    );
    check(await spoken(page)).toEqual([...discounted, 'Paid ₹1,000.00']);
    await expect(card(page)).toContainText('Amount due ₹1,900.00');
    const history = page.getByRole('list', { name: 'Payment history' });
    await expect(history.getByRole('listitem')).toHaveCount(1);
    await expect(history).not.toContainText(/discount/i);
  });

  it('shows a full discount', async () => {
    const page = await open(
      '/portal/invoices',
      bill({ discountMinor: 590_000, totalMinor: 0, balanceMinor: 0, payable: false }),
    );
    check(await spoken(page)).toEqual([
      'Subtotal ₹5,900.00',
      'Discount minus ₹5,900.00',
      'Total ₹0.00',
      'Paid ₹0.00',
    ]);
  });

  it('shows the stored amounts and never works them out', async () => {
    // These do not add up, so an amount made in the browser would differ.
    const page = await open(
      '/portal/invoices',
      bill({ subtotalMinor: 111_100, discountMinor: 22_200, totalMinor: 3_300 }),
    );
    check(await spoken(page)).toEqual([
      'Subtotal ₹1,111.00',
      'Discount minus ₹222.00',
      'Total ₹33.00',
      'Paid ₹0.00',
    ]);
  });

  it('fits the largest amounts and a long item name at 360 px', async () => {
    const most = MAX_INVOICE_SUBTOTAL_MINOR;
    const page = await open(
      '/portal/invoices',
      bill({
        status: 'partially_paid',
        items: [
          line('Synthetic consultation with a long description that needs several lines', most / 2),
          line('Synthetischerlangerleistungsname'.repeat(3), most / 2),
        ],
        subtotalMinor: most,
        discountMinor: most / 2,
        totalMinor: most / 2,
        amountPaidMinor: most / 4,
        balanceMinor: most / 4,
      }),
      360,
    );
    await expect(card(page)).toBeVisible();
    const amounts = card(page).locator('li .tabular-nums, dd');
    await expect(amounts).toHaveCount(6);
    const layout = await amounts.evaluateAll((all) =>
      all.map((amount) => {
        const box = amount.getBoundingClientRect();
        const label = (
          amount.closest('dd') ? amount : amount.parentElement!
        ).previousElementSibling!.getBoundingClientRect();
        const edge = amount.closest('li, dl')!.getBoundingClientRect();
        const line = parseFloat(getComputedStyle(amount).lineHeight);
        return {
          oneLine: box.height < line * 1.6,
          clearOfLabel: label.right <= box.left,
          inside: box.right <= edge.right + 0.5 && box.left >= edge.left,
        };
      }),
    );
    for (const row of layout)
      check(row).toEqual({ oneLine: true, clearOfLabel: true, inside: true });
    check(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });
});

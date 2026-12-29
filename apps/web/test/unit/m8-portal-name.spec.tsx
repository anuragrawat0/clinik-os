// Milestone 8 slice 3 (D73): the patient's name in the portal, and the colour of two questions, in
// Chromium with the real stylesheet. Synthetic data only.
import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import { afterAll, afterEach, beforeAll, describe, expect as check, it } from 'vitest';
import { launchChromiumFixture, skipChromiumFixture } from './chromium-fixture';
import { openFixture, patient, type Answer } from './m8-fixes-server';

const profile = (patientId: string, patientName: string, clinic = 'Lotus Clinic') => ({
  patientId,
  patientName,
  clinic,
  slug: 'lotus',
  timezone: 'Asia/Kolkata',
  verified: true,
});
const profiles =
  (...rows: object[]): Answer =>
  ({ path }) =>
    path === '/portal/profiles' ? { json: rows } : undefined;

describe.skipIf(skipChromiumFixture)('patient name in the portal', { timeout: 20_000 }, () => {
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
  const header = (page: Page) => page.getByRole('banner');
  const choose = (page: Page, name: string | RegExp) => page.getByRole('button', { name }).click();

  it('names the patient under the clinic, and beside each clinic', async () => {
    const { page } = await open('/portal');
    await expect(page.getByRole('button', { name: 'Lotus Clinic · Asha Synthetic' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Fern Clinic · Ravi Synthetic' })).toBeVisible();
    await expect(header(page)).not.toContainText('Synthetic');
    await choose(page, 'Lotus Clinic');
    const name = header(page).getByText('Asha Synthetic', { exact: true });
    await expect(name).toBeVisible();
    const clinic = await header(page).getByRole('heading', { name: 'Lotus Clinic' }).boundingBox();
    check((await name.boundingBox())!.y).toBeGreaterThanOrEqual(clinic!.y + clinic!.height);
  });

  it('names the patient when there is only one profile', async () => {
    const { page } = await open('/portal', { answer: profiles(profile('p1', 'Asha Synthetic')) });
    await expect(header(page).getByText('Asha Synthetic')).toBeVisible();
  });

  it('tells two profiles with the same clinic name apart', async () => {
    const { page } = await open('/portal', {
      answer: profiles(profile('p1', 'Asha Synthetic'), profile('p2', 'Ravi Synthetic')),
    });
    await expect(page.getByRole('button', { name: 'Lotus Clinic' })).toHaveCount(2);
    await choose(page, /Ravi Synthetic/);
    await expect(header(page)).toContainText('Ravi Synthetic');
    await expect(page.getByText('Visit p2 upcoming')).toBeVisible();
    await expect(page.getByText('Asha Synthetic')).toHaveCount(0);
  });

  it('drops the old name at once on "Switch clinic", also while the next profile loads', async () => {
    const { page, hold } = await open('/portal');
    await choose(page, 'Lotus Clinic');
    await expect(header(page)).toContainText('Asha Synthetic');
    // Counts every frame in which the old name is in the header after the switch.
    await page.evaluate(() => {
      const seen = Object.assign(window, { switched: false, stale: 0 });
      addEventListener('click', ({ target }) => {
        if ((target as Element).textContent === 'Switch clinic')
          requestAnimationFrame(() => (seen.switched = true));
      });
      const look = () => {
        const text = document.querySelector('header')?.textContent ?? '';
        if (seen.switched && text.includes('Asha')) seen.stale++;
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await choose(page, 'Switch clinic');
    await expect(header(page)).not.toContainText('Synthetic');
    const release = hold(({ path }) => path.startsWith('/portal/profiles/p2/'));
    await choose(page, 'Fern Clinic');
    await expect(header(page)).toContainText('Ravi Synthetic');
    await expect(page.getByText('Asha Synthetic')).toHaveCount(0);
    release();
    await expect(page.getByText('Visit p2 upcoming')).toBeVisible();
    check(
      await page.evaluate(() => [Reflect.get(window, 'switched'), Reflect.get(window, 'stale')]),
    ).toEqual([true, 0]);
  });

  it('drops the name when the profile is no longer available', async () => {
    const { page, state } = await open('/portal');
    await choose(page, 'Lotus Clinic');
    await expect(header(page)).toContainText('Asha Synthetic');
    state.answer = ({ path, method }) =>
      path === '/portal/profiles'
        ? { status: 404, json: { code: 'NOT_FOUND' } }
        : path.endsWith('/cancel') && method === 'POST'
          ? { json: {} }
          : undefined;
    await choose(page, 'Cancel appointment');
    await choose(page, 'Yes, cancel');
    await expect(page.getByText('No active profiles. Contact your clinic.')).toBeVisible();
    await expect(page.getByText('Asha Synthetic')).toHaveCount(0);
  });

  it('wraps long names at 360 px without cutting them or scrolling sideways', async () => {
    const long = [
      'Synthetischerlangername'.repeat(4),
      'Synthetic Patient With Many Given Names '.repeat(4).trim(),
    ];
    const { page } = await open('/portal', {
      width: 360,
      answer: profiles(...long.map((name, at) => profile(`p${at + 1}`, name))),
    });
    const fits = async (name: Locator) => {
      const box = (await name.boundingBox())!;
      check(box.x).toBeGreaterThanOrEqual(0);
      check(box.x + box.width).toBeLessThanOrEqual(360);
      check(box.height).toBeGreaterThan(40); // More than one line.
      check(await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      check(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        360,
      );
    };
    for (const name of long) {
      const option = page.getByRole('button').filter({ hasText: name });
      await expect(option).toBeVisible();
      const [row, text] = await Promise.all([
        option.boundingBox(),
        option.getByText(name).boundingBox(),
      ]);
      check(text!.y).toBeGreaterThanOrEqual(row!.y);
      check(text!.y + text!.height).toBeLessThanOrEqual(row!.y + row!.height);
      check(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        360,
      );
    }
    for (const name of long) {
      await page.getByRole('button').filter({ hasText: name }).click();
      await fits(header(page).getByText(name));
      await expect(page.getByRole('button', { name: 'Switch clinic' })).toBeInViewport();
      await choose(page, 'Switch clinic');
    }
  });

  it('keeps the name out of the tab title, the address and browser storage', async () => {
    const { page } = await open('/portal');
    await choose(page, 'Lotus Clinic');
    await expect(header(page)).toContainText('Asha Synthetic');
    const kept = await page.evaluate(async () => [
      document.title,
      location.href,
      JSON.stringify(history.state),
      JSON.stringify({ ...localStorage }),
      JSON.stringify({ ...sessionStorage }),
      document.cookie,
      JSON.stringify(await indexedDB.databases()),
    ]);
    check(kept.join(' ')).not.toMatch(/Asha|Ravi/);
    check(kept[0]).not.toBe('');
  });

  describe('button colours', () => {
    const colour = async (button: Locator) => {
      await button.page().mouse.move(0, 0); // The pointer would give it its hover colour.
      return button.evaluate((el) =>
        ['--primary', '--destructive'].find((name) => {
          const probe = document.createElement('i');
          probe.style.backgroundColor = `var(${name})`;
          document.body.append(probe);
          const { backgroundColor } = getComputedStyle(probe);
          probe.remove();
          return backgroundColor === getComputedStyle(el).backgroundColor;
        }),
      );
    };
    const submit = (page: Page, name: string) =>
      page.getByRole('alertdialog').getByRole('button', { name, exact: true });

    it('asks "Sign out?" with the normal button', async () => {
      const { page } = await open('/portal');
      await choose(page, 'Sign out');
      check(await colour(submit(page, 'Sign out'))).toBe('--primary');
    });

    it('asks "Reactivate patient?" with the normal button', async () => {
      const { page } = await open('/o/lotus/patients/p1', {
        answer: ({ path }) =>
          path.endsWith('/patients/p1')
            ? { json: patient('p1', { status: 'inactive' }) }
            : undefined,
      });
      await choose(page, 'Reactivate');
      check(await colour(submit(page, 'Reactivate'))).toBe('--primary');
    });

    it('keeps red for an action that takes something away', async () => {
      const { page } = await open('/portal');
      await choose(page, 'Lotus Clinic');
      await choose(page, 'Cancel appointment');
      check(await colour(submit(page, 'Yes, cancel'))).toBe('--destructive');
    });

    it('keeps red in the question that "Sign out?" shares its code with', async () => {
      const { page } = await open('/o/lotus/members');
      await page
        .getByRole('button', { name: /^Remove/ })
        .first()
        .click();
      check(await colour(submit(page, 'Remove member'))).toBe('--destructive');
    });
  });
});

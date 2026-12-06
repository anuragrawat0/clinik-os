import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, expect, type Browser, type Page } from '@playwright/test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, it } from 'vitest';
import type { Vite } from 'vitest/node';

const isCI = process.env.CI !== undefined;
const playwrightChromium = chromium.executablePath();
const candidates = isCI
  ? [playwrightChromium]
  : [playwrightChromium, '/usr/bin/google-chrome', '/usr/bin/chromium'];
const executablePath = candidates.find((path) => existsSync(path));
const origin = 'http://clinik.test';
const clinic = '/o/test-clinic';
const api = '/api/v1/orgs/test-org';
const patient = {
  id: '00000000-0000-4000-8000-000000000001',
  mrn: 'MRN-000001',
  firstName: 'Synthetic',
  lastName: 'Orchid',
  dateOfBirth: '1992-02-14',
  phone: '+919876543210',
  country: 'IN',
  region: 'Maharashtra',
  status: 'active',
  verificationStatus: 'pending',
};
const emptyPage = { items: [], nextCursor: null };
const existingPatient = {
  ...patient,
  id: '00000000-0000-4000-8000-000000000002',
  mrn: 'MRN-000002',
  firstName: 'Synthetic',
  lastName: 'Lotus',
  dateOfBirth: '1985-06-12',
};

describe.skipIf(!executablePath && !isCI)('UI keyboard accessibility in Chromium', () => {
  let browser: Browser;
  let page: Page;
  let bundle: string;

  beforeAll(async () => {
    if (!executablePath) {
      throw new Error(
        'Playwright Chromium is missing in CI. Run `pnpm exec playwright install --with-deps chromium` before `pnpm test`.',
      );
    }

    const root = fileURLToPath(new URL('../../', import.meta.url));
    const entry = fileURLToPath(new URL('./ui-accessibility-fixture.tsx', import.meta.url));
    // Resolve the bundler already installed with Vitest.
    const vitestRequire = createRequire(import.meta.resolve('vitest/node'));
    const viteUrl = pathToFileURL(vitestRequire.resolve('vite')).href;
    const { build }: typeof Vite = await import(viteUrl);
    const output = await build({
      root,
      configFile: false,
      logLevel: 'error',
      define: { 'process.env.NODE_ENV': JSON.stringify('production') },
      resolve: {
        alias: {
          '@': fileURLToPath(new URL('../../src', import.meta.url)),
          'next/link': fileURLToPath(new URL('./m2a-browser-next.tsx', import.meta.url)),
          'next/navigation': fileURLToPath(new URL('./m2a-browser-next.tsx', import.meta.url)),
        },
      },
      oxc: { jsx: { runtime: 'automatic', development: false } },
      build: { write: false, lib: { entry, name: 'Fixture', formats: ['iife'] } },
    });
    if (!Array.isArray(output)) throw new Error('Expected a browser bundle.');
    const script = output
      .flatMap(({ output: files }) => files)
      .find(({ type }) => type === 'chunk');
    if (script?.type !== 'chunk') throw new Error('Expected a JavaScript chunk.');
    bundle = script.code;
    browser = await chromium.launch({ executablePath });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
  });

  async function mount(path: string) {
    await page.goto(origin + path);
    await page.addScriptTag({ content: bundle });
  }

  async function account(role = 'org_owner', status = 200, additionalRoles: string[] = []) {
    await page.route('**/api/v1/auth/me', (route) =>
      route.fulfill({
        status,
        json: {
          user: { id: 'user-1', fullName: 'Synthetic Staff', isPlatformAdmin: false },
          memberships: [
            {
              organizationId: 'test-org',
              organizationSlug: 'test-clinic',
              organizationName: 'Test Clinic',
              roles: [role, ...additionalRoles].map((role) => ({
                role,
                branchId: role === 'org_owner' ? null : 'branch-1',
              })),
            },
          ],
        },
      }),
    );
  }

  beforeEach(async () => {
    page = await browser.newPage();
    page.setDefaultTimeout(3_000);
    const errors: Error[] = [];
    page.on('pageerror', (error) => errors.push(error));
    await page.route(`${origin}/**`, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (route.request().isNavigationRequest()) {
        await route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
      } else if (path === api) {
        await route.fulfill({ json: { defaultTimezone: 'Asia/Kolkata' } });
      } else if (path === `${api}/branches`) {
        await route.fulfill({ json: [] });
      } else if (path === `${api}/patients/${patient.id}`) {
        await route.fulfill({ json: patient });
      } else if (path.startsWith(`${api}/patients/${patient.id}/`)) {
        await route.fulfill({ json: emptyPage });
      } else {
        await route.fulfill({ status: 404, json: { code: 'NOT_FOUND' } });
      }
    });
    await account();
    await mount('/');
    try {
      await expect(page.getByRole('button', { name: 'Edit branch' })).toBeVisible({
        timeout: 2_000,
      });
    } catch (error) {
      throw new AggregateError([error, ...errors], 'The React browser fixture did not render.');
    }
  });

  afterEach(async () => {
    await page?.close();
  });

  async function mockSchedule(role = 'org_owner') {
    const date = new Date().toISOString().slice(0, 10);
    const detail = {
      id: 'appointment-1',
      branchId: 'branch-1',
      doctorId: 'doctor-1',
      patientId: patient.id,
      patientName: 'Synthetic Orchid',
      doctorName: 'Fixture Doctor',
      branchName: 'Main',
      startsAt: `${date}T09:00:00.000Z`,
      endsAt: `${date}T09:30:00.000Z`,
      timezone: 'UTC',
      status: 'scheduled',
      reason: 'Synthetic reason',
      version: 1,
      visitMode: 'in_person',
      seriesId: null,
    };
    await account(role);
    await page.route(`**${api}/branches`, (route) =>
      route.fulfill({
        json: [{ id: 'branch-1', name: 'Main', code: 'MAIN', status: 'active', timezone: 'UTC' }],
      }),
    );
    await page.route(`**${api}/doctors?*`, (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: 'doctor-1',
              userId: 'another-user',
              displayName: 'Fixture Doctor',
              isActive: true,
            },
          ],
          nextCursor: null,
        },
      }),
    );
    await page.route(`**${api}/appointments?*`, (route) => route.fulfill({ json: [] }));
    await page.route(`**${api}/patients/search`, (route) =>
      route.fulfill({ json: { items: [patient], nextCursor: null } }),
    );
    return detail;
  }

  async function openBooking() {
    await page.getByRole('button', { name: 'Book appointment', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Book appointment' });
    await dialog.getByRole('textbox', { name: 'Name or MRN' }).fill('Orchid');
    await dialog.getByRole('button', { name: 'Search' }).click();
    await dialog.getByRole('button', { name: `Select ${patient.mrn}` }).click();
    await dialog.getByRole('button', { name: '9:00 AM', exact: true }).click();
    return dialog;
  }

  it('reuses the booking key for a double submission and retry and creates a new key after reopening', async () => {
    const detail = await mockSchedule();
    const keys: string[] = [];
    await page.route(/\/slots\?/, (route) =>
      route.fulfill({
        json: {
          items: [{ startsAt: detail.startsAt, endsAt: detail.endsAt, visitModes: ['in_person'] }],
        },
      }),
    );
    await page.route(`**${api}/appointments`, async (route) => {
      keys.push((await route.request().headerValue('idempotency-key')) ?? '');
      if (keys.length === 1)
        await route.fulfill({ status: 503, json: { code: 'SERVICE_UNAVAILABLE' } });
      else
        await route.fulfill({
          status: 201,
          json: { id: detail.id, status: 'scheduled', version: 1 },
        });
    });
    await mount(`${clinic}/calendar`);
    const dialog = await openBooking();
    await dialog
      .getByRole('form', { name: 'Book appointment' })
      .evaluate((form: HTMLFormElement) => {
        form.requestSubmit();
        form.requestSubmit();
      });
    await expect(dialog.getByRole('alert')).toBeVisible();
    expect(keys).toHaveLength(1);
    await dialog.getByRole('button', { name: 'Book appointment' }).click();
    await expect(dialog).toBeHidden();
    expect(keys[0]).toBeTruthy();
    expect(keys).toEqual([keys[0], keys[0]]);
    await expect(page.getByRole('button', { name: 'Book appointment' })).toBeFocused();
    const reopened = await openBooking();
    await reopened.getByRole('button', { name: 'Book appointment' }).click();
    await expect(reopened).toBeHidden();
    expect(keys).toHaveLength(3);
    expect(keys[2]).not.toBe(keys[0]);
  }, 15_000);

  it('refreshes the free slots after SLOT_TAKEN and displays the conflicting series dates', async () => {
    const detail = await mockSchedule();
    const next = new Date(Date.parse(detail.startsAt) + 3_600_000).toISOString();
    const nextEnd = new Date(Date.parse(detail.endsAt) + 3_600_000).toISOString();
    let refreshed = false;
    let reads = 0;
    await page.route(/\/slots\?/, (route) => {
      reads += 1;
      return route.fulfill({
        json: {
          items: [
            {
              startsAt: refreshed ? next : detail.startsAt,
              endsAt: refreshed ? nextEnd : detail.endsAt,
              visitModes: ['in_person'],
            },
          ],
        },
      });
    });
    await page.route(`**${api}/appointments`, (route) => {
      refreshed = true;
      return route.fulfill({ status: 409, json: { code: 'SLOT_TAKEN' } });
    });
    await page.route(`**${api}/appointment-series`, (route) =>
      route.fulfill({
        status: 409,
        json: { code: 'SERIES_CONFLICT', conflicts: [{ startsAt: next, reason: 'patient_busy' }] },
      }),
    );
    await mount(`${clinic}/calendar`);
    const dialog = await openBooking();
    const before = reads;
    await dialog.getByRole('button', { name: 'Book appointment' }).click();
    await expect(dialog.getByText('This time was just booked. Pick another.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: '10:00 AM', exact: true })).toBeVisible();
    expect(reads).toBeGreaterThan(before);
    await dialog.getByRole('button', { name: '10:00 AM', exact: true }).click();
    await dialog.getByLabel('Repeat').selectOption('weekly');
    await dialog.getByRole('button', { name: 'Book series' }).click();
    await expect(dialog.getByRole('list', { name: 'Conflicting dates' })).toContainText(
      /10:00 AM.*Patient already booked/,
    );
  }, 15_000);

  it('opens a colleague’s appointment without a reason or actions for the doctor', async () => {
    const detail = await mockSchedule('doctor');
    const redacted = { ...detail, reason: null, patientId: null, visitMode: null, version: null };
    await page.route(`**${api}/appointments?*`, (route) => route.fulfill({ json: [redacted] }));
    await page.route(`**${api}/appointments/${detail.id}`, (route) =>
      route.fulfill({ json: redacted }),
    );
    await mount(`${clinic}/calendar`);
    await page.getByRole('button', { name: /Synthetic Orchid/ }).click();
    const drawer = page.getByRole('dialog', { name: 'Appointment' });
    await expect(drawer.getByText('Synthetic Orchid')).toBeVisible();
    await expect(drawer.getByRole('button')).toHaveCount(1);
    await expect(drawer.getByText('Synthetic reason')).toHaveCount(0);
  });

  it('sends one check-in request from Today and refreshes the appointment status', async () => {
    const detail = await mockSchedule('receptionist');
    let calls = 0;
    await page.route(`**${api}/appointments?*`, (route) =>
      route.fulfill({
        json: [{ ...detail, status: calls ? 'checked_in' : 'scheduled' }],
      }),
    );
    await page.route(`**${api}/appointments/${detail.id}/check-in`, (route) => {
      calls += 1;
      return route.fulfill({ json: { id: detail.id, status: 'checked_in', version: 1 } });
    });
    await mount(`${clinic}/today`);
    await page.getByRole('button', { name: 'Check in' }).evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
    await expect(page.getByText('Checked in', { exact: true })).toBeVisible();
    expect(calls).toBe(1);
  });

  it.each([
    ['receptionist', '/today'],
    ['doctor', '/today'],
    ['org_owner', ''],
    ['org_admin', ''],
    ['branch_manager', ''],
  ])('takes %s to the expected workspace after login', async (role, suffix) => {
    await account(role);
    await mount('/app');
    await expect(page).toHaveURL(`${origin}${clinic}${suffix}`);
  });

  it('takes a doctor who is also an organization owner to Dashboard', async () => {
    await account('doctor', 200, ['org_owner']);
    await mount('/app');
    await expect(page).toHaveURL(`${origin}${clinic}`);
  });

  it('gives the assigned doctor Today actions and keeps colleague appointments read-only', async () => {
    const detail = await mockSchedule('doctor');
    await page.route(`**${api}/doctors?*`, (route) =>
      route.fulfill({
        json: {
          items: [
            { id: detail.doctorId, userId: 'user-1', displayName: detail.doctorName },
            { id: 'colleague', userId: 'another-user', displayName: 'Colleague Doctor' },
          ],
          nextCursor: null,
        },
      }),
    );
    let completed = false;
    await page.route(`**${api}/appointments?*`, (route) =>
      route.fulfill({
        json: [
          { ...detail, status: completed ? 'completed' : 'checked_in' },
          {
            ...detail,
            id: 'other-appointment',
            doctorId: 'colleague',
            doctorName: 'Colleague Doctor',
            status: 'scheduled',
          },
          { ...detail, id: 'another-own-appointment', status: 'scheduled' },
        ],
      }),
    );
    await page.route(`**${api}/appointments/${detail.id}/complete`, (route) => {
      completed = true;
      return route.fulfill({ json: { id: detail.id, status: 'completed', version: 1 } });
    });
    await mount(`${clinic}/today`);
    await expect(page.getByRole('heading', { name: 'Colleague Doctor' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Check in', exact: true })).toHaveCount(1);
    await page.getByRole('button', { name: 'Complete', exact: true }).click();
    await expect(page.getByText('Completed', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Complete', exact: true })).toHaveCount(0);
  });

  it('announces why booking is disabled next to its submit button', async () => {
    await mockSchedule();
    await mount(`${clinic}/calendar`);
    await page.getByRole('button', { name: 'Book appointment', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Book appointment' });
    const submit = dialog.getByRole('button', { name: 'Book appointment', exact: true });
    await expect(submit).toBeDisabled();
    await expect(submit).toHaveAccessibleDescription('Select a patient');
    await expect(dialog.getByRole('status').filter({ hasText: 'Select a patient' })).toBeVisible();
    await dialog.getByRole('textbox', { name: 'Name or MRN' }).fill('Orchid');
    await dialog.getByRole('button', { name: 'Search', exact: true }).click();
    await dialog.getByRole('button', { name: `Select ${patient.mrn}` }).click();
    await expect(submit).toBeDisabled();
    await expect(submit).toHaveAccessibleDescription('Select a time');
    await expect(dialog.getByRole('status').filter({ hasText: 'Select a time' })).toBeVisible();
  });

  it('F9: reschedules with If-Match from the current appointment detail', async () => {
    const detail = { ...(await mockSchedule()), version: 7 };
    const startsAt = new Date(Date.parse(detail.startsAt) + 3_600_000).toISOString();
    const endsAt = new Date(Date.parse(detail.endsAt) + 3_600_000).toISOString();
    let submission: { version: string | null; body: unknown } | undefined;
    await page.route(`**${api}/appointments?*`, (route) => route.fulfill({ json: [detail] }));
    await page.route(`**${api}/appointments/${detail.id}`, (route) =>
      route.fulfill({ json: submission ? { ...detail, startsAt, endsAt, version: 8 } : detail }),
    );
    await page.route(/\/slots\?/, (route) =>
      route.fulfill({ json: { items: [{ startsAt, endsAt, visitModes: ['in_person'] }] } }),
    );
    await page.route(`**${api}/appointments/${detail.id}/reschedule`, async (route) => {
      submission = {
        version: await route.request().headerValue('if-match'),
        body: route.request().postDataJSON(),
      };
      await route.fulfill({ json: { id: detail.id, status: 'scheduled', version: 8 } });
    });
    await mount(`${clinic}/calendar`);
    await page.getByRole('button', { name: /Synthetic Orchid/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Appointment' });
    await dialog.getByRole('button', { name: 'Reschedule' }).click();
    await dialog.getByRole('button', { name: '10:00 AM', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save new time' }).click();
    await expect(dialog.getByRole('button', { name: 'Save new time' })).toBeHidden();
    expect(submission).toEqual({ version: '7', body: { startsAt, visitMode: 'in_person' } });
  });

  it('F6: shows the past-start error inline and leaves the booking dialog open', async () => {
    const detail = await mockSchedule();
    await page.route(/\/slots\?/, (route) =>
      route.fulfill({
        json: {
          items: [{ startsAt: detail.startsAt, endsAt: detail.endsAt, visitModes: ['in_person'] }],
        },
      }),
    );
    await page.route(`**${api}/appointments`, (route) =>
      route.fulfill({ status: 422, json: { code: 'APPOINTMENT_IN_PAST' } }),
    );
    await mount(`${clinic}/calendar`);
    const dialog = await openBooking();
    await dialog.getByRole('button', { name: 'Book appointment' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Choose a start time in the future.');
    await expect(dialog).toBeVisible();
  });

  it('F9: Today queries the Kolkata date while the browser is still on the previous UTC date', async () => {
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' });
    await page.clock.setFixedTime(new Date('2026-03-23T20:00:00Z'));
    const detail = await mockSchedule('receptionist');
    const timezone = 'Asia/Kolkata';
    await page.route(`**${api}/branches`, (route) =>
      route.fulfill({ json: [{ id: 'branch-1', name: 'Main', status: 'active', timezone }] }),
    );
    const ranges: { from: string | null; to: string | null }[] = [];
    await page.route(`**${api}/appointments?*`, (route) => {
      const { searchParams } = new URL(route.request().url());
      ranges.push({ from: searchParams.get('from'), to: searchParams.get('to') });
      return route.fulfill({
        json: [
          {
            ...detail,
            timezone,
            startsAt: '2026-03-23T20:30:00Z',
            endsAt: '2026-03-23T21:00:00Z',
          },
        ],
      });
    });
    await mount(`${clinic}/today`);
    await expect(page.getByRole('heading', { name: 'Tue, Mar 24' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Synthetic Orchid' })).toBeVisible();
    expect(ranges).toEqual([{ from: '2026-03-23T18:30:00.000Z', to: '2026-03-24T18:30:00.000Z' }]);
  });

  it('moves focus into the form dialog and returns it after Escape', async () => {
    const trigger = page.getByRole('button', { name: 'Edit branch' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Edit branch' });
    const name = dialog.getByRole('textbox', { name: 'Name' });
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await expect(name).toHaveAccessibleDescription('Enter a branch name.');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  it('focuses Cancel in a confirmation and restores focus after Escape', async () => {
    const trigger = page.getByRole('button', { name: 'Remove member' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('alertdialog', { name: 'Remove member' });
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  it('filters and selects a combobox option using the keyboard', async () => {
    const trigger = page.getByRole('button', { name: 'Assigned branch' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const search = page.getByRole('combobox', { name: 'Search branches' });
    await expect(search).toBeFocused();
    await search.fill('Branch');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(search).toBeHidden();
    await expect(trigger).toHaveText('Branch B');
    await expect(trigger).toBeFocused();
  });

  it('sends exactly one FormDialog request on a double submit', async () => {
    const requests: string[] = [];
    await page.route('**/fixture/form-dialog', async (route) => {
      requests.push(route.request().method());
      await route.fulfill({ status: 204 });
    });
    await page.getByRole('button', { name: 'Edit branch' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit branch' });
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Synthetic branch');
    await dialog.getByRole('form', { name: 'Edit branch' }).evaluate((form: HTMLFormElement) => {
      form.requestSubmit();
      form.requestSubmit();
    });
    await expect(dialog).toBeHidden();
    expect(requests).toEqual(['POST']);
  });

  it('loads patients once on open and refines via POST without changing the URL', async () => {
    const requests: unknown[] = [];
    await page.route('**/patients/search', async (route) => {
      requests.push(route.request().postDataJSON());
      await route.fulfill({ json: { items: [patient], nextCursor: null } });
    });
    const path = `${clinic}/patients`;
    await mount(path);
    await expect(page.getByRole('row', { name: /Synthetic Orchid/ })).toBeVisible();
    expect(requests).toEqual([{ limit: 50 }]);
    await page.getByRole('textbox', { name: 'Name or MRN' }).fill('Orchid');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect.poll(() => requests).toEqual([{ limit: 50 }, { q: 'Orchid', limit: 50 }]);
    await expect(page).toHaveURL(origin + path);
  });

  it.each([
    ['patients', '/patients', '/patients/search', 'Searching patients.', 'No matching patients.'],
    [
      'verification queue',
      '/patients/verification-queue',
      '/patients/search',
      'Loading pending patients.',
      'No patients are waiting for verification.',
    ],
    ['doctors', '/doctors', '/doctors', 'Loading doctors.', 'No matching doctors.'],
  ])(
    'shows the %s skeleton before a successful empty result',
    async (_label, path, endpoint, loading, empty) => {
      let release!: () => void;
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(`${origin}${api}${endpoint}`, async (route) => {
        await blocked;
        await route.fulfill({ json: emptyPage });
      });
      try {
        await mount(clinic + path);
        await expect(page.getByText(loading, { exact: true })).toBeVisible();
        await expect(page.getByText(empty, { exact: true })).toHaveCount(0);
      } finally {
        release();
      }
      await expect(page.getByText(empty, { exact: true })).toBeVisible();
      await expect(page.getByText(loading, { exact: true })).toHaveCount(0);
    },
  );

  it('selects countries by keyboard, switches the region control, and submits the split phone and custom gender', async () => {
    const requests: unknown[] = [];
    await page.route(`**${api}/patients`, async (route) => {
      requests.push(route.request().postDataJSON());
      await route.fulfill({ status: 201, json: patient });
    });
    await mount(`${clinic}/patients/new`);
    const form = page.getByRole('form', { name: 'Register patient' });
    const country = form.getByRole('button', { name: 'Country', exact: true });
    await expect(form.getByRole('textbox', { name: 'State or region' })).toBeVisible();
    await country.focus();
    await page.keyboard.press('Enter');
    const search = page.getByRole('combobox', { name: 'Search countries' });
    await expect(search).toBeFocused();
    await expect(page.getByRole('option').filter({ hasText: /^India$/ })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(country).toHaveText('India');
    await expect(country).toBeFocused();
    const states = form.getByRole('combobox', { name: 'State or region' });
    await states.selectOption('Maharashtra');
    await country.press('Enter');
    await search.fill('Canada');
    await search.press('Enter');
    await expect(form.getByRole('textbox', { name: 'State or region' })).toBeVisible();
    await country.press('Enter');
    await search.fill('India');
    await search.press('Enter');
    await states.selectOption('Maharashtra');

    await form.getByRole('textbox', { name: 'First name' }).fill(patient.firstName);
    await form.getByRole('textbox', { name: 'Last name' }).fill(patient.lastName);
    await form.getByLabel('Date of birth').fill(patient.dateOfBirth);
    await expect(form.getByRole('combobox', { name: 'Dial code' })).toHaveValue('+91');
    await form.getByRole('textbox', { name: 'Phone number' }).fill('9876543210');
    await form.getByRole('combobox', { name: 'Gender' }).selectOption('Other');
    const customGender = form.getByRole('textbox', { name: 'Specify gender' });
    await expect(customGender).toHaveAttribute('required', '');
    await form.getByRole('button', { name: 'Register patient' }).click();
    await expect(customGender).toHaveAccessibleDescription('Enter a gender.');
    expect(requests).toEqual([]);
    await customGender.fill('Genderqueer');
    await form.getByRole('button', { name: 'Register patient' }).click();
    await expect(page).toHaveURL(origin + `${clinic}/patients/${patient.id}`);
    expect(requests).toEqual([
      expect.objectContaining({
        country: 'IN',
        region: 'Maharashtra',
        phone: '+919876543210',
        gender: 'Genderqueer',
      }),
    ]);
  });

  it('splits a stored E.164 number when editing demographics', async () => {
    await mount(`${clinic}/patients/${patient.id}`);
    await page.getByRole('button', { name: 'Edit demographics' }).click();
    const form = page.getByRole('form', { name: 'Edit demographics' });
    await expect(form.getByRole('combobox', { name: 'Dial code' })).toHaveValue('+91');
    await expect(form.getByRole('textbox', { name: 'Phone number' })).toHaveValue('9876543210');
    await expect(form.getByRole('combobox', { name: 'State or region' })).toHaveValue(
      'Maharashtra',
    );
  });

  it('flags unknown dial codes on the select and requires an unsplit stored number to be re-entered', async () => {
    const unknownPhone = '+999987654321';
    const requests: unknown[] = [];
    await page.route(`**${api}/patients/${patient.id}`, async (route) => {
      if (route.request().method() === 'PATCH') {
        requests.push(route.request().postDataJSON());
        await route.fulfill({ json: { ...patient, phone: '+971501234567' } });
      } else {
        await route.fulfill({ json: { ...patient, phone: unknownPhone } });
      }
    });
    await mount(`${clinic}/patients/${patient.id}`);
    await page.getByRole('button', { name: 'Edit demographics' }).click();
    const form = page.getByRole('form', { name: 'Edit demographics' });
    const dial = form.getByRole('combobox', { name: 'Dial code' });
    const number = form.getByRole('textbox', { name: 'Phone number' });
    const save = form.getByRole('button', { name: 'Save demographics' });
    await expect(dial).toHaveValue('');
    await expect(dial).toHaveAccessibleDescription(
      'Re-enter the phone number using a listed dial code.',
    );
    await expect(number).toHaveValue(unknownPhone);
    await save.click();
    await expect(form).toBeVisible();
    expect(requests).toEqual([]);

    await dial.selectOption('+971');
    await number.fill('501234567');
    await form.evaluate((element) => {
      element.addEventListener(
        'formdata',
        (event) => {
          (event as FormDataEvent).formData.set('dialCode', '+9');
        },
        { once: true },
      );
    });
    await save.click();
    await expect(dial).toHaveAccessibleDescription(
      'Enter a phone number with its country code, such as +12025550101.',
    );
    await expect(number).not.toHaveAttribute('aria-invalid', 'true');
    expect(requests).toEqual([]);
    await save.click();
    await expect(form).toBeHidden();
    expect(requests).toEqual([{ phone: '+971501234567' }]);
  });

  it('restores the Indian state and keeps free-text region drafts when editing countries', async () => {
    await mount(`${clinic}/patients/${patient.id}`);
    await page.getByRole('button', { name: 'Edit demographics' }).click();
    const form = page.getByRole('form', { name: 'Edit demographics' });
    const country = form.getByRole('button', { name: 'Country', exact: true });
    const search = page.getByRole('combobox', { name: 'Search countries' });
    const state = form.getByRole('combobox', { name: 'State or region' });
    const region = form.getByRole('textbox', { name: 'State or region' });
    async function choose(name: string) {
      await country.press('Enter');
      await search.fill(name);
      await search.press('Enter');
      await expect(country).toHaveText(name);
    }
    await expect(state).toHaveValue('Maharashtra');
    await choose('Canada');
    await expect(region).toHaveValue('');
    await region.fill('Ontario');
    await choose('Australia');
    await expect(region).toHaveValue('Ontario');
    await choose('India');
    await expect(state).toHaveValue('Maharashtra');
    await state.selectOption('Delhi');
    await choose('Canada');
    await expect(region).toHaveValue('Ontario');
    await choose('India');
    await expect(state).toHaveValue('Delhi');
  }, 10_000);

  it('shows Page not found for a forbidden M1 branch read and keeps the action message for a write', async () => {
    await page.route(`**${api}/branches`, (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 403, json: { code: 'FORBIDDEN' } })
        : route.fulfill({ json: [] }),
    );
    const path = `${clinic}/settings/branches`;
    await mount(path);
    await page.getByRole('button', { name: 'Create branch' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create branch' });
    await dialog.getByRole('textbox', { name: 'Code' }).fill('TEST');
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Synthetic branch');
    await dialog.getByRole('button', { name: 'Create branch' }).click();
    const actionMessage = "You don't have permission for this action.";
    await expect(dialog.getByRole('alert')).toHaveText(actionMessage);
    await page.route(`**${api}/branches`, (route) =>
      route.fulfill({ status: 403, json: { code: 'FORBIDDEN' } }),
    );
    await mount(path);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expect(page.getByText(actionMessage)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Create branch' })).toHaveCount(0);
  }, 10_000);

  it('shows Page not found to a receptionist when the detail query is forbidden', async () => {
    await account('receptionist');
    await page.route(`**${api}/doctors/doctor-1`, (route) =>
      route.fulfill({ status: 403, json: { code: 'FORBIDDEN' } }),
    );
    await mount(`${clinic}/doctors/doctor-1`);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expect(page.getByText("You don't have permission for this action.")).toHaveCount(0);
  });

  it('shows Page not found when the current role cannot use the verification queue', async () => {
    await account('doctor');
    await mount(`${clinic}/patients/verification-queue`);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  });

  it('clears cached patient data before the shell redirects on a session 401', async () => {
    await account('org_owner', 401);
    await mount(`${clinic}/patients`);
    await expect(page).toHaveURL(origin + '/login?reason=session-ended');
    await expect(page.locator('#root')).toHaveAttribute('data-has-patient-cache', 'false');
  });

  it('closes the deactivate dialog on Escape and returns focus to the trigger', async () => {
    await mount(`${clinic}/patients/${patient.id}`);
    const trigger = page.getByRole('button', { name: 'Deactivate', exact: true });
    await expect(trigger).toBeVisible();
    await trigger.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Deactivate patient' });
    await expect(dialog.getByRole('combobox', { name: 'Reason' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  it('keeps deactivation open while busy and sends exactly one request on a double click', async () => {
    const requests: unknown[] = [];
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/deactivate', async (route) => {
      requests.push(route.request().postDataJSON());
      await blocked;
      await route.fulfill({ json: { ...patient, status: 'inactive' } });
    });
    await mount(`${clinic}/patients/${patient.id}`);
    await page.getByRole('button', { name: 'Deactivate', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Deactivate patient' });
    await dialog.getByRole('combobox', { name: 'Reason' }).selectOption('patient_request');
    const confirm = dialog.getByRole('button', { name: 'Deactivate', exact: true });
    try {
      await confirm.evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
      });
      await expect(confirm).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
    } finally {
      release();
    }
    await expect(dialog).toBeHidden();
    expect(requests).toEqual([{ reasonCode: 'patient_request' }]);
  });

  it('sends exactly one duplicate acknowledgement on a double click', async () => {
    const requests: { acknowledgeDuplicates: boolean }[] = [];
    await page.route(`**${api}/patients`, async (route) => {
      const body = route.request().postDataJSON();
      requests.push(body);
      if (body.acknowledgeDuplicates) await route.fulfill({ status: 201, json: patient });
      else
        await route.fulfill({
          status: 409,
          json: {
            code: 'POSSIBLE_DUPLICATE',
            matches: [{ ...patient, reasons: ['name'] }],
            truncated: false,
          },
        });
    });
    await mount(`${clinic}/patients/new`);
    const form = page.getByRole('form', { name: 'Register patient' });
    await form.getByRole('textbox', { name: 'First name' }).fill(patient.firstName);
    await form.getByRole('textbox', { name: 'Last name' }).fill(patient.lastName);
    await form.getByLabel('Date of birth').fill(patient.dateOfBirth);
    await form.getByRole('button', { name: 'Register patient' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Possible duplicate patients' });
    await expect(dialog.getByRole('button', { name: 'Back to details' })).toBeFocused();
    await dialog
      .getByRole('button', { name: 'Create anyway' })
      .evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
      });
    await expect(page).toHaveURL(origin + `${clinic}/patients/${patient.id}`);
    expect(requests.map(({ acknowledgeDuplicates }) => acknowledgeDuplicates)).toEqual([
      false,
      true,
    ]);
  });

  it('shows each match and the truncation note in the duplicate warning dialog', async () => {
    const matches = [
      { ...patient, status: 'active', reasons: ['name', 'email'] },
      { ...existingPatient, status: 'inactive', reasons: ['phone'] },
    ];
    await page.route(`**${api}/patients`, (route) =>
      route.fulfill({
        status: 409,
        json: { code: 'POSSIBLE_DUPLICATE', matches, truncated: true },
      }),
    );
    await mount(`${clinic}/patients/new`);
    const form = page.getByRole('form', { name: 'Register patient' });
    await form.getByRole('textbox', { name: 'First name' }).fill(patient.firstName);
    await form.getByRole('textbox', { name: 'Last name' }).fill(patient.lastName);
    await form.getByLabel('Date of birth').fill(patient.dateOfBirth);
    await form.getByRole('button', { name: 'Register patient' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Possible duplicate patients' });
    await expect(dialog.getByRole('listitem')).toHaveCount(matches.length);
    for (const match of matches) {
      const item = dialog.getByRole('listitem').filter({
        has: page.getByRole('link', { name: `Open existing ${match.mrn}` }),
      });
      await expect(item).toContainText(match.mrn);
      await expect(
        item.getByText(`${match.firstName} ${match.lastName}`, { exact: true }),
      ).toBeVisible();
      await expect(item.getByText(match.dateOfBirth, { exact: true })).toBeVisible();
      await expect(
        item.getByText(`Matches on ${match.reasons.join(', ')}.`, { exact: true }),
      ).toBeVisible();
      await expect(item.getByText(match.status, { exact: true })).toHaveAttribute(
        'data-state',
        match.status,
      );
    }
    const note = 'More possible matches exist — refine the details.';
    await expect(dialog.getByRole('status')).toHaveText(note, { timeout: 1_500 });
  });

  const doctorPath = `${clinic}/doctors/schedule-doctor`;
  const doctorApi = `${api}/doctors/schedule-doctor`;
  const london = { id: 'branch-1', name: 'London', status: 'active', timezone: 'Europe/London' };
  async function doctorSchedule(userId = 'user-1', branch = london) {
    await page.route(`**${doctorApi}`, (route) =>
      route.fulfill({
        json: {
          id: 'schedule-doctor',
          userId,
          displayName: 'Synthetic Doctor',
          isActive: true,
          branchIds: [branch.id],
          defaultSlotMinutes: 15,
          specialty: null,
          bio: null,
          registrationNumber: null,
        },
      }),
    );
    await page.route(`**${api}/branches`, (route) => route.fulfill({ json: [branch] }));
    await page.route(/\/availability-rules\?/, (route) => route.fulfill({ json: [] }));
    await page.route(/\/availability-exceptions\?/, (route) => route.fulfill({ json: [] }));
    await page.route(/\/slots\?/, (route) => route.fulfill({ json: { items: [] } }));
    await page.clock.setFixedTime(new Date('2026-10-24T23:30:00Z'));
  }

  it('sends one weekly hours PUT with the branch-local date and shows overlap inline in Chromium', async () => {
    await account('receptionist');
    await doctorSchedule();
    const bodies: unknown[] = [];
    await page.route(`**${doctorApi}/availability-rules`, async (route) => {
      bodies.push(route.request().postDataJSON());
      await route.fulfill({ status: 409, json: { code: 'AVAILABILITY_OVERLAP' } });
    });
    await mount(doctorPath);
    await expect(page.getByLabel('Effective from')).toHaveValue('2026-10-25');
    await page.getByLabel('Effective from').fill('2026-10-30');
    const form = page.getByRole('form', { name: 'Edit weekly hours' });
    const monday = form.getByRole('group', { name: 'Monday' });
    await monday.getByRole('button', { name: 'Add time block' }).click();
    await monday.getByLabel('Start time').selectOption({ label: '9:30 AM' });
    await monday.getByLabel('End time').selectOption({ label: '12:00 PM' });
    await monday.getByLabel('Slot length (minutes)').selectOption('60');
    await expect(monday.getByRole('status')).toHaveText(
      "The last 30 minutes can't hold a full slot.",
    );
    await monday.getByLabel('End time').selectOption({ label: '12:00 AM (next day)' });
    await monday.getByLabel('Slot length (minutes)').selectOption('30');
    await expect(monday.getByRole('status')).toHaveCount(0);
    await monday.getByLabel('Visit mode').selectOption('video');
    await expect(form.getByRole('button', { name: 'Save weekly hours' })).toBeEnabled();
    await form.evaluate((node: HTMLFormElement) => {
      node.requestSubmit();
      node.requestSubmit();
    });
    await expect(form.getByRole('alert')).toContainText('These hours overlap');
    expect(bodies).toEqual([
      {
        branchId: london.id,
        effectiveFrom: '2026-10-30',
        rules: [
          { isoWeekday: 1, startMinute: 570, endMinute: 1440, slotMinutes: 30, visitMode: 'video' },
        ],
      },
    ]);
  });

  it('shows the past effective-date error inline in the weekly hours editor', async () => {
    await account('doctor');
    await doctorSchedule();
    await page.route(`**${doctorApi}/availability-rules`, (route) =>
      route.fulfill({ status: 422, json: { code: 'EFFECTIVE_DATE_IN_PAST' } }),
    );
    await mount(doctorPath);
    await page.getByLabel('Effective from').fill('2026-10-24');
    const editor = page.getByRole('form', { name: 'Edit weekly hours' });
    await editor.getByRole('button', { name: 'Save weekly hours' }).click();
    await expect(editor.getByRole('alert')).toHaveText(
      'Choose an effective date from today onward in the branch’s time zone.',
    );
  });

  it('shows unavailable for a forbidden slot preview and keeps the doctor page visible', async () => {
    await doctorSchedule();
    await page.route(/\/slots\?/, (route) =>
      route.fulfill({ status: 403, json: { code: 'FORBIDDEN' } }),
    );
    await mount(doctorPath);
    const preview = page.getByLabel('Free slots', { exact: true });
    await expect(preview.getByRole('alert')).toHaveText(
      'This information is unavailable for your account.',
    );
    await expect(page.getByRole('heading', { name: 'Synthetic Doctor' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Page not found' })).toHaveCount(0);
  });

  it('requires keyboard-accessible confirmation before deleting an exception in Chromium', async () => {
    await account('doctor');
    await doctorSchedule();
    let deletes = 0;
    await page.route(/\/availability-exceptions\?/, (route) =>
      route.fulfill({
        json: deletes
          ? []
          : [
              {
                id: 'leave-1',
                kind: 'unavailable',
                branchId: null,
                startsAt: '2026-10-25T10:00:00Z',
                endsAt: '2026-10-25T11:00:00Z',
                reason: 'Synthetic leave',
              },
            ],
      }),
    );
    await page.route(`**${doctorApi}/availability-exceptions/leave-1`, (route) => {
      if (route.request().method() === 'DELETE') deletes++;
      return route.fulfill({ status: 204 });
    });
    await mount(doctorPath);
    const trigger = page.getByRole('button', { name: 'Delete exception' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('alertdialog', { name: 'Delete availability exception' });
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    expect(deletes).toBe(0);
    await page.keyboard.press('Enter');
    await dialog.getByRole('button', { name: 'Delete exception' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('No upcoming exceptions.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add exception' })).toBeFocused();
    expect(deletes).toBe(1);
  });

  it('adds leave and extra hours as branch-local instants in Chromium', async () => {
    await account('doctor');
    await doctorSchedule();
    const bodies: unknown[] = [];
    await page.route(`**${doctorApi}/availability-exceptions`, (route) => {
      bodies.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, json: {} });
    });
    await mount(doctorPath);
    const add = page.getByRole('button', { name: 'Add exception' });
    await add.click();
    const dialog = page.getByRole('dialog', { name: 'Add availability exception' });
    const start = dialog.getByRole('group', { name: 'Starts at' });
    const end = dialog.getByRole('group', { name: 'Ends at' });
    await expect(dialog.getByLabel('Exception type')).toHaveValue('unavailable');
    await expect(dialog.getByLabel('Exception type').locator('option:checked')).toHaveText(
      'Unavailable (leave)',
    );
    await start.getByLabel('Date').fill('2026-10-25');
    await start.getByLabel('Hour').selectOption('1');
    await start.getByLabel('Minute').selectOption('15');
    await end.getByLabel('Date').fill('2026-10-25');
    await end.getByLabel('Hour').selectOption('2');
    await end.getByLabel('Minute').selectOption('15');
    await dialog.getByLabel('Reason (optional)').fill('Synthetic leave');
    await dialog.getByRole('button', { name: 'Add exception' }).click();
    await expect(dialog).toBeHidden();
    await add.click();
    await dialog.getByLabel('Exception type').selectOption('extra');
    await expect(dialog.getByLabel('Branch')).toHaveValue(london.id);
    await start.getByLabel('Date').fill('2026-10-25');
    await start.getByLabel('Hour').selectOption('10');
    await end.getByLabel('Date').fill('2026-10-25');
    await end.getByLabel('Hour').selectOption('11');
    await dialog.getByRole('button', { name: 'Add exception' }).click();
    await expect(dialog).toBeHidden();
    expect(bodies).toEqual([
      {
        kind: 'unavailable',
        branchId: null,
        startsAt: '2026-10-25T00:15:00.000Z',
        endsAt: '2026-10-25T02:15:00.000Z',
        reason: 'Synthetic leave',
      },
      {
        kind: 'extra',
        branchId: london.id,
        startsAt: '2026-10-25T10:00:00.000Z',
        endsAt: '2026-10-25T11:00:00.000Z',
      },
    ]);
  });

  it('groups London free slots under branch-local dates across the October fold in Chromium', async () => {
    await doctorSchedule();
    const urls: URL[] = [];
    await page.route(/\/slots\?/, (route) => {
      urls.push(new URL(route.request().url()));
      return route.fulfill({
        json: {
          items: [
            {
              startsAt: '2026-10-24T23:45:00Z',
              endsAt: '2026-10-25T00:00:00Z',
              visitModes: ['video'],
            },
            {
              startsAt: '2026-10-25T23:45:00Z',
              endsAt: '2026-10-26T00:00:00Z',
              visitModes: ['video'],
            },
            {
              startsAt: '2026-10-26T00:00:00Z',
              endsAt: '2026-10-26T00:15:00Z',
              visitModes: ['video'],
            },
          ],
        },
      });
    });
    await mount(doctorPath);
    const preview = page.getByLabel('Free slots', { exact: true });
    await expect(preview.getByText('Europe/London', { exact: true })).toBeVisible();
    const sunday = preview.getByRole('heading', { name: 'Sunday, October 25' }).locator('..');
    await expect(sunday.getByRole('listitem')).toHaveCount(2);
    await expect(sunday.getByRole('listitem').first()).toContainText('12:45 AM');
    await expect(preview.getByRole('heading', { name: 'Monday, October 26' })).toBeVisible();
    expect(urls[0].searchParams.get('to')).toBe('2026-11-01T00:00:00.000Z');
  });

  it('lets a doctor edit their own hours and only view a colleague’s hours in Chromium', async () => {
    await account('doctor');
    await doctorSchedule();
    await mount(doctorPath);
    const save = page.getByRole('button', { name: 'Save weekly hours' });
    await expect(save).toBeVisible();
    await expect(page.getByLabel('Bio')).toBeVisible();
    await expect(page.getByLabel('Default slot length (minutes)').locator('option')).toHaveText([
      '5',
      '10',
      '15',
      '20',
      '30',
      '45',
      '60',
      '90',
      '120',
    ]);
    await expect(page.getByLabel('Registration number')).toHaveCount(0);
    await doctorSchedule('user-2');
    await mount(doctorPath);
    await expect(page.getByText('No weekly hours on this date.')).toBeVisible();
    await expect(save).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add exception' })).toHaveCount(0);
  });

  it('shows registration controls only for owners and keeps availability read-only for administrators', async () => {
    await doctorSchedule();
    for (const role of ['org_owner', 'org_admin', 'branch_manager']) {
      await account(role);
      await mount(doctorPath);
      await expect(page.getByText('No weekly hours on this date.')).toBeVisible();
      await expect(page.getByLabel('Registration number')).toHaveCount(
        role === 'org_owner' ? 1 : 0,
      );
      await expect(page.getByLabel('Bio')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Add exception' })).toHaveCount(0);
    }
  });

  it('merges consecutive free slots, splits gaps and shows compact times on demand', async () => {
    await doctorSchedule('user-1', { ...london, timezone: 'Asia/Calcutta' });
    const slot = (start: string, end: string, visitModes = ['video']) => ({
      startsAt: `2026-10-25T${start}:00Z`,
      endsAt: `2026-10-25T${end}:00Z`,
      visitModes,
    });
    await page.route(/\/slots\?/, (route) =>
      route.fulfill({
        json: {
          items: [
            slot('03:30', '03:45'),
            slot('03:45', '04:00'),
            slot('04:15', '04:30'),
            slot('04:30', '05:00', ['in_person', 'video']),
          ],
        },
      }),
    );
    await mount(doctorPath);
    const preview = page.getByLabel('Free slots', { exact: true });
    await expect(preview.getByText('Asia/Kolkata', { exact: true })).toHaveCount(1);
    await expect(preview.getByText('Asia/Calcutta')).toHaveCount(0);
    const summaries = preview.locator('summary');
    await expect(summaries).toHaveText([
      '9:00 AM – 9:30 AM · 15-min slots · 2 free · Video Show slots',
      '9:45 AM – 10:00 AM · 15-min slots · 1 free · Video Show slots',
      '10:00 AM – 10:30 AM · 30-min slots · 1 free Show slots',
    ]);
    const times = preview.getByText('9:00 AM · 9:15 AM', { exact: true });
    await expect(times).toBeHidden();
    await summaries.first().click();
    await expect(times).toBeVisible();
  });

  it('searches the duplicate picker, excludes the target, and deactivates only after selection', async () => {
    const searches: unknown[] = [];
    const deactivations: unknown[] = [];
    await page.route('**/patients/search', async (route) => {
      searches.push(route.request().postDataJSON());
      await route.fulfill({ json: { items: [patient, existingPatient], nextCursor: null } });
    });
    await page.route('**/deactivate', async (route) => {
      deactivations.push(route.request().postDataJSON());
      await route.fulfill({ json: { ...patient, status: 'inactive' } });
    });
    await mount(`${clinic}/patients/${patient.id}`);
    await page.getByRole('button', { name: 'Deactivate', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Deactivate patient' });
    await dialog.getByRole('combobox', { name: 'Reason' }).selectOption('duplicate_of_existing');
    const confirm = dialog.getByRole('button', { name: 'Deactivate', exact: true });
    await expect(confirm).toBeDisabled();
    const picker = dialog.getByRole('form', { name: 'Find an existing patient' });
    await picker.getByRole('textbox', { name: 'Name or MRN' }).fill('Lotus');
    await picker.getByRole('button', { name: 'Search' }).click();
    const results = dialog.getByRole('table', { name: 'Patient search results' });
    await expect(results.getByRole('row', { name: /Synthetic Lotus/ })).toBeVisible();
    expect(searches).toEqual([{ q: 'Lotus', status: 'active', limit: 50 }]);
    await expect(results.getByRole('row', { name: /Synthetic Orchid/ })).toHaveCount(0);
    await expect(confirm).toBeDisabled();
    expect(deactivations).toEqual([]);
    await results.getByRole('button', { name: `Select ${existingPatient.mrn}` }).click();
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(dialog).toBeHidden();
    expect(deactivations).toEqual([
      {
        reasonCode: 'duplicate_of_existing',
        existingPatientId: existingPatient.id,
      },
    ]);
  }, 10_000);
});

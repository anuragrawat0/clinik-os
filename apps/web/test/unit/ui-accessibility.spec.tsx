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

  async function account(role = 'org_owner', status = 200) {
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
              roles: [{ role, branchId: role === 'org_owner' ? null : 'branch-1' }],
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
    await expect(dialog.getByRole('status')).toHaveText(
      'More possible matches exist — refine the details.',
    );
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

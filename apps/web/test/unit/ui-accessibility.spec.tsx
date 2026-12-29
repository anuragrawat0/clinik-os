import { expect, type Browser, type Page } from '@playwright/test';
import { QRCodeSVG } from 'qrcode.react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, it } from 'vitest';
import type { components } from '@/lib/api-client/schema';
import { launchChromiumFixture, skipChromiumFixture } from './chromium-fixture';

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
type Schema = components['schemas'];
const existingPatient = {
  ...patient,
  id: '00000000-0000-4000-8000-000000000002',
  mrn: 'MRN-000002',
  firstName: 'Synthetic',
  lastName: 'Lotus',
  dateOfBirth: '1985-06-12',
};

describe.skipIf(skipChromiumFixture)('UI keyboard accessibility in Chromium', () => {
  let browser: Browser;
  let page: Page;
  let bundle: string;

  beforeAll(async () => {
    ({ browser, bundle } = await launchChromiumFixture());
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
        await route.fulfill({
          contentType: 'text/html',
          body: '<title>Clinik OS</title><div id="root"></div>',
        });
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

  async function mockVisit(appointmentId: string, onComplete = () => {}) {
    const mrn = patient.mrn;
    const opened = '2026-12-12T14:00:00.000Z';
    const workspace = `**${api}/appointments/${appointmentId}/encounter`;
    const visit = `**${api}/encounters/encounter-1`;
    const fields = { subjective: null, objective: null, assessment: null, plan: null };
    function note(version: number, reason: string | null = null) {
      return {
        ...fields,
        id: `note-${version}`,
        version,
        status: 'draft',
        signedAt: null as string | null,
        updatedAt: opened,
        etag: `"${version}-1"`,
        amendmentReason: reason,
      };
    }
    let draft: ReturnType<typeof note> | null = note(1);
    let current: ReturnType<typeof note> | null = null;
    const signed: ReturnType<typeof note>[] = [];
    let status = 'open';
    let starts = 0;
    let writes = 0;
    let simultaneous = 0;
    let maximum = 0;
    await page.route(workspace, async (route) => {
      if (route.request().method() === 'POST') {
        starts++;
        await route.fulfill({ status: 201, json: { id: 'encounter-1', patientId: patient.id } });
        return;
      }
      await route.fulfill({
        json: {
          id: 'encounter-1',
          patientId: patient.id,
          appointmentId,
          mrn,
          timezone: 'Asia/Kolkata',
          startedAt: opened,
          status,
          canAuthor: true,
          draft,
          currentNote: current,
        },
      });
    });
    await page.route(`${visit}/soap-note`, async (route) => {
      if (!draft || route.request().headers()['if-match'] !== draft.etag) {
        await route.fulfill({ status: 409, json: { code: 'VERSION_CONFLICT' } });
        return;
      }
      simultaneous++;
      maximum = Math.max(maximum, simultaneous);
      const version = draft.version;
      const body = route.request().postDataJSON();
      await new Promise((resolve) => setTimeout(resolve, 650));
      ++writes;
      draft = { ...draft, ...body, etag: `"${version}-${writes + 1}"` };
      simultaneous--;
      await route.fulfill({ json: draft });
    });
    await page.route(`${visit}/soap-note/sign`, async (route) => {
      if (!draft || route.request().headers()['if-match'] !== draft.etag) {
        await route.fulfill({ status: 409, json: { code: 'VERSION_CONFLICT' } });
        return;
      }
      current = { ...draft, status: 'signed', signedAt: opened };
      signed.unshift(current);
      draft = null;
      await route.fulfill({ json: current });
    });
    await page.route(`${visit}/soap-note/amend`, (route) => {
      const { reason } = route.request().postDataJSON() as { reason: string };
      draft = { ...current, ...note(2, reason) };
      return route.fulfill({ status: 201, json: draft });
    });
    await page.route(`${visit}/soap-notes`, (route) => route.fulfill({ json: signed }));
    await page.route(`${visit}/diagnoses`, (route) => route.fulfill({ json: [] }));
    await page.route(`${visit}/prescriptions`, (route) => route.fulfill({ json: [] }));
    await page.route(`${visit}/close`, (route) => {
      status = 'closed';
      onComplete();
      return route.fulfill({ json: { id: appointmentId, status: 'completed', version: 1 } });
    });
    return { starts: () => starts, writes: () => writes, maximum: () => maximum };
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
    const visit = await mockVisit(detail.id, () => {
      completed = true;
    });
    await mount(`${clinic}/today`);
    await expect(page.getByRole('heading', { name: 'Colleague Doctor' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Check in', exact: true })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Start visit', exact: true })).toHaveCount(1);
    await page.getByRole('button', { name: 'Start visit', exact: true }).click();
    const encounter = `${clinic}/appointments/${detail.id}/encounter`;
    await expect(page).toHaveURL(origin + encounter);
    await mount(encounter);
    await page.getByRole('button', { name: 'Sign SOAP note' }).click();
    await page.getByRole('button', { name: 'Complete visit' }).click();
    await expect(page.getByText('Visit completed', { exact: true })).toBeVisible();
    expect(visit.starts()).toBe(1);
    await mount(`${clinic}/today`);
    await expect(page.getByText('Completed', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start visit', exact: true })).toHaveCount(0);
  });

  it('autosaves SOAP single-flight, explains disabled completion, and signs an amendment', async () => {
    await account('doctor');
    const visit = await mockVisit('appointment-1');
    await mount(`${clinic}/appointments/appointment-1/encounter`);
    const complete = page.getByRole('button', { name: 'Complete visit' });
    await expect(complete).toBeDisabled();
    await expect(complete).toHaveAccessibleDescription(
      'Sign the SOAP note before completing the visit.',
    );
    await expect(page).toHaveTitle('Clinik OS');
    await expect(page.getByText(/7:30 PM/)).toBeVisible();
    const subjective = page.getByLabel('Subjective');
    await subjective.fill('Synthetic draft first edit');
    await expect(page.getByRole('status')).toHaveText('Saving draft…');
    await subjective.fill('Synthetic final draft text');
    await page.getByRole('button', { name: 'Sign SOAP note' }).click();
    await expect(page.getByRole('region', { name: 'Signed SOAP note' })).toContainText(
      'Synthetic final draft text',
    );
    expect(visit.writes()).toBe(2);
    expect(visit.maximum()).toBe(1);
    await expect(subjective).toHaveCount(0);
    await expect(complete).toBeEnabled();
    await page.getByRole('button', { name: 'Amend note' }).click();
    const amend = page.getByRole('dialog', { name: 'Amend SOAP note' });
    await amend.getByLabel('Amendment reason').fill('Synthetic correction reason');
    await amend.getByRole('button', { name: 'Create amendment draft' }).click();
    await expect(complete).toBeDisabled();
    await page.getByLabel('Plan').fill('Synthetic plan amendment');
    await page.getByRole('button', { name: 'Sign SOAP note' }).click();
    await expect(page.getByRole('heading', { name: 'Signed note · Version 2' })).toBeVisible();
    await page.getByRole('button', { name: 'Version history' }).click();
    await expect(page.getByText(/^Version 1/)).toBeVisible();
    await expect(complete).toBeEnabled();
    const stored = await page.evaluate(() => JSON.stringify({ localStorage, sessionStorage }));
    expect(stored).not.toContain('Synthetic');
    expect(page.url()).not.toContain('Synthetic');
  }, 15_000);

  it('shows the doctor chart and allergy editing with branch-local times', async () => {
    await account('doctor');
    const chart = `**${api}/patients/${patient.id}/chart`;
    let allergen = 'Synthetic allergen';
    await page.route(chart, (route) =>
      route.fulfill({
        json: {
          mrn: patient.mrn,
          timezone: 'UTC',
          allergies: [
            { id: 'allergy-1', substanceDisplay: allergen, status: 'active', criticality: 'high' },
          ],
          problems: [
            {
              id: 'diagnosis-1',
              display: 'Synthetic problem',
              code: 'I10',
              clinicalStatus: 'active',
            },
          ],
          medications: [
            { id: 'rx-1', items: [{ id: 'item-1', medicationDisplay: 'Synthetic item' }] },
          ],
          timeline: [
            {
              id: 'encounter-1',
              startedAt: '2026-12-12T14:00:00Z',
              timezone: 'Asia/Kolkata',
              status: 'closed',
              encounterType: 'in_person',
            },
          ],
        },
      }),
    );
    await page.route(`**${api}/patients/${patient.id}/allergies/allergy-1`, (route) => {
      allergen = (route.request().postDataJSON() as { substanceDisplay: string }).substanceDisplay;
      return route.fulfill({ json: { id: 'allergy-1', substanceDisplay: allergen } });
    });
    await mount(`${clinic}/patients/${patient.id}/chart`);
    await expect(page.getByLabel('Allergy banner')).toContainText('Synthetic allergen');
    await expect(page.getByText('Synthetic problem (I10) · active')).toBeVisible();
    await expect(page.getByText('Synthetic item', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: /7:30 PM/ })).toBeVisible();
    await page.getByRole('button', { name: 'Edit allergy' }).click();
    await page.getByLabel('Allergen').fill('Synthetic revised allergen');
    await page.getByRole('button', { name: 'Save allergy' }).click();
    await expect(page.getByLabel('Allergy banner')).toContainText('Synthetic revised allergen');
  });

  it('resolves a diagnosis in the workspace and corrects it from the chart with a reason', async () => {
    await account('doctor');
    await mockVisit('appointment-1');
    const workspace = `${clinic}/appointments/appointment-1/encounter`;
    const chart = `${clinic}/patients/${patient.id}/chart`;
    const diagnoses = `**${api}/encounters/encounter-1/diagnoses`;
    const problem = {
      id: 'diagnosis-1',
      encounterId: 'encounter-1',
      canCorrect: true,
      display: 'Synthetic correction target',
      code: 'I10',
      clinicalStatus: 'active',
      verificationStatus: 'confirmed',
    };
    await page.route(diagnoses, (route) => route.fulfill({ json: [problem] }));
    const submissions: unknown[] = [];
    await page.route(`${diagnoses}/diagnosis-1`, (route) => {
      const body = route.request().postDataJSON() as {
        clinicalStatus?: string;
        verificationStatus?: string;
      };
      submissions.push(body);
      if (body.clinicalStatus) problem.clinicalStatus = body.clinicalStatus;
      if (body.verificationStatus) problem.verificationStatus = body.verificationStatus;
      return route.fulfill({ json: problem });
    });
    await page.route(`**${api}/patients/${patient.id}/chart`, (route) =>
      route.fulfill({
        json: {
          mrn: patient.mrn,
          timezone: 'UTC',
          allergies: [],
          medications: [],
          timeline: [],
          problems: problem.verificationStatus === 'entered_in_error' ? [] : [problem],
        },
      }),
    );

    await mount(workspace);
    await page.getByRole('button', { name: 'Resolve diagnosis' }).click();
    await expect(page.getByText(/Synthetic correction target.*Resolved/)).toBeVisible();
    await mount(chart);
    await expect(page.getByText(/Synthetic correction target.*Resolved/)).toBeVisible();
    await page.getByRole('button', { name: 'Mark entered in error' }).click();
    const confirm = page.getByRole('button', { name: 'Confirm correction' });
    await expect(confirm).toBeDisabled();
    await page.getByLabel('Correction reason').selectOption('incorrect_diagnosis');
    await confirm.click();
    await expect(page.getByText('No problems recorded.')).toBeVisible();
    await mount(workspace);
    await expect(page.getByText(/Synthetic correction target.*Entered in error/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mark entered in error' })).toHaveCount(0);
    expect(submissions).toEqual([
      { clinicalStatus: 'resolved' },
      { verificationStatus: 'entered_in_error', reasonCode: 'incorrect_diagnosis' },
    ]);
  });

  it('retains prescription draft fields until a write confirms the saved items', async () => {
    await account('doctor');
    await mockVisit('appointment-1');
    const endpoint = `${api}/encounters/encounter-1/prescriptions`;
    const item = {
      medicationCode: null,
      medicationCodeSystem: null,
      route: null,
      frequency: null,
      durationDays: null,
      quantity: null,
      refills: 0,
      instructions: null,
    };
    const saved = {
      id: '00000000-0000-4000-8000-000000000010',
      status: 'draft',
      signedAt: null,
      notes: 'Synthetic draft instruction',
      items: [
        {
          ...item,
          id: '00000000-0000-4000-8000-000000000011',
          medicationDisplay: 'Synthetic medicine one',
          dose: 'Synthetic dose',
        },
        {
          ...item,
          id: '00000000-0000-4000-8000-000000000012',
          medicationDisplay: 'Synthetic medicine two',
          dose: null,
        },
      ],
    };
    const submissions: unknown[] = [];
    let reads = 0;
    await page.route(`**${endpoint}`, (route) => {
      if (route.request().method() === 'GET') {
        reads++;
        return route.fulfill({ json: [] });
      }
      submissions.push(route.request().postDataJSON());
      if (submissions.length === 1) {
        return route.fulfill({
          status: 409,
          contentType: 'application/problem+json',
          json: {
            type: 'about:blank',
            title: 'Conflict',
            status: 409,
            detail: 'The request could not be completed.',
            instance: endpoint,
            code: 'INVALID_TRANSITION',
            requestId: 'synthetic-request',
          },
        });
      }
      return route.fulfill({
        status: 201,
        json: submissions.length === 2 ? { ...saved, items: [] } : saved,
      });
    });

    await mount(`${clinic}/appointments/appointment-1/encounter`);
    await expect(page.getByText('No prescriptions recorded.')).toBeVisible();
    await page.getByRole('button', { name: 'New prescription' }).click();
    const form = page.getByRole('form', { name: 'Prescription draft' });
    const first = form.getByRole('group', { name: 'Medication 1' });
    await first.getByLabel('Medication', { exact: true }).fill(saved.items[0].medicationDisplay);
    await first.getByLabel('Dose', { exact: true }).fill(saved.items[0].dose!);
    await form.getByRole('button', { name: 'Add medication' }).click();
    const second = form.getByRole('group', { name: 'Medication 2' });
    await second.getByLabel('Medication', { exact: true }).fill(saved.items[1].medicationDisplay);
    await form.getByLabel('Prescription notes').fill(saved.notes);
    const submit = form.getByRole('button', { name: 'Save prescription draft' });
    await submit.click();
    await expect(form.getByRole('alert')).toHaveText(
      'This record cannot move to the selected status.',
    );
    await submit.click();
    await expect(form.getByRole('alert')).toHaveText(
      'The server did not confirm the prescription save.',
    );
    await expect(first.getByLabel('Medication', { exact: true })).toHaveValue(
      saved.items[0].medicationDisplay,
    );
    await expect(first.getByLabel('Dose', { exact: true })).toHaveValue(saved.items[0].dose!);
    await expect(second.getByLabel('Medication', { exact: true })).toHaveValue(
      saved.items[1].medicationDisplay,
    );
    await expect(form.getByLabel('Prescription notes')).toHaveValue(saved.notes);
    await submit.click();
    await expect(form).toHaveCount(0);
    const draft = page.getByRole('region', { name: 'Prescription draft' });
    await expect(draft.getByText(saved.items[0].medicationDisplay)).toBeVisible();
    await expect(draft.getByText(saved.items[1].medicationDisplay)).toBeVisible();
    expect(submissions).toHaveLength(3);
    expect(submissions[1]).toEqual(submissions[0]);
    expect(submissions[2]).toEqual(submissions[0]);
    expect(reads).toBe(1);
  }, 15_000);

  it('loads the owner access panel without issuing a clinical chart request', async () => {
    let chartReads = 0;
    const actions: (string | null)[] = [];
    await page.route(`**${api}/patients/${patient.id}/chart`, (route) => {
      chartReads++;
      return route.fulfill({ status: 403, json: { code: 'FORBIDDEN' } });
    });
    await page.route(`**${api}/audit-logs?*`, (route) => {
      const query = new URL(route.request().url()).searchParams;
      expect(query.get('patientId')).toBe(patient.id);
      actions.push(query.get('action'));
      return route.fulfill({
        json: {
          items: [
            {
              id: '1',
              actorName:
                query.get('action') === 'clinical.read.denied'
                  ? 'Synthetic Denied Actor'
                  : 'Synthetic Doctor',
              resourceType: 'chart',
              occurredAt: '2026-12-12T14:00:00Z',
            },
          ],
          nextCursor: null,
        },
      });
    });
    await mount(`${clinic}/patients/${patient.id}/chart`);
    const panel = page.getByLabel('Who accessed this record');
    await expect(panel.getByText('Synthetic Doctor')).toBeVisible();
    await expect(panel.getByText('Patient chart')).toBeVisible();
    await expect(panel.getByText('Clinic time zone · Asia/Kolkata')).toBeVisible();
    await panel.getByLabel('Clinical access filter').selectOption('clinical.read.denied');
    await expect(panel.getByText('Synthetic Denied Actor')).toBeVisible();
    expect(actions).toEqual(['clinical.read', 'clinical.read.denied']);
    await expect(page).toHaveTitle('Clinik OS');
    await expect(page.getByLabel('Allergy banner')).toHaveCount(0);
    expect(chartReads).toBe(0);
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

  it('links one clinic home to registration and login and copies that same URL from its QR card', async () => {
    await page.route('**/api/v1/portal/orgs/test-clinic', (route) =>
      route.fulfill({
        json: {
          name: 'Test Clinic',
          branches: [{ id: 'one', name: 'East clinic', timezone: 'Asia/Kolkata', doctors: [] }],
        },
      }),
    );
    await mount('/portal/test-clinic');
    await expect(page.getByText('East clinic')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Register' })).toHaveAttribute(
      'href',
      '/portal/test-clinic/register',
    );
    await expect(page.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: (text: string) => {
            document.body.dataset.copied = text;
          },
        },
      }),
    );
    await mount('/registration-card');
    await expect(page.locator('svg[role=img]')).toBeVisible();
    await page.getByRole('button', { name: 'Copy' }).click();
    await expect(page.locator('body')).toHaveAttribute(
      'data-copied',
      origin + '/portal/test-clinic',
    );
  });
  it('shows a phone example before submission and sends compact international numbers from the portal', async () => {
    const requests: unknown[] = [];
    await account('org_owner', 401);
    await page.route('**/api/v1/portal/orgs/test-clinic', (route) =>
      route.fulfill({ json: { name: 'Test Clinic', branches: [] } }),
    );
    await page.route('**/api/v1/portal/orgs/test-clinic/register', async (route) => {
      requests.push(route.request().postDataJSON());
      await route.fulfill({ status: 202, json: { accepted: true } });
    });
    await mount('/portal/test-clinic/register');
    await page.getByLabel('First name').fill(patient.firstName);
    await page.getByLabel('Last name').fill(patient.lastName);
    await page.getByLabel('Date of birth').fill(patient.dateOfBirth);
    await page.getByLabel('Email').fill('synthetic@example.test');
    await page.getByLabel(/Password/).fill('Synthetic-Phone-123!');
    const phone = page.getByLabel(/Phone with country code/);
    const submit = page.getByRole('button', { name: 'Register' });
    await phone.fill('+91 98X00 00000');
    await submit.click();
    await expect(phone).toHaveAccessibleDescription(/such as \+12025550101/);
    await expect(phone).toHaveAttribute('aria-invalid', 'true');
    expect(requests).toEqual([]);
    await phone.fill('+91 9800000000');
    await submit.click();
    await expect(page.getByText(/Check your email for next steps/)).toBeVisible();
    expect(requests).toEqual([expect.objectContaining({ phone: '+919800000000' })]);
  });

  it('accepts a formatted international number in the staff phone control without truncating or doubling the dial code', async () => {
    const requests: unknown[] = [];
    await page.route(`**${api}/patients`, async (route) => {
      requests.push(route.request().postDataJSON());
      await route.fulfill({ status: 201, json: patient });
    });
    await mount(`${clinic}/patients/new`);
    const form = page.getByRole('form', { name: 'Register patient' });
    await form.getByLabel('First name').fill(patient.firstName);
    await form.getByLabel('Last name').fill(patient.lastName);
    await form.getByLabel('Date of birth').fill(patient.dateOfBirth);
    const phone = form.getByLabel('Phone number');
    await phone.fill('+1 (202) 555-0101');
    await phone.press('Tab');
    await expect(form.getByLabel('Dial code')).toHaveValue('+1');
    await expect(phone).toHaveValue('2025550101');
    await form.getByRole('button', { name: 'Register patient' }).click();
    await expect(page).toHaveURL(origin + `${clinic}/patients/${patient.id}`);
    expect(requests).toEqual([expect.objectContaining({ phone: '+12025550101' })]);
  });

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

  it('previews the future cancellations in branch time before a desk decision', async () => {
    await page.route('**/patients/*?previewCancellation=true', (route) =>
      route.fulfill({
        json: {
          ...patient,
          cancellationVisits: [
            { startsAt: '2031-07-01T23:30:00Z', timezone: 'Asia/Kolkata', visitMode: 'video' },
          ],
        },
      }),
    );
    await mount(`${clinic}/patients/${patient.id}`);
    await page.getByRole('button', { name: 'Deactivate', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Deactivate patient' });
    await expect(dialog).toContainText('Jul 2, 2031, 5:00 AM');
    await expect(dialog).toContainText('Rebook any needed visits on the surviving chart');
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

  // M7 web coverage. Responses follow the generated API schema and problem-details filter.
  const stamp = '2031-06-01T09:00:00.000Z';
  const patientDto = {
    ...patient,
    status: 'active',
    verificationStatus: 'pending',
    organizationId: '00000000-0000-4000-8000-0000000000aa',
    verifiedAt: null,
    verifiedBy: null,
    sourceSystem: 'portal',
    deceasedAt: null,
    createdAt: stamp,
    updatedAt: stamp,
  } satisfies Schema['PatientDto'];
  const problem = (status: number, title: string, code: string, instance: string) => ({
    type: 'about:blank',
    title,
    status,
    detail: 'The request could not be completed.',
    instance,
    code,
    requestId: 'request-1',
  });
  const futureVisits = [
    { startsAt: '2031-07-01T23:30:00.000Z', timezone: 'Asia/Kolkata', visitMode: 'video' },
    { startsAt: '2031-07-03T04:30:00.000Z', timezone: 'Asia/Kolkata', visitMode: 'in_person' },
  ] satisfies Schema['CancellationVisitDto'][];
  const qrPaths = (value: string) =>
    [
      ...renderToStaticMarkup(<QRCodeSVG value={value} size={144} marginSize={4} />).matchAll(
        / d="([^"]+)"/g,
      ),
    ].map((match) => match[1]);

  it('M7 shows the registration card, its QR and its link to owners and administrators only', async () => {
    const organization = {
      id: 'test-org',
      name: 'Test Clinic',
      status: 'active',
      slug: 'test-clinic',
      defaultTimezone: 'Asia/Kolkata',
      currency: 'INR',
      createdAt: stamp,
      updatedAt: stamp,
    } satisfies Schema['OrganizationDto'];
    await page.route(`**${api}`, (route) => route.fulfill({ json: organization }));
    await page.route(`**${api}/members`, (route) => route.fulfill({ json: [] }));
    const url = `${origin}/portal/test-clinic`;
    const expected = qrPaths(url);
    expect(expected.length).toBeGreaterThan(0);
    expect(qrPaths(`${origin}/portal/other-clinic`)).not.toEqual(expected);
    for (const role of ['org_owner', 'org_admin', 'branch_manager', 'doctor', 'receptionist']) {
      const orgWide = role === 'org_owner' || role === 'org_admin';
      await page.route('**/api/v1/auth/me', (route) =>
        route.fulfill({
          json: {
            user: { id: 'user-1', fullName: 'Synthetic Staff', isPlatformAdmin: false },
            memberships: [
              {
                organizationId: 'test-org',
                organizationSlug: 'test-clinic',
                organizationName: 'Test Clinic',
                roles: [{ role, branchId: orgWide ? null : 'branch-1' }],
              },
            ],
            patientProfiles: [],
          },
        }),
      );
      await mount(`${clinic}/settings`);
      const card = page.getByText('Patient registration link', { exact: true });
      if (!orgWide) {
        await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
        await expect(card).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Copy' })).toHaveCount(0);
        continue;
      }
      await expect(card).toBeVisible();
      await expect(page.getByRole('link', { name: url, exact: true })).toHaveAttribute('href', url);
      await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
      const qr = page.getByRole('img', { name: 'Scan to register at this clinic' });
      await expect(qr).toBeVisible();
      expect(
        await qr
          .locator('path')
          .evaluateAll((paths) => paths.map((path) => path.getAttribute('d'))),
        role,
      ).toEqual(expected);
    }
  }, 20_000);

  it('M7 tells patients on the sign-in page to use their clinic registration link', async () => {
    await mount('/login');
    await expect(page.getByRole('link', { name: 'Forgot your password?' })).toBeVisible();
    await expect(
      page.getByText("New patient? Use your clinic's registration link.", { exact: true }),
    ).toBeVisible();
  });

  it('M7 lists the future visits in branch time and confirms before marking a duplicate', async () => {
    const marks: unknown[] = [];
    const match = {
      id: existingPatient.id,
      mrn: existingPatient.mrn,
      firstName: existingPatient.firstName,
      lastName: existingPatient.lastName,
      dateOfBirth: existingPatient.dateOfBirth,
      status: 'active',
      reasons: ['name'],
    } satisfies Schema['DuplicateMatchDto'];
    await page.route(`**${api}/patients/search`, (route) =>
      route.fulfill({
        json: { items: [patientDto], nextCursor: null } satisfies Schema['PatientPageDto'],
      }),
    );
    await page.route(`**${api}/patients/${patient.id}/possible-duplicates*`, (route) =>
      route.fulfill({
        json: {
          items: [match],
          nextCursor: null,
          truncated: false,
        } satisfies Schema['DuplicatePageDto'],
      }),
    );
    await page.route('**/patients/*?previewCancellation=true', (route) =>
      route.fulfill({
        json: { ...patientDto, cancellationVisits: futureVisits } satisfies Schema['PatientDto'],
      }),
    );
    await page.route('**/mark-duplicate', async (route) => {
      marks.push(route.request().postDataJSON());
      await route.fulfill({ json: { ...patientDto, status: 'inactive' } });
    });
    await mount(`${clinic}/patients/verification-queue`);
    await page.getByRole('combobox', { name: 'Existing patient' }).selectOption(existingPatient.id);
    const submit = page.getByRole('button', { name: 'Mark duplicate', exact: true });
    await expect(submit).toBeEnabled();
    await submit.click();
    const dialog = page.getByRole('dialog', { name: 'Mark duplicate' });
    const visits = dialog.getByRole('listitem');
    await expect(visits).toHaveCount(2);
    await expect(visits.nth(0)).toContainText('Jul 2, 2031, 5:00 AM · Asia/Kolkata · Video');
    await expect(visits.nth(1)).toContainText('Jul 3, 2031, 10:00 AM · Asia/Kolkata · In person');
    await expect(dialog).toContainText('Rebook any needed visits on the surviving chart');
    expect(marks).toEqual([]);
    await dialog.getByRole('button', { name: 'Confirm cancellation and mark duplicate' }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => marks).toEqual([{ existingPatientId: existingPatient.id }]);
  }, 10_000);

  it('M7 lists every future visit in the deactivate dialog before the request', async () => {
    const deactivations: unknown[] = [];
    await page.route('**/patients/*?previewCancellation=true', (route) =>
      route.fulfill({
        json: { ...patientDto, cancellationVisits: futureVisits } satisfies Schema['PatientDto'],
      }),
    );
    await page.route('**/deactivate', async (route) => {
      deactivations.push(route.request().postDataJSON());
      await route.fulfill({ json: { ...patientDto, status: 'inactive' } });
    });
    await mount(`${clinic}/patients/${patient.id}`);
    await page.getByRole('button', { name: 'Deactivate', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Deactivate patient' });
    const visits = dialog.getByRole('listitem');
    await expect(visits).toHaveCount(2);
    await expect(visits.nth(0)).toContainText('Jul 2, 2031, 5:00 AM · Asia/Kolkata · Video');
    await expect(visits.nth(1)).toContainText('Jul 3, 2031, 10:00 AM · Asia/Kolkata · In person');
    expect(deactivations).toEqual([]);
    await dialog.getByRole('combobox', { name: 'Reason' }).selectOption('patient_request');
    await dialog.getByRole('button', { name: 'Deactivate', exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(deactivations).toEqual([{ reasonCode: 'patient_request' }]);
  });

  it.each([
    [
      409,
      'CONFLICT',
      'PATIENT_HAS_OPEN_ITEMS',
      'Finish open visits and settle or void outstanding invoices before deactivating this record.',
    ],
    [
      403,
      'FORBIDDEN',
      'SELF_ACTION_FORBIDDEN',
      'Ask another authorized staff member to perform this action on your record.',
    ],
    [403, 'FORBIDDEN', 'CSRF_REJECTED', 'Reload the page before trying again.'],
  ])(
    'M7 keeps the deactivate dialog open and shows the message for %i %s %s',
    async (status, title, code, message) => {
      const instance = `/api/v1/orgs/test-org/patients/${patient.id}/deactivate`;
      await page.route('**/deactivate', (route) =>
        route.fulfill({ status, json: problem(status, title, code, instance) }),
      );
      await mount(`${clinic}/patients/${patient.id}`);
      await page.getByRole('button', { name: 'Deactivate', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Deactivate patient' });
      await expect(dialog).toContainText('No future visits to cancel.');
      await dialog.getByRole('combobox', { name: 'Reason' }).selectOption('patient_request');
      await dialog.getByRole('button', { name: 'Deactivate', exact: true }).click();
      await expect(dialog.getByRole('alert')).toHaveText(message);
      await expect(dialog).toBeVisible();
    },
  );

  it('M7 shows the inactive record message when Today check-in is refused', async () => {
    const detail = await mockSchedule('receptionist');
    await page.route(`**${api}/appointments?*`, (route) => route.fulfill({ json: [detail] }));
    await page.route(`**${api}/appointments/${detail.id}/check-in`, (route) =>
      route.fulfill({
        status: 422,
        json: problem(
          422,
          'UNPROCESSABLE_ENTITY',
          'PATIENT_INACTIVE',
          `/api/v1/orgs/test-org/appointments/${detail.id}/check-in`,
        ),
      }),
    );
    await mount(`${clinic}/today`);
    await page.getByRole('button', { name: 'Check in' }).click();
    await expect(page.getByRole('alert')).toHaveText('This patient record is inactive.');
    await expect(page.getByText('Contact the clinic')).toHaveCount(0);
  });

  const forbiddenReads = [
    ['patient search', `${clinic}/patients`, `**${api}/patients/search`],
    ['verification queue', `${clinic}/patients/verification-queue`, `**${api}/patients/search`],
    ['registration', `${clinic}/patients/new`, `**${api}`],
    ['patient profile', `${clinic}/patients/${patient.id}`, `**${api}/patients/${patient.id}`],
    ['doctor list', `${clinic}/doctors`, new RegExp(`${api}/doctors(?:\\?.*)?$`)],
    ['doctor profile', `${clinic}/doctors/doctor-1`, `**${api}/doctors/doctor-1`],
  ] as const;
  it.each(
    forbiddenReads.flatMap(([name, path, read]) => [
      [name, 'a FORBIDDEN problem', path, read, true],
      [name, 'no body', path, read, false],
    ]),
  )('M7 shows Page not found on the %s for a 403 with %s', async (_, __, path, read, withBody) => {
    await page.route(read, (route) =>
      withBody
        ? route.fulfill({
            status: 403,
            json: problem(403, 'FORBIDDEN', 'FORBIDDEN', '/api/v1/orgs/:orgId/patients'),
          })
        : route.fulfill({ status: 403, body: '' }),
    );
    await mount(path);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expect(page.getByText("You don't have permission for this action.")).toHaveCount(0);
  });

  it('M7 shows the self-action message when prescription signing is refused', async () => {
    await account('doctor');
    await mockVisit('appointment-1');
    const draft = {
      id: '00000000-0000-4000-8000-000000000010',
      status: 'draft',
      signedAt: null,
      notes: null,
      items: [
        {
          id: '00000000-0000-4000-8000-000000000011',
          medicationDisplay: 'Synthetic medicine one',
          medicationCodeSystem: null,
          medicationCode: null,
          dose: null,
          route: null,
          frequency: null,
          durationDays: null,
          quantity: null,
          refills: 0,
          instructions: null,
        },
      ],
    } satisfies Schema['PrescriptionDto'];
    const signs: string[] = [];
    const encounter = `${api}/encounters/encounter-1`;
    await page.route(`**${encounter}/prescriptions`, (route) => route.fulfill({ json: [draft] }));
    await page.route(`**${encounter}/prescriptions/${draft.id}/sign`, (route) => {
      signs.push(route.request().method());
      return route.fulfill({
        status: 403,
        json: problem(403, 'FORBIDDEN', 'SELF_ACTION_FORBIDDEN', '/api/v1/orgs/:orgId/encounters'),
      });
    });
    await mount(`${clinic}/appointments/appointment-1/encounter`);
    await page.getByRole('button', { name: 'Sign prescription' }).click();
    await expect(
      page.getByRole('alert').filter({
        hasText: 'Ask another authorized staff member to perform this action on your record.',
      }),
    ).toBeVisible();
    await expect(page.getByText("You don't have permission for this action.")).toHaveCount(0);
    expect(signs).toEqual(['POST']);
  }, 10_000);
});

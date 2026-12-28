import { createHash } from 'node:crypto';
import { expect, type Browser, type Page } from '@playwright/test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, it } from 'vitest';
import type { components } from '@/lib/api-client/schema';
import { launchChromiumFixture, skipChromiumFixture } from './chromium-fixture';

type S = components['schemas'];
const id = (value: number) => `12345678-1234-4123-8123-${String(value).padStart(12, '0')}`;
const ids = {
  org: id(1),
  branch: id(2),
  otherBranch: id(3),
  user: id(4),
  colleague: id(5),
  doctor: id(6),
  patient: id(7),
  encounter: id(8),
  otherEncounter: id(9),
  appointment: id(10),
  otherAppointment: id(11),
  order: id(12),
  test: id(13),
  observation: id(14),
  file: id(15),
};
// Chromium treats the intercepted loopback origin as secure, including for Web Crypto uploads.
const origin = 'http://127.0.0.1:43190';
const clinic = '/o/test-clinic';
const api = `/api/v1/orgs/${ids.org}`;
const encounter = `/encounters/${ids.encounter}`;
const chartPath = `/patients/${ids.patient}/chart`;
const visitApi = `${origin}${api}${encounter}`;
const resultApi = `${visitApi}/lab-orders/${ids.order}/tests/${ids.test}/results`;
const stamp = '2026-12-13T12:30:00.000Z';
const timezone = 'Asia/Kolkata';
const pdf = Buffer.from('%PDF-1.4\nfixture');

const note: S['SoapNoteDto'] = {
  id: id(20),
  version: 1,
  status: 'signed',
  signedAt: stamp,
  updatedAt: stamp,
  etag: '"1-1"',
  subjective: null,
  objective: null,
  assessment: null,
  plan: null,
  amendmentReason: null,
};
const workspace: S['WorkspaceDto'] = {
  id: ids.encounter,
  appointmentId: ids.appointment,
  patientId: ids.patient,
  doctorId: ids.doctor,
  branchId: ids.branch,
  encounterType: 'in_person',
  status: 'open',
  startedAt: stamp,
  endedAt: null,
  closedAt: null,
  timezone,
  patientName: 'Synthetic Fixture',
  mrn: 'MRN-000001',
  canAuthor: true,
  draft: null,
  currentNote: note,
};
const patient: S['PatientDto'] = {
  id: ids.patient,
  organizationId: ids.org,
  mrn: workspace.mrn,
  firstName: 'Synthetic',
  lastName: 'Fixture',
  dateOfBirth: '1992-02-14',
  status: 'active',
  verificationStatus: 'verified',
  verifiedAt: stamp,
  verifiedBy: ids.user,
  sourceSystem: 'manual',
  deceasedAt: null,
  createdAt: stamp,
  updatedAt: stamp,
};
const order: S['LabOrderDto'] = {
  id: ids.order,
  status: 'ordered',
  priority: 'routine',
  clinicalNotes: null,
  orderedAt: stamp,
  tests: [
    {
      id: ids.test,
      status: 'pending',
      labOrderId: ids.order,
      loincCode: '2345-7',
      testName: 'Glucose',
      results: [],
    },
  ],
};
const observation: S['ObservationDto'] = {
  id: ids.observation,
  encounterId: ids.encounter,
  testId: ids.test,
  code: '2345-7',
  display: 'Glucose',
  valueNumeric: '6.8',
  valueText: null,
  unit: 'mmol/L',
  referenceLow: null,
  referenceHigh: null,
  interpretation: null,
  status: 'final',
  errorReason: null,
  effectiveAt: stamp,
  releasedAt: null,
  fileId: null,
};
const emptyChart: S['ChartDto'] = {
  patientName: workspace.patientName,
  mrn: workspace.mrn,
  timezone,
  allergies: [],
  problems: [],
  medications: [],
  timeline: [],
  timelineNextCursor: null,
  labs: [],
  labsNextCursor: null,
  vitals: [],
};

describe.skipIf(skipChromiumFixture)('M3b clinical screens in Chromium', () => {
  let browser: Browser;
  let bundle: string;
  let page: Page;
  let userId: string;
  let role: 'doctor' | 'org_owner' | 'receptionist';

  beforeAll(async () => {
    ({ browser, bundle } = await launchChromiumFixture());
  }, 30_000);
  afterAll(async () => {
    await browser?.close();
  });
  afterEach(async () => {
    await page?.close();
  });

  beforeEach(async () => {
    userId = ids.user;
    role = 'doctor';
    page = await browser.newPage();
    await page.route(`${origin}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (route.request().isNavigationRequest()) {
        return route.fulfill({
          contentType: 'text/html',
          body: '<title>Clinik OS</title><div id="root"></div>',
        });
      }
      if (path === '/api/v1/auth/me') {
        const response: S['MeResponseDto'] = {
          user: {
            id: userId,
            email: 'actor@example.test',
            fullName: 'Fixture Staff',
            isPlatformAdmin: false,
            emailVerifiedAt: stamp,
          },
          memberships: [
            {
              organizationId: ids.org,
              organizationName: 'Fixture Clinic',
              organizationSlug: 'test-clinic',
              status: 'active',
              organizationStatus: 'active',
              roles: [{ role, branchId: role === 'org_owner' ? null : ids.branch }],
            },
          ],
          patientProfiles: [],
        };
        return route.fulfill({ json: response });
      }
      if (path === api) {
        const response: S['OrganizationDto'] = {
          id: ids.org,
          name: 'Fixture Clinic',
          slug: 'test-clinic',
          status: 'active',
          defaultTimezone: timezone,
          currency: 'INR',
          createdAt: stamp,
          updatedAt: stamp,
        };
        return route.fulfill({ json: response });
      }
      if (path === `${api}/patients/${ids.patient}`) return route.fulfill({ json: patient });
      if (path === `${api}/branches`) return route.fulfill({ json: [] as S['BranchDto'][] });
      return route.fulfill({ status: 404, json: { code: 'NOT_FOUND' } });
    });
  });

  async function mount(path: string) {
    await page.goto(`${origin}${clinic}${path}`);
    await page.addScriptTag({ content: bundle });
  }

  async function setupVisit(status: S['WorkspaceDto']['status'], hasOrder = false) {
    let visit: S['WorkspaceDto'] = {
      ...workspace,
      status,
      closedAt: status === 'closed' ? stamp : null,
    };
    const orders: S['LabOrderDto'][] = hasOrder ? [structuredClone(order)] : [];
    const resultRequests: {
      visitStatus: S['WorkspaceDto']['status'];
      body: S['LabResultInputDto'];
    }[] = [];
    const orderRequests: S['LabOrderInputDto'][] = [];
    await page.route(visitApi, (route) => route.fulfill({ json: visit }));
    await page.route(`${visitApi}/close`, (route) => {
      visit = { ...visit, status: 'closed', endedAt: stamp, closedAt: stamp };
      const response: S['BookingResultDto'] = {
        id: ids.appointment,
        status: 'completed',
        version: 2,
      };
      return route.fulfill({ json: response });
    });
    await page.route(`${visitApi}/diagnoses`, (route) =>
      route.fulfill({ json: [] as S['DiagnosisDto'][] }),
    );
    await page.route(`${visitApi}/prescriptions`, (route) =>
      route.fulfill({ json: [] as S['PrescriptionDto'][] }),
    );
    await page.route(`${visitApi}/patient-summary`, (route) => {
      const summary: S['SummaryDto'] = { text: null, releasedAt: null, canEdit: true };
      return route.fulfill({ json: summary });
    });
    await page.route(`${visitApi}/lab-orders`, (route) => {
      if (route.request().method() === 'POST') {
        orderRequests.push(route.request().postDataJSON() as S['LabOrderInputDto']);
        orders.push(structuredClone(order));
        const response: S['LabOrderIdDto'] = { id: ids.order };
        return route.fulfill({ status: 201, json: response });
      }
      return route.fulfill({ json: orders });
    });
    await page.route(resultApi, (route) => {
      const body = route.request().postDataJSON() as S['LabResultInputDto'];
      resultRequests.push({ body, visitStatus: visit.status });
      const result: S['ObservationDto'] = { ...observation, fileId: body.fileId ?? null };
      orders[0].status = 'resulted';
      orders[0].tests[0].status = 'resulted';
      orders[0].tests[0].results = [result];
      return route.fulfill({ status: 201, json: result });
    });
    await page.route(`${resultApi}/${ids.observation}/release`, (route) => {
      const result = orders[0].tests[0].results[0];
      result.releasedAt = stamp;
      return route.fulfill({ json: result });
    });
    return { orderRequests, resultRequests };
  }

  async function setupUpload(
    status: S['FileStatusDto']['status'],
    waitForConfirmation?: Promise<void>,
  ) {
    const uploads: S['UploadInputDto'][] = [];
    const puts: { method: string; body: Buffer | null }[] = [];
    const upload: S['UploadDto'] = {
      id: ids.file,
      url: `/storage/lab-fixture/${ids.org}/${ids.file}?X-Amz-Signature=test`,
    };
    await page.route(`${visitApi}/files`, (route) => {
      uploads.push(route.request().postDataJSON() as S['UploadInputDto']);
      return route.fulfill({ status: 201, json: upload });
    });
    await page.route(`${origin}${upload.url}`, (route) => {
      puts.push({ method: route.request().method(), body: route.request().postDataBuffer() });
      return route.fulfill({ status: 200, body: '' });
    });
    await page.route(`${origin}${api}/files/${ids.file}/confirm`, async (route) => {
      await waitForConfirmation;
      const file: S['FileStatusDto'] = { id: ids.file, status };
      return route.fulfill({ json: file });
    });
    return { uploads, puts };
  }

  async function enterResult() {
    await page.getByRole('button', { name: 'Enter result' }).click();
    await page.getByLabel('Numeric result').fill('6.8');
    await page.getByLabel('Unit', { exact: true }).fill('mmol/L');
  }

  it('orders a test, enters the result after closing the visit, and releases it', async () => {
    const { orderRequests, resultRequests } = await setupVisit('open');
    await mount(encounter);
    await page.getByRole('checkbox', { name: 'Glucose', exact: true }).check();
    await page.getByRole('button', { name: 'Order tests' }).click();
    await expect(page.getByText('Glucose · Pending')).toBeVisible();
    expect(orderRequests).toEqual([
      { priority: 'routine', tests: [{ loincCode: '2345-7', testName: 'Glucose' }] },
    ]);
    await page.getByRole('button', { name: 'Complete visit' }).click();
    await expect(page.getByText('Visit completed')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Order tests' })).toHaveCount(0);
    await enterResult();
    await page.getByRole('button', { name: 'Save result' }).click();
    await expect(page.getByText(/^Unreleased/)).toBeVisible();
    expect(resultRequests).toEqual([
      { visitStatus: 'closed', body: { valueNumeric: '6.8', unit: 'mmol/L' } },
    ]);
    await page.getByRole('button', { name: 'Release result' }).click();
    await expect(page.getByText(/^Released/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Release result' })).toHaveCount(0);
  });

  it('shows upload progress and saves the available file ID with the result', async () => {
    const { resultRequests } = await setupVisit('closed', true);
    let confirm: () => void = () => {};
    const confirmation = new Promise<void>((resolve) => {
      confirm = resolve;
    });
    const { uploads, puts } = await setupUpload('available', confirmation);
    await mount(encounter);
    await enterResult();
    await page
      .getByLabel('Lab report (PDF, PNG or JPEG)')
      .setInputFiles({ name: 'fixture.pdf', mimeType: 'application/pdf', buffer: pdf });
    await page.getByRole('button', { name: 'Save result' }).click();
    try {
      await expect(page.getByRole('progressbar', { name: 'Lab report upload' })).toHaveAttribute(
        'value',
        '100',
      );
      await expect(page.getByText('Verifying file')).toBeVisible();
      expect(resultRequests).toHaveLength(0);
    } finally {
      confirm();
    }
    await expect(page.getByRole('button', { name: 'Download lab report' })).toBeVisible();
    expect(uploads).toEqual([
      {
        originalName: 'fixture.pdf',
        sizeBytes: pdf.length,
        contentType: 'application/pdf',
        sha256: createHash('sha256').update(pdf).digest('hex'),
      },
    ]);
    expect(puts).toEqual([{ method: 'PUT', body: pdf }]);
    expect(resultRequests[0].body.fileId).toBe(ids.file);
  });

  it('shows a rejected upload, keeps the result and file fields, and sends no result write', async () => {
    const { resultRequests } = await setupVisit('closed', true);
    await setupUpload('rejected');
    await mount(encounter);
    await enterResult();
    const report = page.getByLabel('Lab report (PDF, PNG or JPEG)');
    await report.setInputFiles({
      name: 'fixture.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('invalid'),
    });
    await page.getByRole('button', { name: 'Save result' }).click();
    await expect(page.getByRole('alert')).toContainText('Upload rejected.');
    await expect(page.getByLabel('Numeric result')).toHaveValue('6.8');
    await expect(page.getByLabel('Unit', { exact: true })).toHaveValue('mmol/L');
    expect(await report.evaluate((input: HTMLInputElement) => input.files?.length)).toBe(1);
    expect(resultRequests).toHaveLength(0);
  });

  it.each(['API', 'proxy'])(
    'keeps the result and attachment when the %s reports a storage outage',
    async (source) => {
      const { resultRequests } = await setupVisit('closed', true);
      if (source === 'API') {
        await page.route(`${visitApi}/files`, (route) =>
          route.fulfill({
            status: 503,
            contentType: 'application/problem+json',
            json: { code: 'STORAGE_UNAVAILABLE' },
          }),
        );
      } else {
        await setupUpload('available');
        await page.route('**/storage/**', (route) => route.fulfill({ status: 503 }));
      }
      await mount(encounter);
      await enterResult();
      const report = page.getByLabel('Lab report (PDF, PNG or JPEG)');
      await report.setInputFiles({ name: 'fixture.pdf', mimeType: 'application/pdf', buffer: pdf });
      await page.getByRole('button', { name: 'Save result' }).click();
      await expect(page.getByRole('alert')).toHaveText(
        'File storage is unavailable. Try again later.',
      );
      await expect(page.getByLabel('Numeric result')).toHaveValue('6.8');
      await expect(page.getByLabel('Unit', { exact: true })).toHaveValue('mmol/L');
      expect(await report.evaluate((input: HTMLInputElement) => input.files?.[0]?.name)).toBe(
        'fixture.pdf',
      );
      expect(resultRequests).toHaveLength(0);
      await expect(page.getByRole('button', { name: 'Save result' })).toBeEnabled();
    },
  );

  it('validates numeric inputs and ranges inline before writing the result', async () => {
    const { resultRequests } = await setupVisit('closed', true);
    await mount(encounter);
    await enterResult();
    const numeric = page.getByRole('spinbutton', { name: 'Numeric result' });
    const low = page.getByRole('spinbutton', { name: 'Reference low' });
    const high = page.getByRole('spinbutton', { name: 'Reference high' });
    const save = page.getByRole('button', { name: 'Save result' });
    await numeric.fill('1e3');
    await low.fill('0.00000000001');
    await high.fill('12345678901234567');
    await save.click();
    for (const field of [numeric, low, high]) {
      await expect(field).toHaveAccessibleDescription(/Enter a decimal/);
      await expect(field).toHaveAttribute('aria-invalid', 'true');
    }
    expect(resultRequests).toHaveLength(0);

    await numeric.fill('6.8');
    await low.fill('7');
    await high.fill('6');
    await save.click();
    await expect(high).toHaveAccessibleDescription(
      'Reference high must be at least reference low.',
    );
    expect(resultRequests).toHaveLength(0);

    await high.fill('8');
    await save.click();
    await expect(page.getByText(/^Unreleased/)).toBeVisible();
    expect(resultRequests[0].body).toMatchObject({
      valueNumeric: '6.8',
      referenceLow: '7',
      referenceHigh: '8',
    });
  });

  it('keeps a completed visit visible when its workspace refetch is cancelled', async () => {
    await setupVisit('open');
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => pageErrors.push(error));
    await mount(encounter);
    const complete = page.getByRole('button', { name: 'Complete visit' });
    await expect(complete).toBeEnabled();
    let releaseRefetch: () => void = () => {};
    const blocked = new Promise<void>((resolve) => {
      releaseRefetch = resolve;
    });
    await page.route(visitApi, async () => blocked);
    try {
      const refetch = page.waitForRequest(visitApi);
      await complete.click();
      await refetch;
      const canceled = page.waitForEvent('requestfailed', (request) => request.url() === visitApi);
      await page.evaluate(() => document.dispatchEvent(new Event('fixture:cancel-queries')));
      await canceled;
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      await expect(page.getByText('Visit completed')).toBeVisible();
      await expect(page.getByText('Something went wrong. Please try again.')).toHaveCount(0);
      expect(pageErrors).toEqual([]);
    } finally {
      releaseRefetch();
    }
  });

  it('validates prescription numbers inline and maps server errors to the submitted item', async () => {
    await setupVisit('open');
    let saves = 0;
    await page.route(`${visitApi}/prescriptions`, (route) => {
      if (route.request().method() === 'GET') return route.fallback();
      saves++;
      return route.fulfill({
        status: 400,
        json: {
          code: 'INVALID_REQUEST',
          fieldErrors: { 'items.1.quantity': 'INVALID_PRESCRIPTION_QUANTITY' },
        },
      });
    });
    await mount(encounter);
    await page.getByRole('button', { name: 'New prescription' }).click();
    const first = page.getByRole('group', { name: 'Medication 1', exact: true });
    await first
      .getByRole('textbox', { name: 'Medication', exact: true })
      .fill('Synthetic medication');
    const duration = first.getByRole('spinbutton', { name: 'Duration in days' });
    const quantity = first.getByRole('spinbutton', { name: 'Quantity' });
    const refills = first.getByRole('spinbutton', { name: 'Refills' });
    await duration.fill('0');
    await quantity.fill('0');
    await refills.fill('13');
    await expect(duration).toHaveAccessibleDescription('Enter a whole number from 1 to 32,767.');
    await expect(quantity).toHaveAccessibleDescription(/Enter a quantity from 0.01/);
    await expect(refills).toHaveAccessibleDescription('Enter a whole number from 0 to 12.');
    const save = page.getByRole('button', { name: 'Save prescription draft' });
    await save.click();
    expect(saves).toBe(0);
    await duration.fill('1');
    await quantity.fill('0.01');
    await refills.fill('12');
    await page.getByRole('button', { name: 'Add medication' }).click();
    const second = page.getByRole('group', { name: 'Medication 2', exact: true });
    await second
      .getByRole('textbox', { name: 'Medication', exact: true })
      .fill('Synthetic second medication');
    const secondQuantity = second.getByRole('spinbutton', { name: 'Quantity' });
    await secondQuantity.fill('1.25');
    await save.click();
    await expect(secondQuantity).toHaveAccessibleDescription(/Enter a quantity from 0.01/);
    await expect(secondQuantity).toHaveValue('1.25');
    await expect(quantity).not.toHaveAttribute('aria-invalid');
    expect(saves).toBe(1);
  });

  it('maps server validation codes to the corresponding field and keeps the form open', async () => {
    await setupVisit('closed', true);
    await page.route(resultApi, (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/problem+json',
        json: {
          code: 'INVALID_REQUEST',
          fieldErrors: { referenceHigh: 'INVALID_REFERENCE_RANGE' },
        },
      }),
    );
    await mount(encounter);
    await enterResult();
    const field = page.getByRole('spinbutton', { name: 'Reference high' });
    await field.fill('8');
    await page.getByRole('button', { name: 'Save result' }).click();
    await expect(field).toHaveAccessibleDescription(
      'Reference high must be at least reference low.',
    );
    await expect(field).toHaveValue('8');
    await expect(page.getByText('Check the fields and try again.')).toHaveCount(0);
  });

  it('saves a summary, confirms release, and renders it read-only on reload', async () => {
    await setupVisit('closed');
    const summary: S['SummaryDto'] = { text: null, releasedAt: null, canEdit: true };
    await page.route(`${visitApi}/patient-summary`, (route) => {
      if (route.request().method() === 'PATCH') {
        const input = route.request().postDataJSON() as S['SummaryInputDto'];
        summary.text = input.text;
      }
      return route.fulfill({ json: summary });
    });
    await page.route(`${visitApi}/patient-summary/release`, (route) => {
      summary.releasedAt = stamp;
      summary.canEdit = false;
      return route.fulfill({ json: summary });
    });
    await mount(encounter);
    const content = 'Synthetic visit summary';
    await page.getByLabel('Summary for the patient').fill(content);
    await expect(page.getByRole('button', { name: 'Release summary' })).toBeDisabled();
    await page.getByRole('button', { name: 'Save summary' }).click();
    await expect(page.getByText('Summary saved')).toBeVisible();
    await page.getByRole('button', { name: 'Release summary' }).click();
    await page
      .getByRole('dialog', { name: 'Release visit summary?' })
      .getByRole('button', { name: 'Confirm release' })
      .click();
    const panel = page.getByRole('region', { name: 'Visit summary' });
    await expect(panel.getByText(content)).toBeVisible();
    await mount(encounter);
    await expect(panel.getByText(content)).toBeVisible();
    await expect(panel.getByLabel('Summary for the patient')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Save summary' })).toHaveCount(0);
  });

  async function chart(values: Partial<S['ChartDto']>) {
    const response: S['ChartDto'] = { ...emptyChart, ...values };
    await page.route(`${origin}${api}${chartPath}`, (route) => route.fulfill({ json: response }));
    await mount(chartPath);
  }

  it('shows released and unreleased chart labs with their values', async () => {
    await chart({
      labs: [
        { ...observation, timezone, releasedAt: stamp },
        {
          ...observation,
          id: id(31),
          display: 'Hemoglobin',
          valueNumeric: '13.4',
          unit: 'g/dL',
          timezone,
        },
      ],
    });
    await expect(page.getByRole('heading', { name: 'Labs' })).toBeVisible();
    const glucose = page.getByRole('listitem').filter({ hasText: 'Glucose' });
    await expect(glucose.getByText('6.8 mmol/L')).toBeVisible();
    await expect(glucose.getByText(/^Released/)).toBeVisible();
    await expect(
      page
        .getByRole('listitem')
        .filter({ hasText: 'Hemoglobin' })
        .getByText(/^Unreleased/),
    ).toBeVisible();
  });

  it('renders paired blood pressure and a branch-local 12-hour time in the chart', async () => {
    const vital: S['ChartObservationDto'] = {
      ...observation,
      timezone,
      unit: 'mmHg',
      testId: null,
    };
    await chart({
      vitals: [
        {
          ...vital,
          id: id(32),
          code: '8480-6',
          display: 'Systolic blood pressure',
          valueNumeric: '123',
        },
        {
          ...vital,
          id: id(33),
          code: '8462-4',
          display: 'Diastolic blood pressure',
          valueNumeric: '79',
        },
      ],
    });
    await expect(page.getByRole('heading', { name: 'Vitals' })).toBeVisible();
    const pressure = page.getByRole('listitem').filter({ hasText: 'Blood pressure' });
    await expect(pressure).toContainText(/123\/\s*79 mmHg/);
    await expect(pressure).toContainText(/6:00\s*PM/);
    await expect(page.getByText('Diastolic blood pressure', { exact: true })).toHaveCount(0);
  });

  it('shows the facility and provider of an imported encounter', async () => {
    const imported: S['ChartEncounterDto'] = {
      id: id(34),
      patientId: ids.patient,
      doctorId: null,
      branchId: null,
      appointmentId: null,
      encounterType: 'imported',
      status: 'closed',
      startedAt: stamp,
      endedAt: stamp,
      closedAt: stamp,
      timezone: null,
      externalProviderName: 'Fixture Provider',
      externalFacilityName: 'Fixture Facility',
    };
    await chart({ timeline: [imported] });
    const row = page.getByRole('listitem').filter({ hasText: 'Imported' });
    await expect(row).toContainText('Fixture Facility');
    await expect(row).toContainText('Fixture Provider');
    await expect(row.getByRole('link')).toHaveAttribute(
      'href',
      `${clinic}/encounters/${imported.id}`,
    );
  });

  it('shows the signed-in doctor’s open visit and changes the list when the doctor changes', async () => {
    const own: S['OpenVisitDto'] = {
      id: ids.encounter,
      mrn: 'MRN-000011',
      startedAt: stamp,
      timezone,
      unsigned: true,
    };
    const other: S['OpenVisitDto'] = {
      ...own,
      id: ids.otherEncounter,
      mrn: 'MRN-000012',
      unsigned: false,
    };
    await page.route(`${origin}${api}/my-open-visits`, (route) => {
      const visits: S['OpenVisitDto'][] = userId === ids.user ? [own] : [other];
      return route.fulfill({ json: visits });
    });
    await mount('/today');
    const panel = page.getByRole('region', { name: 'My open visits' });
    await expect(panel.getByRole('link')).toHaveAttribute('href', `${clinic}${encounter}`);
    await expect(panel.getByText(/Unsigned note/)).toBeVisible();
    await expect(panel.getByRole('link', { name: /MRN-000012/ })).toHaveCount(0);
    userId = ids.colleague;
    await mount('/today');
    await expect(panel.getByRole('link')).toHaveAttribute(
      'href',
      `${clinic}/encounters/${other.id}`,
    );
    await expect(panel.getByRole('link', { name: /MRN-000011/ })).toHaveCount(0);
    await expect(panel.getByText(/Unsigned note/)).toHaveCount(0);
  });

  const audit = (values: Partial<S['AuditLogDto']> = {}): S['AuditLogDto'] => ({
    id: '5',
    occurredAt: stamp,
    actorUserId: ids.user,
    actorType: 'user',
    actorLabel: 'member',
    actorName: 'Fixture Doctor',
    action: 'clinical.read',
    resourceType: 'chart',
    resourceId: null,
    outcome: 'success',
    changedFields: null,
    branchId: null,
    ...values,
  });

  it('groups consecutive access reads within ten minutes with resources, range and denied count', async () => {
    role = 'org_owner';
    const earlier = '2026-12-13T12:26:00.000Z';
    const all: S['AuditLogPageDto'] = {
      nextCursor: null,
      items: [
        audit(),
        audit({
          id: '4',
          occurredAt: earlier,
          action: 'clinical.read.denied',
          outcome: 'denied',
          resourceType: 'file_download',
        }),
        audit({
          id: '3',
          occurredAt: '2026-12-13T12:25:00.000Z',
          actorUserId: ids.colleague,
          actorName: 'Fixture Colleague',
        }),
        audit({ id: '2', occurredAt: '2026-12-13T12:24:00.000Z' }),
        audit({ id: '1', occurredAt: '2026-12-13T12:10:00.000Z' }),
      ],
    };
    await page.route(`${origin}${api}/audit-logs?*`, (route) => {
      const query = new URL(route.request().url()).searchParams;
      const response: S['AuditLogPageDto'] =
        query.get('clinicalReads') === 'all'
          ? all
          : { ...all, items: all.items.filter((entry) => entry.action === 'clinical.read') };
      return route.fulfill({ json: response });
    });
    await mount(chartPath);
    const panel = page.getByRole('region', { name: 'Who accessed this record' });
    await panel.getByLabel('Clinical access filter').selectOption('all');
    await expect(panel.getByRole('listitem')).toHaveCount(4);
    const group = panel.getByRole('listitem').first();
    await expect(
      group.getByText('Patient chart, File download · Opened 1 time · Blocked 1 time'),
    ).toBeVisible();
    await expect(group.locator('time').first()).toHaveAttribute('datetime', earlier);
    await expect(group.locator('time').last()).toHaveAttribute('datetime', stamp);
    await expect(group).toContainText(/5:56\s*PM\s*–.*6:00\s*PM/);
  });

  it('sends clinicalReads=all when the All access filter is selected', async () => {
    role = 'org_owner';
    const filters: URLSearchParams[] = [];
    await page.route(`${origin}${api}/audit-logs?*`, (route) => {
      const query = new URL(route.request().url()).searchParams;
      filters.push(query);
      const reads: S['AuditLogPageDto'] = {
        items: [
          query.get('clinicalReads') === 'all'
            ? audit({
                actorName: 'Denied Fixture Actor',
                outcome: 'denied',
                action: 'clinical.read.denied',
              })
            : audit(),
        ],
        nextCursor: null,
      };
      return route.fulfill({ json: reads });
    });
    await mount(chartPath);
    const panel = page.getByRole('region', { name: 'Who accessed this record' });
    await expect(panel.getByText('Fixture Doctor')).toBeVisible();
    const refresh = page.waitForRequest(
      (request) => new URL(request.url()).pathname === `${api}/audit-logs`,
    );
    await panel.getByLabel('Clinical access filter').selectOption('all');
    const sent = new URL((await refresh).url()).searchParams;
    expect(sent.get('clinicalReads')).toBe('all');
    expect(sent.has('action')).toBe(false);
    await expect(panel.getByText('Denied Fixture Actor')).toBeVisible();
    expect(filters.at(0)?.get('action')).toBe('clinical.read');
  });

  it('renders the receptionist Lab status projection and hides an appointment from another branch', async () => {
    role = 'receptionist';
    const own: S['LabStatusDto'][] = [
      { id: ids.order, status: 'specimen_collected', tests: [{ id: ids.test, status: 'pending' }] },
    ];
    await page.route(`${origin}${api}/appointments/${ids.appointment}/lab-status`, (route) =>
      route.fulfill({ json: own }),
    );
    await page.route(`${origin}${api}/appointments/${ids.otherAppointment}/lab-status`, (route) =>
      route.fulfill({ status: 403, json: { code: 'FORBIDDEN' } }),
    );
    const clinicalRequests: string[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (path.includes('/lab-orders') || path.includes('/chart') || path.includes('/files/'))
        clinicalRequests.push(path);
    });
    await mount(`/appointments/${ids.appointment}/lab-status`);
    await expect(page.getByRole('heading', { name: 'Lab status' })).toBeVisible();
    await expect(page.getByText('Specimen collected', { exact: true })).toBeVisible();
    await expect(page.getByText('Pending', { exact: true })).toBeVisible();
    await expect(page.getByText(/Glucose|mmol\/L|6\.8/)).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: /Enter result|Download lab report/ }),
    ).toHaveCount(0);
    await mount(`/appointments/${ids.otherAppointment}/lab-status`);
    await expect(page.getByText('This information is unavailable for your account.')).toBeVisible();
    await expect(page.getByText('Specimen collected', { exact: true })).toHaveCount(0);
    expect(clinicalRequests).toEqual([]);
  });
});

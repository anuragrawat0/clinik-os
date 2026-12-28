import { expect, type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import type { components } from '@/lib/api-client/schema';
import { launchChromiumFixture, skipChromiumFixture } from './chromium-fixture';

type Schema = components['schemas'];
const origin = 'http://127.0.0.1:43194';
const id = (value: number) => `01000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const [org, appointment, session, chartPatient, encounter, rxId, noteId, branchId, userId] =
  Array.from({ length: 9 }, (_, index) => id(index + 1));
const doctorPage = `/o/fixture/appointments/${appointment}/room`;
const patientPage = `/portal/${org}/visits/${session}/join`;
const stamp = '2030-05-06T12:15:00.000Z';
const before = '2030-05-06T11:59:45.000Z';
const longBefore = '2030-05-04T23:59:00.000Z';
const unexpectedRoom = 'https://fake-mode-fixture.daily.co/should-not-load';
const authorMessage = 'synthetic-wf4-private-chat doctor';
const patientMessage = 'synthetic-wf4-private-chat patient';
const check = expect.configure({ timeout: 12_000 });

describe.skipIf(skipChromiumFixture)('M4 Chromium room and portal', () => {
  let browser: Browser;
  let bundle: string;

  beforeAll(async () => {
    ({ browser, bundle } = await launchChromiumFixture('./m4-browser-fixture.tsx'));
  }, 60_000);
  afterAll(async () => browser?.close(), 60_000);

  it('waits, checks devices, joins fake video, keeps failed chat text, and signs SOAP and a prescription', async () => {
    let state: Schema['VideoVisitDto']['state'] = 'waiting';
    let waitingNow = longBefore;
    let visitStarted = false;
    let closed = false;
    let failChat = true;
    let endCalls = 0;
    const messages: { id: string; body: string; createdAt: string; patient: boolean }[] = [];
    let prescription: Schema['PrescriptionDto'] | null = null;
    let note: Schema['SoapNoteDto'] = {
      id: noteId,
      version: 1,
      status: 'draft',
      signedAt: null,
      updatedAt: stamp,
      etag: '"1-1"',
      subjective: null,
      objective: null,
      assessment: null,
      plan: null,
      amendmentReason: null,
    };
    const readPaths: string[] = [];
    const externalRequests: string[] = [];
    async function open(path: string, patient: boolean): Promise<Page> {
      const page = await browser.newPage();
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'mediaDevices', {
          value: {
            getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }),
          },
        });
      });
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) {
          externalRequests.push(url.origin);
          return route.abort();
        }
        const resource = url.pathname;
        const method = route.request().method();
        const reply = (json: unknown, status = 200) => route.fulfill({ status, json });
        if (resource === path)
          return route.fulfill({
            contentType: 'text/html; charset=utf-8',
            body: '<meta charset="utf-8"><main id="root"></main><script src="/fixture.js"></script>',
          });
        if (resource === '/fixture.js')
          return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: bundle });
        if (resource === '/api/v1/auth/me')
          return reply({
            user: {
              id: userId,
              email: 'synthetic@example.test',
              fullName: 'Synthetic Doctor',
              isPlatformAdmin: false,
              emailVerifiedAt: stamp,
            },
            memberships: [
              {
                organizationId: org,
                organizationName: 'Synthetic Clinic',
                organizationSlug: 'fixture',
                status: 'active',
                organizationStatus: 'active',
                roles: [{ role: 'doctor', branchId }],
              },
            ],
            patientProfiles: [],
          } satisfies Schema['MeResponseDto']);
        if (
          resource.endsWith('/video-session') ||
          resource === `/api/v1/portal/clinics/${org}/video-sessions/${session}`
        ) {
          return reply({
            id: session,
            organizationId: org,
            clinic: 'Synthetic Clinic',
            branch: 'Synthetic Branch',
            timezone: 'Asia/Kolkata',
            startsAt: '2030-05-06T12:10:00.000Z',
            opensAt: '2030-05-06T12:00:00.000Z',
            closesAt: '2030-05-06T12:45:00.000Z',
            serverNow: state === 'waiting' ? waitingNow : stamp,
            state,
            videoMode: 'fake',
            canStart: !patient && state === 'ready',
            visitStarted: !patient && visitStarted,
            canChat: state === 'ready' || state === 'live',
          } satisfies Schema['VideoVisitDto']);
        }
        if (resource.endsWith('/chart')) {
          readPaths.push(resource);
          return reply({
            patientName: 'Synthetic Fixture',
            mrn: 'M4-FIXTURE',
            timezone: 'Asia/Kolkata',
            allergies: [],
            problems: [],
            medications: [],
            timeline: [],
            timelineNextCursor: null,
            labs: [],
            labsNextCursor: null,
            vitals: [],
          } satisfies Schema['ChartDto']);
        }
        if (resource.endsWith('/messages')) {
          if (method === 'POST') {
            if (failChat) {
              failChat = false;
              return reply({ code: 'SERVICE_UNAVAILABLE' }, 503);
            }
            const message = {
              id: id(20 + messages.length),
              body: route.request().postDataJSON().body as string,
              createdAt: stamp,
              patient,
            };
            messages.push(message);
            return reply({ ...message, mine: true }, 201);
          }
          const after = Number(url.searchParams.get('after') ?? '0');
          return reply({
            items: messages
              .slice(after)
              .map(({ patient: sender, ...message }) => ({ ...message, mine: sender === patient })),
            nextCursor: messages.length > after ? String(messages.length) : null,
            hasMore: false,
          } satisfies Schema['ChatPageDto']);
        }
        if (resource.endsWith('/token'))
          return reply({ roomUrl: unexpectedRoom } satisfies Schema['VideoTokenDto']);
        if (resource.endsWith('/end')) {
          state = 'ended';
          if (++endCalls === 1) return reply({ code: 'DAILY_UNAVAILABLE' }, 503);
          return route.fulfill({ status: 204 });
        }
        if (resource.endsWith('/encounter') && method === 'POST') {
          visitStarted = true;
          state = 'live';
          return reply(
            { id: encounter, patientId: chartPatient } satisfies Schema['EncounterOpenedDto'],
            201,
          );
        }
        if (resource.endsWith('/encounter')) {
          readPaths.push(resource);
          return reply({
            id: encounter,
            appointmentId: appointment,
            patientId: chartPatient,
            doctorId: id(10),
            branchId,
            encounterType: 'video',
            status: closed ? 'closed' : 'open',
            startedAt: stamp,
            endedAt: closed ? stamp : null,
            closedAt: closed ? stamp : null,
            timezone: 'Asia/Kolkata',
            patientName: 'Synthetic Fixture',
            mrn: 'M4-FIXTURE',
            canAuthor: true,
            draft: note.status === 'draft' ? note : null,
            currentNote: note.status === 'signed' ? note : null,
          } satisfies Schema['WorkspaceDto']);
        }
        if (resource.endsWith('/soap-note') && method === 'PATCH') {
          note = { ...note, ...route.request().postDataJSON(), etag: '"1-2"' };
          return reply(note);
        }
        if (resource.endsWith('/soap-note/sign')) {
          expect(route.request().headers()['if-match']).toBe('"1-2"');
          note = { ...note, status: 'signed', signedAt: stamp };
          return reply(note);
        }
        if (resource.endsWith('/prescriptions')) {
          if (method === 'GET') {
            readPaths.push(resource);
            return reply(prescription ? [prescription] : []);
          }
          const input: Schema['PrescriptionInputDto'] = route.request().postDataJSON();
          prescription = {
            id: rxId,
            status: 'draft',
            signedAt: null,
            notes: input.notes ?? null,
            items: input.items.map((item) => ({ ...item, id: id(30), refills: item.refills ?? 0 })),
          };
          return reply(prescription, 201);
        }
        if (resource.endsWith('/sign') && prescription) {
          prescription = { ...prescription, status: 'active', signedAt: stamp };
          return reply(prescription);
        }
        if (resource.endsWith('/close')) {
          closed = true;
          return reply({
            id: appointment,
            status: 'completed',
            version: 3,
          } satisfies Schema['BookingResultDto']);
        }
        return reply({ code: 'NOT_FOUND' }, 404);
      });
      await page.goto(origin + path);
      return page;
    }

    const doctor = await open(doctorPage, false);
    const patient = await open(patientPage, true);
    try {
      await check(doctor.getByText('Waiting for the video visit')).toBeVisible();
      await check(patient.getByText('Waiting for the video visit')).toBeVisible();
      await check(patient.getByText('Opens in 1 day 12 h')).toBeVisible();
      waitingNow = before;
      await check(patient.getByText(/^Opens in 00:\d\d$/)).toBeVisible();
      for (const page of [doctor, patient]) {
        await check(page.getByText(/5:40\s*PM.*Asia\/Kolkata/)).toBeVisible();
      }
      await patient.getByRole('button', { name: 'Check camera and microphone' }).click();
      await check(patient.getByText('Camera and microphone are ready.')).toBeVisible();
      state = 'ready';
      await doctor.getByRole('button', { name: 'Start visit' }).click();
      for (const page of [doctor, patient]) {
        await page.getByRole('button', { name: 'Join video' }).click();
        await check(page.getByText('Video unavailable (test mode)')).toBeVisible();
        await check(page.locator('iframe')).toHaveCount(0);
      }
      expect(externalRequests).toEqual([]);
      await doctor.getByLabel('Message', { exact: true }).fill(authorMessage);
      await doctor.getByRole('button', { name: 'Send message' }).click();
      await check(doctor.getByRole('alert')).toBeVisible();
      await check(doctor.getByLabel('Message', { exact: true })).toHaveValue(authorMessage);
      await doctor.getByRole('button', { name: 'Send message' }).click();
      await check(patient.getByText(authorMessage, { exact: true })).toBeVisible();
      await patient.getByLabel('Message', { exact: true }).fill(patientMessage);
      await patient.getByRole('button', { name: 'Send message' }).click();
      await check(doctor.getByText(patientMessage, { exact: true })).toBeVisible();

      await doctor.getByRole('button', { name: 'New prescription' }).click();
      await doctor.getByLabel('Medication', { exact: true }).fill('Synthetic M4 medicine');
      await doctor.getByRole('button', { name: 'Save prescription draft' }).click();
      await doctor
        .getByRole('region', { name: 'Prescription draft', exact: true })
        .getByRole('button', { name: 'Sign prescription' })
        .click();
      await check(doctor.getByRole('region', { name: 'Prescription active' })).toBeVisible();
      await doctor.getByLabel('Subjective').fill('Synthetic M4 SOAP');
      await check(doctor.getByText('Draft saved', { exact: true })).toBeVisible();
      await doctor.getByRole('button', { name: 'Sign SOAP note' }).click();
      await doctor.getByText('View full chart', { exact: true }).click();
      await check(doctor.getByText('Vitals', { exact: true })).toBeVisible();
      await doctor.getByRole('button', { name: 'End call' }).click();
      await check(
        doctor.getByText('The provider could not close the room. Select End call again to retry.'),
      ).toBeVisible();
      await check(doctor.getByText('New joins are closed.')).toBeVisible();
      await check(doctor.getByText('The call has ended.')).toHaveCount(0);
      await check(doctor.getByRole('button', { name: 'End call' })).toBeEnabled();
      await doctor.getByRole('button', { name: 'End call' }).click();
      await check(doctor.getByRole('button', { name: 'End call' })).toHaveCount(0);
      expect(endCalls).toBe(2);
      for (const page of [doctor, patient]) {
        await check(page.getByText('The call has ended.')).toBeVisible();
        await check(page.getByText('Chat is read-only.')).toBeVisible();
        expect(
          await page.evaluate(() =>
            JSON.stringify({ title: document.title, localStorage, sessionStorage }),
          ),
        ).not.toContain('synthetic-wf4-private-chat');
        expect(page.url()).not.toContain(chartPatient);
      }
      await doctor.getByRole('button', { name: 'Complete visit' }).click();
      await check(doctor.getByText('Visit completed')).toBeVisible();
      await doctor.reload();
      await check(doctor.getByText('This call has ended', { exact: true })).toBeVisible();
      await check(doctor.getByRole('button', { name: 'End call' })).toHaveCount(0);
      expect(readPaths).toContain(`/api/v1/orgs/${org}/video-sessions/${session}/chart`);
      expect(readPaths.some((path) => path.includes(chartPatient))).toBe(false);
    } finally {
      await doctor.close();
      await patient.close();
    }
  }, 60_000);

  it('shows a cancelled video appointment normally after the staff endpoint saves it', async () => {
    const page = await browser.newPage();
    const path = `/o/fixture/appointments/${appointment}/cancel-fixture`;
    const api = `/api/v1/orgs/${org}/appointments/${appointment}`;
    const visit: Schema['AppointmentDto'] = {
      id: appointment,
      doctorId: userId,
      branchId,
      patientId: chartPatient,
      seriesId: null,
      patientName: 'Synthetic Patient',
      doctorName: 'Synthetic Doctor',
      branchName: 'Synthetic Branch',
      timezone: 'Asia/Kolkata',
      visitMode: 'video',
      status: 'scheduled',
      startsAt: stamp,
      endsAt: '2030-05-06T12:45:00.000Z',
      reason: null,
      version: 1,
    };
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === path)
        return route.fulfill({
          contentType: 'text/html',
          body: '<meta charset="utf-8"><main id="root"></main><script src="/fixture.js"></script>',
        });
      if (url.pathname === '/fixture.js')
        return route.fulfill({ contentType: 'text/javascript', body: bundle });
      if (url.pathname === '/api/v1/auth/me')
        return route.fulfill({
          json: {
            user: {
              id: userId,
              email: 'synthetic@example.test',
              fullName: 'Synthetic Owner',
              isPlatformAdmin: false,
              emailVerifiedAt: stamp,
            },
            memberships: [
              {
                organizationId: org,
                organizationName: 'Synthetic Clinic',
                organizationSlug: 'fixture',
                status: 'active',
                organizationStatus: 'active',
                roles: [{ role: 'org_owner', branchId: null }],
              },
            ],
            patientProfiles: [],
          } satisfies Schema['MeResponseDto'],
        });
      if (url.pathname === api) return route.fulfill({ json: visit });
      if (url.pathname === `${api}/cancel`) {
        expect(route.request().postDataJSON()).toEqual({ reasonCode: 'patient_request' });
        visit.status = 'cancelled';
        visit.version = 2;
        return route.fulfill({
          json: { id: appointment, status: visit.status, version: visit.version },
        });
      }
      return route.fulfill({ status: 404, json: { code: 'NOT_FOUND' } });
    });
    try {
      await page.goto(origin + path);
      const drawer = page.getByRole('dialog', { name: 'Appointment' });
      await drawer.getByRole('button', { name: 'Cancel appointment', exact: true }).click();
      await drawer.getByLabel('Cancellation reason').selectOption('patient_request');
      await drawer.getByRole('button', { name: 'Cancel this appointment' }).click();
      await check(drawer.getByText('Cancelled · Video')).toBeVisible();
      await check(drawer.getByRole('alert')).toHaveCount(0);
      await check(drawer.getByRole('button', { name: 'Cancel this appointment' })).toHaveCount(0);
    } finally {
      await page.close();
    }
  });
});

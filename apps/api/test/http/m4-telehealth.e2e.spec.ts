import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../src/core/logging/logger';
import {
  DAILY,
  DailyClient,
  type FakeDailyClient,
  type VideoProvider,
} from '../../src/modules/telehealth/daily';
import { AuthMailer } from '../../src/modules/notifications/auth-mailer';
import { organizationA, organizationB } from '../db/harness';
import { collectControllerRoutes } from '../helpers/express-routes';
import { FakeClock, MINUTE } from '../helpers/fake-clock';
import { openAndSignVisit } from '../helpers/m3a-visit';
import {
  api,
  orgPath,
  password,
  pendingPatient,
  primaryBranch,
  startM2aHttp,
  type M2aHttp,
} from '../helpers/m2a-http';

const initial = new Date('2031-05-05T09:08:00.000Z');
const clock = new FakeClock(initial);
const org = orgPath();
const patientEmail = 'synthetic-m4-patient@example.test';
const patientPassword = 'M4 Synthetic Account 563$';
const chatSentinel = 'synthetic-wf4-private-chat';
const emailSpy = () =>
  vi.spyOn(http.app.get(AuthMailer), 'sendInvitation').mockResolvedValue('sent');
let http: M2aHttp;
let provider: FakeDailyClient;
let owner: Awaited<ReturnType<M2aHttp['member']>>;
let doctor: typeof owner;
let receptionist: typeof owner;
let doctorId: string;
let patientId: string;

async function patient(verified = true, email = patientEmail, orgId = organizationA) {
  const id = await pendingPatient(http.harness, orgId, 'Synthetic', 'M4patient');
  await http.harness.adminPool.query(
    `UPDATE patients SET email = $2, verification_status = $3,
      verified_at = CASE WHEN $3 = 'verified' THEN now() ELSE NULL END WHERE id = $1`,
    [id, email, verified ? 'verified' : 'pending'],
  );
  return id;
}

async function book(id = patientId, offset = 11, visitMode = 'video') {
  const startsAt = new Date(initial.getTime() + offset * MINUTE);
  const { body: booked } = await http
    .call('post', `${org}/appointments`, owner.cookie)
    .set('Idempotency-Key', randomUUID())
    .send({
      patientId: id,
      doctorId,
      branchId: primaryBranch,
      visitMode,
      startsAt,
      override: { durationMinutes: 5 },
    })
    .expect(201);
  return { appointment: `${org}/appointments/${booked.id}`, id: booked.id as string, startsAt };
}

async function room(appointment: string) {
  const { body } = await http
    .call('get', `${appointment}/video-session`, doctor.cookie)
    .expect(200);
  return {
    state: body.state as string,
    id: body.id as string,
    opens: new Date(body.opensAt),
    closes: new Date(body.closesAt),
    staff: `${org}/video-sessions/${body.id}`,
    portal: `${api}/portal/clinics/${organizationA}/video-sessions/${body.id}`,
  };
}

async function invite(id = patientId, by = owner.cookie) {
  const mail = emailSpy();
  try {
    const response = await http
      .call('post', `${org}/portal-invitations`, by)
      .send({ patientId: id })
      .expect(201);
    expect(response.body.emailDelivery).toBe('sent');
    expect(mail).toHaveBeenCalledTimes(1);
    const token = mail.mock.calls[0][2];
    return { id: response.body.id as string, path: `${api}/auth/invitations/${token}/accept` };
  } finally {
    mail.mockRestore();
  }
}

async function accept(path: string) {
  const accepted = await http
    .call('post', path)
    .send({ fullName: 'Synthetic M4 Patient', password: patientPassword })
    .expect(204);
  const cookie = (accepted.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
  return cookie;
}

async function login(email: string, password: string) {
  const signedIn = await http
    .call('post', `${api}/auth/login`)
    .send({ email, password })
    .expect(200);
  return (signedIn.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
}

function issuedRoom() {
  const token = provider.lastIssuedToken();
  const issued = provider.calls.findLast((call) => call.step === 'token');
  if (!token || issued?.step !== 'token') throw new Error('Expected a fake meeting token.');
  return { token, name: issued.input.room_name };
}

const unavailableDaily = () =>
  new DailyClient('synthetic-m4-key', 'fixture.daily.co', async () =>
    Response.json({}, { status: 502 }),
  );

describe('M4 telehealth and portal acceptance', () => {
  beforeAll(async () => {
    http = await startM2aHttp(clock);
    provider = http.app.get(DAILY);
  }, 180_000);
  afterAll(async () => http?.close());
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    clock.set(initial);
    provider.calls.length = 0;
    await http.seed();
    owner = await http.member([{ role: 'org_owner', branchId: null }]);
    receptionist = await http.member([{ role: 'receptionist', branchId: primaryBranch }]);
    doctor = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
    const row = await http.harness.adminPool.query<{ id: string }>(
      "INSERT INTO doctors (organization_id,user_id,display_name) VALUES ($1,$2,'Synthetic M4 Doctor') RETURNING id",
      [organizationA, doctor.id],
    );
    doctorId = row.rows[0].id;
    patientId = await patient();
  });

  it('never recreates a deleted room for a claimed session', async () => {
    const { appointment } = await book();
    const session = await room(appointment);
    const linked = await accept((await invite()).path);
    clock.set(session.opens);
    await http.call('post', appointment + '/encounter', doctor.cookie).expect(201);
    await http.call('post', session.staff + '/token', doctor.cookie).expect(200);
    await provider.deleteRoom(issuedRoom().name);
    const tokens = provider.calls.filter((c) => c.step === 'token').length;
    for (const [path, cookie] of [
      [session.portal, linked],
      [session.staff, doctor.cookie],
    ] as const) {
      const refused = await http.call('post', path + '/token', cookie).expect(409);
      expect(refused.body.code).toBe('VIDEO_SESSION_UNAVAILABLE');
    }
    expect(provider.calls.filter((c) => c.step === 'token')).toHaveLength(tokens);
  });

  it('issues room-bound tokens only to participants at opens_at, and keeps HTTP outside a transaction', async () => {
    const { appointment } = await book();
    expect(provider.calls).toEqual([]);
    const session = await room(appointment);
    const linked = await accept((await invite()).path);
    const other = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
    const foreign = await http.member([{ role: 'org_owner', branchId: null }], organizationB);
    const token = `${session.staff}/token`;
    clock.set(new Date(session.opens.getTime() - 1));
    await http.call('post', token, doctor.cookie).expect(409);
    await http.call('post', `${session.portal}/token`, linked).expect(409);
    clock.set(session.opens);
    await http.call('post', token, other.cookie).expect(403);
    await http.call('post', token, owner.cookie).expect(403);
    await http.call('post', token, receptionist.cookie).expect(403);
    await http.call('post', token, foreign.cookie).expect(404);
    await http.call('post', `${session.portal}/token`, other.cookie).expect(404);
    const activeTransactions = async () => {
      const { rows } = await http.harness.adminPool.query(
        "SELECT pid FROM pg_stat_activity WHERE application_name = 'clinik-api' AND xact_start IS NOT NULL",
      );
      expect(rows).toEqual([]);
    };
    const ensure = provider.ensureRoom.bind(provider);
    const mint = provider.issueToken.bind(provider);
    const ensureSpy = vi.spyOn(provider, 'ensureRoom').mockImplementation(async (input) => {
      await activeTransactions();
      await ensure(input);
    });
    const mintSpy = vi.spyOn(provider, 'issueToken').mockImplementation(async (input) => {
      await activeTransactions();
      return mint(input);
    });
    try {
      expect((await http.call('post', token, doctor.cookie).expect(200)).body).toEqual({
        roomUrl: null,
      });
      await http.call('post', `${session.portal}/token`, linked).expect(200);
    } finally {
      ensureSpy.mockRestore();
      mintSpy.mockRestore();
    }
    const ensures = provider.calls.flatMap((call) => (call.step === 'ensure' ? [call.room] : []));
    expect(ensures).toEqual([ensures[0], ensures[0]]);
    expect(ensures[0]).toEqual({
      name: expect.stringMatching(/^[a-f0-9]{32}$/),
      privacy: 'private',
      properties: {
        exp: session.closes.getTime() / 1000,
        eject_at_room_exp: true,
        enable_recording: false,
        enable_screenshare: false,
        enable_chat: false,
      },
    });
    expect(provider.calls.flatMap((call) => (call.step === 'token' ? [call.input] : []))).toEqual(
      (
        [
          ['Doctor', true],
          ['Patient', false],
        ] as const
      ).map(([user_name, is_owner]) => ({
        user_name,
        is_owner,
        room_name: ensures[0].name,
        exp: session.closes.getTime() / 1000,
        eject_at_token_exp: true,
      })),
    );
    expect(JSON.stringify(provider.calls)).not.toContain(patientId);
    expect(JSON.stringify(provider.calls)).not.toContain(patientEmail);
    expect(
      (
        await http.harness.adminPool.query(
          "SELECT patient_id FROM audit_logs WHERE action = 'video.join'",
        )
      ).rows,
    ).toEqual([{ patient_id: patientId }, { patient_id: patientId }]);
    clock.set(session.closes);
    expect(
      (await http.call('post', token, await login(doctor.email, password)).expect(409)).body.code,
    ).toBe('VIDEO_WINDOW_CLOSED');
  });

  it('logs create-room when the first join cannot create a missing Daily room', async () => {
    const session = await room((await book()).appointment);
    clock.set(session.opens);
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({}, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ info: 'synthetic-provider-detail' }, { status: 502 }));
    const client = new DailyClient('synthetic-m4-key', 'fixture.daily.co', fetcher);
    vi.spyOn(provider, 'ensureRoom').mockImplementationOnce((input) => client.ensureRoom(input));
    const diagnostics = vi.spyOn(logger, 'warn');
    const response = await http.call('post', `${session.staff}/token`, doctor.cookie).expect(503);
    expect(response.body.code).toBe('DAILY_UNAVAILABLE');
    expect(response.text).not.toContain('synthetic-provider-detail');
    expect(fetcher.mock.calls.map(([url, options]) => [String(url), options?.method])).toEqual([
      [expect.stringMatching(/^https:\/\/api\.daily\.co\/v1\/rooms\/[a-f0-9]{32}$/), 'POST'],
      ['https://api.daily.co/v1/rooms', 'POST'],
    ]);
    expect(
      diagnostics.mock.calls.filter(([, message]) => message === 'Video provider request failed'),
    ).toEqual([
      [
        { step: 'create-room', httpStatus: 502, errorName: 'HttpError' },
        'Video provider request failed',
      ],
    ]);
  });

  it('moves the provider window after commit and handles visit mode conversions', async () => {
    const { appointment } = await book(patientId, 11, 'in_person');
    await http.call('get', `${appointment}/video-session`, doctor.cookie).expect(404);
    const startsAt = new Date(initial.getTime() + 4 * MINUTE);
    await http
      .call('post', `${appointment}/reschedule`, owner.cookie)
      .set('If-Match', '1')
      .send({ visitMode: 'video', startsAt, override: { durationMinutes: 5 } })
      .expect(200);
    const session = await room(appointment);
    await http.call('post', `${session.staff}/token`, doctor.cookie).expect(200);
    const movedTo = new Date(initial.getTime() + 6 * MINUTE);
    await http
      .call('post', `${appointment}/reschedule`, owner.cookie)
      .set('If-Match', '2')
      .send({ startsAt: movedTo, override: { durationMinutes: 5 } })
      .expect(200);
    expect(provider.calls.at(-1)).toMatchObject({
      step: 'update',
      room: {
        privacy: 'private',
        properties: {
          exp: (movedTo.getTime() + 35 * MINUTE) / 1000,
        },
      },
    });
    await http
      .call('post', `${appointment}/reschedule`, owner.cookie)
      .set('If-Match', '3')
      .send({ visitMode: 'in_person', startsAt: movedTo, override: { durationMinutes: 5 } })
      .expect(200);
    await http.call('post', `${session.staff}/token`, doctor.cookie).expect(404);
  });

  it('moves a future provider gate into an open window with a fresh room name', async () => {
    const { appointment } = await book();
    const session = await room(appointment);
    clock.set(session.opens);
    await http.call('post', `${session.staff}/token`, doctor.cookie).expect(200);
    const previous = issuedRoom();
    const later = new Date(initial.getTime() + 35 * MINUTE);
    await http
      .call('post', `${appointment}/reschedule`, owner.cookie)
      .set('If-Match', '1')
      .send({ startsAt: later, override: { durationMinutes: 5 } })
      .expect(200);
    expect(provider.calls.at(-1)).toMatchObject({
      step: 'update',
      room: {
        name: previous.name,
        properties: { nbf: later.getTime() / 1000 - 600 },
      },
    });
    expect(provider.accepts(previous.token, previous.name)).toBe(false);
    const remove = vi
      .spyOn(provider, 'deleteRoom')
      .mockImplementationOnce((name) => unavailableDaily().deleteRoom(name));
    await http
      .call('post', `${appointment}/reschedule`, owner.cookie)
      .set('If-Match', '2')
      .send({
        startsAt: new Date(initial.getTime() + 7 * MINUTE),
        override: { durationMinutes: 5 },
      })
      .expect(200);
    await http.call('post', `${session.staff}/token`, doctor.cookie).expect(200);
    const replacement = issuedRoom();
    expect(remove.mock.calls).toEqual([[previous.name], [previous.name]]);
    expect(replacement.name).not.toBe(previous.name);
    expect(provider.calls.findLast((call) => call.step === 'ensure')).not.toHaveProperty(
      'room.properties.nbf',
    );
    expect(provider.accepts(replacement.token, replacement.name)).toBe(true);
    expect(provider.accepts(previous.token, previous.name)).toBe(false);
  });

  it('starts video without check-in, rejects outside the window, and requires a signed note', async () => {
    const { appointment } = await book();
    const session = await room(appointment);
    await http.call('post', `${appointment}/check-in`, receptionist.cookie).expect(409);
    await http.call('post', `${appointment}/encounter`, doctor.cookie).expect(409);
    clock.set(session.opens);
    const { body: opened } = await http
      .call('post', `${appointment}/encounter`, doctor.cookie)
      .expect(201);
    const visit = `${org}/encounters/${opened.id}`;
    const { body } = await http.call('get', visit, doctor.cookie).expect(200);
    expect(body).toMatchObject({ status: 'open', encounterType: 'video' });
    await http.call('post', `${visit}/close`, doctor.cookie).expect(409);
    await http
      .call('post', `${visit}/soap-note/sign`, doctor.cookie)
      .set('If-Match', body.draft.etag)
      .expect(200);
    await http.call('post', `${session.staff}/end`, receptionist.cookie).expect(403);
    await http.call('post', `${session.staff}/end`, doctor.cookie).expect(204);
    await http.call('post', `${session.staff}/token`, doctor.cookie).expect(409);
    await http.call('post', `${visit}/close`, doctor.cookie).expect(200);
    expect((await room(appointment)).state).toBe('ended');
    const inPerson = await book(patientId, 20, 'in_person');
    await http.call('post', `${inPerson.appointment}/encounter`, doctor.cookie).expect(409);
    await http.call('post', `${inPerson.appointment}/check-in`, receptionist.cookie).expect(200);
    await http.call('post', `${inPerson.appointment}/encounter`, doctor.cookie).expect(201);
  });

  it.each(['cancel', 'no-show'])('refuses tokens after %s', async (outcome) => {
    const { appointment, startsAt } = await book();
    const session = await room(appointment);
    clock.set(new Date(startsAt.getTime() + 1));
    if (outcome === 'cancel') {
      await http
        .call('post', `${appointment}/cancel`, owner.cookie)
        .send({ reasonCode: 'other' })
        .expect(200);
    } else {
      await http.call('post', `${appointment}/no-show`, receptionist.cookie).expect(200);
    }
    expect(
      (await http.call('post', `${session.staff}/token`, doctor.cookie).expect(409)).body.code,
    ).toBe('VIDEO_SESSION_UNAVAILABLE');
  });

  it('validates and pages participant chat, audits clinical reads, and makes chat read-only at close', async () => {
    const { appointment } = await book();
    const session = await room(appointment);
    const linked = await accept((await invite()).path);
    const other = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
    const staffChat = `${session.staff}/messages`;
    const portalChat = `${session.portal}/messages`;
    await http.call('get', staffChat, doctor.cookie).expect(409);
    clock.set(session.opens);
    await http.call('get', staffChat, other.cookie).expect(403);
    await http.call('post', staffChat, other.cookie).send({ body: chatSentinel }).expect(403);
    await http.call('get', `${session.staff}/chart`, doctor.cookie).expect(200);
    await http.call('get', `${session.staff}/chart`, other.cookie).expect(403);
    for (const body of [' ', 'x'.repeat(2001)]) {
      await http.call('post', staffChat, doctor.cookie).send({ body }).expect(400);
    }
    await http
      .call('post', staffChat, doctor.cookie)
      .send({ body: ` ${chatSentinel} ` })
      .expect(201);
    const first = (await http.call('get', portalChat, linked).expect(200)).body;
    expect(first.items).toEqual([expect.objectContaining({ body: chatSentinel, mine: false })]);
    await http
      .call('post', portalChat, linked)
      .send({ body: 'm'.repeat(2000) })
      .expect(201);
    const after = await http
      .call('get', staffChat, doctor.cookie)
      .query({ after: first.nextCursor })
      .expect(200);
    expect(after.body.items).toEqual([
      expect.objectContaining({ body: 'm'.repeat(2000), mine: false }),
    ]);
    clock.set(session.closes);
    const renewed = await login(patientEmail, patientPassword);
    await http.call('post', portalChat, renewed).send({ body: 'cannot send' }).expect(409);
    await http.call('get', portalChat, renewed).expect(200);
    const rows = (
      await http.harness.adminPool.query(
        "SELECT action, patient_id, resource_type, metadata FROM audit_logs WHERE action LIKE 'clinical.read%'",
      )
    ).rows;
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ patient_id: patientId, resource_type: 'chart' }),
        expect.objectContaining({
          patient_id: patientId,
          resource_type: 'consultation_messages',
          action: 'clinical.read',
        }),
        expect.objectContaining({
          patient_id: patientId,
          resource_type: 'consultation_messages',
          action: 'clinical.read.denied',
        }),
      ]),
    );
    expect(JSON.stringify(rows.map(({ metadata }) => metadata))).not.toContain(chatSentinel);
    expect(
      collectControllerRoutes(http.app)
        .filter(({ path }) => path.endsWith('/messages'))
        .map(({ method }) => method)
        .sort(),
    ).toEqual(['GET', 'GET', 'POST', 'POST']);
  });

  it('deletes the room after End commits and retries a failed provider deletion', async () => {
    const { appointment } = await book();
    const session = await room(appointment);
    const linked = await accept((await invite()).path);
    clock.set(session.opens);
    await http.call('post', `${session.staff}/token`, doctor.cookie).expect(200);
    await http.call('post', `${session.portal}/token`, linked).expect(200);
    const { token, name } = issuedRoom();
    expect(provider.accepts(token, name)).toBe(true);
    const real = provider.deleteRoom.bind(provider);
    const failing = unavailableDaily();
    const remove = vi
      .spyOn(provider, 'deleteRoom')
      .mockImplementation(async (roomName) => {
        const { rows } = await http.harness.adminPool.query(
          "SELECT pid FROM pg_stat_activity WHERE application_name = 'clinik-api' AND xact_start IS NOT NULL",
        );
        expect(rows).toEqual([]);
        return real(roomName);
      })
      .mockImplementationOnce((roomName) => failing.deleteRoom(roomName));
    const end = `${session.staff}/end`;
    expect((await http.call('post', end, doctor.cookie).expect(503)).body.code).toBe(
      'DAILY_UNAVAILABLE',
    );
    expect((await room(appointment)).state).toBe('ended');
    expect(provider.accepts(token, name)).toBe(true);
    await http.call('post', end, doctor.cookie).expect(204);
    expect(remove.mock.calls).toEqual([[name], [name]]);
    expect(provider.accepts(token, name)).toBe(false);
    await http.call('post', `${session.portal}/token`, linked).expect(409);
    expect(
      (await http.harness.adminPool.query("SELECT 1 FROM audit_logs WHERE action = 'video.end'"))
        .rowCount,
    ).toBe(1);
  });

  it.each(['cancel', 'no-show', 'complete', 'convert'] as const)(
    'keeps %s committed when Daily fails and retries deletion on the next join',
    async (action) => {
      const { appointment, startsAt } = await book();
      const session = await room(appointment);
      clock.set(action === 'no-show' ? new Date(startsAt.getTime() + 1) : session.opens);
      await http.call('post', `${session.staff}/token`, doctor.cookie).expect(200);
      const { token, name } = issuedRoom();
      if (action === 'complete') await openAndSignVisit(http.call, appointment, doctor.cookie);
      const remove = vi
        .spyOn(provider, 'deleteRoom')
        .mockImplementationOnce((roomName) => unavailableDaily().deleteRoom(roomName));
      const transition =
        action === 'convert'
          ? http
              .call('post', `${appointment}/reschedule`, owner.cookie)
              .set('If-Match', '1')
              .send({ visitMode: 'in_person', startsAt, override: { durationMinutes: 5 } })
          : http.call(
              'post',
              `${appointment}/${action}`,
              action === 'complete'
                ? doctor.cookie
                : action === 'no-show'
                  ? receptionist.cookie
                  : owner.cookie,
            );
      if (action === 'cancel') transition.send({ reasonCode: 'other' });
      const diagnostics = vi.spyOn(logger, 'warn');
      await transition.expect(200);
      expect(diagnostics.mock.calls).toContainEqual([
        { step: 'delete-room' },
        'Video room deletion deferred',
      ]);
      const { body } = await http.call('get', appointment, doctor.cookie).expect(200);
      expect(body).toMatchObject(
        action === 'convert'
          ? { visitMode: 'in_person' }
          : {
              status: { cancel: 'cancelled', 'no-show': 'no_show', complete: 'completed' }[action],
            },
      );
      expect(provider.accepts(token, name)).toBe(true);
      await http
        .call('post', `${session.staff}/token`, doctor.cookie)
        .expect(action === 'convert' ? 404 : 409);
      expect(remove.mock.calls).toEqual([[name], [name]]);
      expect(provider.accepts(token, name)).toBe(false);
      await http.call('post', `${session.staff}/end`, doctor.cookie).expect(204);
      expect(
        (await http.harness.adminPool.query("SELECT 1 FROM audit_logs WHERE action = 'video.end'"))
          .rowCount,
      ).toBe(0);
    },
  );

  it.each(['End', 'conversion', 'cancel'] as const)(
    'refuses a stale token after %s without recreating the deleted room (20 runs)',
    async (transition) => {
      const rooms = new Set<string>();
      const requests: string[] = [];
      const credentials = new Map<string, string>();
      const client = new DailyClient(
        'synthetic-m4-key',
        'fixture.daily.co',
        async (input, init) => {
          const path = new URL(String(input)).pathname;
          const method = init?.method;
          requests.push(`${method} ${path}`);
          const name = path.split('/').at(-1)!;
          if (method === 'DELETE')
            return Response.json({}, { status: rooms.delete(name) ? 200 : 404 });
          const body = JSON.parse(String(init?.body));
          if (path === '/v1/rooms') {
            rooms.add(body.name);
            return Response.json({});
          }
          if (path === '/v1/meeting-tokens') {
            const token = randomUUID();
            credentials.set(token, body.properties.room_name);
            return Response.json({ token });
          }
          return Response.json({}, { status: rooms.has(name) ? 200 : 404 });
        },
      );
      const ensure = vi
        .spyOn(provider, 'ensureRoom')
        .mockImplementation((input) => client.ensureRoom(input));
      vi.spyOn(provider as VideoProvider, 'issueToken').mockImplementation((input) =>
        client.issueToken(input),
      );
      vi.spyOn(provider, 'deleteRoom').mockImplementation((name) => client.deleteRoom(name));
      for (let run = 0; run < 20; run++) {
        clock.set(initial);
        const { appointment, startsAt } = await book(patientId, 11 + run * 5);
        const session = await room(appointment);
        clock.set(session.opens);
        const { body } = await http
          .call('post', `${session.staff}/token`, doctor.cookie)
          .expect(200);
        const token = new URL(body.roomUrl).searchParams.get('t')!;
        const name = credentials.get(token)!;
        expect(rooms.has(name)).toBe(true);
        requests.length = 0;
        ensure.mockImplementationOnce(async (stale) => {
          if (transition === 'End') {
            await http.call('post', `${session.staff}/end`, doctor.cookie).expect(204);
          } else if (transition === 'cancel') {
            await http
              .call('post', `${appointment}/cancel`, owner.cookie)
              .send({ reasonCode: 'other' })
              .expect(200);
          } else {
            await http
              .call('post', `${appointment}/reschedule`, owner.cookie)
              .set('If-Match', '1')
              .send({ visitMode: 'in_person', startsAt, override: { durationMinutes: 5 } })
              .expect(200);
          }
          expect(rooms.has(name)).toBe(false);
          await client.ensureRoom(stale);
        });
        await http
          .call('post', `${session.staff}/token`, doctor.cookie)
          .expect(transition === 'conversion' ? 404 : 409);
        expect(requests).toEqual([
          `DELETE /v1/rooms/${name}`,
          `POST /v1/rooms/${name}`,
          `DELETE /v1/rooms/${name}`,
        ]);
        expect(rooms.has(credentials.get(token)!)).toBe(false);
      }
    },
  );

  it('refuses an invitation when the verified profile email changed after issuance', async () => {
    const invitation = await invite();
    await http.harness.adminPool.query('UPDATE patients SET email = $2 WHERE id = $1', [
      patientId,
      'synthetic-m4-changed@example.test',
    ]);
    await http
      .call('post', invitation.path)
      .send({ fullName: 'Synthetic M4 Patient', password: patientPassword })
      .expect(404);
    expect((await http.harness.adminPool.query('SELECT 1 FROM patient_accounts')).rowCount).toBe(0);
  });

  it('rejects a previously linked patient after the profile loses verification', async () => {
    const { appointment } = await book();
    const session = await room(appointment);
    const linked = await accept((await invite()).path);
    clock.set(session.opens);
    await http.call('post', `${session.portal}/token`, linked).expect(200);
    await http.harness.adminPool.query(
      "UPDATE patients SET verification_status = 'pending', verified_at = NULL WHERE id = $1",
      [patientId],
    );
    expect((await http.call('get', `${api}/portal/video-visits`, linked).expect(200)).body).toEqual(
      [],
    );
    await http.call('get', session.portal, linked).expect(404);
    await http.call('post', `${session.portal}/token`, linked).expect(404);
    await http.call('get', `${session.portal}/messages`, linked).expect(404);
  });

  it('audits new chat pages and refused joins with an allowlisted audit shape', async () => {
    const { appointment } = await book();
    const session = await room(appointment);
    const linked = await accept((await invite()).path);
    await http.call('post', `${session.portal}/token`, linked).expect(409);
    clock.set(session.opens);
    await http.call('post', `${session.staff}/token`, receptionist.cookie).expect(403);
    const staff = `${session.staff}/messages`;
    const portal = `${session.portal}/messages`;
    await http.call('get', staff, doctor.cookie).expect(200);
    await http.call('get', portal, linked).expect(200);
    await http.call('post', portal, linked).send({ body: chatSentinel }).expect(201);
    for (const [path, cookie] of [
      [staff, doctor.cookie],
      [portal, linked],
    ]) {
      const read = await http.call('get', path, cookie).expect(200);
      await http.call('get', path, cookie).query({ after: read.body.nextCursor }).expect(200);
    }
    const { rows: reads } = await http.harness.adminPool.query(
      "SELECT patient_id, actor_roles FROM audit_logs WHERE action = 'clinical.read' AND resource_type = 'consultation_messages'",
    );
    expect(reads).toEqual(
      expect.arrayContaining([
        { patient_id: patientId, actor_roles: ['patient'] },
        { patient_id: patientId, actor_roles: ['doctor'] },
      ]),
    );
    expect(reads).toHaveLength(2);
    const { rows: denied } = await http.harness.adminPool.query(
      "SELECT patient_id, resource_id, metadata FROM audit_logs WHERE action = 'video.join.denied'",
    );
    expect(denied).toHaveLength(2);
    expect(denied).toEqual(
      expect.arrayContaining(
        [403, 409].map((status) => ({ patient_id: null, resource_id: null, metadata: { status } })),
      ),
    );
  });

  it('keeps grants separate for a receptionist linked as a patient in the same clinic', async () => {
    const linkedPatient = await patient(true, receptionist.email);
    const own = await room((await book(linkedPatient)).appointment);
    const other = await room((await book(patientId, 20)).appointment);
    const inviteResult = await invite(linkedPatient);
    const accepted = await http.call('post', inviteResult.path, receptionist.cookie).expect(204);
    const mixed = (accepted.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    clock.set(other.opens);
    for (const session of [own, other])
      await http.call('post', `${session.staff}/token`, mixed).expect(403);
    await http.call('post', `${own.portal}/token`, mixed).expect(200);
    await http.call('post', `${other.portal}/token`, mixed).expect(404);
    const visits = await http.call('get', `${api}/portal/video-visits`, mixed).expect(200);
    expect(visits.body.map(({ id }: { id: string }) => id)).toEqual([own.id]);
  });

  it('gates invitation issuance and acceptance on tenant, verification, expiry, revocation and inviter grants', async () => {
    const pending = await patient(false, 'synthetic-pending@example.test');
    const foreign = await patient(true, 'synthetic-foreign@example.test', organizationB);
    const inviteRoute = `${org}/portal-invitations`;
    await http.call('post', inviteRoute, doctor.cookie).send({ patientId }).expect(403);
    await http.call('post', inviteRoute, owner.cookie).send({ patientId: foreign }).expect(404);
    expect(
      (await http.call('post', inviteRoute, owner.cookie).send({ patientId: pending }).expect(422))
        .body.code,
    ).toBe('PATIENT_PORTAL_INVITE_UNVERIFIED');
    const revoked = await invite();
    await http.call('delete', `${inviteRoute}/${revoked.id}`, owner.cookie).expect(204);
    await http.call('post', revoked.path).expect(404);
    const expired = await invite();
    await http.harness.adminPool.query(
      "UPDATE invitations SET expires_at = '2031-05-05T09:08:00Z' WHERE id = $1",
      [expired.id],
    );
    await http.call('post', expired.path).expect(404);
    const lostGrant = await invite(patientId, receptionist.cookie);
    await http.harness.adminPool.query('DELETE FROM staff_role_assignments WHERE user_id = $1', [
      receptionist.id,
    ]);
    await http.call('post', lostGrant.path).expect(404);
    await http.call('delete', `${inviteRoute}/${lostGrant.id}`, owner.cookie).expect(204);
    const accepted = await accept((await invite()).path);
    const login = await http
      .call('post', `${api}/auth/login`)
      .send({ email: patientEmail, password: patientPassword })
      .expect(200);
    expect(login.body.user.email).toBe(patientEmail);
    expect(
      (await http.call('get', `${api}/auth/me`, accepted).expect(200)).body.patientProfiles,
    ).toEqual([{ organizationId: organizationA }]);
    await http.call('post', inviteRoute, owner.cookie).send({ patientId }).expect(409);
  });

  it('enumerates the D25 portal routes, isolates patients and tenants, and rechecks revoked links', async () => {
    const first = await room((await book()).appointment);
    const linked = await accept((await invite()).path);
    const anotherId = await patient(true, 'synthetic-second@example.test');
    const second = await room((await book(anotherId, 20)).appointment);
    // M5 portal billing routes (/portal/invoices) are swept in m5-stripe.e2e.spec.ts.
    const portalRoutes = collectControllerRoutes(http.app).filter(
      // M6 enumerates the complete portal including the public routes.
      ({ path }) =>
        path.startsWith(`${api}/portal/clinics/`) || path === `${api}/portal/video-visits`,
    );
    expect(
      portalRoutes.map(({ method, path }) => `${method} ${path.split('/:id').at(-1)}`).sort(),
    ).toEqual(
      [
        'GET ',
        `GET ${api}/portal/video-visits`,
        'GET /messages',
        'POST /messages',
        'POST /token',
      ].sort(),
    );
    for (const route of portalRoutes) expect(route.permission).toBe('portal.video.read');
    const list = `${api}/portal/video-visits`;
    expect(
      (await http.call('get', list, linked).expect(200)).body.map(({ id }: { id: string }) => id),
    ).toEqual([first.id]);
    for (const { path, method } of portalRoutes.filter(({ path }) => path.includes(':id'))) {
      const verb = method.toLowerCase() as 'get' | 'post';
      for (const [orgId, id] of [
        [organizationB, first.id],
        [organizationA, second.id],
      ]) {
        await http
          .call(verb, path.replace(':clinicId', orgId).replace(':id', id), linked)
          .send({ body: '' })
          .expect(404);
      }
    }
    await http.harness.adminPool.query('DELETE FROM patient_accounts WHERE patient_id = $1', [
      patientId,
    ]);
    await http.call('get', list, linked).expect(404);
    await http.call('get', first.portal, linked).expect(404);
  });

  it('links an existing signed-in account and rotates its session without changing staff grants', async () => {
    const existing = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
    const existingPatient = await patient(true, existing.email);
    const work = await invite(existingPatient);
    await http.call('post', work.path).expect(401);
    const accepted = await http.call('post', work.path, existing.cookie).expect(204);
    const cookie = (accepted.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    await http.call('get', `${api}/auth/me`, existing.cookie).expect(401);
    expect((await http.call('get', `${api}/auth/me`, cookie).expect(200)).body).toMatchObject({
      user: { id: existing.id },
      memberships: [
        { organizationId: organizationA, roles: [{ role: 'doctor', branchId: primaryBranch }] },
      ],
      patientProfiles: [{ organizationId: organizationA }],
    });
  });
});

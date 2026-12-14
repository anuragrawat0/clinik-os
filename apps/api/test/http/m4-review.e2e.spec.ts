// Opus M4 · Slice 4 review probes. Synthetic data only. Each `R4-…` id matches the review report
// (as-built/audits/2026-12-14-m4-review.md). Probes named "current behaviour" document a CONFIRMED
// finding and must be converted to the acceptance assertion in the report when the fix lands.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadApiConfig } from '../../src/core/config/config';
import { logger } from '../../src/core/logging/logger';
import {
  DAILY,
  DailyClient,
  type DailyRoom,
  type FakeDailyClient,
} from '../../src/modules/telehealth/daily';
import { AuthMailer } from '../../src/modules/notifications/auth-mailer';
import { organizationA, organizationB } from '../db/harness';
import { collectControllerRoutes } from '../helpers/express-routes';
import { FakeClock, MINUTE } from '../helpers/fake-clock';
import {
  api,
  foreignBranch,
  orgPath,
  password,
  pendingPatient,
  primaryBranch,
  startM2aHttp,
  type M2aHttp,
} from '../helpers/m2a-http';

const initial = new Date('2031-07-07T09:08:00.000Z');
const clock = new FakeClock(initial);
const orgA = orgPath();
const orgB = orgPath(organizationB);
const portalPassword = 'R4 Synthetic Portal 829$';
const first = 'Rfourgiven';
const last = 'Rfourfamily';
const doctorName = 'Synthetic Rfour Doctor';
let http: M2aHttp;
let provider: FakeDailyClient;
let owner: Awaited<ReturnType<M2aHttp['member']>>;
let doctor: typeof owner;
let receptionist: typeof owner;
let doctorId: string;

const rooms = () => (provider as unknown as { rooms: Map<string, DailyRoom> }).rooms;
const cookieOf = (response: { headers: Record<string, unknown> }) =>
  (response.headers['set-cookie'] as string[])[0].split(';')[0];

async function patient(email: string, orgId = organizationA, verified = true) {
  const id = await pendingPatient(http.harness, orgId, first, last);
  await http.harness.adminPool.query(
    `UPDATE patients SET email = $2, verification_status = $3,
      verified_at = CASE WHEN $3 = 'verified' THEN now() ELSE NULL END WHERE id = $1`,
    [id, email, verified ? 'verified' : 'pending'],
  );
  return id;
}

async function book(
  patientId: string,
  offset = 11,
  {
    org = orgA,
    by = owner.cookie,
    doctor: bookedDoctor = doctorId,
    branch = primaryBranch,
    mode = 'video',
  } = {},
) {
  const startsAt = new Date(initial.getTime() + offset * MINUTE);
  const { body } = await http
    .call('post', `${org}/appointments`, by)
    .set('Idempotency-Key', randomUUID())
    .send({
      patientId,
      doctorId: bookedDoctor,
      branchId: branch,
      visitMode: mode,
      startsAt,
      override: { durationMinutes: 5 },
    })
    .expect(201);
  return { path: `${org}/appointments/${body.id}`, id: body.id as string, startsAt };
}

async function session(appointmentPath: string, cookie = doctor.cookie, orgId = organizationA) {
  const { body } = await http.call('get', `${appointmentPath}/video-session`, cookie).expect(200);
  const org = orgPath(orgId);
  return {
    id: body.id as string,
    opens: new Date(body.opensAt),
    closes: new Date(body.closesAt),
    staff: `${org}/video-sessions/${body.id}`,
    portal: (clinic = orgId) => `${api}/portal/clinics/${clinic}/video-sessions/${body.id}`,
  };
}

async function invite(patientId: string, org = orgA, by = owner.cookie) {
  const mail = vi.spyOn(http.app.get(AuthMailer), 'sendInvitation').mockResolvedValue('sent');
  try {
    const { body } = await http
      .call('post', `${org}/portal-invitations`, by)
      .send({ patientId })
      .expect(201);
    return {
      id: body.id as string,
      path: `${api}/auth/invitations/${mail.mock.calls[0][2]}/accept`,
    };
  } finally {
    mail.mockRestore();
  }
}

async function acceptNew(path: string) {
  return cookieOf(
    await http
      .call('post', path)
      .send({ fullName: 'Synthetic R4 Portal', password: portalPassword })
      .expect(204),
  );
}

async function signIn(email: string) {
  return cookieOf(
    await http.call('post', `${api}/auth/login`).send({ email, password }).expect(200),
  );
}

async function roomName(sessionId: string) {
  const { rows } = await http.harness.adminPool.query<{ name: string }>(
    'SELECT provider_room_name AS name FROM video_sessions WHERE id = $1',
    [sessionId],
  );
  return rows[0].name;
}

describe('Opus M4 review probes', () => {
  beforeAll(async () => {
    http = await startM2aHttp(clock);
    provider = http.app.get(DAILY);
  }, 180_000);
  afterAll(async () => http?.close());
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    clock.set(initial);
    provider.calls.length = 0;
    rooms().clear();
    await http.seed();
    owner = await http.member([{ role: 'org_owner', branchId: null }]);
    receptionist = await http.member([{ role: 'receptionist', branchId: primaryBranch }]);
    doctor = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
    const { rows } = await http.harness.adminPool.query<{ id: string }>(
      'INSERT INTO doctors (organization_id,user_id,display_name) VALUES ($1,$2,$3) RETURNING id',
      [organizationA, doctor.id, doctorName],
    );
    doctorId = rows[0].id;
  });

  it('R4-P1 a portal-only patient gets 404 on every staff and admin route, and /auth/me carries no staff data', async () => {
    const patientId = await patient('synthetic-r4-p1@example.test');
    const appointment = await book(patientId);
    const video = await session(appointment.path);
    const linked = await acceptNew((await invite(patientId)).path);
    clock.set(video.opens);

    const routes = collectControllerRoutes(http.app).filter(({ isPublic }) => !isPublic);
    const self = routes.filter(({ path }) => !/^\/api\/v1\/(?:orgs|admin|portal)\//.test(path));
    expect(self.map(({ method, path }) => `${method} ${path}`).sort()).toEqual(
      [
        'DELETE /api/v1/auth/sessions/:id',
        'GET /api/v1/auth/me',
        'GET /api/v1/auth/sessions',
        'POST /api/v1/auth/logout',
      ].sort(),
    );
    const staff = routes.filter(({ path }) => /^\/api\/v1\/(?:orgs|admin)\//.test(path));
    expect(staff.length).toBeGreaterThanOrEqual(93);
    const fill = (path: string) =>
      path
        .replaceAll(':orgId', organizationA)
        .replace(/\/video-sessions\/:id/, `/video-sessions/${video.id}`)
        .replace(/\/appointments\/:id/, `/appointments/${appointment.id}`)
        .replace(/\/patients\/:(?:id|patientId)/, `/patients/${patientId}`)
        .replace(/:[A-Za-z]+/g, () => randomUUID());
    const leaks: string[] = [];
    for (const { method, path } of staff) {
      const verb = method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
      const call = http.call(verb, fill(path), linked).set('Idempotency-Key', randomUUID());
      const { status } = verb === 'get' ? await call : await call.send({});
      if (status !== 404) leaks.push(`${method} ${path} → ${status}`);
    }
    expect(leaks).toEqual([]);

    const { body: me } = await http.call('get', `${api}/auth/me`, linked).expect(200);
    expect(me.memberships).toEqual([]);
    expect(me.patientProfiles).toEqual([{ organizationId: organizationA }]);
    expect(me.user.isPlatformAdmin).toBe(false);
    // The patient's own portal still works after the sweep (no lockout side effects).
    await http.call('get', video.portal(), linked).expect(200);
  });

  it('R4-P2 a patient linked in two clinics reaches only their own sessions; unverified, inactive and foreign links are 404', async () => {
    const email = 'synthetic-r4-p2@example.test';
    const patientA = await patient(email);
    const linked = await acceptNew((await invite(patientA)).path);
    const ownerB = await http.member([{ role: 'org_owner', branchId: null }], organizationB);
    const doctorB = await http.member([{ role: 'doctor', branchId: foreignBranch }], organizationB);
    const {
      rows: [{ id: doctorBId }],
    } = await http.harness.adminPool.query<{ id: string }>(
      "INSERT INTO doctors (organization_id,user_id,display_name) VALUES ($1,$2,'Synthetic R4 B') RETURNING id",
      [organizationB, doctorB.id],
    );
    const patientB = await patient(email, organizationB);
    const invitationB = await invite(patientB, orgB, ownerB.cookie);
    // The existing account must present its own session; the response rotates it.
    await http.call('post', invitationB.path, receptionist.cookie).expect(401);
    const rotated = cookieOf(await http.call('post', invitationB.path, linked).expect(204));
    await http.call('get', `${api}/auth/me`, linked).expect(401);

    const other = await patient('synthetic-r4-p2-other@example.test');
    const otherCookie = await acceptNew((await invite(other)).path);

    const sA = await session((await book(patientA)).path);
    const sB = await session(
      (
        await book(patientB, 12, {
          org: orgB,
          by: ownerB.cookie,
          doctor: doctorBId,
          branch: foreignBranch,
        })
      ).path,
      doctorB.cookie,
      organizationB,
    );
    const sOther = await session((await book(other, 20)).path);
    clock.set(sA.opens);

    const listed = await http.call('get', `${api}/portal/video-visits`, rotated).expect(200);
    expect(listed.body.map(({ id }: { id: string }) => id).sort()).toEqual([sA.id, sB.id].sort());
    await http.call('get', sA.portal(), rotated).expect(200);
    await http.call('get', sB.portal(), rotated).expect(200);
    const denied: [string, 'get' | 'post'][] = [];
    for (const target of [
      sB.portal(organizationA),
      sA.portal(organizationB),
      sOther.portal(),
      `${api}/portal/clinics/${randomUUID()}/video-sessions/${sA.id}`,
    ])
      for (const [suffix, verb] of [
        ['', 'get'],
        ['/token', 'post'],
        ['/messages', 'get'],
        ['/messages', 'post'],
      ] as const)
        denied.push([target + suffix, verb]);
    for (const [path, verb] of denied) {
      const call = http.call(verb, path, rotated);
      await (verb === 'post' ? call.send({ body: 'synthetic r4 idor' }) : call).expect(404);
    }
    for (const [path, verb] of [
      [sA.portal(), 'get'],
      [`${sA.portal()}/token`, 'post'],
      [`${sA.portal()}/messages`, 'get'],
    ] as const)
      await http.call(verb, path, otherCookie).expect(404);
    expect(
      (await http.harness.adminPool.query('SELECT count(*)::int AS n FROM consultation_messages'))
        .rows[0].n,
    ).toBe(0);

    await http.harness.adminPool.query(
      "UPDATE patients SET verification_status = 'pending', verified_at = NULL WHERE id = $1",
      [patientA],
    );
    await http.call('get', sA.portal(), rotated).expect(404);
    await http.call('post', `${sA.portal()}/token`, rotated).expect(404);
    expect(
      (await http.call('get', `${api}/portal/video-visits`, rotated).expect(200)).body.map(
        ({ id }: { id: string }) => id,
      ),
    ).toEqual([sB.id]);
    await http.harness.adminPool.query("UPDATE patients SET status = 'inactive' WHERE id = $1", [
      patientB,
    ]);
    await http.call('get', sB.portal(), rotated).expect(404);
    expect(JSON.stringify(provider.calls)).not.toMatch(/Rfour|synthetic-r4/i);
  });

  it('R4-P3 invitation edge cases: reuse, email change, de-verification, wrong session, second link, revoke after accept', async () => {
    const linkedPatient = await patient('synthetic-r4-p3@example.test');
    const firstInvite = await invite(linkedPatient);
    const linked = await acceptNew(firstInvite.path);
    await http
      .call('post', firstInvite.path)
      .send({ fullName: 'Synthetic R4 Portal', password: portalPassword })
      .expect(404);
    await http.call('post', firstInvite.path, linked).expect(404);
    await http
      .call('delete', `${orgA}/portal-invitations/${firstInvite.id}`, owner.cookie)
      .expect(404);
    await http
      .call('post', `${orgA}/portal-invitations`, owner.cookie)
      .send({ patientId: linkedPatient })
      .expect(409);

    const moved = await patient('synthetic-r4-p3-moved@example.test');
    const movedInvite = await invite(moved);
    await http.harness.adminPool.query('UPDATE patients SET email = $2 WHERE id = $1', [
      moved,
      'synthetic-r4-p3-new@example.test',
    ]);
    await http
      .call('post', movedInvite.path)
      .send({ fullName: 'Synthetic R4 Portal', password: portalPassword })
      .expect(404);

    const unverified = await patient('synthetic-r4-p3-unverified@example.test');
    const unverifiedInvite = await invite(unverified);
    await http.harness.adminPool.query(
      "UPDATE patients SET verification_status = 'pending', verified_at = NULL WHERE id = $1",
      [unverified],
    );
    await http
      .call('post', unverifiedInvite.path)
      .send({ fullName: 'Synthetic R4 Portal', password: portalPassword })
      .expect(404);

    // Second patient record in the same clinic with the already-linked user's email.
    const twin = await patient('synthetic-r4-p3@example.test');
    const twinInvite = await invite(twin);
    await http.call('post', twinInvite.path, linked).expect(404);
    // Staff user with the patient's email: another signed-in user cannot accept on their behalf.
    const staffPatient = await patient(receptionist.email);
    const staffInvite = await invite(staffPatient);
    await http.call('post', staffInvite.path, doctor.cookie).expect(401);
    await http.call('post', staffInvite.path).send({}).expect(401);
    const mixed = cookieOf(
      await http.call('post', staffInvite.path, receptionist.cookie).expect(204),
    );
    const { body: me } = await http.call('get', `${api}/auth/me`, mixed).expect(200);
    expect(me.memberships).toHaveLength(1);
    expect(me.patientProfiles).toEqual([{ organizationId: organizationA }]);

    const { rows } = await http.harness.adminPool.query<{ patient_id: string }>(
      'SELECT patient_id FROM patient_accounts ORDER BY linked_at',
    );
    expect(rows.map(({ patient_id }) => patient_id)).toEqual([linkedPatient, staffPatient]);
    const { body: listed } = await http
      .call('get', `${orgA}/invitations?status=all`, owner.cookie)
      .expect(200);
    expect(JSON.stringify(listed)).not.toContain('synthetic-r4-p3');
    const audit = await http.harness.adminPool.query<{ metadata: unknown; changed: string[] }>(
      "SELECT metadata, changed_fields AS changed FROM audit_logs WHERE action LIKE 'invitation.%'",
    );
    expect(JSON.stringify(audit.rows)).not.toMatch(/Rfour|synthetic-r4|@example/i);
  });

  it('R4-E1 End and cancel expire the Daily room and refuse credentials issued earlier', async () => {
    const patientId = await patient('synthetic-r4-e1@example.test');
    const appointment = await book(patientId);
    const video = await session(appointment.path);
    const linked = await acceptNew((await invite(patientId)).path);
    clock.set(video.opens);
    await http.call('post', `${video.staff}/token`, doctor.cookie).expect(200);
    await http.call('post', `${video.portal()}/token`, linked).expect(200);
    const name = await roomName(video.id);
    // Stand-in for the patient's issued Daily credential (the fake discards real ones after minting).
    const issued = provider.mint({
      room_name: name,
      exp: video.closes.getTime() / 1000,
      eject_at_token_exp: true,
      is_owner: false,
      user_name: 'Patient',
    });
    await http.call('post', `${appointment.path}/encounter`, doctor.cookie).expect(201);
    const before = provider.calls.length;
    await http.call('post', `${video.staff}/end`, doctor.cookie).expect(204);
    expect(provider.calls.slice(before)).toEqual([
      expect.objectContaining({ step: 'update', room: expect.objectContaining({ name }) }),
    ]);
    expect(rooms().get(name)?.properties.exp).toBe(video.opens.getTime() / 1000);
    await http.call('post', `${video.portal()}/token`, linked).expect(409);
    clock.set(new Date(video.closes.getTime() - 1000));
    expect(provider.accepts(issued, name)).toBe(false);
    clock.set(video.closes);
    expect(provider.accepts(issued, name)).toBe(false);

    clock.set(initial);
    const cancelled = await book(patientId, 30);
    const cancelledVideo = await session(cancelled.path);
    clock.set(cancelledVideo.opens);
    await http.call('post', `${cancelledVideo.staff}/token`, doctor.cookie).expect(200);
    const cancelledRoom = await roomName(cancelledVideo.id);
    const callsBeforeCancel = provider.calls.length;
    await http
      .call('post', `${cancelled.path}/cancel`, owner.cookie)
      .send({ reasonCode: 'other' })
      .expect(200);
    expect(provider.calls.slice(callsBeforeCancel)).toEqual([
      expect.objectContaining({
        step: 'update',
        room: expect.objectContaining({ name: cancelledRoom }),
      }),
    ]);
    expect(rooms().get(cancelledRoom)?.properties.exp).toBe(cancelledVideo.opens.getTime() / 1000);
  });

  it('R4-E2 a token request racing conversion to in-person leaves the Daily room expired', async () => {
    const patientId = await patient('synthetic-r4-e2@example.test');
    const appointment = await book(patientId);
    const video = await session(appointment.path);
    clock.set(video.opens);
    await http.call('post', `${video.staff}/token`, doctor.cookie).expect(200);
    const name = await roomName(video.id);
    const earlier = provider.mint({
      room_name: name,
      exp: video.closes.getTime() / 1000,
      eject_at_token_exp: true,
      is_owner: true,
      user_name: 'Doctor',
    });
    const ensure = provider.ensureRoom.bind(provider);
    let expiredByConversion: number | undefined;
    vi.spyOn(provider, 'ensureRoom').mockImplementationOnce(async (stale) => {
      await http
        .call('post', `${appointment.path}/reschedule`, owner.cookie)
        .set('If-Match', '1')
        .send({
          visitMode: 'in_person',
          startsAt: appointment.startsAt,
          override: { durationMinutes: 5 },
        })
        .expect(200);
      expiredByConversion = rooms().get(name)?.properties.exp;
      expect(provider.accepts(earlier, name)).toBe(false);
      await ensure(stale);
    });
    await http.call('post', `${video.staff}/token`, doctor.cookie).expect(404);
    expect(expiredByConversion).toBe(Math.floor(video.opens.getTime() / 1000));
    expect(rooms().get(name)?.properties.exp).toBe(expiredByConversion);
    expect(provider.accepts(earlier, name)).toBe(false);
  });

  it('R4-W1 window boundaries at closes_at − 1 ms and the start-visit window', async () => {
    const patientId = await patient('synthetic-r4-w1@example.test');
    const appointment = await book(patientId);
    const video = await session(appointment.path);
    clock.set(video.closes);
    // The fake clock also ages sessions, so sign in again after each long jump.
    let cookie = await signIn(doctor.email);
    expect(
      (await http.call('post', `${appointment.path}/encounter`, cookie).expect(409)).body.code,
    ).toBe('VIDEO_WINDOW_CLOSED');
    clock.set(new Date(video.closes.getTime() - 1));
    cookie = await signIn(doctor.email);
    await http.call('post', `${video.staff}/token`, cookie).expect(200);
    await http
      .call('post', `${video.staff}/messages`, cookie)
      .send({ body: 'synthetic r4 last' })
      .expect(201);
    await http.call('post', `${appointment.path}/encounter`, cookie).expect(201);
    const minted = provider.calls.flatMap((call) => (call.step === 'token' ? [call.input] : []));
    expect(minted.every(({ exp }) => exp <= video.closes.getTime() / 1000)).toBe(true);
    clock.set(video.closes);
    cookie = await signIn(doctor.email);
    await http
      .call('post', `${video.staff}/messages`, cookie)
      .send({ body: 'synthetic r4 late' })
      .expect(409);
    await http.call('get', `${video.staff}/messages`, cookie).expect(200);
  });

  it('R4-C1 chat counts code points, refuses NUL and bad cursors, keeps order across pages, and has no mutation routes', async () => {
    const patientId = await patient('synthetic-r4-c1@example.test');
    const appointment = await book(patientId);
    const video = await session(appointment.path);
    const linked = await acceptNew((await invite(patientId)).path);
    clock.set(video.opens);
    const staffChat = `${video.staff}/messages`;
    const portalChat = `${video.portal()}/messages`;
    await http
      .call('post', staffChat, doctor.cookie)
      .send({ body: '😀'.repeat(2000) })
      .expect(201);
    await http
      .call('post', staffChat, doctor.cookie)
      .send({ body: '😀'.repeat(2001) })
      .expect(400);
    await http.call('post', staffChat, doctor.cookie).send({ body: 'a\u0000b' }).expect(400);
    await http.call('post', staffChat, doctor.cookie).send({ body: 7 }).expect(400);
    await http
      .call('post', staffChat, doctor.cookie)
      .send({ body: 'x', senderUserId: owner.id })
      .expect(400);
    expect(
      (
        await http
          .call('get', staffChat, doctor.cookie)
          .query({ after: 'not-a-cursor' })
          .expect(400)
      ).body.code,
    ).toBe('INVALID_CURSOR');

    for (let index = 0; index < 101; index += 1) {
      const [cookie, path] = index % 2 ? [linked, portalChat] : [doctor.cookie, staffChat];
      await http
        .call('post', path, cookie)
        .send({ body: `r4 order ${index}` })
        .expect(201);
    }
    const seen: string[] = [];
    let after: string | undefined;
    let hasMore = true;
    let pages = 0;
    while (hasMore) {
      const { body } = await http
        .call('get', portalChat, linked)
        .query(after ? { after } : {})
        .expect(200);
      seen.push(...body.items.map(({ body: text }: { body: string }) => text));
      hasMore = body.hasMore;
      after = body.nextCursor;
      pages += 1;
    }
    expect(pages).toBe(2);
    expect(seen).toEqual([
      '😀'.repeat(2000),
      ...Array.from({ length: 101 }, (_, i) => `r4 order ${i}`),
    ]);
    const { body: tail, headers: tailHeaders } = await http
      .call('get', portalChat, linked)
      .query({ after })
      .expect(200);
    expect(tail).toMatchObject({ items: [], hasMore: false });

    const mutations = collectControllerRoutes(http.app).filter(
      ({ method, path }) =>
        /video-session|messages|\/portal\//.test(path) &&
        ['PUT', 'PATCH', 'DELETE'].includes(method),
    );
    expect(mutations).toEqual([]);
    const { rows } = await http.harness.adminPool.query<{
      metadata: unknown;
      roles: string[];
      request_id: string;
    }>(
      `SELECT metadata, actor_roles AS roles, request_id FROM audit_logs
        WHERE resource_type = 'consultation_messages' AND actor_user_id = (SELECT user_id FROM patient_accounts LIMIT 1)`,
    );
    expect(rows).toHaveLength(2);
    expect(tailHeaders['x-request-id']).toBeDefined();
    expect(rows.map(({ request_id }) => request_id)).not.toContain(tailHeaders['x-request-id']);
    expect(rows.every(({ roles }) => roles.join() === 'patient')).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/r4 order|😀/);
  });

  it('R4-D1 provider failure and timeout give a sanitized 503 with allowlisted logs and no join audit', async () => {
    const patientId = await patient('synthetic-r4-d1@example.test');
    const appointment = await book(patientId);
    const video = await session(appointment.path);
    clock.set(video.opens);
    const warn = vi.spyOn(logger, 'warn');
    const failing = new DailyClient('synthetic-r4-key', 'r4.daily.co', async () =>
      Response.json({ info: 'r4 provider sentinel' }, { status: 500 }),
    );
    const hanging = new DailyClient(
      'synthetic-r4-key',
      'r4.daily.co',
      (_url, init) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          }),
        ),
      20,
    );
    for (const client of [failing, hanging]) {
      vi.spyOn(provider, 'ensureRoom').mockImplementationOnce((room) => client.ensureRoom(room));
      const response = await http.call('post', `${video.staff}/token`, doctor.cookie).expect(503);
      expect(response.body.code).toBe('DAILY_UNAVAILABLE');
      const text = JSON.stringify(response.body);
      for (const secret of [video.id, await roomName(video.id), 'sentinel', 'synthetic-r4-key'])
        expect(text).not.toContain(secret);
    }
    const providerLogs = warn.mock.calls.filter(
      ([, message]) => message === 'Video provider request failed',
    );
    expect(providerLogs.map(([fields]) => fields)).toEqual([
      { step: 'create-room', httpStatus: 500, errorName: 'HttpError' },
      { step: 'create-room', httpStatus: undefined, errorName: 'TimeoutError' },
    ]);
    expect(
      (await http.harness.adminPool.query("SELECT 1 FROM audit_logs WHERE action = 'video.join'"))
        .rows,
    ).toEqual([]);
  });

  it('R4-D2 concurrent joins succeed, reschedule sync runs outside a transaction, and Daily payloads carry no PHI', async () => {
    const patientId = await patient('synthetic-r4-d2@example.test');
    const appointment = await book(patientId);
    const video = await session(appointment.path);
    const linked = await acceptNew((await invite(patientId)).path);
    clock.set(video.opens);
    const results = await Promise.all([
      http.call('post', `${video.staff}/token`, doctor.cookie),
      http.call('post', `${video.portal()}/token`, linked),
      http.call('post', `${video.staff}/token`, doctor.cookie),
      http.call('post', `${video.portal()}/token`, linked),
    ]);
    expect(results.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
    expect(
      (
        await http.harness.adminPool.query(
          "SELECT count(*)::int AS n FROM audit_logs WHERE action = 'video.join' AND patient_id = $1",
          [patientId],
        )
      ).rows[0].n,
    ).toBe(4);
    const tokens = provider.calls.flatMap((call) => (call.step === 'token' ? [call.input] : []));
    expect(new Set(tokens.map(({ room_name }) => room_name)).size).toBe(1);
    expect(
      tokens.filter(({ is_owner }) => is_owner).every(({ user_name }) => user_name === 'Doctor'),
    ).toBe(true);
    expect(
      tokens.filter(({ user_name }) => user_name === 'Patient').every(({ is_owner }) => !is_owner),
    ).toBe(true);

    clock.set(initial);
    let open: unknown[] | undefined;
    const update = provider.updateRoom.bind(provider);
    vi.spyOn(provider, 'updateRoom').mockImplementationOnce(async (room) => {
      open = (
        await http.harness.adminPool.query(
          "SELECT pid FROM pg_stat_activity WHERE application_name = 'clinik-api' AND xact_start IS NOT NULL",
        )
      ).rows;
      await update(room);
    });
    await http
      .call('post', `${appointment.path}/reschedule`, owner.cookie)
      .set('If-Match', '1')
      .send({
        startsAt: new Date(appointment.startsAt.getTime() + 20 * MINUTE),
        override: { durationMinutes: 5 },
      })
      .expect(200);
    expect(open).toEqual([]);

    const payload = JSON.stringify(provider.calls);
    for (const value of [
      first,
      last,
      doctorName,
      'Clinic A',
      'Primary branch',
      'synthetic-r4-d2',
      patientId,
      appointment.id,
      video.id,
      doctorId,
      doctor.id,
      organizationA,
    ])
      expect(payload).not.toContain(value);
  });

  it('R4-L1 D54: legacy checked-in video starts in window; a live visit cannot be rescheduled, cancelled or completed unsigned; D38 vetoes doctor removal', async () => {
    const patientId = await patient('synthetic-r4-l1@example.test');
    const appointment = await book(patientId);
    const video = await session(appointment.path);
    await http.harness.adminPool.query(
      "UPDATE appointments SET status = 'checked_in' WHERE id = $1",
      [appointment.id],
    );
    await http.call('post', `${appointment.path}/encounter`, doctor.cookie).expect(409);
    clock.set(video.opens);
    await http.call('post', `${appointment.path}/encounter`, doctor.cookie).expect(201);
    const {
      rows: [{ version }],
    } = await http.harness.adminPool.query<{ version: number }>(
      'SELECT version FROM appointments WHERE id = $1',
      [appointment.id],
    );
    await http
      .call('post', `${appointment.path}/reschedule`, owner.cookie)
      .set('If-Match', String(version))
      .send({
        startsAt: new Date(initial.getTime() + 60 * MINUTE),
        override: { durationMinutes: 5 },
      })
      .expect(409);
    await http
      .call('post', `${appointment.path}/cancel`, owner.cookie)
      .send({ reasonCode: 'other' })
      .expect(409);
    await http.call('post', `${appointment.path}/complete`, doctor.cookie).expect(409);
    const veto = await http
      .call('put', `${orgA}/members/${doctor.id}/roles`, owner.cookie)
      .send({ roles: [{ role: 'receptionist', branchId: primaryBranch }] })
      .expect(409);
    expect(veto.body.code).toBe('DOCTOR_HAS_SCHEDULE');
    expect((await session(appointment.path)).id).toBe(video.id);
    const { rows } = await http.harness.adminPool.query<{ status: string }>(
      'SELECT status FROM video_sessions WHERE id = $1',
      [video.id],
    );
    expect(rows).toEqual([{ status: 'live' }]);
  });

  it('R4-X1 problem bodies on video and portal routes carry no identifiers', async () => {
    const patientId = await patient('synthetic-r4-x1@example.test');
    const linked = await acceptNew((await invite(patientId)).path);
    const unknown = randomUUID();
    for (const [verb, path, cookie] of [
      ['get', `${api}/portal/clinics/${organizationA}/video-sessions/${unknown}`, linked],
      ['post', `${orgA}/video-sessions/${unknown}/token`, doctor.cookie],
      ['get', `${orgA}/appointments/${unknown}/video-session`, doctor.cookie],
    ] as const) {
      const { body } = await http.call(verb, path, cookie).expect(404);
      expect(body.instance).toBe('/api/v1/telehealth');
      expect(JSON.stringify(body)).not.toContain(unknown);
      expect(JSON.stringify(body)).not.toContain(organizationA);
    }
  });

  it('R4-F1 production configuration refuses the fake provider and hostile Daily domains', () => {
    const base = { DATABASE_URL: 'postgresql://clinic_app:local@127.0.0.1/clinik_test' };
    for (const DAILY_API_KEY of [undefined, '', '   '])
      expect(() => loadApiConfig({ ...base, NODE_ENV: 'production', DAILY_API_KEY })).toThrow(
        'DAILY_API_KEY',
      );
    for (const DAILY_DOMAIN of [
      'r4.daily.co.attacker.test',
      'r4.daily.co/path',
      'r4.daily.co:443',
      '*.daily.co',
      'daily.co',
      'https://r4.daily.co',
      'r4.daily.co" https://attacker.test',
    ])
      expect(() =>
        loadApiConfig({ ...base, NODE_ENV: 'production', DAILY_API_KEY: 'k', DAILY_DOMAIN }),
      ).toThrow('DAILY_DOMAIN');
    expect(
      loadApiConfig({
        ...base,
        NODE_ENV: 'production',
        DAILY_API_KEY: 'k',
        DAILY_DOMAIN: ' R4.Daily.CO ',
      }).DAILY_DOMAIN,
    ).toBe('r4.daily.co');
  });
});

// Opus M4 · review of the owner browser-check fixes (2026-12-14). Synthetic data only. Each `F4-…`
// id matches the "Browser-check fixes review" section of as-built/audits/2026-12-14-m4-review.md.
// Probes named "(current behaviour)" document a CONFIRMED finding and must be converted to the
// acceptance assertion in that section when the fix lands. No probe calls the real Daily API: the
// `SimDaily` fetcher below stands in for api.daily.co behind the real `DailyClient`.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadApiConfig, loadWorkerConfig } from '../../src/core/config/config';
import { logger } from '../../src/core/logging/logger';
import {
  DAILY,
  DailyClient,
  FakeDailyClient,
  type DailyRoom,
  type DailyToken,
  type VideoProvider,
} from '../../src/modules/telehealth/daily';
import { AuthMailer } from '../../src/modules/notifications/auth-mailer';
import { organizationA } from '../db/harness';
import { FakeClock, MINUTE } from '../helpers/fake-clock';
import { openAndSignVisit } from '../helpers/m3a-visit';
import {
  api,
  orgPath,
  pendingPatient,
  primaryBranch,
  startM2aHttp,
  type M2aHttp,
} from '../helpers/m2a-http';

const initial = new Date('2031-09-09T09:08:00.000Z');
const clock = new FakeClock(initial);
const org = orgPath();
const simKey = 'synthetic-f4-key';
const openTransactions =
  "SELECT pid FROM pg_stat_activity WHERE application_name = 'clinik-api' AND xact_start IS NOT NULL";
let http: M2aHttp;
let provider: FakeDailyClient;
let owner: Awaited<ReturnType<M2aHttp['member']>>;
let doctor: typeof owner;
let receptionist: typeof owner;
let doctorId: string;
let patientId: string;

const rooms = () => (provider as unknown as { rooms: Map<string, DailyRoom> }).rooms;
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

type SimRoom = { nbf?: number | null; exp: number };

/** In-memory stand-in for the Daily REST endpoints the app calls, following Daily's documented behaviour. */
class SimDaily {
  readonly log: string[] = [];
  readonly rooms = new Map<string, SimRoom>();
  readonly openTransactionsSeen: number[] = [];
  private readonly tokens = new Map<string, string>();
  failDeletes = 0;
  failCreate = false;

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/v1\//, '');
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    this.openTransactionsSeen.push(
      (await http.harness.adminPool.query(openTransactions)).rowCount ?? 0,
    );
    const now = seconds(clock.now());
    const name = path.startsWith('rooms/') ? path.slice('rooms/'.length) : undefined;
    const reply = (status: number, json: unknown = {}) => {
      this.log.push(`${method} /v1/${name ? 'rooms/<name>' : path} ${status}`);
      return Response.json(json, { status });
    };
    const invalid = ({ nbf, exp }: SimRoom) =>
      exp <= now || nbf === null || (nbf !== undefined && (nbf <= now || nbf >= exp));
    if (method === 'DELETE' && name) {
      if (this.failDeletes > 0) {
        this.failDeletes -= 1;
        return reply(502);
      }
      return reply(this.rooms.delete(name) ? 200 : 404, { deleted: true });
    }
    if (method === 'POST' && name) {
      if (!this.rooms.has(name)) return reply(404, { error: 'not-found' });
      if (invalid(body.properties)) return reply(400, { info: 'exp is in the past' });
      this.rooms.set(name, { ...this.rooms.get(name), ...body.properties });
      return reply(200);
    }
    if (method === 'POST' && path === 'rooms') {
      if (this.failCreate) return reply(502, { info: 'synthetic-f4-provider-detail' });
      if (this.rooms.has(body.name)) return reply(400, { info: 'room already exists' });
      if (invalid(body.properties)) return reply(400, { info: 'exp is in the past' });
      this.rooms.set(body.name, body.properties);
      return reply(200);
    }
    if (method === 'POST' && path === 'meeting-tokens') {
      const token = this.issue(body.properties.room_name);
      return reply(200, { token });
    }
    return reply(500);
  };

  /** A meeting token is a signed claim on a room name, so it also admits a later room with that name. */
  issue(roomName: string) {
    const token = `sim.${randomUUID()}`;
    this.tokens.set(token, roomName);
    return token;
  }

  joinable(token: string) {
    const room = this.rooms.get(this.tokens.get(token) ?? '');
    const now = seconds(clock.now());
    return (
      !!room && (room.nbf === undefined || room.nbf === null || now >= room.nbf) && now < room.exp
    );
  }
}

function useSim() {
  const sim = new SimDaily();
  const client = new DailyClient(simKey, 'f4-fixture.daily.co', sim.fetch);
  vi.spyOn(provider, 'ensureRoom').mockImplementation((room) => client.ensureRoom(room));
  vi.spyOn(provider, 'updateRoom').mockImplementation((room) => client.updateRoom(room));
  vi.spyOn(provider, 'deleteRoom').mockImplementation((name) => client.deleteRoom(name));
  vi.spyOn(provider as VideoProvider, 'issueToken').mockImplementation((input) =>
    client.issueToken(input),
  );
  return { sim, client };
}

async function patient(email: string) {
  const id = await pendingPatient(http.harness, organizationA, 'Ffourgiven', 'Ffourfamily');
  await http.harness.adminPool.query(
    `UPDATE patients SET email = $2, verification_status = 'verified', verified_at = now() WHERE id = $1`,
    [id, email],
  );
  return id;
}

async function book(offset = 11) {
  const startsAt = new Date(initial.getTime() + offset * MINUTE);
  const { body } = await http
    .call('post', `${org}/appointments`, owner.cookie)
    .set('Idempotency-Key', randomUUID())
    .send({
      patientId,
      doctorId,
      branchId: primaryBranch,
      visitMode: 'video',
      startsAt,
      override: { durationMinutes: 5 },
    })
    .expect(201);
  const path = `${org}/appointments/${body.id}`;
  const { body: visit } = await http
    .call('get', `${path}/video-session`, doctor.cookie)
    .expect(200);
  const { rows } = await http.harness.adminPool.query<{ name: string }>(
    'SELECT provider_room_name AS name FROM video_sessions WHERE id = $1',
    [visit.id],
  );
  return {
    path,
    startsAt,
    id: visit.id as string,
    name: rows[0].name,
    opens: new Date(visit.opensAt),
    closes: new Date(visit.closesAt),
    staff: `${org}/video-sessions/${visit.id}`,
    portal: `${api}/portal/clinics/${organizationA}/video-sessions/${visit.id}`,
  };
}

async function linkedPatientCookie() {
  const mail = vi.spyOn(http.app.get(AuthMailer), 'sendInvitation').mockResolvedValue('sent');
  try {
    await http
      .call('post', `${org}/portal-invitations`, owner.cookie)
      .send({ patientId })
      .expect(201);
    const accepted = await http
      .call('post', `${api}/auth/invitations/${mail.mock.calls[0][2]}/accept`)
      .send({ fullName: 'Synthetic F4 Portal', password: 'F4 Synthetic Portal 731$' })
      .expect(204);
    return (accepted.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
  } finally {
    mail.mockRestore();
  }
}

const convert = (visit: Awaited<ReturnType<typeof book>>) =>
  http
    .call('post', `${visit.path}/reschedule`, owner.cookie)
    .set('If-Match', '1')
    .send({ visitMode: 'in_person', startsAt: visit.startsAt, override: { durationMinutes: 5 } });

describe('Opus M4 browser-check fixes review probes', () => {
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
      "INSERT INTO doctors (organization_id,user_id,display_name) VALUES ($1,$2,'Synthetic Ffour Doctor') RETURNING id",
      [organizationA, doctor.id],
    );
    doctorId = rows[0].id;
    patientId = await patient('synthetic-f4@example.test');
  });

  it.each(['End', 'cancel', 'no-show', 'complete', 'convert'] as const)(
    'F4-D1 %s deletes the room once, after commit, with no open API transaction',
    async (action) => {
      const visit = await book();
      clock.set(action === 'no-show' ? new Date(visit.startsAt.getTime() + 1) : visit.opens);
      await http.call('post', `${visit.staff}/token`, doctor.cookie).expect(200);
      expect(rooms().has(visit.name)).toBe(true);
      if (action === 'complete') await openAndSignVisit(http.call, visit.path, doctor.cookie);
      const real = provider.deleteRoom.bind(provider);
      const seen: { open: number; state: Record<string, string> }[] = [];
      vi.spyOn(provider, 'deleteRoom').mockImplementation(async (name) => {
        const open = (await http.harness.adminPool.query(openTransactions)).rowCount ?? 0;
        const { rows } = await http.harness.adminPool.query<Record<string, string>>(
          `SELECT s.status AS session, a.status AS appointment, a.visit_mode AS mode
             FROM video_sessions s JOIN appointments a ON a.id = s.appointment_id WHERE s.id = $1`,
          [visit.id],
        );
        seen.push({ open, state: rows[0] });
        return real(name);
      });
      const before = provider.calls.length;
      const request =
        action === 'End'
          ? http.call('post', `${visit.staff}/end`, doctor.cookie)
          : action === 'convert'
            ? convert(visit)
            : http.call(
                'post',
                `${visit.path}/${action}`,
                action === 'complete'
                  ? doctor.cookie
                  : action === 'no-show'
                    ? receptionist.cookie
                    : owner.cookie,
              );
      if (action === 'cancel') void request.send({ reasonCode: 'other' });
      const response = await request;
      expect(response.status, JSON.stringify(response.body)).toBeLessThan(300);
      expect(provider.calls.slice(before)).toEqual([{ step: 'delete', name: visit.name }]);
      expect(seen).toHaveLength(1);
      expect(seen[0].open).toBe(0);
      expect(seen[0].state).toMatchObject(
        {
          End: { session: 'ended' },
          cancel: { appointment: 'cancelled' },
          'no-show': { appointment: 'no_show' },
          complete: { appointment: 'completed' },
          convert: { mode: 'in_person' },
        }[action],
      );
      expect(rooms().has(visit.name)).toBe(false);
    },
  );

  it('F4-D2 one room write per join, 404 deletion is idempotent, a failed End stays committed and the next token request retries, all outside transactions', async () => {
    const { sim } = useSim();
    const visit = await book();
    const linked = await linkedPatientCookie();
    clock.set(visit.opens);
    await http.call('post', `${visit.staff}/token`, doctor.cookie).expect(200);
    expect(sim.log).toEqual([
      'POST /v1/rooms/<name> 404',
      'POST /v1/rooms 200',
      'POST /v1/meeting-tokens 200',
    ]);
    expect(sim.rooms.get(visit.name)).toEqual({
      exp: seconds(visit.closes),
      eject_at_room_exp: true,
      enable_recording: false,
      enable_screenshare: false,
      enable_chat: false,
    });
    sim.log.length = 0;
    const { body } = await http.call('post', `${visit.portal}/token`, linked).expect(200);
    expect(sim.log).toEqual(['POST /v1/rooms/<name> 200', 'POST /v1/meeting-tokens 200']);
    const patientToken = new URL(body.roomUrl).searchParams.get('t')!;
    expect(sim.joinable(patientToken)).toBe(true);

    sim.log.length = 0;
    sim.failDeletes = 1;
    const failed = await http.call('post', `${visit.staff}/end`, doctor.cookie).expect(503);
    expect(failed.body.code).toBe('DAILY_UNAVAILABLE');
    expect(failed.text).not.toContain(visit.name);
    const { rows } = await http.harness.adminPool.query(
      'SELECT status FROM video_sessions WHERE id = $1',
      [visit.id],
    );
    expect(rows[0].status).toBe('ended');
    expect(sim.joinable(patientToken)).toBe(true);
    await http.call('post', `${visit.portal}/token`, linked).expect(409);
    expect(sim.joinable(patientToken)).toBe(false);
    await http.call('post', `${visit.staff}/end`, doctor.cookie).expect(204);
    await http.call('post', `${visit.portal}/token`, linked).expect(409);
    await http.call('post', `${visit.staff}/token`, doctor.cookie).expect(409);
    expect(sim.log).toEqual([
      'DELETE /v1/rooms/<name> 502',
      'DELETE /v1/rooms/<name> 200',
      'DELETE /v1/rooms/<name> 404',
      'DELETE /v1/rooms/<name> 404',
      'DELETE /v1/rooms/<name> 404',
    ]);
    expect(sim.rooms.size).toBe(0);
    expect(sim.openTransactionsSeen.every((count) => count === 0)).toBe(true);
    expect(
      (await http.harness.adminPool.query("SELECT 1 FROM audit_logs WHERE action = 'video.end'"))
        .rowCount,
    ).toBe(1);
  });

  it('F4-D3 first-join creation failure logs only allowlisted create-room fields, without key or room name', async () => {
    const { sim } = useSim();
    sim.failCreate = true;
    const visit = await book();
    clock.set(visit.opens);
    const warn = vi.spyOn(logger, 'warn');
    const response = await http.call('post', `${visit.staff}/token`, doctor.cookie).expect(503);
    expect(response.body.code).toBe('DAILY_UNAVAILABLE');
    expect(sim.log).toEqual(['POST /v1/rooms/<name> 404', 'POST /v1/rooms 502']);
    const failures = warn.mock.calls.filter(
      ([, message]) => message === 'Video provider request failed',
    );
    expect(failures).toEqual([
      [
        { step: 'create-room', httpStatus: 502, errorName: 'HttpError' },
        'Video provider request failed',
      ],
    ]);
    const logged = JSON.stringify(warn.mock.calls);
    for (const secret of [simKey, visit.name, visit.id, 'synthetic-f4-provider-detail', 'Ffour'])
      expect(logged).not.toContain(secret);
    expect(JSON.stringify(response.body)).not.toMatch(new RegExp(`${visit.name}|${simKey}`));
  });

  it.each(['End', 'conversion'] as const)(
    'F4-R1 %s before the provider update refuses the racing token without recreating the room (10 runs)',
    async (transition) => {
      const { sim, client } = useSim();
      for (let run = 0; run < 10; run += 1) {
        clock.set(initial);
        const visit = await book(11 + run * 10);
        clock.set(visit.opens);
        await http.call('post', `${visit.staff}/token`, doctor.cookie).expect(200);
        const earlier = sim.issue(visit.name);
        sim.log.length = 0;
        let deletedByTransition = false;
        let earlierAdmittedDuringMint = false;
        vi.spyOn(provider, 'ensureRoom').mockImplementationOnce(async (stale) => {
          if (transition === 'End')
            await http.call('post', `${visit.staff}/end`, doctor.cookie).expect(204);
          else await convert(visit).expect(200);
          deletedByTransition = !sim.rooms.has(visit.name) && !sim.joinable(earlier);
          await client.ensureRoom(stale);
        });
        vi.spyOn(provider as VideoProvider, 'issueToken').mockImplementationOnce(
          async (input: DailyToken) => {
            earlierAdmittedDuringMint = sim.joinable(earlier);
            return client.issueToken(input);
          },
        );
        await http
          .call('post', `${visit.staff}/token`, doctor.cookie)
          .expect(transition === 'End' ? 409 : 404);
        expect(deletedByTransition).toBe(true);
        expect(sim.log).toEqual([
          'DELETE /v1/rooms/<name> 200',
          'POST /v1/rooms/<name> 404',
          'DELETE /v1/rooms/<name> 404',
        ]);
        expect(earlierAdmittedDuringMint).toBe(false);
        expect(sim.rooms.has(visit.name)).toBe(false);
        expect(sim.joinable(earlier)).toBe(false);
      }
      expect(sim.openTransactionsSeen.every((count) => count === 0)).toBe(true);
    },
  );

  it('F4-R2 a failed reconcile deletion leaves the old credential refused and retries cleanup', async () => {
    const { sim, client } = useSim();
    const visit = await book();
    const linked = await linkedPatientCookie();
    clock.set(visit.opens);
    await http.call('post', `${visit.staff}/token`, doctor.cookie).expect(200);
    const earlier = sim.issue(visit.name);
    vi.spyOn(provider, 'ensureRoom').mockImplementationOnce(async (stale) => {
      await http.call('post', `${visit.staff}/end`, doctor.cookie).expect(204);
      sim.failDeletes = 1;
      await client.ensureRoom(stale);
    });
    const stale = await http.call('post', `${visit.staff}/token`, doctor.cookie);
    expect(stale.status).toBe(503);
    clock.set(new Date(visit.closes.getTime() - 1000));
    expect(sim.rooms.has(visit.name)).toBe(false);
    expect(sim.joinable(earlier)).toBe(false);
    expect(sim.log.slice(3)).toEqual([
      'DELETE /v1/rooms/<name> 200',
      'POST /v1/rooms/<name> 404',
      'DELETE /v1/rooms/<name> 502',
      'DELETE /v1/rooms/<name> 404',
    ]);
    clock.set(new Date(visit.opens.getTime() + MINUTE));
    await http.call('post', `${visit.portal}/token`, linked).expect(409);
    expect(sim.log.at(-1)).toBe('DELETE /v1/rooms/<name> 404');
    expect(sim.joinable(earlier)).toBe(false);
  });

  it('F4-R3 concurrent token requests and End, 10 runs each: the room always ends deleted and earlier credentials refused', async () => {
    const { sim } = useSim();
    const linked = await linkedPatientCookie();
    const statuses: number[] = [];
    for (let run = 0; run < 10; run += 1) {
      clock.set(initial);
      const visit = await book(11 + run * 10);
      clock.set(visit.opens);
      await http.call('post', `${visit.staff}/token`, doctor.cookie).expect(200);
      const earlier = sim.issue(visit.name);
      const [patientJoin, doctorJoin, end] = await Promise.all([
        http.call('post', `${visit.portal}/token`, linked),
        http.call('post', `${visit.staff}/token`, doctor.cookie),
        http.call('post', `${visit.staff}/end`, doctor.cookie),
      ]);
      statuses.push(patientJoin.status, doctorJoin.status);
      expect(end.status).toBe(204);
      expect([200, 409]).toContain(patientJoin.status);
      expect([200, 409]).toContain(doctorJoin.status);
      expect(sim.rooms.has(visit.name)).toBe(false);
      expect(sim.joinable(earlier)).toBe(false);
    }
    // Open-transaction counts are not asserted here: the concurrent End holds its own transaction.
    expect(statuses).toHaveLength(20);
  });

  it('F4-F1 the fake rejects non-future room exp and nbf, inverted windows and unknown-room tokens, and accepts repeated deletion', async () => {
    const now = new Date('2031-09-09T10:00:00.000Z');
    const fake = new FakeDailyClient(new FakeClock(now));
    const t = seconds(now);
    const room = (nbf: number | null | undefined, exp: number, name = 'f4room'): DailyRoom => ({
      name,
      privacy: 'private',
      properties: {
        ...(nbf === undefined ? {} : { nbf }),
        exp,
        eject_at_room_exp: true,
        enable_recording: false,
        enable_screenshare: false,
        enable_chat: false,
      },
    });
    for (const [nbf, exp] of [
      [undefined, t],
      [undefined, t - 1],
      [null, t + 60],
      [t, t + 60],
      [t - 1, t + 60],
      [t + 60, t + 60],
      [t + 61, t + 60],
    ] as const)
      await expect(fake.ensureRoom(room(nbf, exp)), `${nbf}/${exp}`).rejects.toMatchObject({
        status: 503,
      });
    await expect(
      fake.issueToken({
        room_name: 'f4room',
        exp: t + 60,
        eject_at_token_exp: true,
        is_owner: false,
        user_name: 'Patient',
      }),
    ).rejects.toMatchObject({ status: 503 });
    await fake.ensureRoom(room(undefined, t + 60));
    const token = fake.mint({
      room_name: 'f4room',
      exp: t + 60,
      eject_at_token_exp: true,
      is_owner: false,
      user_name: 'Patient',
    });
    await expect(fake.updateRoom(room(undefined, t))).rejects.toMatchObject({ status: 503 });
    expect(fake.accepts(token, 'f4room')).toBe(true);
    await fake.deleteRoom('f4room');
    await fake.deleteRoom('f4room');
    await fake.deleteRoom('never-created');
    expect(fake.accepts(token, 'f4room')).toBe(false);
    await fake.updateRoom(room(undefined, t));
    await fake.ensureRoom(room(undefined, t + 60));
    expect(fake.accepts(token, 'f4room')).toBe(true);
  });

  it('F4-F2 the simulated Daily rejects the old same-second expiry like the owner saw, so the old closing would 503', async () => {
    const { sim, client } = useSim();
    clock.set(new Date('2031-09-09T10:00:00.000Z'));
    const now = seconds(clock.now());
    sim.rooms.set('f4room', { nbf: null, exp: now + 600 });
    const expired: DailyRoom = {
      name: 'f4room',
      privacy: 'private',
      properties: {
        nbf: now - 1,
        exp: now,
        eject_at_room_exp: true,
        enable_recording: false,
        enable_screenshare: false,
        enable_chat: false,
      },
    };
    await expect(client.updateRoom(expired)).rejects.toMatchObject({ status: 503 });
    expect(sim.log).toEqual(['POST /v1/rooms/<name> 400']);
  });

  it('F4-C1 real mode needs key and domain, the host template loads for API and worker, and production refuses fake', () => {
    const base = { DATABASE_URL: 'postgresql://clinic_app:local@127.0.0.1/clinik_test' };
    expect(() => loadApiConfig({ ...base, NODE_ENV: 'production' })).toThrow('DAILY_API_KEY');
    expect(() => loadApiConfig({ ...base, NODE_ENV: 'production', DAILY_API_KEY: ' ' })).toThrow(
      'DAILY_API_KEY',
    );
    expect(() => loadApiConfig({ ...base, DAILY_MODE: 'real' })).toThrow('DAILY_API_KEY');
    expect(() => loadApiConfig({ ...base, DAILY_MODE: 'real', DAILY_API_KEY: 'k' })).toThrow(
      'DAILY_DOMAIN',
    );
    expect(() => loadApiConfig({ ...base, DAILY_MODE: 'Fake' })).toThrow();
    expect(
      loadApiConfig({
        ...base,
        DAILY_MODE: 'real',
        DAILY_API_KEY: 'k',
        DAILY_DOMAIN: 'f4.daily.co',
      }),
    ).toMatchObject({ DAILY_MODE: 'real', DAILY_DOMAIN: 'f4.daily.co' });

    const template = parseEnv(
      readFileSync(new URL('../../../../.env.host.example', import.meta.url), 'utf8'),
    ) as NodeJS.ProcessEnv;
    for (const NODE_ENV of ['development', 'test'])
      expect(loadApiConfig({ ...template, NODE_ENV })).toMatchObject({
        DAILY_MODE: 'fake',
        DAILY_API_KEY: undefined,
        DAILY_DOMAIN: undefined,
      });
    expect(loadWorkerConfig({ ...template, NODE_ENV: 'development' }).WORKER_DATABASE_URL).toBe(
      template.WORKER_DATABASE_URL,
    );

    expect(() => loadApiConfig({ ...base, NODE_ENV: 'production', DAILY_MODE: 'fake' })).toThrow(
      'DAILY_MODE',
    );
  });
});

import { randomUUID } from 'node:crypto';
import pino from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditWriter } from '../../src/core/audit';
import { DATABASE, type DatabaseConnection } from '../../src/core/db/database.module';
import { DomainEventBus } from '../../src/core/events';
import { logger } from '../../src/core/logging/logger';
import { SessionService } from '../../src/modules/identity/core';
import { organizationA } from '../db/harness';
import { FakeClock } from '../helpers/fake-clock';
import {
  type M2aHttp,
  orgPath,
  pendingPatient,
  primaryBranch,
  secondaryBranch,
  startM2aHttp,
} from '../helpers/m2a-http';

// Review probes for M2c (final review). Synthetic data only.
const path = `${orgPath()}/appointments`;
const seriesPath = `${orgPath()}/appointment-series`;
const reason = 'Synthetic-review-reason-7f3a';
const mondaySlots = [
  '2026-03-23T09:00:00.000Z',
  '2026-03-23T09:30:00.000Z',
  '2026-03-23T10:00:00.000Z',
  '2026-03-23T10:30:00.000Z',
  '2026-03-30T08:00:00.000Z',
];
const clock = new FakeClock();
let http: M2aHttp;
type Staff = Awaited<ReturnType<M2aHttp['member']>>;
type Doctor = Staff & { doctorId: string };
let owner: Staff;
let receptionist: Staff;
let doctor: Doctor;
let colleague: Doctor;
let patientId: string;

async function addDoctor() {
  const member = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
  const doctorId = randomUUID();
  await http.harness.adminPool.query(
    'INSERT INTO doctors (id, organization_id, user_id, display_name) VALUES ($1, $2, $3, $4)',
    [doctorId, organizationA, member.id, 'Fixture Doctor'],
  );
  return { ...member, doctorId };
}

async function refresh(user: Staff) {
  const session = await http.app.get(SessionService).create(user.id, { ip: null, userAgent: null });
  user.cookie = `__Host-session=${session.rawToken}`;
}

function booking(overrides: Record<string, unknown> = {}) {
  return {
    doctorId: doctor.doctorId,
    patientId,
    branchId: primaryBranch,
    startsAt: mondaySlots[0],
    visitMode: 'in_person',
    reason,
    ...overrides,
  };
}
function single(cookie: string, body = booking(), key: string = randomUUID()) {
  return http.call('post', path, cookie).set('Idempotency-Key', key).send(body);
}
function series(cookie: string, overrides: Record<string, unknown> = {}) {
  return http.call('post', seriesPath, cookie).send({
    doctorId: doctor.doctorId,
    patientId,
    branchId: primaryBranch,
    firstStartsAt: mondaySlots[0],
    visitMode: 'in_person',
    frequency: 'weekly',
    occurrences: 3,
    reason,
    ...overrides,
  });
}
async function slotStarts(from: string, to: string) {
  const { body } = await http
    .call('get', `${orgPath()}/branches/${primaryBranch}/slots`, owner.cookie)
    .query({ doctorId: doctor.doctorId, from, to })
    .expect(200);
  return (body.items as { startsAt: string }[]).map(({ startsAt }) => startsAt);
}

describe('M2c review probes', () => {
  beforeAll(async () => {
    http = await startM2aHttp(clock);
  }, 180_000);

  beforeEach(async () => {
    clock.set(new Date('2026-03-22T08:00:00Z'));
    await http.seed();
    const { adminPool } = http.harness;
    await adminPool.query("UPDATE branches SET timezone = 'Europe/London' WHERE id = $1", [
      primaryBranch,
    ]);
    owner = await http.member([{ role: 'org_owner', branchId: null }]);
    receptionist = await http.member([{ role: 'receptionist', branchId: primaryBranch }]);
    doctor = await addDoctor();
    colleague = await addDoctor();
    patientId = await pendingPatient(http.harness, organizationA, 'Fixture', 'Patient');
    await adminPool.query("UPDATE patients SET email = 'patient@example.test' WHERE id = $1", [
      patientId,
    ]);
    await adminPool.query(
      `INSERT INTO availability_rules
       (organization_id, doctor_id, branch_id, iso_weekday, start_minute, end_minute, slot_minutes, effective_from)
       VALUES ($1, $2, $4, 1, 540, 660, 30, '2026-03-21'), ($1, $3, $4, 1, 540, 660, 30, '2026-03-21')`,
      [organizationA, doctor.doctorId, colleague.doctorId, primaryBranch],
    );
  });

  afterAll(async () => {
    await http?.close();
  });

  it('R1: five 20-way collision trials each give exactly 1x201 and 19x409 SLOT_TAKEN, never 5xx', async () => {
    const trials: string[] = [];
    for (const startsAt of mondaySlots) {
      const results = await Promise.all(
        Array.from({ length: 20 }, () => single(receptionist.cookie, booking({ startsAt }))),
      );
      const statuses = results.map(({ status }) => status);
      const codes = results.filter(({ status }) => status === 409).map(({ body }) => body.code);
      trials.push(
        `${startsAt}: 201x${statuses.filter((s) => s === 201).length} 409x${codes.filter((c) => c === 'SLOT_TAKEN').length} other=${JSON.stringify(statuses.filter((s) => s !== 201 && s !== 409))}`,
      );
      expect(statuses.sort()).toEqual([201, ...Array<number>(19).fill(409)]);
      expect(codes).toEqual(Array<string>(19).fill('SLOT_TAKEN'));
    }
    console.info(`R1 trials\n${trials.join('\n')}`);
    const { rows } = await http.harness.adminPool.query('SELECT id FROM appointments');
    expect(rows).toHaveLength(5);
  });

  it('R2: 20 parallel same key + body -> one row and 20 identical responses; different body -> 422', async () => {
    const key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => single(receptionist.cookie, booking(), key)),
    );
    console.info(
      `R2 statuses ${JSON.stringify(results.map(({ status }) => status))} bodies-distinct=${new Set(results.map(({ body }) => JSON.stringify(body))).size}`,
    );
    expect(results.map(({ status }) => status)).toEqual(Array<number>(20).fill(201));
    expect(new Set(results.map(({ body }) => JSON.stringify(body))).size).toBe(1);
    const counts = await http.harness.adminPool.query(
      'SELECT (SELECT count(*) FROM appointments)::int AS a, (SELECT count(*) FROM idempotency_keys)::int AS k',
    );
    expect(counts.rows[0]).toEqual({ a: 1, k: 1 });
    await single(receptionist.cookie, booking({ startsAt: mondaySlots[1] }), key)
      .expect(422)
      .expect(({ body }) => expect(body.code).toBe('IDEMPOTENCY_KEY_REUSED'));
  });

  it('R3: a key whose first attempt failed with 409 stores nothing and re-attempts on retry (DATABASE_DESIGN §9)', async () => {
    const first = await single(owner.cookie).expect(201);
    const key = randomUUID();
    await single(receptionist.cookie, booking(), key)
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('SLOT_TAKEN'));
    const stored = await http.harness.adminPool.query(
      'SELECT 1 FROM idempotency_keys WHERE idempotency_key = $1',
      [key],
    );
    expect(stored.rows).toHaveLength(0);
    // Same key + body while the slot is still taken -> re-attempted, still 409 (not a replay of a stored 409).
    await single(receptionist.cookie, booking(), key).expect(409);
    await http
      .call('post', `${path}/${first.body.id}/cancel`, owner.cookie)
      .send({ reasonCode: 'other' })
      .expect(200);
    const retried = await single(receptionist.cookie, booking(), key).expect(201);
    const replay = await single(receptionist.cookie, booking(), key).expect(201);
    expect(replay.body).toEqual(retried.body);
    expect(retried.body.id).not.toBe(first.body.id);
  });

  it('R4: same patient with two doctors in parallel -> exactly one success (4 trials)', async () => {
    for (const startsAt of mondaySlots.slice(0, 4)) {
      const results = await Promise.all([
        single(receptionist.cookie, booking({ startsAt })),
        single(receptionist.cookie, booking({ startsAt, doctorId: colleague.doctorId })),
      ]);
      const summary = results.map(({ status, body }) => `${status}:${body.code ?? 'ok'}`).sort();
      console.info(`R4 ${startsAt} ${summary.join(' ')}`);
      expect(summary).toEqual(['201:ok', '409:PATIENT_DOUBLE_BOOKED']);
    }
  });

  it('R5: cancelled and no_show free the slot, override bookings block slots, reschedule excludes itself', async () => {
    const a = await single(owner.cookie).expect(201);
    expect(await slotStarts('2026-03-23T08:00:00Z', '2026-03-23T11:00:00Z')).not.toContain(
      mondaySlots[0],
    );
    await http
      .call('post', `${path}/${a.body.id}/cancel`, owner.cookie)
      .send({ reasonCode: 'other' })
      .expect(200);
    expect(await slotStarts('2026-03-23T08:00:00Z', '2026-03-23T11:00:00Z')).toContain(
      mondaySlots[0],
    );
    // Override of 45 minutes at 10:00 blocks the 10:00 and 10:30 slots.
    const over = await single(
      owner.cookie,
      booking({ startsAt: mondaySlots[2], override: { durationMinutes: 45 } }),
    ).expect(201);
    const after = await slotStarts('2026-03-23T08:00:00Z', '2026-03-23T11:00:00Z');
    expect(after).not.toContain(mondaySlots[2]);
    expect(after).not.toContain(mondaySlots[3]);
    // Reschedule onto its own current start succeeds (excludes itself).
    await http
      .call('post', `${path}/${over.body.id}/reschedule`, owner.cookie)
      .set('If-Match', '1')
      .send({ startsAt: mondaySlots[2], override: { durationMinutes: 45 } })
      .expect(200)
      .expect(({ body }) => expect(body.version).toBe(2));
    // A no-show releases its overlap, so a new future override can start within that interval.
    const b = await single(owner.cookie, booking({ startsAt: mondaySlots[0] })).expect(201);
    clock.set(new Date('2026-03-23T09:01:00Z'));
    await refresh(owner);
    await refresh(receptionist);
    await http.call('post', `${path}/${b.body.id}/no-show`, receptionist.cookie).expect(200);
    await single(
      owner.cookie,
      booking({ startsAt: mondaySlots[0], override: { durationMinutes: 30 } }),
    )
      .expect(422)
      .expect(({ body }) => expect(body.code).toBe('APPOINTMENT_IN_PAST'));
    expect(await slotStarts('2026-03-23T09:01:00Z', '2026-03-23T11:00:00Z')).toContain(
      mondaySlots[1],
    );
    await single(
      owner.cookie,
      booking({ startsAt: '2026-03-23T09:10:00Z', override: { durationMinutes: 45 } }),
    ).expect(201);
    expect(await slotStarts('2026-03-23T09:01:00Z', '2026-03-23T11:00:00Z')).not.toContain(
      mondaySlots[1],
    );
  });

  it('R6: event handlers use context.tx only (no pool.connect) for booked/rescheduled/cancelled/series', async () => {
    const bus = http.app.get(DomainEventBus);
    const pool = http.app.get<DatabaseConnection>(DATABASE).pool;
    const audit = http.app.get(AuditWriter);
    const emit = bus.emit.bind(bus);
    const seen: string[] = [];
    const spy = vi.spyOn(bus, 'emit').mockImplementation(async (type, event, context) => {
      const connect = vi.spyOn(pool, 'connect');
      const record = vi.spyOn(audit, 'record');
      try {
        await emit(type, event, context);
        expect(connect).not.toHaveBeenCalled();
        for (const [, tx] of record.mock.calls) expect(tx).toBe(context.tx);
        seen.push(type);
      } finally {
        record.mockRestore();
        connect.mockRestore();
      }
    });
    try {
      const { body } = await single(owner.cookie).expect(201);
      await http
        .call('post', `${path}/${body.id}/reschedule`, owner.cookie)
        .set('If-Match', '1')
        .send({ startsAt: mondaySlots[1] })
        .expect(200);
      await http
        .call('post', `${path}/${body.id}/cancel`, owner.cookie)
        .send({ reasonCode: 'other' })
        .expect(200);
      await series(owner.cookie, { occurrences: 2 }).expect(201);
    } finally {
      spy.mockRestore();
    }
    expect(seen).toEqual([
      'appointment.booked',
      'appointment.rescheduled',
      'appointment.cancelled',
      'appointment.booked',
      'appointment.booked',
    ]);
  });

  it('R7: the reason never reaches logs, audit metadata, notification payloads or URLs (incl. a 409)', async () => {
    const stream = (logger as unknown as Record<symbol, { write: (s: string) => unknown }>)[
      pino.symbols.streamSym
    ];
    const lines: string[] = [];
    const level = logger.level;
    logger.level = 'trace';
    const write = vi.spyOn(stream, 'write').mockImplementation((chunk: string) => {
      lines.push(String(chunk));
      return true;
    });
    try {
      const { body } = await single(owner.cookie).expect(201);
      await single(receptionist.cookie).expect(409);
      await http
        .call('post', `${path}/${body.id}/reschedule`, owner.cookie)
        .set('If-Match', '1')
        .send({ startsAt: mondaySlots[1] })
        .expect(200);
      await http
        .call('post', `${path}/${body.id}/cancel`, owner.cookie)
        .send({ reasonCode: 'other' })
        .expect(200);
      await series(owner.cookie, { occurrences: 2, firstStartsAt: mondaySlots[2] }).expect(201);
    } finally {
      write.mockRestore();
      logger.level = level;
    }
    console.info(`R7 captured ${lines.length} log lines`);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toContain(reason);
    const { adminPool } = http.harness;
    const audit = await adminPool.query('SELECT metadata FROM audit_logs');
    expect(JSON.stringify(audit.rows)).not.toContain(reason);
    const outbox = await adminPool.query<{ template: string; payload: Record<string, unknown> }>(
      'SELECT template, payload, dedupe_key FROM notifications',
    );
    expect(outbox.rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(outbox.rows)).not.toContain(reason);
    expect(
      outbox.rows.filter(({ template }) => template === 'appointment.series_confirmation'),
    ).toHaveLength(1);
    for (const { template, payload } of outbox.rows)
      expect(Object.keys(payload).sort()).toEqual(
        template === 'appointment.series_confirmation'
          ? ['branchName', 'doctorName', 'occurrences', 'seriesId']
          : [
              'appointmentId',
              'branchId',
              'branchName',
              'date',
              'doctorId',
              'doctorName',
              'patientId',
              'time',
            ],
      );
    const keys = await adminPool.query('SELECT response_body FROM idempotency_keys');
    expect(JSON.stringify(keys.rows)).not.toContain(reason);
  });

  it('R8: series bounds 2..12, exact multi-conflict list, cancel scope=future touches only future active', async () => {
    await series(owner.cookie, { occurrences: 1 }).expect(400);
    await series(owner.cookie, { occurrences: 13 }).expect(400);
    await single(owner.cookie, booking({ startsAt: '2026-03-30T08:00:00Z' })).expect(201);
    await single(owner.cookie, booking({ startsAt: '2026-04-13T08:00:00Z' })).expect(201);
    await series(owner.cookie, { occurrences: 4 })
      .expect(409)
      .expect(({ body }) =>
        expect(body.conflicts).toEqual([
          { startsAt: '2026-03-30T08:00:00.000Z', reason: 'slot_taken' },
          { startsAt: '2026-04-13T08:00:00.000Z', reason: 'slot_taken' },
        ]),
      );
    await http.harness.adminPool.query('DELETE FROM notifications');
    await http.harness.adminPool.query('DELETE FROM appointments');
    const twelve = await series(owner.cookie, { occurrences: 12 }).expect(201);
    expect(twelve.body.appointments).toHaveLength(12);
    await http.harness.adminPool.query('DELETE FROM notifications');
    await http.harness.adminPool.query('DELETE FROM appointments');
    await http.harness.adminPool.query('DELETE FROM appointment_series');
    const four = await series(owner.cookie, { occurrences: 4 }).expect(201);
    const [, , third] = four.body.appointments as { id: string }[];
    await http
      .call('post', `${path}/${third.id}/cancel`, owner.cookie)
      .send({ reasonCode: 'clinic_request' })
      .expect(200);
    clock.set(new Date('2026-03-31T08:30:00Z'));
    await refresh(owner);
    await http
      .call('post', `${seriesPath}/${four.body.id}/cancel?scope=future`, owner.cookie)
      .send({ reasonCode: 'patient_request' })
      .expect(200)
      .expect(({ body }) => expect(body.cancelledCount).toBe(1));
    const { rows } = await http.harness.adminPool.query<{
      status: string;
      cancellation_reason: string | null;
    }>('SELECT status, cancellation_reason FROM appointments ORDER BY starts_at');
    expect(rows).toEqual([
      { status: 'scheduled', cancellation_reason: null },
      { status: 'scheduled', cancellation_reason: null },
      { status: 'cancelled', cancellation_reason: 'clinic_request' },
      { status: 'cancelled', cancellation_reason: 'patient_request' },
    ]);
  });

  it('R9: RC and BM at another branch cannot read or act on a primary-branch appointment', async () => {
    const { body } = await single(owner.cookie).expect(201);
    for (const role of ['receptionist', 'branch_manager'] as const) {
      const other = await http.member([{ role, branchId: secondaryBranch }]);
      await http.call('get', `${path}/${body.id}`, other.cookie).expect(403);
      await http
        .call('post', `${path}/${body.id}/cancel`, other.cookie)
        .send({ reasonCode: 'other' })
        .expect(403);
      await http.call('post', `${path}/${body.id}/check-in`, other.cookie).expect(403);
      await single(other.cookie, booking({ startsAt: mondaySlots[1] })).expect(403);
      const list = await http
        .call('get', path, other.cookie)
        .query({ from: '2026-03-23T00:00:00Z', to: '2026-03-24T00:00:00Z' })
        .expect(200);
      expect(list.body).toEqual([]);
    }
    const platform = await http.member([], organizationA, true);
    await http.call('get', `${path}/${body.id}`, platform.cookie).expect(404);
  });
});

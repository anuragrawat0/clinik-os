import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SessionService } from '../../src/modules/identity/core';
import { organizationA } from '../db/harness';
import { FakeClock } from '../helpers/fake-clock';
import { openAndSignVisit } from '../helpers/m3a-visit';
import {
  type M2aHttp,
  orgPath,
  pendingPatient,
  primaryBranch,
  secondaryBranch,
  startM2aHttp,
} from '../helpers/m2a-http';

const path = `${orgPath()}/appointments`;
const seriesPath = `${orgPath()}/appointment-series`;
const march23 = '2026-03-23T09:00:00.000Z';
const march30 = '2026-03-30T08:00:00.000Z';
const rescheduled = '2026-03-23T09:30:00.000Z';
const april6 = '2026-04-06T08:00:00.000Z';
const unavailableStarts = [
  ['off-grid', '2026-03-23T09:10:00.000Z'],
  ['outside weekly hours', '2026-03-23T12:00:00.000Z'],
] as const;
const reason = 'Synthetic private visit note';
const clock = new FakeClock();
let http: M2aHttp;
type Staff = Awaited<ReturnType<M2aHttp['member']>>;
type Doctor = Staff & { doctorId: string };
let owner: Staff;
let receptionist: Staff;
let doctor: Doctor;
let colleague: Doctor;
let patientId: string;

async function addDoctor(branchId = primaryBranch) {
  const member = await http.member([{ role: 'doctor', branchId }]);
  const doctorId = randomUUID();
  await http.harness.adminPool.query(
    'INSERT INTO doctors (id, organization_id, user_id, display_name) VALUES ($1, $2, $3, $4)',
    [doctorId, organizationA, member.id, 'Fixture Doctor'],
  );
  return { ...member, doctorId };
}

async function refreshSession(user: Staff) {
  const session = await http.app.get(SessionService).create(user.id, { ip: null, userAgent: null });
  return `__Host-session=${session.rawToken}`;
}

function booking(overrides: Record<string, unknown> = {}) {
  return {
    doctorId: doctor.doctorId,
    patientId,
    branchId: primaryBranch,
    startsAt: march23,
    visitMode: 'in_person',
    reason,
    ...overrides,
  };
}
function single(cookie: string, body = booking(), key = randomUUID() as string) {
  return http.call('post', path, cookie).set('Idempotency-Key', key).send(body);
}
function series(cookie: string, overrides: Record<string, unknown> = {}) {
  return http.call('post', seriesPath, cookie).send({
    doctorId: doctor.doctorId,
    patientId,
    branchId: primaryBranch,
    firstStartsAt: march23,
    visitMode: 'in_person',
    frequency: 'weekly',
    occurrences: 3,
    reason,
    ...overrides,
  });
}

async function rows(table: 'appointments' | 'appointment_series' | 'notifications') {
  return (await http.harness.adminPool.query(`SELECT * FROM ${table} ORDER BY created_at, id`))
    .rows;
}

async function notices() {
  return (
    await http.harness.adminPool.query<{
      template: string;
      status: string;
      scheduled_for: Date;
      payload: Record<string, unknown>;
      related_type: string;
      related_id: string;
      dedupe_key: string;
      recipient_email: string;
    }>('SELECT * FROM notifications')
  ).rows;
}

describe('M2c staff appointments', () => {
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

  it('20 parallel bookings yield one 201 and nineteen SLOT_TAKEN conflicts', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => single(receptionist.cookie)),
    );
    expect(results.map(({ status }) => status).sort()).toEqual([
      201,
      ...Array<number>(19).fill(409),
    ]);
    expect(results.filter(({ status }) => status === 409).map(({ body }) => body.code)).toEqual(
      Array<string>(19).fill('SLOT_TAKEN'),
    );
    expect(await rows('appointments')).toHaveLength(1);
  });

  it('F1: concurrent direct inserts for one doctor require the partial EXCLUDE constraint', async () => {
    const { propagateBookingError } =
      await import('../../src/modules/scheduling/appointment-rules');
    const secondPatient = await pendingPatient(http.harness);
    const { appPool } = http.harness;
    const first = await appPool.connect();
    try {
      const second = await appPool.connect();
      try {
        for (const client of [first, second]) {
          await client.query('BEGIN');
          await client.query("SELECT set_config('app.current_org_id', $1, true)", [organizationA]);
        }
        const insert = `INSERT INTO appointments (organization_id, branch_id, doctor_id, patient_id,
          starts_at, ends_at, status, visit_mode, booking_channel, booked_by)
          VALUES ($1, $2, $3, $4, $5, $6, 'scheduled', 'in_person', 'staff', $7)`;
        const values = (patient: string) => [
          organizationA,
          primaryBranch,
          doctor.doctorId,
          patient,
          march23,
          rescheduled,
          owner.id,
        ];
        await first.query(insert, values(patientId));
        const pending = Promise.allSettled([second.query(insert, values(secondPatient))]);
        await first.query('COMMIT');
        const [contender] = await pending;
        expect(contender.status, 'The second insert must be rejected by PostgreSQL').toBe(
          'rejected',
        );
        if (contender.status === 'fulfilled')
          throw new Error('Overlapping appointment was accepted');
        expect(contender.reason).toMatchObject({
          code: '23P01',
          constraint: 'appointments_no_doctor_overlap',
        });
        expect(() => propagateBookingError(contender.reason)).toThrow(
          expect.objectContaining({ status: 409, response: { code: 'SLOT_TAKEN' } }),
        );
      } finally {
        try {
          await second.query('ROLLBACK');
        } finally {
          second.release();
        }
      }
    } finally {
      try {
        await first.query('ROLLBACK');
      } finally {
        first.release();
      }
    }
    expect(await rows('appointments')).toHaveLength(1);
    const { rows: constraints } = await http.harness.adminPool.query(
      `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
       WHERE conrelid = 'public.appointments'::regclass
         AND contype = 'x' AND conname = 'appointments_no_doctor_overlap'`,
    );
    expect(constraints).toEqual([
      {
        definition: expect.stringMatching(
          /EXCLUDE USING gist .*doctor_id.*\bWHERE\b.*status <> ALL.*'cancelled'::text.*'no_show'::text/,
        ),
      },
    ]);
  });

  it.each(unavailableStarts)('F2: rejects %s booking without an override', async (_, startsAt) => {
    await single(owner.cookie, booking({ startsAt }))
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('OUTSIDE_AVAILABILITY'));
    expect(await rows('appointments')).toHaveLength(0);
  });

  it.each(unavailableStarts)(
    'F2: rejects %s reschedule without an override',
    async (_, startsAt) => {
      const { body: booked } = await single(owner.cookie).expect(201);
      await http
        .call('post', `${path}/${booked.id}/reschedule`, owner.cookie)
        .set('If-Match', '1')
        .send({ startsAt })
        .expect(409)
        .expect(({ body }) => expect(body.code).toBe('OUTSIDE_AVAILABILITY'));
      expect(await rows('appointments')).toEqual([
        expect.objectContaining({ starts_at: new Date(march23), version: 1 }),
      ]);
    },
  );

  it('replays 20 identical responses, rejects different bodies and overwrites an expired key', async () => {
    const key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => single(receptionist.cookie, booking(), key)),
    );
    expect(results.every(({ status }) => status === 201)).toBe(true);
    expect(results.map(({ body }) => body)).toEqual(Array(20).fill(results[0].body));
    expect(results[0].body).toEqual({ id: expect.any(String), status: 'scheduled', version: 1 });
    expect(await rows('appointments')).toHaveLength(1);
    await single(receptionist.cookie, booking({ startsAt: rescheduled }), key)
      .expect(422)
      .expect(({ body }) => {
        expect(body.code).toBe('IDEMPOTENCY_KEY_REUSED');
      });
    await http.harness.adminPool.query(
      "UPDATE idempotency_keys SET created_at = '2026-03-19T00:00Z', expires_at = '2026-03-20T00:00Z' WHERE idempotency_key = $1",
      [key],
    );
    await single(receptionist.cookie, booking({ startsAt: rescheduled }), key).expect(201);
    expect(await rows('appointments')).toHaveLength(2);
  });

  it.each([
    ['without an override', {}],
    ['with an override', { override: { durationMinutes: 30 } }],
  ] as const)(
    'F6: booking and reschedule reject starts at or before now %s',
    async (_, options) => {
      const { body: booked } = await single(owner.cookie).expect(201);
      const now = clock.now().getTime();
      for (const instant of [now - 1, now]) {
        const startsAt = new Date(instant).toISOString();
        await single(owner.cookie, booking({ startsAt, ...options }))
          .expect(422)
          .expect(({ body }) => expect(body.code).toBe('APPOINTMENT_IN_PAST'));
        await http
          .call('post', `${path}/${booked.id}/reschedule`, owner.cookie)
          .set('If-Match', '1')
          .send({ startsAt, ...options })
          .expect(422)
          .expect(({ body }) => expect(body.code).toBe('APPOINTMENT_IN_PAST'));
      }
      expect(await rows('appointments')).toEqual([
        expect.objectContaining({ id: booked.id, starts_at: new Date(march23), version: 1 }),
      ]);
    },
  );

  it('requires the idempotency header and prevents patient overlap across doctors', async () => {
    await http
      .call('post', path, owner.cookie)
      .send(booking())
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
      });
    await single(owner.cookie).expect(201);
    await single(owner.cookie, booking({ doctorId: colleague.doctorId }))
      .expect(409)
      .expect(({ body }) => {
        expect(body.code).toBe('PATIENT_DOUBLE_BOOKED');
      });
  });

  it('lists only the conflicting occurrence and rolls back the series', async () => {
    await single(owner.cookie, booking({ startsAt: march30 })).expect(201);
    await series(owner.cookie)
      .expect(409)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          code: 'SERIES_CONFLICT',
          conflicts: [{ startsAt: march30, reason: 'slot_taken' }],
        });
      });
    expect(await rows('appointment_series')).toHaveLength(0);
    expect(await rows('appointments')).toHaveLength(1);
    expect(await notices()).toHaveLength(2);
  });

  it('F5: writes one series confirmation and one reminder per eligible occurrence', async () => {
    const { body } = await series(owner.cookie).expect(201);
    const outbox = await notices();
    expect(outbox.map(({ template }) => template).sort()).toEqual([
      'appointment.reminder_24h',
      'appointment.reminder_24h',
      'appointment.reminder_24h',
      'appointment.series_confirmation',
    ]);
    const confirmation = outbox.find(
      ({ template }) => template === 'appointment.series_confirmation',
    );
    expect(confirmation).toMatchObject({
      related_type: 'appointment_series',
      related_id: body.id,
      dedupe_key: `series_confirmation:${body.id}`,
      recipient_email: 'patient@example.test',
      scheduled_for: clock.now(),
    });
    expect(confirmation?.payload).toEqual({
      seriesId: body.id,
      occurrences: ['2026-03-23', '2026-03-30', '2026-04-06'].map((date) => ({
        date,
        time: '9:00 AM',
      })),
      branchName: 'Primary branch',
      doctorName: 'Fixture Doctor',
    });
    const reminders = outbox.filter(({ template }) => template === 'appointment.reminder_24h');
    expect(reminders.map(({ dedupe_key }) => dedupe_key).sort()).toEqual(
      (body.appointments as { id: string }[]).map(({ id }) => `reminder24h:${id}:1`).sort(),
    );
    expect(JSON.stringify(outbox)).not.toContain(reason);
  });

  it('keeps weekly 9 AM across London DST and cancels future series occurrences', async () => {
    const created = await series(doctor.cookie).expect(201);
    expect(created.body.appointments).toHaveLength(3);
    const starts = await http.harness.adminPool.query<{ starts_at: Date }>(
      'SELECT starts_at FROM appointments ORDER BY starts_at',
    );
    expect(starts.rows.map(({ starts_at }) => starts_at.toISOString())).toEqual([
      march23,
      march30,
      april6,
    ]);
    await http
      .call('post', `${seriesPath}/${created.body.id}/cancel?scope=future`, doctor.cookie)
      .send({ reasonCode: 'patient_request' })
      .expect(200)
      .expect(({ body }) => expect(body.cancelledCount).toBe(3));
    expect((await rows('appointments')).map(({ status }) => status)).toEqual(
      Array(3).fill('cancelled'),
    );
    expect((await rows('appointment_series'))[0].status).toBe('cancelled');
  });

  it('enforces the state machine, including after start and from in-progress', async () => {
    clock.set(new Date('2026-03-23T08:00:00Z'));
    owner.cookie = await refreshSession(owner);
    receptionist.cookie = await refreshSession(receptionist);
    const doctorCookie = await refreshSession(doctor);
    const booked = await single(owner.cookie).expect(201);
    const booked2 = await single(owner.cookie, booking({ startsAt: rescheduled })).expect(201);
    const booked3 = await single(
      owner.cookie,
      booking({ startsAt: '2026-03-23T10:00:00Z' }),
    ).expect(201);
    const booked4 = await single(
      owner.cookie,
      booking({ startsAt: '2026-03-23T10:30:00Z' }),
    ).expect(201);
    const booked5 = await single(
      owner.cookie,
      booking({
        startsAt: '2026-03-23T11:00:00Z',
        override: { durationMinutes: 30 },
      }),
    ).expect(201);
    const booked6 = await single(
      owner.cookie,
      booking({
        startsAt: '2026-03-23T11:30:00Z',
        override: { durationMinutes: 30 },
      }),
    ).expect(201);
    const action = (id: string, name: string, cookie: string) =>
      http.call('post', `${path}/${id}/${name}`, cookie);
    const id = booked.body.id;
    await action(id, 'no-show', receptionist.cookie).expect(409);
    await action(id, 'confirm', owner.cookie).expect(200);
    await action(id, 'check-in', receptionist.cookie).expect(200);
    await action(id, 'complete', doctorCookie).expect(409);
    await http
      .call('post', `${orgPath()}/patients/${patientId}/verify`, receptionist.cookie)
      .expect(200);
    await openAndSignVisit(http.call, `${path}/${id}`, doctorCookie);
    await action(id, 'complete', doctorCookie).expect(200);
    await action(id, 'cancel', owner.cookie).send({ reasonCode: 'other' }).expect(409);
    await action(booked2.body.id, 'cancel', owner.cookie)
      .send({ reasonCode: 'clinic_request' })
      .expect(200);
    await action(booked2.body.id, 'check-in', doctorCookie).expect(409);
    await action(booked3.body.id, 'check-in', doctorCookie).expect(200);
    await openAndSignVisit(http.call, `${path}/${booked3.body.id}`, doctorCookie);
    await action(booked3.body.id, 'complete', doctorCookie).expect(200);
    await action(booked4.body.id, 'confirm', doctorCookie).expect(200);
    await action(booked5.body.id, 'confirm', owner.cookie).expect(200);
    await action(booked5.body.id, 'cancel', owner.cookie)
      .send({ reasonCode: 'doctor_unavailable' })
      .expect(200);
    clock.set(new Date('2026-03-23T11:31:00Z'));
    receptionist.cookie = await refreshSession(receptionist);
    await action(booked4.body.id, 'no-show', receptionist.cookie).expect(200);
    await action(booked6.body.id, 'no-show', receptionist.cookie).expect(200);
  });

  it('reschedules with a version, updates slots and writes only the exact outbox display payload', async () => {
    const { body } = await single(owner.cookie).expect(201);
    const id = body.id;
    const initial = await notices();
    expect(initial).toHaveLength(2);
    const payload = {
      appointmentId: id,
      patientId,
      doctorId: doctor.doctorId,
      branchId: primaryBranch,
      branchName: 'Primary branch',
      doctorName: 'Fixture Doctor',
      date: '2026-03-23',
      time: '9:00 AM',
    };
    expect(initial).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          template: 'appointment.confirmation',
          scheduled_for: clock.now(),
          recipient_email: 'patient@example.test',
          payload,
        }),
        expect.objectContaining({
          template: 'appointment.reminder_24h',
          scheduled_for: new Date('2026-03-22T09:00Z'),
          payload,
          dedupe_key: `reminder24h:${id}:1`,
        }),
      ]),
    );
    const update = () =>
      http.call('post', `${path}/${id}/reschedule`, owner.cookie).send({ startsAt: rescheduled });
    await update()
      .expect(428)
      .expect(({ body }) => expect(body.code).toBe('VERSION_REQUIRED'));
    await update()
      .set('If-Match', '1')
      .expect(200)
      .expect(({ body }) => expect(body.version).toBe(2));
    await update()
      .set('If-Match', '1')
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('VERSION_CONFLICT'));
    const result = await http
      .call('get', `${orgPath()}/branches/${primaryBranch}/slots`, owner.cookie)
      .query({
        doctorId: doctor.doctorId,
        from: '2026-03-23T08:00:00Z',
        to: '2026-03-23T10:00:00Z',
      })
      .expect(200);
    expect((result.body.items as { startsAt: string }[]).map(({ startsAt }) => startsAt)).toEqual([
      march23,
    ]);
    expect(await notices()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ dedupe_key: `reminder24h:${id}:1`, status: 'cancelled' }),
        expect.objectContaining({
          dedupe_key: `reminder24h:${id}:2`,
          status: 'pending',
          scheduled_for: new Date('2026-03-22T09:30Z'),
          payload: { ...payload, time: '9:30 AM' },
        }),
      ]),
    );
    await http
      .call('post', `${path}/${id}/cancel`, owner.cookie)
      .send({ reasonCode: 'other' })
      .expect(200);
    const final = await notices();
    expect(final).toHaveLength(5);
    expect(final).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ dedupe_key: `reminder24h:${id}:2`, status: 'cancelled' }),
        expect.objectContaining({
          template: 'appointment.cancellation',
          scheduled_for: clock.now(),
          payload: { ...payload, time: '9:30 AM' },
        }),
      ]),
    );
    const audit = await http.harness.adminPool.query(
      "SELECT metadata FROM audit_logs WHERE action LIKE 'appointment.%'",
    );
    expect(JSON.stringify(audit.rows)).not.toContain(reason);
  });

  it('skips outbox writes for patients without email or reminders due in the past', async () => {
    await http.harness.adminPool.query('UPDATE patients SET email = NULL WHERE id = $1', [
      patientId,
    ]);
    const response = await single(owner.cookie).expect(201);
    await http
      .call('post', `${path}/${response.body.id}/cancel`, owner.cookie)
      .send({ reasonCode: 'other' })
      .expect(200);
    expect(await notices()).toHaveLength(0);
    clock.set(new Date('2026-03-23T08:45Z'));
    owner.cookie = await refreshSession(owner);
    await http.harness.adminPool.query(
      "UPDATE patients SET email = 'patient@example.test' WHERE id = $1",
      [patientId],
    );
    await single(owner.cookie, booking({ startsAt: rescheduled })).expect(201);
    expect((await notices()).map(({ template }) => template)).toEqual(['appointment.confirmation']);
  });

  it('redacts a colleague’s calendar, tests every doctor-own mutation and denies reception overrides', async () => {
    const response = await single(doctor.cookie).expect(201);
    const id = response.body.id;
    const own = await http.call('get', `${path}/${id}`, doctor.cookie).expect(200);
    expect(own.body.reason).toBe(reason);
    const other = await http.call('get', `${path}/${id}`, colleague.cookie).expect(200);
    expect(other.body).toMatchObject({
      patientName: 'Fixture Patient',
      patientId: null,
      seriesId: null,
      visitMode: null,
      reason: null,
      version: null,
    });
    const calendar = await http
      .call('get', path, colleague.cookie)
      .query({
        branchId: primaryBranch,
        from: '2026-03-23T00:00:00Z',
        to: '2026-03-24T00:00:00Z',
      })
      .expect(200);
    expect(calendar.body[0]).toEqual(other.body);
    await http
      .call('get', path, colleague.cookie)
      .query({
        branchId: secondaryBranch,
        from: '2026-03-23T00:00:00Z',
        to: '2026-03-24T00:00:00Z',
      })
      .expect(403);
    for (const action of ['confirm', 'check-in', 'no-show', 'complete', 'cancel', 'reschedule']) {
      await http
        .call('post', `${path}/${id}/${action}`, colleague.cookie)
        .set('If-Match', '1')
        .send(
          action === 'cancel'
            ? { reasonCode: 'other' }
            : action === 'reschedule'
              ? { startsAt: rescheduled }
              : {},
        )
        .expect(403);
    }
    await single(colleague.cookie, booking({ startsAt: rescheduled })).expect(403);
    await single(
      receptionist.cookie,
      booking({ startsAt: '2026-03-23T12:00:00Z', override: { durationMinutes: 30 } }),
    ).expect(403);
    await single(
      doctor.cookie,
      booking({ startsAt: '2026-03-23T12:00:00Z', override: { durationMinutes: 30 } }),
    ).expect(201);
    await series(colleague.cookie, { firstStartsAt: rescheduled }).expect(403);
    const ownSeries = await series(doctor.cookie, { firstStartsAt: rescheduled }).expect(201);
    await http
      .call('post', `${seriesPath}/${ownSeries.body.id}/cancel?scope=future`, colleague.cookie)
      .send({ reasonCode: 'other' })
      .expect(403);
  });

  it('vetoes removing a doctor from a branch with a future appointment and no remaining weekly hours', async () => {
    await single(owner.cookie).expect(201);
    await http.harness.adminPool.query('DELETE FROM availability_rules WHERE doctor_id = $1', [
      doctor.doctorId,
    ]);
    await http
      .call('put', `${orgPath()}/members/${doctor.id}/roles`, owner.cookie)
      .send({ roles: [{ role: 'receptionist', branchId: primaryBranch }] })
      .expect(409)
      .expect(({ body }) => {
        expect(body.code).toBe('DOCTOR_HAS_SCHEDULE');
      });
  });

  it.each(['checked_in', 'in_progress'])(
    'F7: vetoes role removal for a %s appointment after its end',
    async (status) => {
      const { body: booked } = await single(owner.cookie).expect(201);
      const db = http.harness.adminPool;
      await db.query('DELETE FROM availability_rules WHERE doctor_id = $1', [doctor.doctorId]);
      await db.query('UPDATE appointments SET status = $1 WHERE id = $2', [status, booked.id]);
      clock.set(new Date('2026-03-23T11:00:00Z'));
      owner.cookie = await refreshSession(owner);
      await http
        .call('put', `${orgPath()}/members/${doctor.id}/roles`, owner.cookie)
        .send({ roles: [{ role: 'receptionist', branchId: primaryBranch }] })
        .expect(409)
        .expect(({ body }) => expect(body.code).toBe('DOCTOR_HAS_SCHEDULE'));
    },
  );

  it('F11: stores empty and whitespace-only reasons as null for single and series bookings', async () => {
    await single(owner.cookie, booking({ reason: '' })).expect(201);
    await single(owner.cookie, booking({ reason: ' \t\n ', startsAt: rescheduled })).expect(201);
    await series(owner.cookie, { reason: '  ', firstStartsAt: '2026-03-23T10:00:00.000Z' }).expect(
      201,
    );
    expect((await rows('appointments')).map(({ reason }) => reason)).toEqual(Array(5).fill(null));
  });

  it('rejects malformed or overlong date ranges without throwing a server error', async () => {
    const slots = `${orgPath()}/branches/${primaryBranch}/slots`;
    for (const route of [path, slots]) {
      const query = route === slots ? { doctorId: doctor.doctorId } : {};
      for (const to of ['2026-03-24T08:00Z', '2026-05-24T08:00:00Z']) {
        await http
          .call('get', route, owner.cookie)
          .query({ ...query, from: march23, to })
          .expect(400)
          .expect(({ body }) => expect(body.code).toBe('INVALID_REQUEST'));
      }
    }
  });
});

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import pino from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditWriter } from '../../src/core/audit';
import { DATABASE, type DatabaseConnection } from '../../src/core/db/database.module';
import { logger } from '../../src/core/logging/logger';
import { runInTenant } from '../../src/core/jobs/run-in-tenant';
import { SessionService } from '../../src/modules/identity/core';
import { NotificationDelivery } from '../../src/modules/notifications/notification-delivery';
import { organizationA, organizationB } from '../db/harness';
import { FakeClock } from '../helpers/fake-clock';
import { openAndSignVisit } from '../helpers/m3a-visit';
import {
  foreignBranch,
  type M2aHttp,
  orgPath,
  pendingPatient,
  primaryBranch,
  startM2aHttp,
} from '../helpers/m2a-http';

// M2 audit probes (2026-12-07). Synthetic data only. Probes named FINDING are expected to fail
// on the audited code; the others are regression guards.
const clock = new FakeClock();
const appointments = `${orgPath()}/appointments`;
const seriesPath = `${orgPath()}/appointment-series`;
const slot = (minute: 0 | 30 | 60 | 90, day = '2026-03-23') =>
  new Date(Date.parse(`${day}T09:00:00.000Z`) + minute * 60_000).toISOString();
const synthetic = {
  firstName: 'Quillon',
  lastName: 'Marrowfen',
  dateOfBirth: '1988-04-17',
  email: 'marrowfen-probe@example.test',
  phone: '+19875550142',
};
let http: M2aHttp;
type Staff = Awaited<ReturnType<M2aHttp['member']>>;
let owner: Staff;
let receptionist: Staff;
let doctor: Staff & { doctorId: string };
let patientId: string;

async function addDoctor(orgId = organizationA, branchId = primaryBranch) {
  const member = await http.member([{ role: 'doctor', branchId }], orgId);
  const doctorId = randomUUID();
  await http.harness.adminPool.query(
    'INSERT INTO doctors (id, organization_id, user_id, display_name) VALUES ($1, $2, $3, $4)',
    [doctorId, orgId, member.id, 'Fixture Doctor'],
  );
  await http.harness.adminPool.query(
    `INSERT INTO availability_rules
     (organization_id, doctor_id, branch_id, iso_weekday, start_minute, end_minute, slot_minutes, effective_from)
     VALUES ($1, $2, $3, 1, 540, 660, 30, '2026-03-21')`,
    [orgId, doctorId, branchId],
  );
  return { ...member, doctorId };
}

function booking(overrides: Record<string, unknown> = {}) {
  return {
    doctorId: doctor.doctorId,
    patientId,
    branchId: primaryBranch,
    startsAt: slot(0),
    visitMode: 'in_person',
    ...overrides,
  };
}

function book(cookie: string, body = booking()) {
  return http.call('post', appointments, cookie).set('Idempotency-Key', randomUUID()).send(body);
}

// The fake clock also drives session idle expiry, so issue a fresh session after moving it.
async function refresh(user: Staff) {
  const session = await http.app.get(SessionService).create(user.id, { ip: null, userAgent: null });
  user.cookie = `__Host-session=${session.rawToken}`;
}

function captureLogs() {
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
  return {
    lines,
    restore() {
      write.mockRestore();
      logger.level = level;
    },
  };
}

describe('M2 audit probes', () => {
  beforeAll(async () => {
    http = await startM2aHttp(clock);
  }, 180_000);

  afterAll(async () => {
    await http?.close();
  });

  beforeEach(async () => {
    clock.set(new Date('2026-03-22T08:00:00Z'));
    await http.seed();
    owner = await http.member([{ role: 'org_owner', branchId: null }]);
    receptionist = await http.member([{ role: 'receptionist', branchId: primaryBranch }]);
    doctor = await addDoctor();
    patientId = await pendingPatient(http.harness, organizationA, 'Fixture', 'Patient');
  });

  it('M2-R1 FINDING patient and appointment audit rows populate audit_logs.patient_id', async () => {
    const created = await http
      .call('post', `${orgPath()}/patients`, owner.cookie)
      .send({ ...synthetic, email: undefined, phone: undefined })
      .expect(201);
    const id = created.body.id as string;
    await book(owner.cookie, booking({ patientId: id })).expect(201);
    const { rows } = await http.harness.adminPool.query<{ action: string; patient_id: string }>(
      `SELECT action, patient_id FROM audit_logs
       WHERE organization_id = $1 AND action IN ('patient.created', 'appointment.booked')
       ORDER BY id`,
      [organizationA],
    );
    expect(rows.map(({ action }) => action)).toEqual(['patient.created', 'appointment.booked']);
    // DATABASE_DESIGN §9: patient_id "enables who accessed this patient?"; RBAC audit.patient_access.read.
    expect(rows.map(({ patient_id }) => patient_id)).toEqual([id, id]);
    const filtered = await http
      .call('get', `${orgPath()}/audit-logs`, owner.cookie)
      .query({ patientId: id })
      .expect(200);
    expect(filtered.body.items.length).toBeGreaterThanOrEqual(2);
  });

  it('M2-R2 FINDING pg-boss is pinned exactly to 12.38.2 (AS_BUILT lease timestamp relies on it)', () => {
    const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(manifest.dependencies['pg-boss']).toBe('12.38.2');
    const lock = readFileSync(resolve(process.cwd(), '../../pnpm-lock.yaml'), 'utf8');
    expect(lock).toMatch(/\n {6}pg-boss:\n {8}specifier: 12\.38\.2\n {8}version: 12\.38\.2/);
  });

  it('M2-R3 org owner and admin can book and confirm but cannot check in, no-show or complete', async () => {
    const admin = await http.member([{ role: 'org_admin', branchId: null }]);
    const manager = await http.member([{ role: 'branch_manager', branchId: primaryBranch }]);
    for (const [index, actor] of [owner, admin].entries()) {
      const { body } = await book(actor.cookie, booking({ startsAt: slot(index ? 30 : 0) })).expect(
        201,
      );
      await http.call('post', `${appointments}/${body.id}/confirm`, actor.cookie).expect(200);
      clock.set(new Date('2026-03-23T11:00:00Z'));
      await refresh(actor);
      for (const action of ['check-in', 'no-show', 'complete']) {
        const denied = await http
          .call('post', `${appointments}/${body.id}/${action}`, actor.cookie)
          .expect(403);
        expect(denied.body.code).toBe('FORBIDDEN');
      }
      clock.set(new Date('2026-03-22T08:00:00Z'));
      await refresh(actor);
    }
    await refresh(manager);
    await refresh(doctor);
    const { body } = await book(manager.cookie, booking({ startsAt: slot(60) })).expect(201);
    await http.call('post', `${appointments}/${body.id}/check-in`, manager.cookie).expect(200);
    await http.call('post', `${appointments}/${body.id}/complete`, manager.cookie).expect(403);
    await http
      .call('post', `${orgPath()}/patients/${patientId}/verify`, manager.cookie)
      .expect(200);
    await openAndSignVisit(http.call, `${appointments}/${body.id}`, doctor.cookie);
    await http.call('post', `${appointments}/${body.id}/complete`, doctor.cookie).expect(200);
    const { rows } = await http.harness.adminPool.query<{ status: string }>(
      'SELECT status FROM appointments ORDER BY starts_at',
    );
    expect(rows.map(({ status }) => status)).toEqual(['confirmed', 'confirmed', 'completed']);
  });

  it('M2-R4 FINDING a series whose first start is in the past returns 422 APPOINTMENT_IN_PAST like booking (D40)', async () => {
    clock.set(new Date('2026-03-23T09:45:00Z'));
    await refresh(owner);
    const single = await book(owner.cookie, booking({ startsAt: slot(0) })).expect(422);
    expect(single.body.code).toBe('APPOINTMENT_IN_PAST');
    const series = await http.call('post', seriesPath, owner.cookie).send({
      doctorId: doctor.doctorId,
      patientId,
      branchId: primaryBranch,
      firstStartsAt: slot(0),
      visitMode: 'in_person',
      frequency: 'weekly',
      occurrences: 2,
    });
    const { rows } = await http.harness.adminPool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM appointment_series',
    );
    expect(rows[0].n).toBe(0);
    expect({ status: series.status, code: series.body.code }).toEqual({
      status: 422,
      code: 'APPOINTMENT_IN_PAST',
    });
  });

  it('M2-R5 cross-tenant reads and writes on every M2 module return 404 and leave Org B rows unchanged', async () => {
    const { adminPool } = http.harness;
    const foreignDoctor = await addDoctor(organizationB, foreignBranch);
    const foreignPatient = await pendingPatient(http.harness, organizationB, 'Foreign', 'Patient');
    const policyId = randomUUID();
    const exceptionId = randomUUID();
    const seriesId = randomUUID();
    const appointmentId = randomUUID();
    await adminPool.query(
      `INSERT INTO insurance_policies (id, organization_id, patient_id, payer_name, member_id)
       VALUES ($1, $2, $3, 'Synthetic payer', 'M-1')`,
      [policyId, organizationB, foreignPatient],
    );
    await adminPool.query(
      `INSERT INTO availability_exceptions (id, organization_id, doctor_id, branch_id, kind, starts_at, ends_at, created_by)
       VALUES ($1, $2, $3, NULL, 'unavailable', '2026-04-01T09:00Z', '2026-04-01T10:00Z', $4)`,
      [exceptionId, organizationB, foreignDoctor.doctorId, foreignDoctor.id],
    );
    await adminPool.query(
      `INSERT INTO appointment_series (id, organization_id, branch_id, doctor_id, patient_id, frequency,
         occurrences, first_starts_at, duration_minutes, visit_mode, created_by)
       VALUES ($1, $2, $3, $4, $5, 'weekly', 2, '2026-03-30T09:00Z', 30, 'in_person', $6)`,
      [
        seriesId,
        organizationB,
        foreignBranch,
        foreignDoctor.doctorId,
        foreignPatient,
        foreignDoctor.id,
      ],
    );
    await adminPool.query(
      `INSERT INTO appointments (id, organization_id, branch_id, doctor_id, patient_id, series_id,
         visit_mode, starts_at, ends_at, booking_channel, booked_by)
       VALUES ($1, $2, $3, $4, $5, $6, 'in_person', '2026-03-30T09:00Z', '2026-03-30T09:30Z', 'staff', $7)`,
      [
        appointmentId,
        organizationB,
        foreignBranch,
        foreignDoctor.doctorId,
        foreignPatient,
        seriesId,
        foreignDoctor.id,
      ],
    );
    const snapshot = async () =>
      JSON.stringify(
        (
          await adminPool.query(
            `SELECT
              (SELECT json_agg(p ORDER BY id) FROM patients p WHERE organization_id = $1) AS patients,
              (SELECT json_agg(i ORDER BY id) FROM insurance_policies i WHERE organization_id = $1) AS policies,
              (SELECT json_agg(d ORDER BY id) FROM doctors d WHERE organization_id = $1) AS doctors,
              (SELECT json_agg(r ORDER BY id) FROM availability_rules r WHERE organization_id = $1) AS rules,
              (SELECT json_agg(e ORDER BY id) FROM availability_exceptions e WHERE organization_id = $1) AS exceptions,
              (SELECT json_agg(s ORDER BY id) FROM appointment_series s WHERE organization_id = $1) AS series,
              (SELECT json_agg(a ORDER BY id) FROM appointments a WHERE organization_id = $1) AS appointments,
              (SELECT count(*) FROM notifications WHERE organization_id = $1) AS notifications,
              (SELECT count(*) FROM audit_logs WHERE organization_id = $1) AS audits`,
            [organizationB],
          )
        ).rows[0],
      );
    const before = await snapshot();
    const org = orgPath();
    const doctorPath = `${org}/doctors/${foreignDoctor.doctorId}`;
    const probes: [
      string,
      'get' | 'post' | 'put' | 'patch' | 'delete',
      string,
      object?,
      string?,
    ][] = [
      ['patients read', 'get', `${org}/patients/${foreignPatient}`],
      ['patients write', 'patch', `${org}/patients/${foreignPatient}`, { city: 'Probetown' }],
      ['patients verify', 'post', `${org}/patients/${foreignPatient}/verify`, {}],
      [
        'patients deactivate',
        'post',
        `${org}/patients/${foreignPatient}/deactivate`,
        { reasonCode: 'other' },
      ],
      [
        'insurance write',
        'post',
        `${org}/patients/${foreignPatient}/insurance-policies`,
        { payerName: 'Probe payer', memberId: 'P-1', planName: null, groupNumber: null },
      ],
      ['insurance patch', 'patch', `${org}/insurance-policies/${policyId}`, { memberId: 'P-2' }],
      ['doctors read', 'get', doctorPath],
      ['doctors write', 'patch', doctorPath, { registrationNumber: 'R-PROBE' }],
      [
        'availability read',
        'get',
        `${doctorPath}/availability-rules?branchId=${primaryBranch}&on=2026-03-23`,
      ],
      [
        'availability write',
        'put',
        `${doctorPath}/availability-rules`,
        { branchId: primaryBranch, effectiveFrom: '2026-03-23', rules: [] },
      ],
      [
        'exception write',
        'post',
        `${doctorPath}/availability-exceptions`,
        { kind: 'unavailable', startsAt: '2026-04-02T09:00:00Z', endsAt: '2026-04-02T10:00:00Z' },
      ],
      ['exception delete', 'delete', `${doctorPath}/availability-exceptions/${exceptionId}`],
      [
        'slots read',
        'get',
        `${org}/branches/${foreignBranch}/slots?doctorId=${foreignDoctor.doctorId}&from=2026-03-30T00:00:00Z&to=2026-03-31T00:00:00Z`,
      ],
      ['appointments read', 'get', `${appointments}/${appointmentId}`],
      ['appointments confirm', 'post', `${appointments}/${appointmentId}/confirm`, {}],
      [
        'appointments cancel',
        'post',
        `${appointments}/${appointmentId}/cancel`,
        { reasonCode: 'other' },
      ],
      [
        'appointments reschedule',
        'post',
        `${appointments}/${appointmentId}/reschedule`,
        { startsAt: '2026-03-30T10:00:00Z' },
        '1',
      ],
      [
        'appointments book',
        'post',
        appointments,
        {
          doctorId: foreignDoctor.doctorId,
          patientId: foreignPatient,
          branchId: foreignBranch,
          startsAt: '2026-03-30T10:00:00Z',
          visitMode: 'in_person',
        },
      ],
      [
        'series cancel',
        'post',
        `${seriesPath}/${seriesId}/cancel?scope=future`,
        { reasonCode: 'other' },
      ],
    ];
    // Under D39 weekly hours and exceptions are written by doctors or receptionists, not the owner.
    const scheduleWriter = await http.member([{ role: 'receptionist', branchId: primaryBranch }]);
    const outcomes: string[] = [];
    for (const [name, method, path, body, ifMatch] of probes) {
      const actor = /^(availability write|exception )/.test(name) ? scheduleWriter : owner;
      let call = http.call(method, path, actor.cookie);
      if (ifMatch) call = call.set('If-Match', ifMatch);
      if (name === 'appointments book') call = call.set('Idempotency-Key', randomUUID());
      const response = await (body ? call.send(body) : call);
      outcomes.push(`${name} ${response.status} ${response.body.code}`);
    }
    expect(outcomes).toEqual(probes.map(([name]) => `${name} 404 NOT_FOUND`));
    // The Org A owner is not an Org B member, so the Org B prefix is opaque too.
    const foreignOrg = await http
      .call('get', `${orgPath(organizationB)}/appointments/${appointmentId}`, owner.cookie)
      .expect(404);
    expect(foreignOrg.body.code).toBe('NOT_FOUND');
    expect(await snapshot()).toBe(before);
  });

  it('M2-R6 M2 writes and role-change handlers use one connection at a time and audit with the request tx (D31)', async () => {
    const pool = http.app.get<DatabaseConnection>(DATABASE).pool;
    const audit = http.app.get(AuditWriter);
    let active = 0;
    let peak = 0;
    const acquire = () => {
      active++;
      peak = Math.max(peak, active);
    };
    const release = () => {
      active--;
    };
    const untracked: string[] = [];
    const record = vi.spyOn(audit, 'record');
    pool.on('acquire', acquire);
    pool.on('release', release);
    const peaks: Record<string, number> = {};
    const step = async (name: string, run: () => Promise<unknown>) => {
      peak = 0;
      record.mockClear();
      await run();
      peaks[name] = peak;
      for (const [event, tx] of record.mock.calls)
        if (!tx) untracked.push(`${name}:${event.action}`);
    };
    try {
      const org = orgPath();
      const existing = await pendingPatient(
        http.harness,
        organizationA,
        synthetic.firstName,
        'Fen',
      );
      await adminPoolSet(existing, synthetic.dateOfBirth);
      let created = '';
      await step('patient create with acknowledgement', async () => {
        await http.call('post', `${org}/patients`, receptionist.cookie).send(synthetic).expect(409);
        const { body } = await http
          .call('post', `${org}/patients`, receptionist.cookie)
          .send({ ...synthetic, acknowledgeDuplicates: true })
          .expect(201);
        created = body.id;
      });
      await step('patient patch', () =>
        http
          .call('patch', `${org}/patients/${created}`, receptionist.cookie)
          .send({ city: 'Probetown' })
          .expect(200),
      );
      await step('patient mark-duplicate', () =>
        http
          .call('post', `${org}/patients/${existing}/mark-duplicate`, receptionist.cookie)
          .send({ existingPatientId: created })
          .expect(200),
      );
      await step('patient deactivate', () =>
        http
          .call('post', `${org}/patients/${patientId}/deactivate`, owner.cookie)
          .send({ reasonCode: 'other' })
          .expect(200),
      );
      await step('insurance create', () =>
        http
          .call('post', `${org}/patients/${created}/insurance-policies`, receptionist.cookie)
          .send({ payerName: 'Probe payer', memberId: 'P-1', planName: null, groupNumber: null })
          .expect(201),
      );
      await step('doctor registration patch', () =>
        http
          .call('patch', `${org}/doctors/${doctor.doctorId}`, owner.cookie)
          .send({ registrationNumber: 'R-PROBE' })
          .expect(200),
      );
      await step('weekly hours replace', () =>
        http
          .call('put', `${org}/doctors/${doctor.doctorId}/availability-rules`, receptionist.cookie)
          .send({
            branchId: primaryBranch,
            effectiveFrom: '2026-03-22',
            rules: [
              {
                isoWeekday: 1,
                startMinute: 540,
                endMinute: 660,
                slotMinutes: 30,
                visitMode: 'both',
              },
            ],
          })
          .expect(204),
      );
      let exception = '';
      await step('exception create', async () => {
        const { body } = await http
          .call('post', `${org}/doctors/${doctor.doctorId}/availability-exceptions`, doctor.cookie)
          .send({
            kind: 'unavailable',
            branchId: primaryBranch,
            startsAt: '2026-03-24T09:00:00Z',
            endsAt: '2026-03-24T10:00:00Z',
          })
          .expect(201);
        exception = body.id;
      });
      await step('exception delete', () =>
        http
          .call(
            'delete',
            `${org}/doctors/${doctor.doctorId}/availability-exceptions/${exception}`,
            doctor.cookie,
          )
          .expect(204),
      );
      await step('book for the new patient', () =>
        book(receptionist.cookie, booking({ patientId: created, startsAt: slot(0) })).expect(201),
      );
      const colleague = await http.member([{ role: 'receptionist', branchId: primaryBranch }]);
      await step('role change creates a doctor profile (D34)', () =>
        http
          .call('put', `${org}/members/${colleague.id}/roles`, owner.cookie)
          .send({
            roles: [
              { role: 'receptionist', branchId: primaryBranch },
              { role: 'doctor', branchId: primaryBranch },
            ],
          })
          .expect(204),
      );
      await step('role removal vetoed by a future appointment (D38)', async () => {
        const vetoed = await http
          .call('put', `${org}/members/${doctor.id}/roles`, owner.cookie)
          .send({ roles: [{ role: 'receptionist', branchId: primaryBranch }] })
          .expect(409);
        expect(vetoed.body.code).toBe('DOCTOR_HAS_SCHEDULE');
      });
    } finally {
      pool.off('acquire', acquire);
      pool.off('release', release);
      record.mockRestore();
    }
    expect(untracked).toEqual([]);
    expect(
      Object.values(peaks).every((value) => value === 1),
      JSON.stringify(peaks),
    ).toBe(true);
  });

  async function adminPoolSet(id: string, dateOfBirth: string) {
    await http.harness.adminPool.query(
      'UPDATE patients SET date_of_birth = $2, email = $3 WHERE id = $1',
      [id, dateOfBirth, synthetic.email],
    );
  }

  it('M2-R7 patient demographics and search terms stay out of logs, audit rows and the outbox', async () => {
    const org = orgPath();
    const capture = captureLogs();
    let created = '';
    try {
      await http.call('post', `${org}/patients`, receptionist.cookie).send(synthetic).expect(201);
      const duplicate = await http
        .call('post', `${org}/patients`, receptionist.cookie)
        .send(synthetic)
        .expect(409);
      expect(duplicate.body.code).toBe('POSSIBLE_DUPLICATE');
      expect(JSON.stringify(duplicate.body.detail ?? '').includes(synthetic.lastName)).toBe(false);
      const { body } = await http
        .call('post', `${org}/patients`, receptionist.cookie)
        .send({ ...synthetic, acknowledgeDuplicates: true })
        .expect(201);
      created = body.id;
      await http
        .call('post', `${org}/patients/search`, receptionist.cookie)
        .send({ q: `${synthetic.firstName} ${synthetic.lastName}` })
        .expect(200);
      await http
        .call('post', `${org}/patients/search`, receptionist.cookie)
        .send({ dob: synthetic.dateOfBirth })
        .expect(200);
      await http
        .call('patch', `${org}/patients/${created}`, receptionist.cookie)
        .send({ phone: '+19875550143' })
        .expect(200);
      await book(
        receptionist.cookie,
        booking({ patientId: created, startsAt: slot(0, '2026-03-30') }),
      ).expect(201);
      await http
        .call('get', `${org}/patients/${created}/possible-duplicates`, receptionist.cookie)
        .expect(200);
    } finally {
      capture.restore();
    }
    expect(capture.lines.length).toBeGreaterThan(0);
    const secrets = [
      synthetic.firstName,
      synthetic.lastName,
      synthetic.dateOfBirth,
      synthetic.email,
      synthetic.phone,
      '+19875550143',
    ];
    const { adminPool } = http.harness;
    const audit = JSON.stringify(
      (await adminPool.query('SELECT resource_id, changed_fields, metadata FROM audit_logs')).rows,
    );
    const outbox = (
      await adminPool.query<{ template: string; payload: unknown; recipient_email: string }>(
        'SELECT template, payload, recipient_email FROM notifications ORDER BY template',
      )
    ).rows;
    expect(outbox.map(({ template }) => template)).toEqual([
      'appointment.confirmation',
      'appointment.reminder_24h',
    ]);
    const payloads = JSON.stringify(outbox.map(({ payload }) => payload));
    const keys = JSON.stringify((await adminPool.query('SELECT * FROM idempotency_keys')).rows);
    // Report only the sink and value index so a failure never prints the synthetic values.
    const sinks = { logs: capture.lines.join('\n'), audit, payloads, keys };
    const leaks = Object.entries(sinks).flatMap(([sink, text]) =>
      secrets.flatMap((secret, index) => (text.includes(secret) ? [`${sink}#${index}`] : [])),
    );
    expect(leaks).toEqual([]);
  });

  it('M2-R8 mark-duplicate cancels reminders and future visits and preserves the existing record (D19)', async () => {
    const { adminPool } = http.harness;
    const org = orgPath();
    const existing = await pendingPatient(http.harness, organizationA, 'Existing', 'Record');
    await adminPool.query("UPDATE patients SET email = 'dup-probe@example.test' WHERE id = $1", [
      patientId,
    ]);
    await book(receptionist.cookie, booking({ startsAt: slot(0, '2026-03-30') })).expect(201);
    const state = async () =>
      JSON.stringify(
        (
          await adminPool.query(
            `SELECT
              (SELECT json_agg(json_build_object('status', status, 'version', version)) FROM appointments) AS appointments,
              (SELECT json_agg(json_build_object('template', template, 'status', status) ORDER BY template) FROM notifications) AS outbox,
              (SELECT row_to_json(p) FROM patients p WHERE id = $1) AS existing`,
            [existing],
          )
        ).rows[0],
      );
    const before = await state();
    await http
      .call('post', `${org}/patients/${patientId}/mark-duplicate`, receptionist.cookie)
      .send({ existingPatientId: existing })
      .expect(200);
    const expected = JSON.parse(before);
    expect(expected.outbox).toContainEqual({
      template: 'appointment.reminder_24h',
      status: 'pending',
    });
    expected.outbox = expected.outbox.map((notice: { template: string; status: string }) =>
      notice.template === 'appointment.reminder_24h' && notice.status === 'pending'
        ? { ...notice, status: 'cancelled' }
        : notice,
    );
    expect(expected.appointments).toHaveLength(1);
    expected.appointments[0].status = 'cancelled';
    expected.outbox.unshift({ template: 'appointment.cancellation', status: 'pending' });
    expect(await state()).toBe(JSON.stringify(expected));
    const { rows } = await adminPool.query<{ status: string; verification_status: string }>(
      'SELECT status, verification_status FROM patients WHERE id = $1',
      [patientId],
    );
    expect(rows).toEqual([{ status: 'inactive', verification_status: 'pending' }]);
  });
  it.each([
    ['delivered', false],
    ['failed', true],
  ] as const)(
    'M2-R11 an API cancellation during a claimed SMTP send (%s) is not overwritten, retried or errored',
    async (_label, smtpFails) => {
      const { adminPool } = http.harness;
      await adminPool.query('UPDATE patients SET email = $1 WHERE id = $2', [
        'r11-probe@example.test',
        patientId,
      ]);
      const appointment = await book(owner.cookie).expect(201);
      const {
        rows: [claimed],
      } = await adminPool.query<{ id: string; sent_at: Date }>(
        `UPDATE notifications SET status = 'sending', sent_at = now()
         WHERE template = 'appointment.reminder_24h' AND related_id = $1 RETURNING id, sent_at`,
        [appointment.body.id],
      );
      expect(claimed).toBeDefined();
      const pool = new Pool({ connectionString: http.harness.connectionString('clinic_worker') });
      const db = drizzle(pool);
      const sendMail = vi.fn(async () => {
        await http
          .call('post', `${orgPath()}/patients/${patientId}/deactivate`, owner.cookie)
          .send({ reasonCode: 'other' })
          .expect(200);
        if (smtpFails) throw new Error('synthetic SMTP failure');
      });
      try {
        const delivery = new NotificationDelivery(
          (orgId, work) => runInTenant(db, orgId, work),
          { sendMail },
          'mail@example.test',
        );
        await expect(
          delivery.deliver(organizationA, claimed.id, claimed.sent_at),
        ).resolves.toBeUndefined();
      } finally {
        await pool.end();
      }
      expect(sendMail).toHaveBeenCalledTimes(1);
      const { rows } = await adminPool.query(
        'SELECT status, attempts, last_error, sent_at FROM notifications WHERE id = $1',
        [claimed.id],
      );
      expect(rows).toEqual([
        { status: 'cancelled', attempts: 0, last_error: 'PATIENT_INACTIVE', sent_at: null },
      ]);
      const errors = await adminPool.query(
        `SELECT count(*)::int AS n FROM audit_logs WHERE resource_id = $1 AND outcome = 'error'`,
        [claimed.id],
      );
      expect(errors.rows[0].n).toBe(0);
    },
  );
});

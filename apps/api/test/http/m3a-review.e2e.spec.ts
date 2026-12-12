// M3a review probes (Opus, 2026-12-12). Independent checks of the slice 3a acceptance rules.
// All data is synthetic. Sentinels below are fake strings used to detect leakage.
import { randomUUID } from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATABASE, type DatabaseConnection } from '../../src/core/db/database.module';
import { logger } from '../../src/core/logging/logger';
import { organizationA } from '../db/harness';
import { blankSoap } from '../helpers/m3a-visit';
import {
  orgPath,
  pendingPatient,
  primaryBranch,
  secondaryBranch,
  startM2aHttp,
  type M2aHttp,
} from '../helpers/m2a-http';

const sentinel = {
  soap: 'r3a-sentinel-soap-text',
  display: 'r3a-sentinel-diagnosis-display',
  allergen: 'r3a-sentinel-allergen',
  drug: 'r3a-sentinel-drug-name',
  dose: 'r3a-sentinel-dose',
};

let http: M2aHttp;
type Staff = Awaited<ReturnType<M2aHttp['member']>>;
let author: Staff & { doctorId: string };
let colleague: Staff & { doctorId: string };
let owner: Staff;
let patientId: string;
let appointmentId: string;
let appointment: string;
const org = orgPath();

async function doctorRow(userId: string) {
  const { rows } = await http.harness.adminPool.query<{ id: string }>(
    "INSERT INTO doctors (organization_id, user_id, display_name) VALUES ($1, $2, 'Synthetic R3a Doctor') RETURNING id",
    [organizationA, userId],
  );
  return rows[0].id;
}

async function doctor(branchId: string) {
  const member = await http.member([{ role: 'doctor', branchId }]);
  return { ...member, doctorId: await doctorRow(member.id) };
}

async function seedCheckedIn(doctorId: string, bookedBy: string) {
  const id = randomUUID();
  await http.harness.adminPool.query(
    `INSERT INTO appointments
     (id, organization_id, branch_id, patient_id, doctor_id, booked_by, booking_channel,
      status, visit_mode, starts_at, ends_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'staff', 'checked_in', 'in_person',
       '2025-02-01T09:00Z', '2025-02-01T09:30Z')`,
    [id, organizationA, primaryBranch, patientId, doctorId, bookedBy],
  );
  return id;
}

async function open(cookie = author.cookie, path = appointment) {
  const opened = await http.call('post', `${path}/encounter`, cookie).expect(201);
  const visit = `${org}/encounters/${opened.body.id}`;
  const workspace = await http.call('get', visit, cookie).expect(200);
  return { id: opened.body.id as string, path: visit, etag: workspace.body.draft.etag as string };
}

function sign(path: string, etag: string, cookie = author.cookie) {
  return http.call('post', `${path}/soap-note/sign`, cookie).set('If-Match', etag);
}

async function code(test: ReturnType<M2aHttp['call']>, status: number) {
  return (await test.expect(status)).body.code as string | undefined;
}

async function statusOf(table: 'appointments' | 'encounters', id: string) {
  const { rows } = await http.harness.adminPool.query<{ status: string }>(
    `SELECT status FROM ${table} WHERE id = $1`,
    [id],
  );
  return rows[0]?.status;
}

describe('M3a review probes', () => {
  beforeAll(async () => {
    http = await startM2aHttp();
  }, 180_000);
  afterAll(async () => {
    await http?.close();
  });
  beforeEach(async () => {
    await http.seed();
    [author, colleague, owner] = await Promise.all([
      doctor(primaryBranch),
      doctor(secondaryBranch),
      http.member([{ role: 'org_owner', branchId: null }]),
    ]);
    patientId = await pendingPatient(http.harness);
    await http.harness.adminPool.query(
      "UPDATE patients SET verification_status = 'verified', verified_at = now() WHERE id = $1",
      [patientId],
    );
    appointmentId = await seedCheckedIn(author.doctorId, author.id);
    appointment = `${org}/appointments/${appointmentId}`;
  });

  it('R3a-1 signing a stale draft revision is rejected and the note stays a draft', async () => {
    const visit = await open();
    const tabB = await http
      .call('patch', `${visit.path}/soap-note`, author.cookie)
      .set('If-Match', visit.etag)
      .send({ ...blankSoap, plan: 'Synthetic tab B text' })
      .expect(200);
    expect(tabB.body.etag).not.toBe(visit.etag);
    expect(await code(sign(visit.path, visit.etag), 409)).toBe('VERSION_CONFLICT');
    const { rows } = await http.harness.adminPool.query(
      'SELECT status, plan FROM soap_notes WHERE encounter_id = $1',
      [visit.id],
    );
    expect(rows).toEqual([{ status: 'draft', plan: 'Synthetic tab B text' }]);
    // signing twice with the current tag: the second attempt sees a signed note
    await sign(visit.path, tabB.body.etag).expect(200);
    expect(await code(sign(visit.path, tabB.body.etag), 409)).toBe('NOTE_NOT_DRAFT');
  });

  it('R3a-2 five concurrent starts create exactly one encounter and one draft', async () => {
    const attempts = await Promise.all(
      Array.from({ length: 5 }, () => http.call('post', `${appointment}/encounter`, author.cookie)),
    );
    expect(attempts.filter((a) => a.status === 201)).toHaveLength(1);
    expect(attempts.filter((a) => a.status === 409)).toHaveLength(4);
    const { rows } = await http.harness.adminPool.query(
      `SELECT (SELECT count(*)::int FROM encounters WHERE appointment_id = $1) AS encounters,
              (SELECT count(*)::int FROM soap_notes) AS notes`,
      [appointmentId],
    );
    expect(rows[0]).toEqual({ encounters: 1, notes: 1 });
  });

  it('R3a-3 a denied completion rolls back the appointment and leaves the encounter open', async () => {
    const visit = await open();
    expect(await code(http.call('post', `${appointment}/complete`, author.cookie), 409)).toBe(
      'ENCOUNTER_NOT_SIGNED',
    );
    expect(await statusOf('appointments', appointmentId)).toBe('in_progress');
    expect(await statusOf('encounters', visit.id)).toBe('open');
    const { rows } = await http.harness.adminPool.query(
      "SELECT count(*)::int AS n FROM audit_logs WHERE action IN ('appointment.completed','encounter.close')",
    );
    expect(rows[0].n).toBe(0);
  });

  it('R3a-4 close and appointment completion are one operation; the second call is refused', async () => {
    const visit = await open();
    await sign(visit.path, visit.etag).expect(200);
    await http.call('post', `${visit.path}/close`, author.cookie).expect(200);
    expect(await code(http.call('post', `${appointment}/complete`, author.cookie), 409)).toBe(
      'INVALID_TRANSITION',
    );
    expect(await code(http.call('post', `${visit.path}/close`, author.cookie), 409)).toBe(
      'INVALID_TRANSITION',
    );
    expect(await statusOf('appointments', appointmentId)).toBe('completed');
    expect(await statusOf('encounters', visit.id)).toBe('closed');
    const { rows } = await http.harness.adminPool.query(
      "SELECT action, count(*)::int AS n FROM audit_logs WHERE action IN ('appointment.completed','encounter.close') GROUP BY action ORDER BY action",
    );
    expect(rows).toEqual([
      { action: 'appointment.completed', n: 1 },
      { action: 'encounter.close', n: 1 },
    ]);
  });

  it('R3a-5 cancel and no-show are refused once a visit has started', async () => {
    const visit = await open();
    await http
      .call('post', `${appointment}/cancel`, owner.cookie)
      .send({ reasonCode: 'other' })
      .expect(409);
    await http.call('post', `${appointment}/no-show`, author.cookie).expect(409);
    expect(await statusOf('appointments', appointmentId)).toBe('in_progress');
    expect(await statusOf('encounters', visit.id)).toBe('open');
  });

  it('R3a-6 removing the doctor is allowed after the encounter closes', async () => {
    const visit = await open();
    await sign(visit.path, visit.etag).expect(200);
    expect(await code(http.call('delete', `${org}/members/${author.id}`, owner.cookie), 409)).toBe(
      'DOCTOR_HAS_SCHEDULE',
    );
    await http.call('post', `${visit.path}/close`, author.cookie).expect(200);
    await http.call('delete', `${org}/members/${author.id}`, owner.cookie).expect(204);
  });

  it('R3a-7 an owner who also holds a doctor role can read the chart, and the read is audited (D3)', async () => {
    const both = owner;
    await http.harness.adminPool.query(
      "INSERT INTO staff_role_assignments (organization_id, user_id, role, branch_id) VALUES ($1, $2, 'doctor', $3)",
      [organizationA, both.id, secondaryBranch],
    );
    await doctorRow(both.id);
    await http.call('get', `${org}/patients/${patientId}/chart`, both.cookie).expect(200);
    const { rows } = await http.harness.adminPool.query(
      "SELECT actor_user_id FROM audit_logs WHERE action = 'clinical.read' AND patient_id = $1",
      [patientId],
    );
    expect(rows).toEqual([{ actor_user_id: both.id }]);
  });

  it('R3a-8 every EMR route returns 403 to non-doctor staff, including owners', async () => {
    const visit = await open();
    const rx = await http
      .call('post', `${visit.path}/prescriptions`, author.cookie)
      .send({ items: [{ medicationDisplay: 'Synthetic medication' }] })
      .expect(201);
    const allergy = await http
      .call('post', `${org}/patients/${patientId}/allergies`, author.cookie)
      .send({ substanceDisplay: 'Synthetic allergen' })
      .expect(201);
    const routes: [method: 'get' | 'post' | 'patch', path: string][] = [
      ['post', `${appointment}/encounter`],
      ['get', `${appointment}/encounter`],
      ['get', visit.path],
      ['post', `${visit.path}/close`],
      ['get', `${visit.path}/soap-notes`],
      ['patch', `${visit.path}/soap-note`],
      ['post', `${visit.path}/soap-note/sign`],
      ['post', `${visit.path}/soap-note/amend`],
      ['get', `${visit.path}/diagnoses`],
      ['post', `${visit.path}/diagnoses`],
      ['get', `${visit.path}/prescriptions`],
      ['post', `${visit.path}/prescriptions`],
      ['patch', `${visit.path}/prescriptions/${rx.body.id}`],
      ['post', `${visit.path}/prescriptions/${rx.body.id}/sign`],
      ['get', `${org}/patients/${patientId}/chart`],
      ['post', `${org}/patients/${patientId}/allergies`],
      ['patch', `${org}/patients/${patientId}/allergies/${allergy.body.id}`],
    ];
    expect(routes).toHaveLength(17);
    const readsBefore = await http.harness.adminPool.query(
      "SELECT count(*)::int AS n FROM audit_logs WHERE action = 'clinical.read'",
    );
    const staff = [
      owner,
      await http.member([{ role: 'org_admin', branchId: null }]),
      await http.member([{ role: 'branch_manager', branchId: primaryBranch }]),
      await http.member([{ role: 'receptionist', branchId: primaryBranch }]),
    ];
    for (const actor of staff) {
      for (const [method, path] of routes) {
        const response = await http
          .call(method, path, actor.cookie)
          .set('If-Match', visit.etag)
          .send({});
        expect(response.status, `${method} ${path}`).toBe(403);
      }
    }
    const { rows } = await http.harness.adminPool.query(
      "SELECT count(*)::int AS n FROM audit_logs WHERE action = 'clinical.read'",
    );
    expect(rows[0].n).toBe(readsBefore.rows[0].n);
  });

  it('R3a-9 fails closed when the database refuses the clinical-read audit row', async () => {
    const visit = await open();
    await http
      .call('patch', `${visit.path}/soap-note`, author.cookie)
      .set('If-Match', visit.etag)
      .send({ ...blankSoap, subjective: sentinel.soap })
      .expect(200);
    await http.harness.adminPool.query(`
      CREATE FUNCTION r3a_refuse_read() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.action = 'clinical.read' THEN RAISE EXCEPTION 'r3a refused'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER r3a_refuse_read BEFORE INSERT ON audit_logs
        FOR EACH ROW EXECUTE FUNCTION r3a_refuse_read();`);
    try {
      for (const path of [
        visit.path,
        `${visit.path}/soap-notes`,
        `${org}/patients/${patientId}/chart`,
      ]) {
        const response = await http.call('get', path, colleague.cookie);
        expect(response.status, path).toBeGreaterThanOrEqual(500);
        expect(JSON.stringify(response.body), path).not.toContain(sentinel.soap);
        expect(response.body, path).not.toHaveProperty('draft');
        expect(response.body, path).not.toHaveProperty('allergies');
      }
    } finally {
      await http.harness.adminPool.query(
        'DROP TRIGGER r3a_refuse_read ON audit_logs; DROP FUNCTION r3a_refuse_read();',
      );
    }
  });

  it('R3a-10 a clinical read uses one pooled connection, like a non-clinical read', async () => {
    const { pool } = http.app.get<DatabaseConnection>(DATABASE);
    const connect = vi.spyOn(pool, 'connect');
    try {
      await http.call('get', `${org}/patients/${patientId}`, colleague.cookie).expect(200);
      const baseline = connect.mock.calls.length;
      connect.mockClear();
      await http.call('get', `${org}/patients/${patientId}/chart`, colleague.cookie).expect(200);
      expect(connect.mock.calls.length).toBe(baseline);
    } finally {
      connect.mockRestore();
    }
  });

  it('R3a-11 validation problems and conflicts do not echo clinical text', async () => {
    const visit = await open();
    const bodies = [
      await http
        .call('post', `${visit.path}/diagnoses`, author.cookie)
        .send({ codeSystem: 'icd10', code: sentinel.display, display: sentinel.display })
        .expect(400),
      await http
        .call('patch', `${visit.path}/soap-note`, author.cookie)
        .set('If-Match', visit.etag)
        .send({ ...blankSoap, subjective: sentinel.soap.repeat(1_000) })
        .expect(400),
      await http
        .call('post', `${org}/patients/${patientId}/allergies`, author.cookie)
        .send({ substanceDisplay: sentinel.allergen.repeat(30) })
        .expect(400),
      await http
        .call('post', `${visit.path}/prescriptions`, author.cookie)
        .send({ items: [{ medicationDisplay: sentinel.drug, dose: sentinel.dose.repeat(10) }] })
        .expect(400),
      await http
        .call('patch', `${visit.path}/soap-note`, author.cookie)
        .set('If-Match', '"1-9"')
        .send({ ...blankSoap, subjective: sentinel.soap })
        .expect(409),
    ];
    for (const response of bodies) {
      for (const value of Object.values(sentinel)) {
        expect(JSON.stringify(response.body)).not.toContain(value);
      }
    }
  });

  it('R3a-12 signed prescriptions cannot be edited through the API', async () => {
    const visit = await open();
    const rx = await http
      .call('post', `${visit.path}/prescriptions`, author.cookie)
      .send({ items: [{ medicationDisplay: 'Synthetic medication', dose: 'Synthetic dose' }] })
      .expect(201);
    await http
      .call('post', `${visit.path}/prescriptions/${rx.body.id}/sign`, author.cookie)
      .expect(200);
    expect(
      await code(
        http
          .call('patch', `${visit.path}/prescriptions/${rx.body.id}`, author.cookie)
          .send({ items: [{ medicationDisplay: 'Synthetic other' }] }),
        409,
      ),
    ).toBe('INVALID_TRANSITION');
    expect(
      await code(
        http.call('post', `${visit.path}/prescriptions/${rx.body.id}/renew`, author.cookie),
        409,
      ),
    ).toBe('INVALID_TRANSITION');
    const { rows } = await http.harness.adminPool.query(
      'SELECT medication_display, dose FROM prescription_items WHERE prescription_id = $1',
      [rx.body.id],
    );
    expect(rows).toEqual([{ medication_display: 'Synthetic medication', dose: 'Synthetic dose' }]);
  });

  it('R3a-13 the current note is the highest signed version while an amendment is a draft', async () => {
    const visit = await open();
    await http
      .call('patch', `${visit.path}/soap-note`, author.cookie)
      .set('If-Match', visit.etag)
      .send({ ...blankSoap, plan: 'Synthetic v1' })
      .expect(200);
    const tag = (await http.call('get', visit.path, author.cookie)).body.draft.etag;
    await sign(visit.path, tag).expect(200);
    const v2 = await http
      .call('post', `${visit.path}/soap-note/amend`, author.cookie)
      .send({ reason: 'Synthetic reason' })
      .expect(201);
    await http
      .call('patch', `${visit.path}/soap-note`, author.cookie)
      .set('If-Match', v2.body.etag)
      .send({ ...blankSoap, plan: 'Synthetic v2' })
      .expect(200);
    const heads = await http.call('get', visit.path, colleague.cookie).expect(200);
    expect(heads.body.currentNote).toMatchObject({ version: 1, plan: 'Synthetic v1' });
    expect(heads.body.draft).toMatchObject({ version: 2, plan: 'Synthetic v2' });
    const history = await http
      .call('get', `${visit.path}/soap-notes`, colleague.cookie)
      .expect(200);
    expect(history.body.map((n: { version: number }) => n.version)).toEqual([1]);
    // amend requires a reason
    await http
      .call('post', `${visit.path}/soap-note/amend`, author.cookie)
      .send({ reason: '   ' })
      .expect(400);
  });

  it('R3a-14 observed: after close, a leftover draft prescription can still be signed', async () => {
    const visit = await open();
    const rx = await http
      .call('post', `${visit.path}/prescriptions`, author.cookie)
      .send({ items: [{ medicationDisplay: 'Synthetic medication' }] })
      .expect(201);
    await sign(visit.path, visit.etag).expect(200);
    await http.call('post', `${visit.path}/close`, author.cookie).expect(200);
    // savePrescription and addDiagnosis require an open encounter; transitions do not.
    await http
      .call('patch', `${visit.path}/prescriptions/${rx.body.id}`, author.cookie)
      .send({ items: [{ medicationDisplay: 'Synthetic other' }] })
      .expect(409);
    await http
      .call('post', `${visit.path}/diagnoses`, author.cookie)
      .send({ codeSystem: 'icd10', code: 'I10', display: 'Synthetic diagnosis' })
      .expect(409);
    const signed = await http.call(
      'post',
      `${visit.path}/prescriptions/${rx.body.id}/sign`,
      author.cookie,
    );
    expect(signed.status).toBe(409);
    expect(signed.body.code).toBe('ENCOUNTER_CLOSED');
    const state = await http.harness.adminPool.query(
      'SELECT status, signed_at FROM prescriptions WHERE id = $1',
      [rx.body.id],
    );
    expect(state.rows).toEqual([{ status: 'draft', signed_at: null }]);
    const unchanged = await http
      .call('get', `${visit.path}/prescriptions`, author.cookie)
      .expect(200);
    expect(unchanged.body).toEqual([
      expect.objectContaining({ id: rx.body.id, items: rx.body.items }),
    ]);
    await http
      .call('post', `${visit.path}/prescriptions/${rx.body.id}/cancel`, author.cookie)
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ status: 'cancelled', signedAt: null }));
  });

  it('R3a-15 a HEAD request on the chart is audited like a GET', async () => {
    const head = await request(http.app.getHttpServer())
      .head(`${org}/patients/${patientId}/chart`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Cookie', colleague.cookie);
    expect(head.status).toBe(200);
    const { rows } = await http.harness.adminPool.query(
      "SELECT count(*)::int AS n FROM audit_logs WHERE action = 'clinical.read' AND patient_id = $1",
      [patientId],
    );
    expect(rows[0].n).toBe(1);
  });

  it('R3a-16 clinical strings never reach the logger across the probe workflow', async () => {
    const stream = (logger as unknown as Record<symbol, { write: (s: string) => unknown }>)[
      pino.symbols.streamSym
    ];
    const lines: string[] = [];
    const spy = vi.spyOn(stream, 'write').mockImplementation((line) => {
      lines.push(String(line));
      return true;
    });
    try {
      const visit = await open();
      await http
        .call('patch', `${visit.path}/soap-note`, author.cookie)
        .set('If-Match', visit.etag)
        .send({ ...blankSoap, subjective: sentinel.soap })
        .expect(200);
      await http
        .call('post', `${visit.path}/diagnoses`, author.cookie)
        .send({ codeSystem: 'icd10', code: 'I10', display: sentinel.display })
        .expect(201);
      await http
        .call('post', `${org}/patients/${patientId}/allergies`, colleague.cookie)
        .send({ substanceDisplay: sentinel.allergen })
        .expect(201);
      await http
        .call('post', `${visit.path}/prescriptions`, author.cookie)
        .send({ items: [{ medicationDisplay: sentinel.drug, dose: sentinel.dose }] })
        .expect(201);
      // force a server error on a clinical read and a stale write
      const audit = await import('../../src/core/audit');
      const fail = vi
        .spyOn(http.app.get(audit.AuditWriter), 'record')
        .mockRejectedValueOnce(new Error(sentinel.soap));
      await http.call('get', visit.path, colleague.cookie).expect(500);
      fail.mockRestore();
      await http
        .call('patch', `${visit.path}/soap-note`, author.cookie)
        .set('If-Match', '"1-9"')
        .send({ ...blankSoap, subjective: sentinel.soap })
        .expect(409);
      const { rows } = await http.harness.adminPool.query(
        'SELECT action, metadata, changed_fields FROM audit_logs',
      );
      for (const value of Object.values(sentinel)) {
        expect(lines.join(''), value).not.toContain(value);
        expect(JSON.stringify(rows), value).not.toContain(value);
      }
    } finally {
      spy.mockRestore();
    }
  });
});

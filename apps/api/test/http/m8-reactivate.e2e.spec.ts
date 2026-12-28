// D73: putting an ordinarily deactivated patient back. Synthetic data only.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { StaffRole } from '@clinik/shared';
import { organizationA, organizationB } from '../db/harness';
import { FakeClock, HOUR } from '../helpers/fake-clock';
import {
  orgPath,
  pendingPatient,
  primaryBranch,
  startM2aHttp,
  type M2aHttp,
} from '../helpers/m2a-http';
import { portalUser, verifiedPatient } from '../helpers/m5-billing';
import { forceOrder } from '../helpers/races';

type Staff = Awaited<ReturnType<M2aHttp['member']>>;
const clock = new FakeClock(new Date('2031-06-02T10:00Z'));
const org = orgPath();
let http: M2aHttp;
let owner: Staff;
let doctorId: string;
let patient: string;

const query = async (text: string, params: unknown[] = []) =>
  (await http.harness.adminPool.query(text, params)).rows;
const post = (path: string, cookie = owner.cookie) => http.call('post', org + path, cookie);
const deactivate = (body: object = { reasonCode: 'other' }) =>
  post(`/patients/${patient}/deactivate`).send(body);
const reactivate = (cookie = owner.cookie, path = org) =>
  http.call('post', `${path}/patients/${patient}/reactivate`, cookie).send();
const status = async () =>
  (await query('SELECT status FROM patients WHERE id = $1', [patient]))[0].status;
const reactivations = () =>
  query(
    `SELECT actor_user_id, outcome, patient_id, changed_fields, metadata
       FROM audit_logs WHERE action = 'patient.reactivated'`,
  );
const book = (hours = 48) =>
  post('/appointments')
    .set('Idempotency-Key', randomUUID())
    .send({
      doctorId,
      patientId: patient,
      branchId: primaryBranch,
      visitMode: 'in_person',
      startsAt: new Date(clock.now().getTime() + hours * HOUR),
      override: { durationMinutes: 15 },
    });
/** The state is what a refusal must leave behind: the same status and no success row. */
async function refused(code: string, expected: string) {
  const { body } = await reactivate().expect(409);
  expect(body.code).toBe(code);
  expect(await status()).toBe(expected);
  expect(await reactivations()).toEqual([]);
}

describe('M8 patient reactivation', () => {
  beforeAll(async () => {
    http = await startM2aHttp(clock);
  }, 180_000);
  afterAll(async () => http?.close());
  beforeEach(async () => {
    await http.seed();
    owner = await http.member([{ role: 'org_owner', branchId: null }]);
    const doctor = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
    [{ id: doctorId }] = await query(
      "INSERT INTO doctors (organization_id, user_id, display_name) VALUES ($1, $2, 'Synthetic') RETURNING id",
      [organizationA, doctor.id],
    );
    patient = await verifiedPatient(http);
  });

  it.each(['registered_in_error', 'patient_request', 'other'])(
    'reactivates after %s, writes one audit row, keeps visits cancelled and allows booking again',
    async (reasonCode) => {
      const visit = await book().expect(201);
      await deactivate({ reasonCode }).expect(200);
      expect((await book(72).expect(422)).body.code).toBe('PATIENT_INACTIVE');
      const { body } = await reactivate().expect(200);
      expect(body).toMatchObject({ id: patient, status: 'active' });
      expect(await reactivations()).toEqual([
        {
          actor_user_id: owner.id,
          outcome: 'success',
          patient_id: patient,
          changed_fields: ['status'],
          metadata: { reasonCode },
        },
      ]);
      expect(await query('SELECT id, status FROM appointments')).toEqual([
        { id: visit.body.id, status: 'cancelled' },
      ]);
      await book(72).expect(201);
    },
  );

  it('allows the same roles as deactivation and nobody else', async () => {
    await deactivate().expect(200);
    const others: StaffRole[] = ['doctor', 'receptionist', 'branch_manager'];
    for (const role of others) {
      const staff = await http.member([{ role, branchId: primaryBranch }]);
      const deactivation = await post(`/patients/${patient}/deactivate`, staff.cookie)
        .send({ reasonCode: 'other' })
        .expect(403);
      const { body } = await reactivate(staff.cookie).expect(403);
      expect(body.code, role).toBe(deactivation.body.code);
    }
    const portal = await portalUser(http, patient);
    await reactivate(portal.cookie).expect(404);
    await reactivate((await http.member([], organizationA, true)).cookie).expect(404);
    await http.call('post', `${org}/patients/${patient}/reactivate`).expect(401);
    expect(await status()).toBe('inactive');
    expect(await reactivations()).toEqual([]);
    const admin = await http.member([{ role: 'org_admin', branchId: null }]);
    await reactivate(admin.cookie).expect(200);
  });

  it('hides the patient from another clinic', async () => {
    await deactivate().expect(200);
    const foreign = await http.member([{ role: 'org_owner', branchId: null }], organizationB);
    for (const path of [orgPath(organizationB), org]) {
      const { body } = await reactivate(foreign.cookie, path).expect(404);
      expect(body.code).toBe('NOT_FOUND');
    }
    expect(await status()).toBe('inactive');
    expect(await reactivations()).toEqual([]);
  });

  it('keeps staff from reactivating their own chart and audits the attempt', async () => {
    await deactivate().expect(200);
    await query(
      'INSERT INTO patient_accounts (organization_id, user_id, patient_id) VALUES ($1, $2, $3)',
      [organizationA, owner.id, patient],
    );
    expect((await reactivate().expect(403)).body.code).toBe('SELF_ACTION_FORBIDDEN');
    expect(await status()).toBe('inactive');
    expect(
      await query(
        "SELECT outcome, patient_id, metadata FROM audit_logs WHERE action = 'staff.self_action.denied'",
      ),
    ).toEqual([
      { outcome: 'denied', patient_id: patient, metadata: { operation: 'patient.reactivated' } },
    ]);
    const colleague = await http.member([{ role: 'org_admin', branchId: null }]);
    await reactivate(colleague.cookie).expect(200);
  });

  it('refuses a duplicate, whichever way it was marked', async () => {
    const existing = await verifiedPatient(http);
    await deactivate({ reasonCode: 'duplicate_of_existing', existingPatientId: existing }).expect(
      200,
    );
    await refused('PATIENT_NOT_REACTIVATABLE', 'inactive');
    patient = await pendingPatient(http.harness);
    await post(`/patients/${patient}/mark-duplicate`)
      .send({ existingPatientId: existing })
      .expect(200);
    await refused('PATIENT_NOT_REACTIVATABLE', 'inactive');
  });

  it('refuses a deceased patient, even after an ordinary deactivation', async () => {
    await deactivate().expect(200);
    await query("UPDATE patients SET status = 'deceased', deceased_at = now() WHERE id = $1", [
      patient,
    ]);
    await refused('PATIENT_NOT_REACTIVATABLE', 'deceased');
  });

  it('refuses a missing, unclear or foreign reason', async () => {
    const record = (metadata: object, orgId = organizationA, outcome = 'success', id = patient) =>
      query(
        `INSERT INTO audit_logs (organization_id, actor_type, action, resource_type, resource_id, patient_id, outcome, metadata)
         VALUES ($1, 'system', 'patient.deactivated', 'patient', $2::text, $2::uuid, $3, $4)`,
        [orgId, id, outcome, JSON.stringify(metadata)],
      );
    await query("UPDATE patients SET status = 'inactive' WHERE id = $1", [patient]);
    await refused('PATIENT_NOT_REACTIVATABLE', 'inactive');
    // Rows that must not count: another patient, another clinic and a refused attempt.
    await record({ reasonCode: 'other' }, organizationA, 'success', await verifiedPatient(http));
    await record({ reasonCode: 'other' }, organizationB);
    await record({ reasonCode: 'other' }, organizationA, 'denied');
    await refused('PATIENT_NOT_REACTIVATABLE', 'inactive');
    for (const metadata of [{}, { reason: 'other' }, { reasonCode: 'unknown_code' }]) {
      await record(metadata);
      await refused('PATIENT_NOT_REACTIVATABLE', 'inactive');
    }
  });

  it('reads the latest reason, not an earlier one', async () => {
    await deactivate().expect(200);
    await reactivate().expect(200);
    // Inactive again without a record of why.
    await query("UPDATE patients SET status = 'inactive' WHERE id = $1", [patient]);
    expect((await reactivate().expect(409)).body.code).toBe('PATIENT_NOT_REACTIVATABLE');
    await query("UPDATE patients SET status = 'active' WHERE id = $1", [patient]);
    await deactivate({
      reasonCode: 'duplicate_of_existing',
      existingPatientId: await verifiedPatient(http),
    }).expect(200);
    expect((await reactivate().expect(409)).body.code).toBe('PATIENT_NOT_REACTIVATABLE');
    expect(await reactivations()).toHaveLength(1);
  });

  it('refuses an active patient', async () => {
    await refused('PATIENT_STATE_CHANGED', 'active');
  });

  it('lets one of two simultaneous requests win and writes one audit row', async () => {
    const lock = {
      text: 'SELECT id FROM organizations WHERE id = $1 FOR UPDATE',
      values: [organizationA],
    };
    for (let round = 1; round <= 5; round += 1) {
      await deactivate().expect(200);
      const replies =
        round % 2
          ? await forceOrder(http.harness.adminPool, lock, reactivate, reactivate)
          : await Promise.all([reactivate(), reactivate()]);
      expect(replies.map((reply) => reply.status).sort()).toEqual([200, 409]);
      expect(replies.find((reply) => reply.status === 409)!.body.code).toBe(
        'PATIENT_STATE_CHANGED',
      );
      expect(await reactivations()).toHaveLength(round);
      expect(await status()).toBe('active');
    }
  });

  it('waits for the organization lock that deactivation and booking take', async () => {
    await deactivate().expect(200);
    const holder = await http.harness.adminPool.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT id FROM organizations WHERE id = $1 FOR UPDATE', [organizationA]);
      let done = false;
      const pending = reactivate().then((reply) => {
        done = true;
        return reply;
      });
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(done).toBe(false);
      await holder.query('COMMIT');
      expect((await pending).status).toBe(200);
    } finally {
      await holder.query('ROLLBACK');
      holder.release();
    }
  });

  it('locks the chart before it decides, as deactivation does', async () => {
    await deactivate().expect(200);
    const died = {
      text: "UPDATE patients SET status = 'deceased', deceased_at = now() WHERE id = $1",
      values: [patient],
    };
    const [reply] = await forceOrder(http.harness.adminPool, died, reactivate, async () => null);
    expect([reply.status, reply.body.code]).toEqual([409, 'PATIENT_NOT_REACTIVATABLE']);
    expect(await status()).toBe('deceased');
  });
});

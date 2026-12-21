import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, it, expect } from 'vitest';
import { organizationA } from '../db/harness';
import { FakeClock, HOUR } from '../helpers/fake-clock';
import {
  orgPath,
  primaryBranch,
  secondaryBranch,
  startM2aHttp,
  pendingPatient,
  type M2aHttp,
} from '../helpers/m2a-http';
import { verifiedPatient, issuedInvoice, policy } from '../helpers/m5-billing';
import { DAILY, type FakeDailyClient } from '../../src/modules/telehealth/daily';

let http: M2aHttp;
let owner: Awaited<ReturnType<M2aHttp['member']>>,
  doctor: typeof owner,
  doctorId: string,
  patient: string;
const clock = new FakeClock(new Date('2031-06-02T10:00Z'));
const org = orgPath();
const query = async (text: string, params: unknown[] = []) =>
  (await http.harness.adminPool.query(text, params)).rows;
const post = (path: string, cookie = owner.cookie) => http.call('post', org + path, cookie);
const deactivate = () => post('/patients/' + patient + '/deactivate').send({ reasonCode: 'other' });
const book = (hours = 48, visitMode = 'in_person') =>
  post('/appointments')
    .set('Idempotency-Key', randomUUID())
    .send({
      doctorId,
      patientId: patient,
      branchId: primaryBranch,
      visitMode,
      startsAt: new Date(clock.now().getTime() + hours * HOUR),
      override: { durationMinutes: 15 },
    });
const draft = (appointmentId?: string, branchId = primaryBranch) =>
  post('/invoices').send({
    branchId,
    appointmentId,
    patientId: patient,
    discountMinor: 0,
    items: [{ description: 'Synthetic', quantity: 1, unitPriceMinor: 10000 }],
  });
const link = (user: string) =>
  query('insert into patient_accounts(organization_id,user_id,patient_id) values($1,$2,$3)', [
    organizationA,
    user,
    patient,
  ]);
const denied = ({ body }: { body: { code: string } }) =>
  expect(body.code).toBe('SELF_ACTION_FORBIDDEN');
describe('M7 chart and billing guards', () => {
  beforeAll(async () => {
    http = await startM2aHttp(clock);
  }, 180000);
  afterAll(async () => http?.close());
  beforeEach(async () => {
    await http.seed();
    owner = await http.member([{ role: 'org_owner', branchId: null }]);
    doctor = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
    [{ id: doctorId }] = await query(
      "insert into doctors(organization_id,user_id,display_name) values($1,$2,'Demo') returning id",
      [organizationA, doctor.id],
    );
    patient = await verifiedPatient(http);
  });
  it('D67 races issuing a draft with deactivation', async () => {
    const bill = await draft().expect(201);
    const [issued, inactive] = await Promise.all([
      post('/invoices/' + bill.body.id + '/issue'),
      deactivate(),
    ]);
    expect([
      [200, 409],
      [422, 200],
    ]).toContainEqual([issued.status, inactive.status]);
    if (inactive.status === 409) expect(inactive.body.code).toBe('PATIENT_HAS_OPEN_ITEMS');
    else expect(issued.body.code).toBe('PATIENT_INACTIVE');
    expect(
      await query(
        "select i.id from invoices i join patients p on p.id=i.patient_id where i.status='issued' and p.status='inactive'",
      ),
    ).toEqual([]);
  });
  it('D67 races booking with deactivation and never leaves a future booking', async () => {
    const [visit] = await Promise.all([book(), deactivate().expect(200)]);
    expect([201, 422]).toContain(visit.status);
    if (visit.status === 422) expect(visit.body.code).toBe('PATIENT_INACTIVE');
    expect(await query("select id from appointments where status<>'cancelled'")).toEqual([]);
  });
  it('D67 previews, cancels confirmed video, closes the room and keeps drafts deletable', async () => {
    await query("update patients set email='m7@example.test' where id=$1", [patient]);
    const bill = await draft().expect(201);
    const visit = await book(48, 'video').expect(201);
    await query("update appointments set status='confirmed' where id=$1", [visit.body.id]);
    const preview = await http
      .call('get', org + '/patients/' + patient, owner.cookie)
      .query({ previewCancellation: 'true' })
      .expect(200);
    expect(preview.body.cancellationVisits).toEqual([
      {
        startsAt: new Date(clock.now().getTime() + 48 * HOUR).toISOString(),
        timezone: 'UTC',
        visitMode: 'video',
      },
    ]);
    const provider = http.app.get<FakeDailyClient>(DAILY);
    const before = provider.calls.length;
    await deactivate().expect(200);
    expect(await query('select status,patient_id from appointments')).toEqual([
      { status: 'cancelled', patient_id: patient },
    ]);
    await http
      .call(
        'post',
        org + '/video-sessions/' + (await query('select id from video_sessions'))[0].id + '/token',
        doctor.cookie,
      )
      .expect(409);
    expect(provider.calls.slice(before).some((c) => c.step === 'delete')).toBe(true);
    expect(
      await query(
        "select status,last_error from notifications where template='appointment.reminder_24h'",
      ),
    ).toEqual([{ status: 'cancelled', last_error: 'PATIENT_INACTIVE' }]);
    expect(
      await query("select status from notifications where template='appointment.cancellation'"),
    ).toEqual([{ status: 'pending' }]);
    expect((await post('/invoices/' + bill.body.id + '/issue').expect(422)).body.code).toBe(
      'PATIENT_INACTIVE',
    );
    await http.call('delete', org + '/invoices/' + bill.body.id, owner.cookie).expect(204);
  });
  it.each(['checked_in', 'in_progress', 'open', 'partially_paid'])(
    'D67 refuses %s on its own',
    async (state) => {
      if (state === 'open')
        await query(
          "insert into encounters(organization_id,patient_id,doctor_id,branch_id,encounter_type,started_at) values($1,$2,$3,$4,'in_person',now())",
          [organizationA, patient, doctorId, primaryBranch],
        );
      else if (state === 'partially_paid') {
        const bill = await issuedInvoice(http, owner.cookie, patient);
        await post('/invoices/' + bill.id + '/payments')
          .send({ amountMinor: 100, method: 'cash' })
          .expect(201);
      } else {
        await book().expect(201);
        await query('update appointments set status=$1', [state]);
      }
      expect((await deactivate().expect(409)).body.code).toBe('PATIENT_HAS_OPEN_ITEMS');
    },
  );
  it('D67 legacy open bills remain payable at the desk', async () => {
    const bill = await issuedInvoice(http, owner.cookie, patient);
    await query("update patients set status='inactive' where id=$1", [patient]);
    await post('/invoices/' + bill.id + '/payments')
      .send({ amountMinor: bill.totalMinor, method: 'cash' })
      .expect(201);
  });
  it('F11 rejects a different branch and cancellation but permits completed and no-show fees', async () => {
    const { body } = await book().expect(201);
    expect((await draft(body.id, secondaryBranch).expect(422)).body.code).toBe(
      'APPOINTMENT_MISMATCH',
    );
    await query("update appointments set status='cancelled',cancelled_at=now() where id=$1", [
      body.id,
    ]);
    expect((await draft(body.id).expect(422)).body.code).toBe('APPOINTMENT_MISMATCH');
    for (const [hours, status] of [
      [49, 'completed'],
      [50, 'no_show'],
    ] as const) {
      const visit = await book(hours).expect(201);
      await query('update appointments set status=$1 where id=$2', [status, visit.body.id]);
      await draft(visit.body.id).expect(201);
    }
  });
  it('D68 denies own verification, duplicate and deactivation with durable audits', async () => {
    const existing = patient;
    patient = await pendingPatient(http.harness);
    await link(owner.id);
    await post('/patients/' + patient + '/verify')
      .expect(403)
      .expect(denied);
    await post('/patients/' + patient + '/mark-duplicate')
      .send({ existingPatientId: existing })
      .expect(403)
      .expect(denied);
    await deactivate().expect(403).expect(denied);
    expect(
      await query(
        "select id from audit_logs where outcome='denied' and action='staff.self_action.denied' and patient_id=$1 and actor_user_id=$2",
        [patient, owner.id],
      ),
    ).toHaveLength(3);
  });
  it('D68 denies self encounter opening and prescription signing', async () => {
    const visit = await book().expect(201);
    await query("update appointments set status='checked_in'");
    await link(doctor.id);
    await post('/appointments/' + visit.body.id + '/encounter', doctor.cookie)
      .expect(403)
      .expect(denied);
    const [enc] = await query(
      "insert into encounters(organization_id,patient_id,doctor_id,branch_id,encounter_type,started_at) values($1,$2,$3,$4,'in_person',now()) returning id",
      [organizationA, patient, doctorId, primaryBranch],
    );
    const [rx] = await query(
      'insert into prescriptions(organization_id,patient_id,encounter_id,prescriber_doctor_id) values($1,$2,$3,$4) returning id',
      [organizationA, patient, enc.id, doctorId],
    );
    await post('/encounters/' + enc.id + '/prescriptions/' + rx.id + '/sign', doctor.cookie)
      .expect(403)
      .expect(denied);
  });
  it('D68 denies self issue, void, payment and every claim mutation while permitting reads', async () => {
    const bill = await issuedInvoice(http, owner.cookie, patient);
    const pending = await draft().expect(201);
    const input = {
      invoiceId: bill.id,
      insurancePolicyId: await policy(http, patient),
      amountClaimedMinor: 500,
    };
    const claim = await post('/insurance-claims').send(input).expect(201);
    const path = '/insurance-claims/' + claim.body.id;
    await link(owner.id);
    await http.call('get', org + path, owner.cookie).expect(200);
    await post('/invoices/' + pending.body.id + '/issue')
      .expect(403)
      .expect(denied);
    await post('/invoices/' + bill.id + '/void')
      .send({ reason: 'Duplicate' })
      .expect(403)
      .expect(denied);
    await post('/invoices/' + bill.id + '/payments')
      .send({ method: 'cash', amountMinor: 500 })
      .expect(403)
      .expect(denied);
    await post('/insurance-claims').send(input).expect(403).expect(denied);
    await http
      .call('patch', org + path, owner.cookie)
      .send({ amountClaimedMinor: 400 })
      .expect(403)
      .expect(denied);
    await post(path + '/submit')
      .expect(403)
      .expect(denied);
    await post(path + '/record-decision')
      .send({ status: 'in_review' })
      .expect(403)
      .expect(denied);
    await post(path + '/record-payment')
      .send({})
      .expect(403)
      .expect(denied);
  });
  it.each([
    ['in_person', 10, 409],
    ['video', 28, 409],
    ['video', 45, 204],
  ] as const)('F05 %s at minute %i', async (mode, elapsed, status) => {
    await book(1, mode).expect(201);
    await query("update appointments set status='confirmed',starts_at=$1,ends_at=$2", [
      new Date(clock.now().getTime() - elapsed * 60000),
      new Date(clock.now().getTime() + (15 - elapsed) * 60000),
    ]);
    if (mode === 'video')
      await query(
        "update video_sessions set opens_at=starts_at-interval '10 minutes',closes_at=ends_at+interval '30 minutes' from appointments where appointment_id=appointments.id",
      );
    const result = await http
      .call('put', org + '/members/' + doctor.id + '/roles', owner.cookie)
      .send({ roles: [{ role: 'receptionist', branchId: primaryBranch }] })
      .expect(status);
    if (status === 409) expect(result.body.code).toBe('DOCTOR_HAS_SCHEDULE');
  });
});

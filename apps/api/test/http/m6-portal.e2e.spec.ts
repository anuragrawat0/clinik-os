import { randomUUID } from 'node:crypto';
import { request, type Server } from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthMailer } from '../../src/modules/notifications/auth-mailer';
import { ClientIpResolver } from '../../src/modules/identity/core';
import { DAILY, type FakeDailyClient } from '../../src/modules/telehealth/daily';
import { S3Storage } from '../../src/modules/files/storage';
import { organizationA, organizationB } from '../db/harness';
import { collectControllerRoutes } from '../helpers/express-routes';
import { FakeClock, HOUR } from '../helpers/fake-clock';
import {
  api,
  primaryBranch,
  foreignBranch,
  orgPath,
  startM2aHttp,
  type M2aHttp,
} from '../helpers/m2a-http';
import { issuedInvoice, portalUser, verifiedPatient } from '../helpers/m5-billing';

const clock = new FakeClock(new Date('2031-05-05T09:00Z'));
const portal = api + '/portal';
const register = portal + '/orgs/m2a-a/register';
const details = {
  firstName: 'Synthetic',
  lastName: 'Fixture',
  dateOfBirth: '1992-02-21',
  email: 'm6-fixture@example.test',
  password: 'M6-Synthetic-Account-451!',
};
const org = orgPath();
let http: M2aHttp;
let staff: Awaited<ReturnType<M2aHttp['member']>>;
let clinician: typeof staff;
let doctorId: string;
const sql = async (text: string, values: unknown[] = []) =>
  (await http.harness.adminPool.query(text, values)).rows;
const get = (path: string, cookie: string) => http.call('get', path, cookie);
const post = (path: string, cookie?: string) => http.call('post', path, cookie);
const at = (hours: number) => new Date(clock.now().getTime() + hours * HOUR).toISOString();
const booking = (hours = 48) => ({
  branchId: primaryBranch,
  doctorId,
  startsAt: at(hours),
  visitMode: 'in_person',
});
async function provider() {
  const doctor = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
  const [row] = await sql(
    "insert into doctors(organization_id,user_id,display_name) values ($1,$2,'Synthetic Doctor') returning id",
    [organizationA, doctor.id],
  );
  for (const hour of [24, 48])
    await sql(
      "insert into availability_exceptions(organization_id,doctor_id,branch_id,kind,starts_at,ends_at,created_by) values ($1,$2,$3,'extra',$4,$5,$6)",
      [organizationA, row.id, primaryBranch, at(hour), at(hour + 1), doctor.id],
    );
  return { doctor, id: row.id as string };
}
async function profile(cookie: string) {
  const { body } = await get(portal + '/profiles', cookie).expect(200);
  expect(body).toHaveLength(1);
  return portal + '/profiles/' + body[0].patientId;
}
async function signup() {
  const mail = vi.spyOn(http.app.get(AuthMailer), 'send').mockResolvedValue();
  await post(register).send(details).expect(202);
  await vi.waitFor(() => expect(mail).toHaveBeenCalledTimes(1));
  const token = mail.mock.calls[0][1];
  await post(api + '/auth/email/verify')
    .send({ token })
    .expect(204);
  const login = await post(api + '/auth/login')
    .send({ email: details.email, password: details.password })
    .expect(200);
  const cookie = (login.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
  return { cookie, path: await profile(cookie) };
}
function noSoap(value: unknown) {
  if (value && typeof value === 'object')
    for (const [key, child] of Object.entries(value)) {
      expect(key).not.toMatch(/subjective|objective|assessment|plan|soap/i);
      noSoap(child);
    }
}

describe('M6 portal', () => {
  beforeAll(async () => {
    const storage = new S3Storage({
      STORAGE_INTERNAL_ORIGIN: 'http://minio:9000',
      STORAGE_BUCKET: 'clinik-files',
      STORAGE_ACCESS_KEY: 'fixture',
      STORAGE_SECRET_KEY: 'fixture-secret',
    });
    http = await startM2aHttp(clock, undefined, storage);
  }, 180000);
  afterAll(async () => http?.close());
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    clock.advance(HOUR);
    await http.seed();
    staff = await http.member([{ role: 'org_owner', branchId: null }]);
    const created = await provider();
    doctorId = created.id;
    clinician = created.doctor;
  });

  it('stores compact portal and staff numbers and matches duplicate phones across formats', async () => {
    vi.spyOn(http.app.get(AuthMailer), 'send').mockResolvedValue();
    await post(register)
      .send({ ...details, phone: '+91 invalid' })
      .expect(400);
    await post(register)
      .send({ ...details, phone: '+91 9800000000' })
      .expect(202);
    const [portalPatient] = await sql('select id, phone from patients where email = $1', [
      details.email,
    ]);
    expect(portalPatient.phone).toBe('+919800000000');

    const patients = org + '/patients';
    const fields = { firstName: 'Other', lastName: 'Synthetic', dateOfBirth: details.dateOfBirth };
    const warning = await post(patients, staff.cookie)
      .send({ ...fields, phone: '(+91) 98000-00000' })
      .expect(409);
    expect(warning.body).toMatchObject({
      code: 'POSSIBLE_DUPLICATE',
      matches: [{ id: portalPatient.id, reasons: ['phone'] }],
    });

    const created = await post(patients, staff.cookie)
      .send({ ...fields, phone: '+1 (202) 555-0101' })
      .expect(201);
    expect(created.body.phone).toBe('+12025550101');
    await http
      .call('patch', patients + '/' + created.body.id, staff.cookie)
      .send({ phone: '+1[202] 555-0102' })
      .expect(200);
    expect(await sql('select phone from patients where id = $1', [created.body.id])).toEqual([
      { phone: '+12025550102' },
    ]);
  });

  it('matches legacy phone formatting on both sides without rewriting patient records', async () => {
    const patients = org + '/patients';
    const create = (firstName: string, lastName: string, phone: string) =>
      post(patients, staff.cookie).send({
        firstName,
        lastName,
        dateOfBirth: details.dateOfBirth,
        phone,
      });
    const first = await create('Synthetic', 'Orchid', '+919800000000').expect(201);
    const second = await create('Other', 'Willow', '+12025550101').expect(201);
    const spaced = '+91 98000 00000';
    const grouped = '(+91)\u00a0[98000]\u201100000';
    // Model two pre-normalization records. Only DOB and phone should match.
    await sql('update patients set phone = $1 where id = $2', [spaced, first.body.id]);
    const warning = await create('Distinct', 'Maple', '+91-98000-00000').expect(409);
    expect(warning.body).toMatchObject({
      code: 'POSSIBLE_DUPLICATE',
      matches: [{ id: first.body.id, reasons: ['phone'] }],
    });
    await sql('update patients set phone = $1 where id = $2', [grouped, second.body.id]);
    for (const [source, target] of [
      [first.body.id, second.body.id],
      [second.body.id, first.body.id],
    ]) {
      const matches = await get(
        patients + '/' + source + '/possible-duplicates',
        staff.cookie,
      ).expect(200);
      expect(matches.body.items).toMatchObject([{ id: target, reasons: ['phone'] }]);
    }
    expect(await sql('select phone from patients where id = $1', [first.body.id])).toEqual([
      { phone: spaced },
    ]);
    expect(await sql('select phone from patients where id = $1', [second.body.id])).toEqual([
      { phone: grouped },
    ]);
  });

  it('D64 identical registration response and staff-only matches; existing account gets a reminder', async () => {
    const mail = http.app.get(AuthMailer);
    const sent = vi.spyOn(mail, 'send').mockResolvedValue();
    const reminder = vi.spyOn(mail, 'registrationReminder').mockResolvedValue();
    const attempt = async (email: string) => {
      const before = performance.now();
      const r = await post(register)
        .send({ ...details, email })
        .expect(202);
      return {
        elapsed: performance.now() - before,
        response: { status: r.status, headers: r.headers, body: r.text },
      };
    };
    const first = await attempt(details.email);
    const duplicate = await attempt('second-m6@example.test');
    expect(first.response.body).toBe('{"accepted":true}');
    expect(duplicate.response).toEqual(first.response);
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(2));
    await post(api + '/auth/email/verify')
      .send({ token: sent.mock.calls[0][1] })
      .expect(204);
    expect((await attempt(details.email)).response).toEqual(first.response);
    await vi.waitFor(() => expect(reminder).toHaveBeenCalledWith(details.email));
    const queue = await post(org + '/patients/search', staff.cookie)
      .send({ verification: 'pending' })
      .expect(200);
    expect(queue.body.items).toHaveLength(2);
    const matches = await get(
      org + '/patients/' + queue.body.items[0].id + '/possible-duplicates',
      staff.cookie,
    ).expect(200);
    expect(matches.body.items[0].id).toBe(queue.body.items[1].id);
    expect(await sql('select id from patient_accounts')).toHaveLength(2);
  });

  it('D64 rejects a future DOB identically for existing and new addresses', async () => {
    vi.spyOn(http.app.get(AuthMailer), 'send').mockResolvedValue();
    await post(register).send(details).expect(202);
    for (const email of [details.email, 'other-m6@example.test']) {
      await post(register)
        .send({ ...details, email, dateOfBirth: '2999-01-01' })
        .expect(400);
    }
    expect(await sql('select id from patient_accounts')).toHaveLength(1);
  });

  it('D63 blocks sign-in until verification, then lets the authenticated user add another clinic', async () => {
    const mail = vi.spyOn(http.app.get(AuthMailer), 'send').mockResolvedValue();
    vi.spyOn(http.app.get(AuthMailer), 'registrationReminder').mockResolvedValue();
    await post(register).send(details).expect(202);
    const credentials = { email: details.email, password: details.password };
    await post(api + '/auth/login')
      .send(credentials)
      .expect(401);
    await post(portal + '/profiles/unverified/appointments')
      .send(booking())
      .expect(401);
    const token = mail.mock.calls[0][1];
    await post(api + '/auth/email/verify')
      .send({ token })
      .expect(204);
    await post(api + '/auth/email/verify')
      .send({ token })
      .expect(400);
    const login = await post(api + '/auth/login')
      .send(credentials)
      .expect(200);
    const cookie = (login.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    await post(portal + '/orgs/m2a-b/register')
      .send(details)
      .expect(202);
    await profile(cookie);
    await post(portal + '/orgs/m2a-b/register', cookie)
      .send({ ...details, password: undefined })
      .expect(202);
    const profiles = await get(portal + '/profiles', cookie).expect(200);
    expect(profiles.body.map((p: { slug: string }) => p.slug)).toEqual(['m2a-a', 'm2a-b']);
    expect(await sql('select distinct patient_id from patient_accounts')).toHaveLength(2);
  });

  it.each(['email', 'ip'])('D63 limits registrations by %s', async (bucket) => {
    const ips = vi.spyOn(http.app.get(ClientIpResolver), 'resolve');
    vi.spyOn(http.app.get(AuthMailer), 'send').mockResolvedValue();
    vi.spyOn(http.app.get(AuthMailer), 'registrationReminder').mockResolvedValue();
    for (let i = 0; i < 6; i++) {
      ips.mockReturnValue('192.0.2.' + (bucket === 'ip' ? 1 : i + 1));
      const response = await post(register)
        .send({
          ...details,
          email: bucket === 'ip' ? 'fixture-' + i + '@example.test' : details.email,
        })
        .expect(i === 5 ? 429 : 202);
      if (i === 5) expect(response.headers['retry-after']).toMatch(/^[1-9]\d*$/);
    }
  });

  it.each(['doctor', 'org_admin', 'patient'] as const)(
    'R6 invitation takeover by %s invalidates credentials, old links and tokens',
    async (role) => {
      const mail = http.app.get(AuthMailer);
      const sent = vi.spyOn(mail, 'send').mockResolvedValue();
      const invites = vi.spyOn(mail, 'sendInvitation').mockResolvedValue('sent');
      await post(portal + '/orgs/m2a-b/register')
        .send(details)
        .expect(202);
      await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
      const [old] = await sql('select user_id from patient_accounts');
      const chart = await verifiedPatient(http);
      await sql('update patients set email=$1 where id=$2', [details.email, chart]);
      if (role === 'patient')
        await post(org + '/portal-invitations', staff.cookie)
          .send({ patientId: chart })
          .expect(201);
      else
        await post(org + '/invitations', staff.cookie)
          .send({ role, email: details.email, branchId: role === 'doctor' ? primaryBranch : null })
          .expect(201);
      const password = 'Mailbox-Owner-44512!';
      await post(api + '/auth/invitations/' + invites.mock.calls[0][2] + '/accept')
        .send({ fullName: 'Synthetic Owner', password })
        .expect(204);
      expect(
        await sql('select patient_id from patient_accounts where user_id=$1', [old.user_id]),
      ).toEqual(role === 'patient' ? [{ patient_id: chart }] : []);
      await post(api + '/auth/email/verify')
        .send({ token: sent.mock.calls[0][1] })
        .expect(400);
      await post(api + '/auth/login')
        .send({ email: details.email, password: details.password })
        .expect(401);
      await post(api + '/auth/login')
        .send({ email: details.email, password })
        .expect(200);
      expect(
        await sql(
          "select metadata from audit_logs where action='invitation.registration_claimed' and actor_user_id=$1",
          [old.user_id],
        ),
      ).toEqual([{ metadata: {} }]);
    },
  );

  it('R6 disabled invitations and active links cannot be taken over', async () => {
    const invites = vi.spyOn(http.app.get(AuthMailer), 'sendInvitation').mockResolvedValue('sent');
    const { cookie } = await signup();
    const [old] = await sql('select patient_id from patient_accounts');
    const other = await verifiedPatient(http);
    await sql('update patients set email=$1 where id=$2', [details.email, other]);
    await post(org + '/portal-invitations', staff.cookie)
      .send({ patientId: other })
      .expect(201);
    const accept = api + '/auth/invitations/' + invites.mock.calls[0][2] + '/accept';
    await post(accept, cookie).send({}).expect(404);
    expect(await sql('select patient_id from patient_accounts')).toEqual([old]);
    await sql("update users set status='disabled',email_verified_at=null where email=$1", [
      details.email,
    ]);
    await post(accept)
      .send({ fullName: 'Synthetic Person', password: details.password })
      .expect(401);
    expect(await sql('select patient_id from patient_accounts')).toEqual([old]);
  });

  it('R6 selectors are session bound and a linked platform admin remains excluded', async () => {
    const { cookie, path } = await signup();
    const other = await post(api + '/auth/login')
      .send({ email: details.email, password: details.password })
      .expect(200);
    const otherCookie = (other.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    expect(await profile(otherCookie)).not.toBe(path);
    await get(path + '/appointments', otherCookie).expect(404);
    await get(path + '/appointments', cookie).expect(200);
    const admin = await http.member([], organizationA, true);
    await sql(
      'insert into patient_accounts (organization_id,user_id,patient_id) values ($1,$2,$3)',
      [organizationA, admin.id, await verifiedPatient(http)],
    );
    await get(portal + '/profiles', admin.cookie).expect(404);
  });

  it('R6 disabled logins cannot be activated or reset by another registration', async () => {
    const sent = vi.spyOn(http.app.get(AuthMailer), 'send').mockResolvedValue();
    const reminder = vi.spyOn(http.app.get(AuthMailer), 'registrationReminder').mockResolvedValue();
    await post(register).send(details).expect(202);
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    await sql("update users set status='disabled' where email=$1", [details.email]);
    await post(register).send(details).expect(202);
    await vi.waitFor(() => expect(reminder).toHaveBeenCalledTimes(1));
    expect(sent).toHaveBeenCalledTimes(1);
    await post(api + '/auth/email/verify').send({ token: sent.mock.calls[0][1] });
    expect(await sql('select status from users where email=$1', [details.email])).toEqual([
      { status: 'disabled' },
    ]);
  });

  it('R6 lost registration after 25h rotates credentials and every live verification link', async () => {
    const sent = vi.spyOn(http.app.get(AuthMailer), 'send').mockResolvedValue();
    const first = await post(register).send(details).expect(202);
    clock.advance(25 * HOUR);
    const password = 'Replacement-Final-8057!';
    const next = await post(register)
      .send({ ...details, password })
      .expect(202);
    expect([next.text, next.headers]).toEqual([first.text, first.headers]);
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(2));
    await post(api + '/auth/email/verify')
      .send({ token: sent.mock.calls[0][1] })
      .expect(400);
    await post(register)
      .send({ ...details, password })
      .expect(202);
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(3));
    await post(api + '/auth/email/verify')
      .send({ token: sent.mock.calls[1][1] })
      .expect(400);
    await post(api + '/auth/email/verify')
      .send({ token: sent.mock.calls[2][1] })
      .expect(204);
    await post(api + '/auth/login')
      .send({ email: details.email, password: details.password })
      .expect(401);
    await post(api + '/auth/login')
      .send({ email: details.email, password })
      .expect(200);
    expect(await sql('select id from users where email=$1', [details.email])).toHaveLength(1);
    expect(await sql('select id from patients')).toHaveLength(1);
    expect(await sql('select id from patient_accounts')).toHaveLength(1);
  });

  it('R6 pending limit serializes concurrent bookings, permits replay and releases capacity', async () => {
    const { cookie, path } = await signup();
    const book = (hour: number, key = randomUUID()) =>
      post(path + '/appointments', cookie)
        .set('Idempotency-Key', key)
        .send(booking(hour));
    const key = randomUUID();
    const first = await book(48, key).expect(201);
    const [chart] = await sql('select patient_id from patient_accounts');
    const staffBook = (hour: number) =>
      post(org + '/appointments', staff.cookie)
        .set('Idempotency-Key', randomUUID())
        .send({ ...booking(hour), patientId: chart.patient_id });
    await staffBook(48.25).expect(201);
    const race = await Promise.all([book(48.5), book(48.75)]);
    expect(race.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(race.find((r) => r.status === 422)?.body.code).toBe('PENDING_BOOKING_LIMIT');
    expect((await book(48, key).expect(201)).body).toEqual(first.body);
    await post(portal + '/appointments/' + first.body.id + '/cancel', cookie).expect(200);
    await book(48).expect(201);
    await book(24).expect(422);
    await staffBook(24.25).expect(201);
    await post(org + '/patients/' + chart.patient_id + '/verify', staff.cookie).expect(200);
    await book(24).expect(201);
    expect(await sql("select id from appointments where status='scheduled'")).toHaveLength(5);
  });

  it('R6 checked-in appointments cannot be cancelled more than a day ahead', async () => {
    const { cookie, path } = await signup();
    const { body } = await post(path + '/appointments', cookie)
      .set('Idempotency-Key', randomUUID())
      .send(booking())
      .expect(201);
    await post(org + '/appointments/' + body.id + '/check-in', clinician.cookie).expect(200);
    expect((await get(path + '/appointments', cookie)).body[0].canCancel).toBe(false);
    await post(portal + '/appointments/' + body.id + '/cancel', cookie).expect(422);
  });

  it('D23 concurrent booking replay, D40 overlaps and R5 pending patient', async () => {
    const { cookie, path } = await signup();
    const book = (data: object, key = randomUUID()) =>
      post(path + '/appointments', cookie)
        .set('Idempotency-Key', key)
        .send(data);
    const key = randomUUID();
    const [one, two] = await Promise.all([
      book(booking(), key).expect(201),
      book(booking(), key).expect(201),
    ]);
    expect(one.body).toEqual(two.body);
    expect((await book(booking(), key).expect(201)).body).toEqual(one.body);
    expect(await sql('select booking_channel from appointments')).toEqual([
      { booking_channel: 'portal' },
    ]);
    expect((await book(booking(24), key).expect(422)).body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await book(booking(-1)).expect(422)).body.code).toBe('APPOINTMENT_IN_PAST');
    expect((await book(booking(29)).expect(409)).body.code).toBe('OUTSIDE_AVAILABILITY');
    expect((await book(booking()).expect(409)).body.code).toBe('SLOT_TAKEN');
    expect(
      (await book({ ...booking(), doctorId: (await provider()).id }).expect(409)).body.code,
    ).toBe('PATIENT_DOUBLE_BOOKED');
    await book({ ...booking(), override: { durationMinutes: 10 } }).expect(400);
    const target = org + '/appointments/' + one.body.id;
    await post(target + '/check-in', clinician.cookie).expect(200);
    expect((await post(target + '/encounter', clinician.cookie).expect(422)).body.code).toBe(
      'PATIENT_NOT_VERIFIED',
    );
  });

  it('D65 refuses exactly 24 hours, cancels a later video visit, reminder and room', async () => {
    const { cookie, path } = await signup();
    const book = (hour: number) =>
      post(path + '/appointments', cookie)
        .set('Idempotency-Key', randomUUID())
        .send({ ...booking(hour), visitMode: 'video' })
        .expect(201);
    const cancel = (id: string) => post(portal + '/appointments/' + id + '/cancel', cookie);
    const after = await book(48);
    expect(await sql('select template from notifications order by template')).toEqual([
      { template: 'appointment.confirmation' },
      { template: 'appointment.reminder_24h' },
    ]);
    expect((await cancel(after.body.id).expect(200)).body.status).toBe('cancelled');
    const [room] = await sql('select provider_room_name from video_sessions');
    expect(http.app.get<FakeDailyClient>(DAILY).calls).toContainEqual({
      step: 'delete',
      name: room.provider_room_name,
    });
    expect((await get(path + '/appointments', cookie).expect(200)).body[0]).toMatchObject({
      status: 'cancelled',
      sessionId: null,
    });
    expect(
      await sql("select status from notifications where template='appointment.reminder_24h'"),
    ).toEqual([{ status: 'cancelled' }]);
    expect(
      await sql("select id from notifications where template='appointment.cancellation'"),
    ).toHaveLength(1);
    await cancel(after.body.id).expect(422);
    const boundary = await book(24);
    expect((await cancel(boundary.body.id).expect(422)).body.code).toBe(
      'CANCELLATION_WINDOW_CLOSED',
    );
    clock.advance(1000);
    await cancel(boundary.body.id).expect(422);
  });

  it('D5 exact visit schema and SOAP exclusion, released summaries, confirmed diagnoses, signed prescriptions and released labs', async () => {
    const id = await verifiedPatient(http);
    const { cookie, id: user } = await portalUser(http, id);
    const path = await profile(cookie);
    const read = async (resource: string) => {
      const response = await get(path + '/' + resource, cookie).expect(200);
      noSoap(response.body);
      return response.body;
    };
    await sql('truncate audit_logs');
    expect(await read('visits')).toEqual([]);
    expect(await sql('select id from audit_logs')).toEqual([]);
    const [visit] = await sql(
      "insert into encounters(organization_id,patient_id,branch_id,doctor_id,encounter_type,status,started_at,patient_summary) values ($1,$2,$3,$4,'in_person','open',now(),'Hidden summary') returning id",
      [organizationA, id, primaryBranch, doctorId],
    );
    const args = [organizationA, id, visit.id, doctorId];
    await sql(
      "insert into soap_notes(organization_id,encounter_id,author_doctor_id,version,subjective) values ($1,$2,$3,1,'Private SOAP')",
      [organizationA, visit.id, doctorId],
    );
    await sql(
      "insert into diagnoses(organization_id,patient_id,encounter_id,recorded_by_doctor_id,code_system,code,display,verification_status) select $1,$2,$3,$4,'icd10','I10',s,s from unnest(array['confirmed','refuted','provisional','entered_in_error']) s",
      args,
    );
    await sql(
      "insert into prescriptions(organization_id,patient_id,encounter_id,prescriber_doctor_id,status,signed_at,notes) select $1,$2,$3,$4,s,case when s<>'draft' then now() end,'Internal Rx only' from unnest(array['draft','cancelled','active','completed']) s",
      args,
    );
    expect(await read('visits')).toEqual([]);
    expect(await read('diagnoses')).toEqual([]);
    expect(await read('prescriptions')).toEqual([]);
    await sql("update encounters set status='closed',closed_at=now() where id=$1", [visit.id]);
    const diagnosis = {
      code: 'I10',
      codeSystem: 'icd10',
      display: 'confirmed',
      clinicalStatus: 'active',
      onsetDate: null,
    };
    expect(await read('diagnoses')).toEqual([diagnosis]);
    const rx = await read('prescriptions');
    for (const item of rx)
      expect(Object.keys(item).sort()).toEqual(['items', 'signedAt', 'status']);
    expect(JSON.stringify(rx)).not.toContain('Internal Rx only');
    expect(rx.map((r: { status: string }) => r.status).sort()).toEqual(['active', 'completed']);
    expect(await read('visits')).toEqual([
      {
        startedAt: expect.any(String),
        branch: 'Primary branch',
        timezone: 'UTC',
        doctor: 'Synthetic Doctor',
        visitType: 'in_person',
        diagnoses: [diagnosis],
        prescriptions: rx,
      },
    ]);
    await sql('update encounters set patient_summary_released_at=now() where id=$1', [visit.id]);
    expect((await read('visits'))[0].patientSummary).toBe('Hidden summary');
    await sql(
      "insert into encounters(organization_id,patient_id,encounter_type,status,started_at,source_system,external_facility_name,patient_summary) values ($1,$2,'imported','closed',now()+interval '1 day','synthea','External','Private')",
      [organizationA, id],
    );
    expect((await read('visits'))[0]).toEqual({
      startedAt: expect.any(String),
      facility: 'External',
      diagnoses: [],
    });
    const [file] = await sql(
      "insert into files(organization_id,patient_id,uploaded_by,storage_key,original_name,content_type,size_bytes,purpose,status) values ($1,$2,$3,'test-file','Private filename','application/pdf',42,'lab_report','available') returning id",
      [organizationA, id, staff.id],
    );
    await sql(
      "insert into observations(organization_id,patient_id,category,code,display,value_text,effective_at,file_id,status,released_to_patient_at) select $1,$2,'laboratory','123',s,s,now(),$3,case when s='error' then 'entered_in_error' else 'final' end,case when s<>'hidden' then now() end from unnest(array['hidden','shown','error']) s",
      [organizationA, id, file.id],
    );
    const labs = await read('lab-results');
    expect(labs.map((l: { display: string }) => l.display)).toEqual(['shown']);
    const download = 'lab-results/' + file.id + '/download';
    const report = await read(download);
    expect(decodeURIComponent(report.url)).toContain('lab-report-');
    expect(report.url).not.toContain('Private');
    await sql(
      "update patients set verification_status='pending',verified_at=null,verified_by=null where id=$1",
      [id],
    );
    for (const kind of ['visits', 'prescriptions', 'diagnoses', 'lab-results'])
      expect(await read(kind)).toEqual([]);
    await get(path + '/' + download, cookie).expect(404);
    await sql("update patients set verification_status='verified',verified_at=now() where id=$1", [
      id,
    ]);
    await sql("update observations set released_to_patient_at=null where display='shown'");
    await get(path + '/' + download, cookie).expect(404);
    const audit = await sql(
      "select patient_id,actor_roles,actor_user_id,metadata,resource_type from audit_logs where action='portal.record.read'",
    );
    expect(audit.map((a) => a.resource_type).sort()).toEqual([
      'diagnoses',
      'lab_report',
      'labs',
      'prescriptions',
      'visits',
      'visits',
      'visits',
    ]);
    for (const row of audit)
      expect(row).toMatchObject({
        patient_id: id,
        actor_user_id: user,
        actor_roles: ['patient'],
        metadata: {},
      });
  });

  it('R6 staff record access includes patient reads and patient chat without changing staff names', async () => {
    const id = await verifiedPatient(http);
    const { cookie, id: user } = await portalUser(http, id);
    const path = await profile(cookie);
    await issuedInvoice(http, staff.cookie, id);
    await sql(
      "insert into encounters(organization_id,patient_id,branch_id,doctor_id,encounter_type,status,started_at,closed_at) values ($1,$2,$3,$4,'in_person','closed',now(),now())",
      [organizationA, id, primaryBranch, doctorId],
    );
    await sql(
      "insert into observations(organization_id,patient_id,category,code,display,value_text,effective_at,released_to_patient_at) values ($1,$2,'laboratory','123','Synthetic lab','Private lab',now(),now())",
      [organizationA, id],
    );
    await sql('truncate audit_logs');
    for (const kind of ['visits', 'lab-results', 'invoices'])
      await get(path + '/' + kind, cookie).expect(200);
    await sql(
      `insert into audit_logs(organization_id,patient_id,actor_user_id,actor_type,actor_roles,action,resource_type,outcome)
      values ($1,$2,$3,'user','{patient}','clinical.read','consultation_messages','success'),
      ($1,$2,$4,'user','{doctor}','clinical.read','chart','success')`,
      [organizationA, id, user, clinician.id],
    );
    const panel = await get(
      org + '/audit-logs?patientId=' + id + '&clinicalReads=all',
      staff.cookie,
    ).expect(200);
    const self = panel.body.items.filter(
      (row: { actorLabel: string }) => row.actorLabel === 'Patient (self)',
    );
    expect(self.map((row: { resourceType: string }) => row.resourceType).sort()).toEqual([
      'consultation_messages',
      'invoices',
      'labs',
      'visits',
    ]);
    expect(panel.body.items).toContainEqual(
      expect.objectContaining({ actorName: clinician.fullName, resourceType: 'chart' }),
    );
    expect(panel.text).not.toMatch(/Private lab|Synthetic lab/);
  });

  it('R6-16 shows released labs during an open visit without exposing the visit', async () => {
    const id = await verifiedPatient(http);
    const { cookie } = await portalUser(http, id);
    const path = await profile(cookie);
    const [visit] = await sql(
      "insert into encounters(organization_id,patient_id,branch_id,doctor_id,encounter_type,status,started_at) values ($1,$2,$3,$4,'in_person','open',now()) returning id",
      [organizationA, id, primaryBranch, doctorId],
    );
    await sql(
      "insert into observations(organization_id,patient_id,encounter_id,category,code,display,value_text,effective_at,released_to_patient_at) select $1,$2,$3,'laboratory','123',s,s,now(),case when s='released' then now() end from unnest(array['released','hidden']) s",
      [organizationA, id, visit.id],
    );
    expect((await get(path + '/visits', cookie).expect(200)).body).toEqual([]);
    expect(
      (await get(path + '/lab-results', cookie).expect(200)).body.map(
        (row: { display: string }) => row.display,
      ),
    ).toEqual(['released']);
  });
  it('R6-16 relinks verified duplicates only to the recorded target', async () => {
    const { cookie } = await signup();
    const [{ patient_id: original }] = await sql('select patient_id from patient_accounts');
    const target = await verifiedPatient(http),
      other = await verifiedPatient(http);
    await sql('update patients set email=$1 where id in ($2,$3)', [details.email, target, other]);
    const path = org + '/patients/' + original;
    await post(path + '/verify', staff.cookie).expect(200);
    await post(path + '/deactivate', staff.cookie)
      .send({ reasonCode: 'duplicate_of_existing', existingPatientId: target })
      .expect(200);
    const mail = vi.spyOn(http.app.get(AuthMailer), 'sendInvitation').mockResolvedValue('sent');
    for (const patientId of [other, target]) {
      await post(org + '/portal-invitations', staff.cookie)
        .send({ patientId })
        .expect(201);
      await post(api + '/auth/invitations/' + mail.mock.calls.at(-1)![2] + '/accept', cookie)
        .send({})
        .expect(patientId === target ? 204 : 404);
      expect(await sql('select patient_id from patient_accounts')).toEqual([
        { patient_id: patientId === target ? target : original },
      ]);
    }
  });

  it('D64 requires a staff invitation after marking a duplicate, retaining the old record', async () => {
    const { cookie, path } = await signup();
    const [pending] = await sql('select patient_id from patient_accounts');
    const visit = await post(path + '/appointments', cookie)
      .set('Idempotency-Key', randomUUID())
      .send(booking())
      .expect(201);
    const existing = await verifiedPatient(http);
    await sql('update patients set email=$1 where id=$2', [details.email, existing]);
    await post(org + '/patients/' + pending.patient_id + '/mark-duplicate', staff.cookie)
      .send({ existingPatientId: existing })
      .expect(200);
    await get(path + '/appointments', cookie).expect(404);
    expect((await sql('select patient_id from patient_accounts'))[0]).toEqual(pending);
    const mail = vi.spyOn(http.app.get(AuthMailer), 'sendInvitation').mockResolvedValue('sent');
    await post(org + '/portal-invitations', staff.cookie)
      .send({ patientId: existing })
      .expect(201);
    await post(api + '/auth/invitations/' + mail.mock.calls[0][2] + '/accept', cookie)
      .send({})
      .expect(204);
    expect(await sql('select patient_id from patient_accounts')).toEqual([
      { patient_id: existing },
    ]);
    expect(await sql('select patient_id from appointments where id=$1', [visit.body.id])).toEqual([
      pending,
    ]);
    expect(await sql('select status from patients where id=$1', [pending.patient_id])).toEqual([
      { status: 'inactive' },
    ]);
  });

  it('lists all issued bills, voids and payment history and suppresses unchanged invoice polls', async () => {
    const patient = await verifiedPatient(http);
    const { cookie } = await portalUser(http, patient);
    const path = await profile(cookie);
    const a = await issuedInvoice(http, staff.cookie, patient);
    const b = await issuedInvoice(http, staff.cookie, patient);
    await post(org + '/invoices/' + a.id + '/void', staff.cookie)
      .send({ reason: 'Synthetic correction' })
      .expect(200);
    await post(org + '/invoices/' + b.id + '/payments', staff.cookie)
      .send({ amountMinor: 30000, method: 'cash' })
      .expect(201);
    const history = await get(path + '/invoices', cookie).expect(200);
    noSoap(history.body);
    expect(history.body).toHaveLength(2);
    expect(history.body).toContainEqual(
      expect.objectContaining({ id: a.id, status: 'void', payable: false }),
    );
    const url = portal + '/invoices/' + b.id;
    const invoice = await get(url, cookie).expect(200);
    expect(invoice.body.payments).toEqual([
      { amountMinor: 30000, method: 'cash', status: 'succeeded', date: expect.any(String) },
    ]);
    const revision = invoice.headers['x-invoice-revision'];
    const poll = await get(url, cookie).set('If-None-Match', revision).expect(304);
    expect(
      await sql('select id from audit_logs where request_id=$1', [poll.headers['x-request-id']]),
    ).toEqual([]);
    await post(org + '/invoices/' + b.id + '/payments', staff.cookie)
      .send({ amountMinor: 70000, method: 'cash' })
      .expect(201);
    expect(
      (await get(url, cookie).set('If-None-Match', revision).expect(200)).body.payments,
    ).toHaveLength(2);
  });

  it('D25 enumerates every portal route, with same-clinic and cross-clinic isolation', async () => {
    const routes = collectControllerRoutes(http.app).filter((r) => r.path.startsWith(portal + '/'));
    const expected: Record<string, string> = {
      'GET orgs/:slug': 'public',
      'POST orgs/:slug/register': 'public',
      'GET profiles': 'portal.profile.read',
      'GET orgs/:slug/branches/:branchId/slots': 'portal.appointment.read',
      'GET profiles/:patientId/appointments': 'portal.appointment.read',
      'POST profiles/:patientId/appointments': 'portal.appointment.book',
      'POST appointments/:id/cancel': 'portal.appointment.cancel',
      'GET profiles/:patientId/visits': 'portal.record.read',
      'GET profiles/:patientId/prescriptions': 'portal.record.read',
      'GET profiles/:patientId/diagnoses': 'portal.record.read',
      'GET profiles/:patientId/lab-results': 'portal.record.read',
      'GET profiles/:patientId/lab-results/:id/download': 'portal.record.read',
      'GET profiles/:patientId/invoices': 'portal.billing.read',
      'GET invoices': 'portal.billing.read',
      'GET invoices/:id': 'portal.billing.read',
      'POST invoices/:id/checkout': 'billing.pay_online',
      'GET video-visits': 'portal.video.read',
      'GET clinics/:clinicId/video-sessions/:id': 'portal.video.read',
      'POST clinics/:clinicId/video-sessions/:id/token': 'portal.video.read',
      'GET clinics/:clinicId/video-sessions/:id/messages': 'portal.video.read',
      'POST clinics/:clinicId/video-sessions/:id/messages': 'portal.video.read',
    };
    expect(routes.map((r) => r.method + ' ' + r.path.slice(portal.length + 1)).sort()).toEqual(
      Object.keys(expected).sort(),
    );
    const patient = await verifiedPatient(http);
    const owner = await portalUser(http, patient);
    const path = await profile(owner.cookie);
    const invoice = await issuedInvoice(http, staff.cookie, patient);
    const booked = await post(path + '/appointments', owner.cookie)
      .set('Idempotency-Key', randomUUID())
      .send({ ...booking(), visitMode: 'video' })
      .expect(201);
    const [session] = await sql('select id from video_sessions');
    const directory = await http.call('get', portal + '/orgs/m2a-a').expect(200);
    expect(Object.keys(directory.body).sort()).toEqual(['branches', 'name']);
    expect(directory.body.branches[0].doctors).toEqual([
      { id: doctorId, name: 'Synthetic Doctor', specialty: null },
    ]);
    for (const orgId of [organizationA, organizationB]) {
      const other = await portalUser(http, await verifiedPatient(http, orgId), orgId);
      const ownPath = await profile(other.cookie);
      expect(ownPath).not.toBe(path);
      for (const route of routes) {
        const suffix = route.path.slice(portal.length + 1);
        expect(route.isPublic ? 'public' : route.permission).toBe(
          expected[route.method + ' ' + suffix],
        );
        if (route.isPublic || suffix === 'profiles') continue;
        if (!suffix.includes(':')) {
          expect((await get(route.path, other.cookie).expect(200)).body).toEqual([]);
          continue;
        }
        if (suffix.includes('/slots') && orgId === organizationA) continue;
        const id = suffix.startsWith('clinics')
          ? session.id
          : suffix.startsWith('invoices')
            ? invoice.id
            : suffix.startsWith('appointments')
              ? booked.body.id
              : randomUUID();
        const target = route.path
          .replace('/profiles/:patientId', path.slice(portal.length))
          .replace(':slug', 'm2a-a')
          .replace(':branchId', primaryBranch)
          .replace(':clinicId', organizationA)
          .replace(':id', id);
        const request = http.call(route.method === 'GET' ? 'get' : 'post', target, other.cookie);
        if (suffix.endsWith('checkout'))
          request.set('Idempotency-Key', randomUUID()).send({ amountMinor: invoice.totalMinor });
        const denied = await request;
        expect(denied.status, route.path).toBe(404);
        expect(denied.text).not.toContain(patient);
      }
      await get(portal + '/orgs/m2a-a/branches/' + foreignBranch + '/slots', other.cookie).expect(
        404,
      );
    }
    await sql('delete from patient_accounts where user_id=$1', [owner.id]);
    await get(path + '/visits', owner.cookie).expect(404);
  });

  it('R6 registration timing stays within three milliseconds across medians', async () => {
    const mail = http.app.get(AuthMailer);
    vi.spyOn(mail, 'send').mockResolvedValue();
    vi.spyOn(mail, 'registrationReminder').mockResolvedValue();
    await verifiedPatient(http);
    await post(register).send(details).expect(202);
    const ips = vi.spyOn(http.app.get(ClientIpResolver), 'resolve');
    const server: Server = http.app.getHttpServer();
    if (!server.listening) await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const location = server.address();
    if (!location || typeof location === 'string') throw new Error('Missing HTTP port');
    const samples: number[][] = [[], [], [], []];
    for (let round = 0; round < 63; round++) {
      clock.advance(16 * 60 * 1000);
      const variants = [
        {
          lastName: 'Unique' + randomUUID().slice(0, 8),
          dateOfBirth: '1950-01-01',
          email: 'unique' + round + '@example.test',
        },
        { lastName: 'Billing', email: 'duplicate' + round + '@example.test' },
        { email: details.email },
        { email: staff.email },
      ];
      for (let i = 0; i < variants.length; i++) {
        const index = (i + round) % variants.length;
        ips.mockReturnValue('192.0.2.' + (i + 1));
        const payload = JSON.stringify({ ...details, ...variants[index] });
        const ms = await new Promise<number>((resolve, reject) => {
          const start = performance.now();
          const req = request(
            {
              host: '127.0.0.1',
              port: location.port,
              path: register,
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
                'X-Requested-With': 'XMLHttpRequest',
              },
            },
            (response) => {
              response.resume();
              response.on('end', () =>
                response.statusCode === 202
                  ? resolve(performance.now() - start)
                  : reject(new Error('Expected accepted registration, got ' + response.statusCode)),
              );
            },
          );
          req.on('error', reject);
          req.end(payload);
        });
        if (round >= 3) samples[index].push(ms);
      }
    }
    const medians = samples.map((values) => {
      expect(values).toHaveLength(60);
      return values.sort((a, b) => a - b)[30];
    });
    console.info(
      'R6 medians (new/duplicate/pending/active ms)',
      medians.map((ms) => ms.toFixed(2)).join(' / '),
    );
    expect(Math.max(...medians) - Math.min(...medians)).toBeLessThanOrEqual(3);
  }, 180000);
});

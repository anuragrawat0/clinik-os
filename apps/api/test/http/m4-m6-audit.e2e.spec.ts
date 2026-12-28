// M4–M6 full-audit probes (as-built/audits/2026-12-22-m4-m6-audit.md). Synthetic data only.
// Each `A46-…` id matches the report. Probes named "current behaviour" assert a CONFIRMED finding
// as it exists today; invert them to the acceptance test in the report's fix list when it lands.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SKIP_CSRF_KEY } from '../../src/core/auth/skip-csrf.decorator';
import { PAYMENTS, type FakePaymentsProvider } from '../../src/modules/billing/stripe';
import { SessionService } from '../../src/modules/identity/core';
import { AuthMailer } from '../../src/modules/notifications/auth-mailer';
import { DAILY, type FakeDailyClient } from '../../src/modules/telehealth/daily';
import { organizationA, organizationB } from '../db/harness';
import { collectControllerRoutes } from '../helpers/express-routes';
import { FakeClock, MINUTE } from '../helpers/fake-clock';
import {
  api,
  orgPath,
  primaryBranch,
  secondaryBranch,
  startM2aHttp,
  type M2aHttp,
} from '../helpers/m2a-http';
import {
  policy,
  portalUser,
  postWebhook,
  sessionEvent,
  useFakeStripe,
  verifiedPatient,
} from '../helpers/m5-billing';
import type { FixtureMeta } from '../helpers/request-meta';

const start = new Date('2031-09-01T09:00:00.000Z');
const clock = new FakeClock(start);
const org = orgPath();
const portal = `${api}/portal`;
// Distinctive synthetic identity and chat text: none may reach a provider payload or audit row.
const identity = { first: 'Zelphinea', last: 'Quorrowyn', dob: '1979-03-14' };
const chatSecret = 'A46-PRIVATE-CHAT-SENTINEL';

type Member = Awaited<ReturnType<M2aHttp['member']>>;
let http: M2aHttp;
let daily: FakeDailyClient;
let stripe: FakePaymentsProvider;
let owner: Member;
let admin: Member;
let manager: Member;
let receptionist: Member;
let doctor: Member;
let otherDoctor: Member;
let doctorId: string;
let otherDoctorId: string;

const sql = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await http.harness.adminPool.query(text, values)).rows as T[];
const get = (path: string, cookie?: string) => http.call('get', path, cookie);
const post = (path: string, cookie?: string) => http.call('post', path, cookie);
const ok = (status: number) => expect(status, `status ${status}`).toBeLessThan(300);

async function doctorRow(member: Member, orgId = organizationA) {
  const [row] = await sql<{ id: string }>(
    "INSERT INTO doctors (organization_id,user_id,display_name) VALUES ($1,$2,'Synthetic Doctor') RETURNING id",
    [orgId, member.id],
  );
  return row!.id;
}

/** A fresh session for a user, after the fake clock moved past the idle limit. */
async function cookieFor(userId: string) {
  const token = await http.app
    .get(SessionService)
    .create(userId, { ip: null, userAgent: null, requestId: 'a46-fixture' } as FixtureMeta);
  return `__Host-session=${token.rawToken}`;
}

/** A verified chart with distinctive names, linked to a portal login. */
async function linkedPatient(orgId = organizationA) {
  const patientId = await verifiedPatient(http, orgId);
  const user = await portalUser(http, patientId, orgId);
  const [{ email }] = await sql<{ email: string }>('SELECT email FROM users WHERE id=$1', [
    user.id,
  ]);
  await sql(
    'UPDATE patients SET first_name=$2,last_name=$3,date_of_birth=$4,email=$5 WHERE id=$1',
    [patientId, identity.first, identity.last, identity.dob, email],
  );
  const profiles = (await get(`${portal}/profiles`, user.cookie).expect(200)).body as {
    patientId: string;
  }[];
  return { ...user, email, patientId, path: `${portal}/profiles/${profiles[0]!.patientId}` };
}
type Linked = Awaited<ReturnType<typeof linkedPatient>>;

/** Staff video booking that starts `offset` minutes from the fake clock. */
async function bookVideo(patientId: string, offset = 11, by = owner.cookie, doctor = doctorId) {
  const startsAt = new Date(clock.now().getTime() + offset * MINUTE);
  const { body } = await post(`${org}/appointments`, by)
    .set('Idempotency-Key', randomUUID())
    .send({
      patientId,
      doctorId: doctor,
      branchId: primaryBranch,
      visitMode: 'video',
      startsAt,
      override: { durationMinutes: 15 },
    })
    .expect(201);
  return { id: body.id as string, path: `${org}/appointments/${body.id}`, startsAt };
}

async function sessionOf(appointmentId: string) {
  const [row] = await sql<{ id: string; opens_at: Date; closes_at: Date; status: string }>(
    'SELECT id, opens_at, closes_at, status FROM video_sessions WHERE appointment_id=$1',
    [appointmentId],
  );
  return {
    ...row!,
    staff: `${org}/video-sessions/${row!.id}`,
    portal: `${portal}/clinics/${organizationA}/video-sessions/${row!.id}`,
  };
}

async function startVideo(appointmentPath: string, cookie = doctor.cookie) {
  const opened = await post(`${appointmentPath}/encounter`, cookie).expect(201);
  return `${org}/encounters/${opened.body.id}`;
}

async function signAndClose(visit: string, cookie = doctor.cookie) {
  const workspace = await get(visit, cookie).expect(200);
  await post(`${visit}/soap-note/sign`, cookie)
    .set('If-Match', workspace.body.draft.etag)
    .expect(200);
  await post(`${visit}/close`, cookie).expect(200);
}

const status = async (table: 'appointments' | 'invoices', id: string) =>
  (await sql<{ status: string }>(`SELECT status FROM ${table} WHERE id=$1`, [id]))[0]!.status;

async function draftInvoice(patientId: string, appointmentId?: string, branchId = primaryBranch) {
  const { body } = await post(`${org}/invoices`, owner.cookie)
    .send({
      branchId,
      patientId,
      ...(appointmentId ? { appointmentId } : {}),
      items: [{ description: 'Synthetic consultation', unitPriceMinor: 60_000, quantity: 1 }],
      discountMinor: 0,
    })
    .expect(201);
  return body.id as string;
}

async function issued(patientId: string, appointmentId?: string) {
  const id = await draftInvoice(patientId, appointmentId);
  const { body } = await post(`${org}/invoices/${id}/issue`, owner.cookie).expect(200);
  return body as { id: string; totalMinor: number };
}

function checkout(invoiceId: string, amountMinor: number, cookie: string, key = randomUUID()) {
  return post(`${portal}/invoices/${invoiceId}/checkout`, cookie)
    .set('Idempotency-Key', key)
    .send({ amountMinor });
}

async function settleCheckout(invoiceId: string, amountMinor: number) {
  const [payment] = await sql<{ id: string; session: string }>(
    "SELECT id, stripe_checkout_session_id AS session FROM payments WHERE invoice_id=$1 AND status='pending'",
    [invoiceId],
  );
  const event = sessionEvent({
    sessionId: payment!.session,
    organizationId: organizationA,
    invoiceId,
    paymentId: payment!.id,
    amountTotal: amountMinor,
  });
  return postWebhook(http, event, clock.now().getTime());
}

async function replaceRoles(member: Member, roles: { role: string; branchId: string | null }[]) {
  return http.call('put', `${org}/members/${member.id}/roles`, owner.cookie).send({ roles });
}

describe('A46 · M4–M6 full audit probes', () => {
  beforeAll(async () => {
    useFakeStripe();
    http = await startM2aHttp(clock);
    daily = http.app.get(DAILY);
    stripe = http.app.get(PAYMENTS);
  }, 180_000);
  afterAll(async () => http?.close());
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    clock.set(start);
    daily.calls.length = 0;
    stripe.calls.length = 0;
    await http.seed();
    owner = await http.member([{ role: 'org_owner', branchId: null }]);
    admin = await http.member([{ role: 'org_admin', branchId: null }]);
    manager = await http.member([{ role: 'branch_manager', branchId: primaryBranch }]);
    receptionist = await http.member([{ role: 'receptionist', branchId: primaryBranch }]);
    doctor = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
    otherDoctor = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
    doctorId = await doctorRow(doctor);
    otherDoctorId = await doctorRow(otherDoctor);
  });

  describe('Section C · cross-milestone flows', () => {
    it('A46-C1 video visit → encounter → completion → invoice → claim → insurance and cash payment → paid', async () => {
      const patient = await linkedPatient();
      const visit = await bookVideo(patient.patientId);
      const session = await sessionOf(visit.id);
      clock.set(session.opens_at);
      const encounter = await startVideo(visit.path);
      expect(await status('appointments', visit.id)).toBe('in_progress');
      await post(`${session.portal}/token`, patient.cookie).expect(200);
      await post(`${session.staff}/token`, doctor.cookie).expect(200);
      await post(`${session.portal}/messages`, patient.cookie)
        .send({ body: chatSecret })
        .expect(201);
      await post(`${session.staff}/messages`, doctor.cookie).send({ body: 'Reply' }).expect(201);
      await signAndClose(encounter);
      await post(`${session.staff}/end`, doctor.cookie).expect(204);
      expect(await status('appointments', visit.id)).toBe('completed');

      // Billing picks up the completed visit by appointment link (D62: the API accepts it).
      const invoice = await issued(patient.patientId, visit.id);
      const policyId = await policy(http, patient.patientId);
      const claim = await post(`${org}/insurance-claims`, receptionist.cookie)
        .send({ invoiceId: invoice.id, insurancePolicyId: policyId, amountClaimedMinor: 40_000 })
        .expect(201);
      const claimPath = `${org}/insurance-claims/${claim.body.id}`;
      ok((await post(`${claimPath}/submit`, receptionist.cookie)).status);
      ok(
        (
          await post(`${claimPath}/record-decision`, receptionist.cookie).send({
            status: 'approved',
            amountApprovedMinor: 40_000,
          })
        ).status,
      );
      ok((await post(`${claimPath}/record-payment`, receptionist.cookie).send({})).status);
      expect(await status('invoices', invoice.id)).toBe('partially_paid');
      ok(
        (
          await post(`${org}/invoices/${invoice.id}/payments`, receptionist.cookie).send({
            amountMinor: 20_000,
            method: 'cash',
          })
        ).status,
      );
      expect(await status('invoices', invoice.id)).toBe('paid');
      const claimView = await get(claimPath, receptionist.cookie).expect(200);
      expect(claimView.body.status).toBe('paid');
      // The patient sees the paid bill and the closed video visit, never the chat or SOAP.
      const bill = await get(`${portal}/invoices/${invoice.id}`, patient.cookie).expect(200);
      expect(bill.body.status).toBe('paid');
      const visits = await get(`${patient.path}/visits`, patient.cookie).expect(200);
      expect(visits.body).toHaveLength(1);
      expect(JSON.stringify(visits.body)).not.toContain(chatSecret);
      // One appointment, one encounter, one invoice: the chain is linked by composite keys.
      expect(
        await sql(
          `SELECT a.status AS appointment, e.status AS encounter, i.status AS invoice, c.status AS claim
           FROM appointments a JOIN encounters e ON e.appointment_id=a.id
           JOIN invoices i ON i.appointment_id=a.id JOIN insurance_claims c ON c.invoice_id=i.id
           WHERE a.id=$1`,
          [visit.id],
        ),
      ).toEqual([
        { appointment: 'completed', encounter: 'closed', invoice: 'paid', claim: 'paid' },
      ]);
    });

    it('A46-C2 current behaviour: reschedule moves only the video window; a cancelled visit’s invoice stays payable and a paid one is not flagged', async () => {
      const patient = await linkedPatient();
      const visit = await bookVideo(patient.patientId, 60);
      const before = await sessionOf(visit.id);
      const invoice = await issued(patient.patientId, visit.id);
      const appointment = await get(visit.path, owner.cookie).expect(200);
      const moved = new Date(visit.startsAt.getTime() + 2 * 60 * MINUTE);
      await post(`${visit.path}/reschedule`, owner.cookie)
        .set('If-Match', String(appointment.body.version))
        .send({ startsAt: moved, override: { durationMinutes: 15 } })
        .expect(200);
      const after = await sessionOf(visit.id);
      expect(after.id).toBe(before.id);
      expect(after.opens_at.getTime() - before.opens_at.getTime()).toBe(2 * 60 * MINUTE);
      expect(
        await sql('SELECT appointment_id, status FROM invoices WHERE id=$1', [invoice.id]),
      ).toEqual([{ appointment_id: visit.id, status: 'issued' }]);

      await post(`${visit.path}/cancel`, owner.cookie).send({ reasonCode: 'other' }).expect(200);
      await post(`${after.portal}/token`, patient.cookie).expect(409);
      // Current behaviour: nothing ties the bill to the cancelled visit. The patient can still pay it.
      expect(await status('invoices', invoice.id)).toBe('issued');
      await checkout(invoice.id, invoice.totalMinor, patient.cookie).expect(201);

      // A paid visit cancelled afterwards: no needs_refund, no refund_due audit.
      const second = await bookVideo(patient.patientId, 60);
      const paid = await issued(patient.patientId, second.id);
      await post(`${org}/invoices/${paid.id}/payments`, owner.cookie)
        .send({ amountMinor: paid.totalMinor, method: 'cash' })
        .expect((r) => ok(r.status));
      await post(`${second.path}/cancel`, owner.cookie).send({ reasonCode: 'other' }).expect(200);
      expect(await status('invoices', paid.id)).toBe('paid');
      expect(
        await sql("SELECT id FROM audit_logs WHERE action='payment.refund_due' AND patient_id=$1", [
          patient.patientId,
        ]),
      ).toEqual([]);
    });

    it('A46-C3 portal booking → video visit → portal payment; provider payloads and audit rows carry no PHI', async () => {
      const patient = await linkedPatient();
      const slot = new Date(start.getTime() + 15 * MINUTE);
      await sql(
        `INSERT INTO availability_exceptions (organization_id,doctor_id,branch_id,kind,starts_at,ends_at,created_by)
         VALUES ($1,$2,$3,'extra',$4,$5,$6)`,
        [
          organizationA,
          doctorId,
          primaryBranch,
          slot,
          new Date(slot.getTime() + 60 * MINUTE),
          doctor.id,
        ],
      );
      const booked = await post(`${patient.path}/appointments`, patient.cookie)
        .set('Idempotency-Key', randomUUID())
        .send({ branchId: primaryBranch, doctorId, visitMode: 'video', startsAt: slot })
        .expect(201);
      const list = await get(`${patient.path}/appointments?upcoming=true`, patient.cookie).expect(
        200,
      );
      const listed = (list.body as { id: string; sessionId: string | null }[]).find(
        (row) => row.id === booked.body.id,
      )!;
      expect(listed.sessionId).toBeTruthy();
      const session = await sessionOf(booked.body.id);
      clock.set(session.opens_at);
      const encounter = await startVideo(`${org}/appointments/${booked.body.id}`);
      await post(`${session.portal}/token`, patient.cookie).expect(200);
      await post(`${session.portal}/messages`, patient.cookie)
        .send({ body: chatSecret })
        .expect(201);
      const thread = await get(`${session.staff}/messages`, doctor.cookie).expect(200);
      expect(thread.body.items).toHaveLength(1);
      await signAndClose(encounter);

      const invoice = await issued(patient.patientId, booked.body.id);
      const bills = await get(`${portal}/invoices`, patient.cookie).expect(200);
      expect(JSON.stringify(bills.body)).toContain(invoice.id);
      await checkout(invoice.id, invoice.totalMinor, patient.cookie).expect(201);
      expect(await status('invoices', invoice.id)).toBe('issued');
      expect((await settleCheckout(invoice.id, invoice.totalMinor)).status).toBe(200);
      expect(await status('invoices', invoice.id)).toBe('paid');

      const leaks = [identity.first, identity.last, identity.dob, patient.email, chatSecret];
      const payloads = JSON.stringify({ daily: daily.calls, stripe: stripe.calls });
      const stored = JSON.stringify(await sql('SELECT payload FROM stripe_webhook_events'));
      const audit = JSON.stringify(await sql('SELECT metadata, resource_id FROM audit_logs'));
      for (const leak of leaks) {
        expect(payloads).not.toContain(leak);
        expect(stored).not.toContain(leak);
        expect(audit).not.toContain(leak);
      }
      // Daily tokens carry a role label, never a name.
      const tokens = daily.calls.filter((call) => call.step === 'token');
      expect(tokens.length).toBeGreaterThanOrEqual(1);
    });

    it('A46-C4 open bills block deactivation, settled charts cancel future visits on D64 relink', async () => {
      const patient = await linkedPatient();
      const visit = await bookVideo(patient.patientId, 20);
      const bill = await issued(patient.patientId);
      const survivor = await verifiedPatient(http);
      await sql('UPDATE patients SET email=$2 WHERE id=$1', [survivor, patient.email]);
      await post(`${org}/patients/${patient.patientId}/deactivate`, owner.cookie)
        .send({ reasonCode: 'duplicate_of_existing', existingPatientId: survivor })
        .expect(409)
        .expect(({ body }) => expect(body.code).toBe('PATIENT_HAS_OPEN_ITEMS'));
      await post(`${org}/invoices/${bill.id}/payments`, owner.cookie)
        .send({ amountMinor: bill.totalMinor, method: 'cash' })
        .expect(201);
      await post(`${org}/patients/${patient.patientId}/deactivate`, owner.cookie)
        .send({ reasonCode: 'duplicate_of_existing', existingPatientId: survivor })
        .expect((r) => ok(r.status));
      const mail = vi.spyOn(http.app.get(AuthMailer), 'sendInvitation').mockResolvedValue('sent');
      await post(`${org}/portal-invitations`, owner.cookie)
        .send({ patientId: survivor })
        .expect(201);
      const token = mail.mock.calls.at(-1)![2];
      const accepted = await post(`${api}/auth/invitations/${token}/accept`, patient.cookie)
        .send({})
        .expect(204);
      const cookie = (accepted.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
      expect(
        await sql('SELECT patient_id FROM patient_accounts WHERE user_id=$1', [patient.id]),
      ).toEqual([{ patient_id: survivor }]);

      // The open bill on the old chart is no longer reachable online.
      const bills = (await get(`${portal}/invoices`, cookie).expect(200)).body;
      expect(JSON.stringify(bills)).not.toContain(bill.id);
      await checkout(bill.id, bill.totalMinor, cookie).expect(404);
      const session = await sessionOf(visit.id);
      clock.set(session.opens_at);
      const doctorCookie = await cookieFor(doctor.id);
      const patientCookie = await cookieFor(patient.id);
      expect(await status('appointments', visit.id)).toBe('cancelled');
      expect((await post(visit.path + '/encounter', doctorCookie).expect(422)).body.code).toBe(
        'PATIENT_INACTIVE',
      );
      await post(`${session.portal}/token`, patientCookie).expect(404);
      const ownerCookie = await cookieFor(owner.id);
      const refused = await post(`${org}/invoices`, ownerCookie)
        .send({
          branchId: primaryBranch,
          patientId: patient.patientId,
          appointmentId: visit.id,
          items: [{ description: 'Synthetic consultation', unitPriceMinor: 100, quantity: 1 }],
          discountMinor: 0,
        })
        .expect(422);
      expect(refused.body.code).toBe('PATIENT_INACTIVE');
    });

    it('A46-C5 live visits block deactivation and legacy inactive charts retain portal guards', async () => {
      const patient = await linkedPatient();
      const visit = await bookVideo(patient.patientId);
      const bill = await issued(patient.patientId);
      await checkout(bill.id, bill.totalMinor, patient.cookie).expect(201);
      const session = await sessionOf(visit.id);
      clock.set(session.opens_at);
      const encounter = await startVideo(visit.path);
      await post(`${session.portal}/token`, patient.cookie).expect(200);
      await post(`${org}/patients/${patient.patientId}/deactivate`, owner.cookie)
        .send({ reasonCode: 'patient_request' })
        .expect(409)
        .expect(({ body }) => expect(body.code).toBe('PATIENT_HAS_OPEN_ITEMS'));
      // Model an already-inactive chart for the existing access checks.
      await sql("update patients set status='inactive' where id=$1", [patient.patientId]);
      // Guard under spot-revert E7: the link requires an active chart on every request.
      await post(`${session.portal}/token`, patient.cookie).expect(404);
      await get(`${session.portal}/messages`, patient.cookie).expect(404);
      await post(`${session.portal}/messages`, patient.cookie).send({ body: 'x' }).expect(404);
      const bills = (await get(`${portal}/invoices`, patient.cookie).expect(200)).body;
      expect(JSON.stringify(bills)).not.toContain(bill.id);
      // The doctor's side keeps working so the visit can be documented and closed.
      await post(`${session.staff}/token`, doctor.cookie).expect(200);
      await post(`${session.staff}/messages`, doctor.cookie).send({ body: 'Noted' }).expect(201);
      await signAndClose(encounter);
      expect(await status('appointments', visit.id)).toBe('completed');
      // Money already taken by Stripe is still recorded.
      expect((await settleCheckout(bill.id, bill.totalMinor)).status).toBe(200);
      expect(await status('invoices', bill.id)).toBe('paid');
      // Current behaviour: the visit that just happened cannot be invoiced.
      const refused = await post(`${org}/invoices`, owner.cookie)
        .send({
          branchId: primaryBranch,
          patientId: patient.patientId,
          appointmentId: visit.id,
          items: [{ description: 'Synthetic consultation', unitPriceMinor: 100, quantity: 1 }],
          discountMinor: 0,
        })
        .expect(422);
      expect(refused.body.code).toBe('PATIENT_INACTIVE');
    });

    it('A46-C6 staff who are also patients: portal and staff grants stay separate; self-payment is forbidden and own-chart reads remain audited', async () => {
      // A receptionist with a chart in the same clinic.
      const ownChart = await verifiedPatient(http);
      await sql(
        'INSERT INTO patient_accounts (organization_id,patient_id,user_id) VALUES ($1,$2,$3)',
        [organizationA, ownChart, receptionist.id],
      );
      const profiles = await get(`${portal}/profiles`, receptionist.cookie).expect(200);
      expect(profiles.body).toHaveLength(1);
      const bill = await issued(ownChart);
      await get(`${portal}/invoices/${bill.id}`, receptionist.cookie).expect(200);
      await post(`${org}/invoices/${bill.id}/payments`, receptionist.cookie)
        .send({ amountMinor: bill.totalMinor, method: 'cash' })
        .expect(403)
        .expect(({ body }) => expect(body.code).toBe('SELF_ACTION_FORBIDDEN'));
      await post(`${org}/invoices/${bill.id}/void`, receptionist.cookie)
        .send({ reason: 'x' })
        .expect(403);
      // Another patient's invoice is never visible through the portal link.
      const stranger = await verifiedPatient(http);
      const theirs = await issued(stranger);
      await get(`${portal}/invoices/${theirs.id}`, receptionist.cookie).expect(404);

      // A doctor with a chart, seen by a colleague over video.
      const doctorChart = await verifiedPatient(http);
      await sql(
        'INSERT INTO patient_accounts (organization_id,patient_id,user_id) VALUES ($1,$2,$3)',
        [organizationA, doctorChart, doctor.id],
      );
      const visit = await bookVideo(doctorChart, 11, owner.cookie, otherDoctorId);
      const session = await sessionOf(visit.id);
      clock.set(session.opens_at);
      await get(`${visit.path}/video-session`, doctor.cookie).expect(403);
      await post(`${session.staff}/token`, doctor.cookie).expect(403);
      await post(`${session.staff}/messages`, doctor.cookie).send({ body: 'x' }).expect(403);
      await post(`${session.portal}/token`, doctor.cookie).expect(200);
      await post(`${session.portal}/messages`, doctor.cookie)
        .send({ body: 'As patient' })
        .expect(201);
      const encounter = await startVideo(visit.path, otherDoctor.cookie);
      await signAndClose(encounter, otherDoctor.cookie);
      // Current behaviour (D2 + D57): the doctor reads their own full chart, SOAP included, through
      // the staff route, where D5 would hide it in the portal. The read is audited as a staff read.
      const chart = await get(`${org}/patients/${doctorChart}/chart`, doctor.cookie).expect(200);
      expect(chart.body).toBeTruthy();
      const soap = await get(`${encounter}/soap-notes`, doctor.cookie);
      expect(soap.status).toBe(200);
      const reads = await sql<{ actor_type: string }>(
        "SELECT actor_type FROM audit_logs WHERE action='clinical.read' AND patient_id=$1 AND actor_user_id=$2",
        [doctorChart, doctor.id],
      );
      expect(reads.length).toBeGreaterThan(0);
    });

    it('A46-C7 D38/D45 veto: open video encounter and a pending portal booking block removal; so does a joinable unstarted video visit', async () => {
      const keepDesk = [{ role: 'receptionist', branchId: primaryBranch }];
      // 1. An open video encounter.
      const patient = await linkedPatient();
      const live = await bookVideo(patient.patientId);
      const liveSession = await sessionOf(live.id);
      clock.set(liveSession.opens_at);
      const encounter = await startVideo(live.path);
      expect((await replaceRoles(doctor, keepDesk)).status).toBe(409);
      await signAndClose(encounter);

      // 2. A future portal booking (pending or verified chart, any channel).
      const slot = new Date(clock.now().getTime() + 60 * MINUTE);
      await sql(
        `INSERT INTO availability_exceptions (organization_id,doctor_id,branch_id,kind,starts_at,ends_at,created_by)
         VALUES ($1,$2,$3,'extra',$4,$5,$6)`,
        [
          organizationA,
          doctorId,
          primaryBranch,
          slot,
          new Date(slot.getTime() + 60 * MINUTE),
          doctor.id,
        ],
      );
      const other = await linkedPatient();
      const future = await post(`${other.path}/appointments`, other.cookie)
        .set('Idempotency-Key', randomUUID())
        .send({ branchId: primaryBranch, doctorId, visitMode: 'video', startsAt: slot })
        .expect(201);
      // Future exceptions veto on their own (D38): remove them so only the booking is left.
      await sql('DELETE FROM availability_exceptions');
      const blocked = await replaceRoles(doctor, keepDesk);
      expect(blocked.status).toBe(409);
      expect(blocked.body.code).toBe('DOCTOR_HAS_SCHEDULE');
      await post(`${org}/appointments/${future.body.id}/cancel`, owner.cookie)
        .send({ reasonCode: 'other' })
        .expect(200);

      // 3. An unpaid invoice is not doctor-linked and never vetoes (by design).
      await issued(patient.patientId);

      // 4. Current behaviour: a video visit past its start but inside its join window, not yet started.
      const third = await linkedPatient();
      const late = await bookVideo(third.patientId, 30);
      const lateSession = await sessionOf(late.id);
      clock.set(new Date(late.startsAt.getTime() + 2 * MINUTE));
      const ownerCookie = await cookieFor(owner.id);
      const removed = await http
        .call('put', `${org}/members/${doctor.id}/roles`, ownerCookie)
        .send({ roles: keepDesk });
      expect(removed.status).toBe(409);
      expect(removed.body.code).toBe('DOCTOR_HAS_SCHEDULE');
      expect(await status('appointments', late.id)).toBe('scheduled');
      // Both participants retain access.
      await post(
        `${portal}/clinics/${organizationA}/video-sessions/${lateSession.id}/token`,
        await cookieFor(third.id),
      ).expect(200);
      await startVideo(late.path, await cookieFor(doctor.id));
    });
  });

  describe('Section E · video integrity', () => {
    it('A46-E6 a room deleted at the provider is never recreated for the same session (spot-revert E6)', async () => {
      const patient = await linkedPatient();
      const visit = await bookVideo(patient.patientId, 14);
      const session = await sessionOf(visit.id);
      clock.set(session.opens_at);
      await startVideo(visit.path);
      await post(`${session.staff}/token`, doctor.cookie).expect(200);
      const created = daily.calls.filter((call) => call.step === 'ensure').at(-1);
      expect(created?.step).toBe('ensure');
      const name = created!.step === 'ensure' ? created!.room.name : '';
      // Out-of-band deletion (an earlier End, a provider-side expiry or a manual delete).
      await daily.deleteRoom(name);
      const tokens = daily.calls.filter((call) => call.step === 'token').length;
      const refused = await post(`${session.portal}/token`, patient.cookie).expect(409);
      expect(refused.body.code).toBe('VIDEO_SESSION_UNAVAILABLE');
      expect(daily.calls.filter((call) => call.step === 'token')).toHaveLength(tokens);
      await post(`${session.staff}/token`, doctor.cookie).expect(409);
    });
  });

  describe('Section D · route inventory and authorization', () => {
    const m4m6 =
      /^\/api\/v1\/(?:portal(?:\/|$)|webhooks\/|orgs\/:orgId\/(?:video-sessions|appointments\/:id\/video-session|service-codes|invoices|insurance-claims|portal-invitations)(?:\/|$))/;
    const staffAll = ['org_owner', 'org_admin', 'branch_manager', 'doctor', 'receptionist'];
    const billingDesk = ['org_owner', 'org_admin', 'branch_manager', 'receptionist'];
    // Transcribed from RBAC_MATRIX §3.3 (portal invite), §3.5 and §3.6, with D57/D60 for the portal.
    const oracle: Record<string, { permission: string; roles: string[] }> = {
      'GET /orgs/:orgId/service-codes': { permission: 'service_code.read', roles: staffAll },
      'POST /orgs/:orgId/service-codes': {
        permission: 'service_code.manage',
        roles: ['org_owner', 'org_admin'],
      },
      'PATCH /orgs/:orgId/service-codes/:id': {
        permission: 'service_code.manage',
        roles: ['org_owner', 'org_admin'],
      },
      'GET /orgs/:orgId/invoices': { permission: 'invoice.read', roles: billingDesk },
      'GET /orgs/:orgId/invoices/:id': { permission: 'invoice.read', roles: billingDesk },
      'POST /orgs/:orgId/invoices': { permission: 'billing.front_desk', roles: billingDesk },
      'PATCH /orgs/:orgId/invoices/:id': { permission: 'billing.front_desk', roles: billingDesk },
      'DELETE /orgs/:orgId/invoices/:id': { permission: 'billing.front_desk', roles: billingDesk },
      'POST /orgs/:orgId/invoices/:id/issue': {
        permission: 'billing.front_desk',
        roles: billingDesk,
      },
      'POST /orgs/:orgId/invoices/:id/payments': {
        permission: 'billing.front_desk',
        roles: billingDesk,
      },
      'POST /orgs/:orgId/invoices/:id/void': {
        permission: 'billing.financial.manage',
        roles: ['org_owner', 'org_admin', 'branch_manager'],
      },
      'GET /orgs/:orgId/insurance-claims': { permission: 'claims.access', roles: billingDesk },
      'POST /orgs/:orgId/insurance-claims': { permission: 'claims.access', roles: billingDesk },
      'GET /orgs/:orgId/insurance-claims/:id': { permission: 'claims.access', roles: billingDesk },
      'PATCH /orgs/:orgId/insurance-claims/:id': {
        permission: 'claims.access',
        roles: billingDesk,
      },
      'POST /orgs/:orgId/insurance-claims/:id/submit': {
        permission: 'claims.access',
        roles: billingDesk,
      },
      'POST /orgs/:orgId/insurance-claims/:id/record-decision': {
        permission: 'claims.access',
        roles: billingDesk,
      },
      'POST /orgs/:orgId/insurance-claims/:id/record-payment': {
        permission: 'claims.access',
        roles: billingDesk,
      },
      'GET /orgs/:orgId/appointments/:id/video-session': {
        permission: 'telehealth.participate',
        roles: ['doctor'],
      },
      'POST /orgs/:orgId/video-sessions/:id/token': {
        permission: 'telehealth.participate',
        roles: ['doctor'],
      },
      'POST /orgs/:orgId/video-sessions/:id/end': {
        permission: 'telehealth.consult',
        roles: ['doctor'],
      },
      'GET /orgs/:orgId/video-sessions/:id/chart': {
        permission: 'telehealth.consult',
        roles: ['doctor'],
      },
      'GET /orgs/:orgId/video-sessions/:id/chart/lab-results': {
        permission: 'telehealth.consult',
        roles: ['doctor'],
      },
      'GET /orgs/:orgId/video-sessions/:id/chart/visits': {
        permission: 'telehealth.consult',
        roles: ['doctor'],
      },
      'GET /orgs/:orgId/video-sessions/:id/messages': {
        permission: 'telehealth.participate',
        roles: ['doctor'],
      },
      'POST /orgs/:orgId/video-sessions/:id/messages': {
        permission: 'telehealth.participate',
        roles: ['doctor'],
      },
      'POST /orgs/:orgId/portal-invitations': {
        permission: 'patient.verify',
        roles: billingDesk,
      },
      'DELETE /orgs/:orgId/portal-invitations/:id': {
        permission: 'patient.verify',
        roles: billingDesk,
      },
    };
    const publicRoutes = [
      'GET /api/v1/portal/orgs/:slug',
      'POST /api/v1/portal/orgs/:slug/register',
      'POST /api/v1/webhooks/stripe',
    ];

    function inventory() {
      return collectControllerRoutes(http.app)
        .filter(({ path }) => m4m6.test(path))
        .map((route) => ({
          ...route,
          key: `${route.method} ${route.path}`,
        }));
    }

    it('A46-D1 every M4–M6 route is public only by design, carries @Require from the matrix, hides from platform admins, and only the webhook skips CSRF', async () => {
      const routes = inventory();
      expect(routes.length).toBe(50);
      const declaredPublic = routes.filter((r) => r.isPublic).map((r) => r.key);
      expect(declaredPublic.sort()).toEqual([...publicRoutes].sort());
      for (const route of routes.filter((r) => !r.isPublic))
        expect(route.permission, route.key).toBeTruthy();
      expect(routes.filter((r) => !r.isPublic && !r.hidden).map((r) => r.key)).toEqual([]);
      const staff = routes.filter((r) => r.path.startsWith('/api/v1/orgs/'));
      expect(staff.map((r) => r.key.replace('/api/v1', '')).sort()).toEqual(
        Object.keys(oracle).sort(),
      );
      for (const route of staff) {
        const expected = oracle[route.key.replace('/api/v1', '')]!;
        expect(route.permission, route.key).toBe(expected.permission);
      }
      // CSRF exemption across the whole API, not only M4–M6.
      const exempt: string[] = [];
      for (const route of collectControllerRoutes(http.app)) {
        const prototype = route.controller.prototype as Record<string, unknown>;
        const handlers = Object.getOwnPropertyNames(prototype)
          .filter((name) => name !== 'constructor')
          .map((name) => prototype[name])
          .filter((fn) => typeof fn === 'function');
        const skipsOnController = Reflect.getMetadata(SKIP_CSRF_KEY, route.controller) === true;
        const skipsOnHandler = handlers.some(
          (fn) => Reflect.getMetadata(SKIP_CSRF_KEY, fn as object) === true,
        );
        if (skipsOnController || skipsOnHandler) exempt.push(`${route.method} ${route.path}`);
      }
      expect([...new Set(exempt)]).toEqual(['POST /api/v1/webhooks/stripe']);
    });

    it('A46-D2 role × route against the RBAC oracle: allowed roles pass the guard, others get 403', async () => {
      const members: Record<string, Member> = {
        org_owner: owner,
        org_admin: admin,
        branch_manager: manager,
        doctor,
        receptionist,
      };
      const patient = await linkedPatient();
      const visit = await bookVideo(patient.patientId);
      const session = await sessionOf(visit.id);
      clock.set(session.opens_at);
      for (const member of Object.values(members)) member.cookie = await cookieFor(member.id);
      const code = await post(`${org}/service-codes`, owner.cookie)
        .send({ code: 'A46-1', name: 'Synthetic code', unitPriceMinor: 100 })
        .expect(201);
      const policyId = await policy(http, patient.patientId);
      const results: string[] = [];
      for (const [key, { roles }] of Object.entries(oracle)) {
        for (const [role, member] of Object.entries(members)) {
          const draft = await draftInvoice(patient.patientId);
          const bill = await issued(patient.patientId);
          const claim = await post(`${org}/insurance-claims`, owner.cookie)
            .send({ invoiceId: bill.id, insurancePolicyId: policyId, amountClaimedMinor: 100 })
            .expect(201);
          const ids: Record<string, string> = {
            'service-codes': code.body.id,
            invoices:
              key.includes('/issue') || key.startsWith('DELETE') || key.startsWith('PATCH')
                ? draft
                : bill.id,
            'insurance-claims': claim.body.id,
            'video-sessions': session.id,
            appointments: visit.id,
            'portal-invitations': randomUUID(),
          };
          const [method, path] = key.split(' ') as [string, string];
          const resource = path.split('/')[3]!;
          const url = `${api}${path.replace(':orgId', organizationA).replace(':id', ids[resource]!)}`;
          const response = await http
            .call(method.toLowerCase() as 'get', url, member.cookie)
            .send({});
          const allowed = roles.includes(role);
          const outcome = allowed
            ? response.status !== 403 &&
              (response.status !== 404 || resource === 'portal-invitations')
            : response.status === 403;
          if (!outcome) results.push(`${key} as ${role} → ${response.status}`);
        }
      }
      expect(results).toEqual([]);
      // Branch scope: a secondary-branch invoice refuses primary-branch desk roles with 403.
      const elsewhere = await draftInvoice(patient.patientId, undefined, secondaryBranch);
      for (const member of [manager, receptionist])
        await get(`${org}/invoices/${elsewhere}`, member.cookie).expect(403);
    });

    it('A46-D3 anonymous 401, foreign org and platform admin 404, portal patient on staff routes 404, staff without a link on portal routes refused', async () => {
      const patient = await linkedPatient();
      const visit = await bookVideo(patient.patientId);
      const session = await sessionOf(visit.id);
      const bill = await issued(patient.patientId);
      const foreign = await http.member([{ role: 'org_owner', branchId: null }], organizationB);
      const platform = await http.member([], organizationA, true);
      const ids: Record<string, string> = {
        'service-codes': randomUUID(),
        invoices: bill.id,
        'insurance-claims': randomUUID(),
        'video-sessions': session.id,
        appointments: visit.id,
        'portal-invitations': randomUUID(),
      };
      const failures: string[] = [];
      for (const route of inventory().filter((r) => !r.isPublic)) {
        const isStaff = route.path.startsWith('/api/v1/orgs/');
        const url = route.path
          .replace(':orgId', organizationA)
          .replace(':clinicId', organizationA)
          .replace(':slug', 'm2a-a')
          .replace(':branchId', primaryBranch)
          .replace(':patientId', patient.path.split('/').pop()!)
          .replace(':id', isStaff ? ids[route.path.split('/')[5]!]! : bill.id);
        const method = route.method.toLowerCase() as 'get';
        const call = (cookie?: string) => http.call(method, url, cookie).send({});
        const expectStatus = async (who: string, cookie: string | undefined, allowed: number[]) => {
          const { status: got } = await call(cookie);
          if (!allowed.includes(got))
            failures.push(`${route.method} ${route.path} as ${who} → ${got}`);
        };
        await expectStatus('anonymous', undefined, [401]);
        await expectStatus('platform admin', platform.cookie, [404]);
        if (isStaff) {
          await expectStatus('foreign owner', foreign.cookie, [404]);
          await expectStatus('portal patient', patient.cookie, [404]);
        } else {
          await expectStatus('unlinked owner', owner.cookie, [403, 404]);
        }
      }
      expect(failures).toEqual([]);
    });

    it('A46-D4 Patient A gets 404 on Patient B’s invoice, video session and appointment, in the same and another clinic', async () => {
      const a = await linkedPatient();
      const b: Linked = await linkedPatient();
      const visit = await bookVideo(b.patientId);
      const session = await sessionOf(visit.id);
      const bill = await issued(b.patientId);
      clock.set(session.opens_at);
      await get(`${portal}/invoices/${bill.id}`, a.cookie).expect(404);
      await checkout(bill.id, bill.totalMinor, a.cookie).expect(404);
      await get(session.portal, a.cookie).expect(404);
      await post(`${session.portal}/token`, a.cookie).expect(404);
      await get(`${session.portal}/messages`, a.cookie).expect(404);
      await post(`${portal}/appointments/${visit.id}/cancel`, a.cookie).send({}).expect(404);
      // Another clinic's patient with a session in B guessing A's clinic id.
      const foreign = await portalUser(
        http,
        await verifiedPatient(http, organizationB),
        organizationB,
      );
      await get(`${portal}/invoices/${bill.id}`, foreign.cookie).expect(404);
      await post(`${session.portal}/token`, foreign.cookie).expect(404);
      await post(
        `${portal}/clinics/${organizationB}/video-sessions/${session.id}/token`,
        foreign.cookie,
      ).expect(404);
    });

    it('A46-D5 a dual-role platform admin cannot send or revoke portal invitations', async () => {
      const dual = await http.member([{ role: 'org_admin', branchId: null }], organizationA, true);
      const chart = await verifiedPatient(http);
      await sql("UPDATE patients SET email='a46-dual@example.test' WHERE id=$1", [chart]);
      await post(`${org}/patients/search`, dual.cookie).send({ query: 'Synthetic' }).expect(404);
      await get(`${org}/invoices`, dual.cookie).expect(404);
      vi.spyOn(http.app.get(AuthMailer), 'sendInvitation').mockResolvedValue('sent');
      await post(org + '/portal-invitations', dual.cookie)
        .send({ patientId: chart })
        .expect(404);
      const sent = await post(org + '/portal-invitations', owner.cookie)
        .send({ patientId: chart })
        .expect(201);
      await http
        .call('delete', org + '/portal-invitations/' + sent.body.id, dual.cookie)
        .expect(404);
    });
  });
});

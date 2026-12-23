import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, it, expect } from 'vitest';
import { organizationA } from '../db/harness';
import { FakeClock, HOUR, MINUTE } from '../helpers/fake-clock';
import { forceOrder } from '../helpers/races';
import {
  api,
  orgPath,
  primaryBranch,
  secondaryBranch,
  startM2aHttp,
  pendingPatient,
  type M2aHttp,
} from '../helpers/m2a-http';
import { verifiedPatient, issuedInvoice, policy, portalUser } from '../helpers/m5-billing';
import { DATABASE, type DatabaseConnection } from '../../src/core/db/database.module';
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
  type Racer = () => PromiseLike<{ status: number; body: { code?: string } }>;
  const lockOn = (table: 'organizations' | 'patients' | 'invoices', id: string) => ({
    text: `select id from ${table} where id=$1 for update`,
    values: [id],
  });
  async function freshDoctor() {
    const member = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
    const [{ id }] = await query(
      "insert into doctors(organization_id,user_id,display_name) values($1,$2,'Synthetic Race') returning id",
      [organizationA, member.id],
    );
    return { member, id: id as string };
  }
  // Each case prepares a new chart and returns the request that races its deactivation, the
  // locks that force either order and the statuses when the request or the deactivation wins.
  const orgLock = lockOn('organizations', organizationA);
  const races: Record<
    string,
    {
      request: string;
      deactivation: string;
      code?: string;
      prepare: () => Promise<{
        act: Racer;
        locks?: Record<'request' | 'deactivation', ReturnType<typeof lockOn>>;
      }>;
    }
  > = {
    booking: {
      request: '201/200',
      deactivation: '422/200',
      code: 'PATIENT_INACTIVE',
      prepare: async () => ({ act: () => book() }),
    },
    'portal booking': {
      request: '201/200',
      deactivation: '404/200',
      code: 'NOT_FOUND',
      prepare: async () => {
        const { id } = await freshDoctor();
        await query(
          `insert into availability_rules(organization_id,doctor_id,branch_id,iso_weekday,start_minute,end_minute,slot_minutes,visit_mode,effective_from)
           select $1,$2,$3,n,540,1080,15,'both','2020-01-01' from generate_series(1,7) n`,
          [organizationA, id, primaryBranch],
        );
        const { cookie } = await portalUser(http, patient);
        const profiles = await http.call('get', api + '/portal/profiles', cookie).expect(200);
        const path = api + '/portal/profiles/' + profiles.body[0].patientId + '/appointments';
        return {
          act: () =>
            http
              .call('post', path, cookie)
              .set('Idempotency-Key', randomUUID())
              .send({
                doctorId: id,
                branchId: primaryBranch,
                visitMode: 'in_person',
                startsAt: new Date(clock.now().getTime() + 48 * HOUR),
              }),
        };
      },
    },
    issue: {
      request: '200/409',
      deactivation: '422/200',
      code: 'PATIENT_INACTIVE',
      prepare: async () => {
        const bill = await draft().expect(201);
        const lock = lockOn('patients', patient);
        return {
          act: () => post('/invoices/' + bill.body.id + '/issue'),
          locks: { request: lock, deactivation: lock },
        };
      },
    },
    // Payment never waits for the chart. Hold back the loser: the deactivation on the chart, or
    // the payment on its invoice while the deactivation still sees the bill open.
    payment: {
      request: '201/200',
      deactivation: '201/409',
      prepare: async () => {
        const bill = await issuedInvoice(http, owner.cookie, patient);
        return {
          act: () =>
            post('/invoices/' + bill.id + '/payments').send({
              method: 'cash',
              amountMinor: bill.totalMinor,
            }),
          locks: {
            request: lockOn('patients', patient),
            deactivation: lockOn('invoices', bill.id),
          },
        };
      },
    },
    'encounter start': {
      request: '201/409',
      deactivation: '422/200',
      code: 'PATIENT_INACTIVE',
      prepare: async () => {
        const fresh = await freshDoctor();
        doctorId = fresh.id;
        // Joinable now, so the doctor can start it while deactivation could still cancel it.
        const visit = await book((5 * MINUTE) / HOUR, 'video').expect(201);
        return {
          act: () =>
            post('/appointments/' + visit.body.id + '/encounter', fresh.member.cookie).send(),
        };
      },
    },
  };
  it.each(Object.keys(races))(
    'D67 R7-A2 races %s with deactivation in both orders',
    async (name) => {
      const race = races[name]!;
      const pool = http.harness.adminPool;
      const seen: string[] = [];
      async function check(act: { status: number; body: { code?: string } }, off: typeof act) {
        const outcome = act.status + '/' + off.status;
        seen.push(outcome);
        expect([race.request, race.deactivation]).toContain(outcome);
        if (act.status >= 400) expect(act.body.code).toBe(race.code);
        if (off.status === 409) expect(off.body.code).toBe('PATIENT_HAS_OPEN_ITEMS');
        expect(await query('select status from patients where id=$1', [patient])).toEqual([
          { status: off.status === 200 ? 'inactive' : 'active' },
        ]);
        expect(
          await query(
            `select p.id from patients p where p.status='inactive' and (
               exists (select 1 from appointments a where a.patient_id=p.id and a.status in ('scheduled','confirmed','checked_in','in_progress'))
               or exists (select 1 from encounters e where e.patient_id=p.id and e.status='open')
               or exists (select 1 from invoices i where i.patient_id=p.id and i.status in ('issued','partially_paid')))`,
          ),
        ).toEqual([]);
        return outcome;
      }
      for (let round = 0; round < 10; round += 1) {
        patient = await verifiedPatient(http);
        const { act } = await race.prepare();
        // Alternate which request leaves first.
        if (round % 2) {
          const [off, result] = await Promise.all([deactivate(), act()]);
          await check(result, off);
        } else {
          const [result, off] = await Promise.all([act(), deactivate()]);
          await check(result, off);
        }
      }
      console.info('D67 race', name, seen.join(', '));
      for (const winner of ['request', 'deactivation'] as const) {
        patient = await verifiedPatient(http);
        const { act, locks } = await race.prepare();
        const off: Racer = () => deactivate();
        // For payment the loser starts first and waits, and the winner finishes meanwhile.
        const actFirst = (winner === 'request') !== (name === 'payment');
        const lock = locks?.[winner] ?? orgLock;
        const results = actFirst
          ? await forceOrder(pool, lock, act, off)
          : (await forceOrder(pool, lock, off, act)).reverse();
        expect(await check(results[0]!, results[1]!), winner).toBe(race[winner]);
      }
      expect(new Set(seen)).toEqual(new Set([race.request, race.deactivation]));
    },
    120_000,
  );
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
  it('D68 R7-B1 twelve parallel denials neither hang nor starve the pool, and all are audited, ten times', async () => {
    const pool = http.app.get<DatabaseConnection>(DATABASE).pool;
    for (let round = 0; round < 10; round += 1) {
      patient = await pendingPatient(http.harness);
      await link(owner.id);
      const started = Date.now();
      const results = await Promise.all(
        Array.from({ length: 12 }, () => post('/patients/' + patient + '/verify')),
      );
      expect(results.map(({ status, body }) => [status, body.code])).toEqual(
        Array(12).fill([403, 'SELF_ACTION_FORBIDDEN']),
      );
      expect(Date.now() - started).toBeLessThan(15_000);
      await http.call('get', api + '/health').expect(200);
      expect(
        await query(
          "select count(*)::int n from audit_logs where action='staff.self_action.denied' and patient_id=$1",
          [patient],
        ),
      ).toEqual([{ n: 12 }]);
      expect(pool.totalCount - pool.idleCount).toBe(0);
      expect(
        await query('select verification_status, status from patients where id=$1', [patient]),
      ).toEqual([{ verification_status: 'pending', status: 'active' }]);
      await query('delete from patient_accounts where patient_id=$1', [patient]);
    }
  }, 180_000);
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
  it('refuses clinic URLs that match static portal routes and leaves existing clinics alone', async () => {
    const admin = await http.member([], organizationA, true);
    const path = api + '/admin/organizations';
    const create = (slug: string) =>
      http
        .call('post', path, admin.cookie)
        .send({ name: 'Synthetic Clinic', slug, defaultTimezone: 'UTC' });
    for (const slug of ['invoices', 'video-visits']) {
      expect((await create(slug).expect(422)).body.code).toBe('ORG_SLUG_RESERVED');
      expect(await query('select id from organizations where slug=$1', [slug])).toEqual([]);
    }
    expect(
      await query("select id from audit_logs where action='organization.created'"),
    ).toHaveLength(0);
    expect((await create('invoices-clinic').expect(201)).body.slug).toBe('invoices-clinic');
    const [{ id }] = await query(
      "insert into organizations(name,slug) values('Synthetic Earlier','invoices') returning id",
    );
    const renamed = await http
      .call('patch', path + '/' + id, admin.cookie)
      .send({ name: 'Synthetic Renamed' })
      .expect(200);
    expect(renamed.body).toMatchObject({ name: 'Synthetic Renamed', slug: 'invoices' });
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

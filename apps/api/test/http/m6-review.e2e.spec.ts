// Opus M6 review probes. Synthetic data only. Each `R6-…` id matches the review report
// (as-built/audits/2026-12-21-m6-review.md). Probes named "current behaviour" document a CONFIRMED
// finding and must be converted to the acceptance assertion in the report when the fix lands.
import { randomUUID } from 'node:crypto';
import { request as rawRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { S3Storage } from '../../src/modules/files/storage';
import {
  AuthTokenService,
  ClientIpResolver,
  SessionService,
} from '../../src/modules/identity/core';
import { AuthMailer } from '../../src/modules/notifications/auth-mailer';
import { DAILY, type FakeDailyClient } from '../../src/modules/telehealth/daily';
import { organizationA, organizationB } from '../db/harness';
import { collectControllerRoutes } from '../helpers/express-routes';
import { FakeClock, HOUR, MINUTE } from '../helpers/fake-clock';
import {
  api,
  foreignBranch,
  orgPath,
  primaryBranch,
  startM2aHttp,
  type M2aHttp,
} from '../helpers/m2a-http';
import {
  issuedInvoice,
  portalUser,
  postWebhook,
  sessionEvent,
  useFakeStripe,
  verifiedPatient,
} from '../helpers/m5-billing';

const clock = new FakeClock(new Date('2031-08-04T09:00:00.000Z'));
const portal = `${api}/portal`;
const registerPath = `${portal}/orgs/m2a-a/register`;
const signupPassword = 'M6-Review-Account-973!';
const person = { firstName: 'Synthetic', lastName: 'Reviewer', dateOfBirth: '1992-02-21' };
// Distinctive strings. None may ever reach a portal response.
const secrets = {
  subjective: 'LEAKSOAPS',
  objective: 'LEAKSOAPO',
  assessment: 'LEAKSOAPA',
  plan: 'LEAKSOAPP',
  amendment: 'LEAKAMEND',
  visitReason: 'LEAKVISITREASON',
  bookingReason: 'LEAKBOOKINGREASON',
  rxNotes: 'LEAKRXNOTES',
  labNotes: 'LEAKLABNOTES',
  labError: 'LEAKLABERROR',
  labHidden: 'LEAKLABUNRELEASED',
  labWrong: 'LEAKLABWRONG',
  vitals: 'LEAKVITALS',
  provisional: 'LEAKDXPROVISIONAL',
  refuted: 'LEAKDXREFUTED',
  mistake: 'LEAKDXERROR',
  openDiagnosis: 'LEAKDXOPENVISIT',
  draftRx: 'LEAKRXDRAFT',
  cancelledRx: 'LEAKRXCANCELLED',
  summary: 'LEAKSUMMARYUNRELEASED',
  importedSummary: 'LEAKSUMMARYIMPORTED',
  importedProvider: 'LEAKEXTERNALPROVIDER',
  wrongVisit: 'LEAKWRONGVISIT',
  fileName: 'LEAKFILENAME',
  voidReason: 'LEAKVOIDREASON',
} as const;

type Member = Awaited<ReturnType<M2aHttp['member']>>;
type Patient = { id: string; cookie: string; patientId: string; orgId: string; path: string };
let http: M2aHttp;
let owner: Member;
let doctor: Member;
let doctorId: string;
let foreignOwner: Member;

const sql = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await http.harness.adminPool.query(text, values)).rows as T[];
const one = async (text: string, values: unknown[] = []) =>
  (await sql<{ id: string }>(text, values))[0]!.id;
const get = (path: string, cookie?: string) => http.call('get', path, cookie);
const post = (path: string, cookie?: string) => http.call('post', path, cookie);
const at = (ms: number) => new Date(clock.now().getTime() + ms);

async function reference(cookie: string, slug = 'm2a-a') {
  const { body } = await get(`${portal}/profiles`, cookie).expect(200);
  const found = (body as { slug: string; patientId: string }[]).find((p) => p.slug === slug)!;
  return `${portal}/profiles/${found.patientId}`;
}

async function newPatient(orgId = organizationA): Promise<Patient> {
  const patientId = await verifiedPatient(http, orgId);
  // D41 queues mail only for a chart with an email address.
  await sql('UPDATE patients SET email=$2 WHERE id=$1', [
    patientId,
    `r6-${randomUUID()}@example.test`,
  ]);
  const user = await portalUser(http, patientId, orgId);
  const path = await reference(user.cookie, orgId === organizationA ? 'm2a-a' : 'm2a-b');
  return { ...user, patientId, orgId, path };
}

async function newDoctor(orgId = organizationA, branchId = primaryBranch) {
  const member = await http.member([{ role: 'doctor', branchId }], orgId);
  const id = await one(
    "INSERT INTO doctors (organization_id,user_id,display_name) VALUES ($1,$2,'Synthetic Doctor') RETURNING id",
    [orgId, member.id],
  );
  return { member, id };
}

const branchOf = (orgId: string) => (orgId === organizationA ? primaryBranch : foreignBranch);

/** Extra hours for a doctor, so slots exist in the window. */
async function open(startsAt: Date, hours = 1, doctorRow = doctorId, orgId = organizationA) {
  await sql(
    `INSERT INTO availability_exceptions (organization_id,doctor_id,branch_id,kind,starts_at,ends_at,created_by)
     SELECT $1,$2,$3,'extra',$4,$5,user_id FROM doctors WHERE id=$2`,
    [orgId, doctorRow, branchOf(orgId), startsAt, new Date(startsAt.getTime() + hours * HOUR)],
  );
}

function book(patient: Pick<Patient, 'path' | 'cookie'>, body: object = {}, key = randomUUID()) {
  return post(`${patient.path}/appointments`, patient.cookie)
    .set('Idempotency-Key', key)
    .send({ branchId: primaryBranch, doctorId, visitMode: 'in_person', ...body });
}

const cancel = (id: string, cookie: string) => post(`${portal}/appointments/${id}/cancel`, cookie);

/** A fresh client address, so probes do not exhaust the shared limiter. */
let address = 0;
function freshIp() {
  address += 1;
  vi.spyOn(http.app.get(ClientIpResolver), 'resolve').mockReturnValue(
    `198.51.${Math.floor(address / 250)}.${(address % 250) + 1}`,
  );
}
function mailbox() {
  const mailer = http.app.get(AuthMailer);
  return {
    send: vi.spyOn(mailer, 'send').mockResolvedValue(),
    reminder: vi.spyOn(mailer, 'registrationReminder').mockResolvedValue(),
    invitation: vi.spyOn(mailer, 'sendInvitation').mockResolvedValue('sent'),
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const signup = (email: string, extra: object = {}) =>
  post(registerPath).send({ ...person, email, password: signupPassword, ...extra });
const login = (email: string, password = signupPassword) =>
  post(`${api}/auth/login`).send({ email, password });
const verify = (token: string) => post(`${api}/auth/email/verify`).send({ token });
const cookieOf = (headers: { [name: string]: unknown }) =>
  (headers['set-cookie'] as string[])[0]!.split(';')[0]!;

/** Registers, verifies the email and signs in: a portal user whose chart is still pending. */
async function registered(email: string) {
  const mail = mailbox();
  await signup(email).expect(202);
  await vi.waitFor(() => expect(mail.send).toHaveBeenCalledTimes(1));
  await verify(mail.send.mock.calls[0]![1]).expect(204);
  const response = await login(email).expect(200);
  const cookie = cookieOf(response.headers);
  const [link] = await sql<{ patient_id: string }>(
    'SELECT a.patient_id FROM patient_accounts a JOIN users u ON u.id=a.user_id WHERE u.email=$1',
    [email],
  );
  return {
    cookie,
    path: await reference(cookie),
    patientId: link!.patient_id,
    setCookie: String(response.headers['set-cookie']),
  };
}

/** Everything a patient can own, with a hidden twin of every D5 rule. Returns the resource ids. */
async function dossier(patient: Patient, staff: Member, doctorRow: string) {
  const { orgId, patientId } = patient;
  const branchId = branchOf(orgId);
  const booked = (hours: number, mode: string) =>
    one(
      `INSERT INTO appointments (organization_id,branch_id,patient_id,doctor_id,starts_at,ends_at,visit_mode,booking_channel,booked_by,reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'staff',$8,$9) RETURNING id`,
      [
        orgId,
        branchId,
        patientId,
        doctorRow,
        at(hours * HOUR),
        at((hours + 1) * HOUR),
        mode,
        staff.id,
        secrets.bookingReason,
      ],
    );
  const appointment = await booked(72, 'in_person');
  const video = await booked(96, 'video');
  const session = await one(
    `INSERT INTO video_sessions (organization_id,appointment_id,provider_room_name,opens_at,closes_at)
     VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [
      orgId,
      video,
      randomUUID().replaceAll('-', ''),
      at(96 * HOUR - 10 * MINUTE),
      at(97 * HOUR + 30 * MINUTE),
    ],
  );
  const encounter = (status: string, summary: string, released: boolean) =>
    one(
      `INSERT INTO encounters (organization_id,patient_id,branch_id,doctor_id,encounter_type,status,started_at,reason_text,patient_summary,patient_summary_released_at)
       VALUES ($1,$2,$3,$4,'in_person',$5,now(),$6,$7,CASE WHEN $8::boolean THEN now() END) RETURNING id`,
      [orgId, patientId, branchId, doctorRow, status, secrets.visitReason, summary, released],
    );
  const unreleased = await encounter('closed', secrets.summary, false);
  const released = await encounter('closed', 'VISIBLESUMMARY', true);
  const openVisit = await encounter('open', secrets.summary, false);
  await encounter('entered_in_error', secrets.wrongVisit, true);
  for (const visit of [unreleased, released, openVisit])
    for (const version of [1, 2])
      await sql(
        `INSERT INTO soap_notes (organization_id,encounter_id,author_doctor_id,version,status,signed_at,subjective,objective,assessment,plan,amendment_reason)
         VALUES ($1,$2,$3,$4,'signed',now(),$5,$6,$7,$8,$9)`,
        [
          orgId,
          visit,
          doctorRow,
          version,
          secrets.subjective,
          secrets.objective,
          secrets.assessment,
          secrets.plan,
          version > 1 ? secrets.amendment : null,
        ],
      );
  const diagnose = (visit: string, status: string, display: string) =>
    sql(
      `INSERT INTO diagnoses (organization_id,patient_id,encounter_id,recorded_by_doctor_id,code_system,code,display,verification_status)
       VALUES ($1,$2,$3,$4,'icd10','I10',$5,$6)`,
      [orgId, patientId, visit, doctorRow, display, status],
    );
  await diagnose(released, 'confirmed', 'VISIBLEDIAGNOSIS');
  await diagnose(released, 'provisional', secrets.provisional);
  await diagnose(released, 'refuted', secrets.refuted);
  await diagnose(released, 'entered_in_error', secrets.mistake);
  await diagnose(openVisit, 'confirmed', secrets.openDiagnosis);
  const prescribe = async (status: string, display: string) => {
    const id = await one(
      `INSERT INTO prescriptions (organization_id,patient_id,encounter_id,prescriber_doctor_id,notes)
       VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [orgId, patientId, released, doctorRow, secrets.rxNotes],
    );
    await sql(
      'INSERT INTO prescription_items (organization_id,prescription_id,medication_display) VALUES ($1,$2,$3)',
      [orgId, id, display],
    );
    if (status !== 'draft')
      await sql('UPDATE prescriptions SET status=$2, signed_at=now() WHERE id=$1', [id, status]);
  };
  await prescribe('active', 'VISIBLEACTIVERX');
  await prescribe('completed', 'VISIBLECOMPLETEDRX');
  await prescribe('draft', secrets.draftRx);
  await prescribe('cancelled', secrets.cancelledRx);
  const imported = await one(
    `INSERT INTO encounters (organization_id,patient_id,encounter_type,status,started_at,source_system,external_facility_name,external_provider_name,patient_summary,patient_summary_released_at,reason_text)
     VALUES ($1,$2,'imported','closed',now()-interval '1 year','synthea','VISIBLEFACILITY',$3,$4,now(),$5) RETURNING id`,
    [orgId, patientId, secrets.importedProvider, secrets.importedSummary, secrets.visitReason],
  );
  await sql(
    `INSERT INTO diagnoses (organization_id,patient_id,encounter_id,code_system,code,display,source_system)
     VALUES ($1,$2,$3,'snomed','38341003','VISIBLEIMPORTEDDX','synthea')`,
    [orgId, patientId, imported],
  );
  await sql(
    `INSERT INTO lab_orders (organization_id,patient_id,encounter_id,ordering_doctor_id,clinical_notes)
     VALUES ($1,$2,$3,$4,$5)`,
    [orgId, patientId, released, doctorRow, secrets.labNotes],
  );
  const file = (purpose = 'lab_report') =>
    one(
      `INSERT INTO files (organization_id,patient_id,uploaded_by,storage_key,original_name,content_type,size_bytes,purpose,status)
       VALUES ($1,$2,$3,$4,$5,'application/pdf',42,$6,'available') RETURNING id`,
      [orgId, patientId, staff.id, `${orgId}/${randomUUID()}`, `${secrets.fileName}.pdf`, purpose],
    );
  const report = await file();
  const hiddenReport = await file();
  const wrongReport = await file();
  const attachment = await file('clinical_attachment');
  const observe = (
    display: string,
    fileId: string | null,
    { isReleased = true, status = 'final', category = 'laboratory' } = {},
  ) =>
    sql(
      `INSERT INTO observations (organization_id,patient_id,encounter_id,category,code,display,value_text,effective_at,file_id,status,released_to_patient_at,error_reason)
       VALUES ($1,$2,$3,$4,'123',$5,'x',now(),$6,$7,CASE WHEN $8::boolean THEN now() END,$9)`,
      [
        orgId,
        patientId,
        unreleased,
        category,
        display,
        fileId,
        status,
        isReleased,
        status === 'entered_in_error' ? secrets.labError : null,
      ],
    );
  await observe('VISIBLELAB', report);
  await observe(secrets.labHidden, hiddenReport, { isReleased: false });
  await observe(secrets.labWrong, wrongReport, { status: 'entered_in_error' });
  await observe(secrets.vitals, null, { category: 'vital_signs' });
  const invoice = await issuedInvoice(http, staff.cookie, patientId, undefined, 0, orgId, branchId);
  const voided = await issuedInvoice(http, staff.cookie, patientId, undefined, 0, orgId, branchId);
  await post(`${orgPath(orgId)}/invoices/${voided.id}/void`, staff.cookie)
    .send({ reason: secrets.voidReason })
    .expect(200);
  return {
    orgId,
    appointment,
    video,
    session,
    report,
    hiddenReport,
    wrongReport,
    attachment,
    invoice,
    voided,
    openVisit,
  };
}
type Dossier = Awaited<ReturnType<typeof dossier>>;

const slotsQuery = () =>
  new URLSearchParams({
    doctorId,
    from: at(0).toISOString(),
    to: at(7 * 24 * HOUR).toISOString(),
    mode: 'in_person',
  }).toString();

/** One request per authenticated portal route, always aimed at the ids in `refs`. */
function portalTargets(
  refs: { profile: string } & Pick<Dossier, 'appointment' | 'session' | 'report' | 'invoice'>,
) {
  return collectControllerRoutes(http.app)
    .filter(({ path, isPublic }) => path.startsWith(`${portal}/`) && !isPublic)
    .map((route) => {
      const id = route.path.includes('/video-sessions/')
        ? refs.session
        : route.path.includes('/invoices/')
          ? refs.invoice.id
          : route.path.includes('/lab-results/')
            ? refs.report
            : refs.appointment;
      const path = route.path
        .replace(`${portal}/profiles/:patientId`, refs.profile)
        .replace(':slug', 'm2a-a')
        .replace(':branchId', primaryBranch)
        .replace(':clinicId', organizationA)
        .replace(':id', id);
      const send = (cookie?: string) => {
        if (route.method === 'GET')
          return get(path.endsWith('/slots') ? `${path}?${slotsQuery()}` : path, cookie);
        const call = post(path, cookie).set('Idempotency-Key', randomUUID());
        if (path.endsWith('/checkout')) return call.send({ amountMinor: refs.invoice.totalMinor });
        if (path.endsWith('/messages')) return call.send({ body: 'Synthetic message' });
        if (path.endsWith('/appointments'))
          return call.send({
            branchId: primaryBranch,
            doctorId,
            visitMode: 'in_person',
            startsAt: at(48 * HOUR).toISOString(),
          });
        return call.send({});
      };
      return { key: `${route.method} ${route.path.slice(portal.length)}`, send };
    });
}
const listRoutes = new Set(['GET /profiles', 'GET /invoices', 'GET /video-visits']);

describe('Opus M6 review probes', () => {
  beforeAll(async () => {
    useFakeStripe();
    http = await startM2aHttp(
      clock,
      undefined,
      new S3Storage({
        STORAGE_INTERNAL_ORIGIN: 'http://minio:9000',
        STORAGE_BUCKET: 'clinik-files',
        STORAGE_ACCESS_KEY: 'fixture',
        STORAGE_SECRET_KEY: 'fixture-secret',
      }),
    );
  }, 180_000);
  afterAll(async () => http?.close());
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    clock.advance(HOUR);
    await http.seed();
    owner = await http.member([{ role: 'org_owner', branchId: null }]);
    foreignOwner = await http.member([{ role: 'org_owner', branchId: null }], organizationB);
    const created = await newDoctor();
    doctor = created.member;
    doctorId = created.id;
    freshIp();
  });

  describe('authorization', () => {
    it('R6-A1 every portal route is 404 for another patient, same clinic and cross-clinic', async () => {
      const victim = await newPatient();
      const ids = await dossier(victim, owner, doctorId);
      await open(at(48 * HOUR));
      for (const orgId of [organizationA, organizationB]) {
        const stranger = await newPatient(orgId);
        const targets = portalTargets({ profile: victim.path, ...ids });
        expect(targets).toHaveLength(19);
        for (const { key, send } of targets) {
          const response = await send(stranger.cookie);
          if (listRoutes.has(key)) {
            expect(response.status, key).toBe(200);
            expect(response.text, key).not.toContain(ids.invoice.id);
            expect(response.text, key).not.toContain(ids.session);
          } else if (key.endsWith('/slots') && orgId === organizationA) {
            expect(response.status, key).toBe(200); // Own clinic: availability is shared.
          } else expect(response.status, `${orgId} ${key}`).toBe(404);
        }
      }
      expect(await sql("SELECT id FROM payments WHERE method='stripe'")).toEqual([]);
      expect(await sql("SELECT id FROM appointments WHERE status='cancelled'")).toEqual([]);
    });

    it('R6-A2 nested ids: an own profile or clinic with another patient’s resource id is 404', async () => {
      const victim = await newPatient();
      const ids = await dossier(victim, owner, doctorId);
      const attacker = await newPatient();
      const own = await dossier(attacker, owner, (await newDoctor()).id);
      const download = (file: string) =>
        get(`${attacker.path}/lab-results/${file}/download`, attacker.cookie);
      for (const file of [
        ids.report,
        ids.hiddenReport,
        own.hiddenReport,
        own.wrongReport,
        own.attachment,
      ])
        await download(file).expect(404);
      await download(own.report).expect(200);
      await cancel(ids.appointment, attacker.cookie).expect(404);
      await get(`${portal}/invoices/${ids.invoice.id}`, attacker.cookie).expect(404);
      const room = `${portal}/clinics/${organizationA}/video-sessions/${ids.session}`;
      await get(room, attacker.cookie).expect(404);
      await get(`${room}/messages`, attacker.cookie).expect(404);
      await post(`${room}/token`, attacker.cookie).expect(404);
      // Raw database ids are not accepted as profile selectors, not even the caller's own.
      for (const id of [victim.patientId, attacker.patientId, victim.id, 'undefined', "'"])
        await get(`${portal}/profiles/${encodeURIComponent(id)}/visits`, attacker.cookie).expect(
          404,
        );
    });

    it('R6-A3 one login linked in two clinics never mixes their records or ids', async () => {
      const a = await newPatient();
      const aIds = await dossier(a, owner, doctorId);
      const bDoctor = await newDoctor(organizationB, foreignBranch);
      const patientId = await verifiedPatient(http, organizationB);
      await sql(
        'INSERT INTO patient_accounts (organization_id,patient_id,user_id) VALUES ($1,$2,$3)',
        [organizationB, patientId, a.id],
      );
      const b = { ...a, patientId, orgId: organizationB, path: await reference(a.cookie, 'm2a-b') };
      const bIds = await dossier(b, foreignOwner, bDoctor.id);
      expect(b.path).not.toBe(a.path);
      for (const [mine, other, path] of [
        [aIds, bIds, a.path],
        [bIds, aIds, b.path],
      ] as const) {
        await get(`${path}/lab-results/${mine.report}/download`, a.cookie).expect(200);
        await get(`${path}/lab-results/${other.report}/download`, a.cookie).expect(404);
        const ids = ({ body }: { body: { id: string }[] }) => body.map((row) => row.id).sort();
        expect(ids(await get(`${path}/invoices`, a.cookie).expect(200))).toEqual(
          [mine.invoice.id, mine.voided.id].sort(),
        );
        expect(ids(await get(`${path}/appointments`, a.cookie).expect(200))).toEqual(
          [mine.appointment, mine.video].sort(),
        );
        await get(
          `${portal}/clinics/${other.orgId}/video-sessions/${mine.session}`,
          a.cookie,
        ).expect(404);
      }
      // A booking on clinic A's profile cannot name clinic B's doctor or branch.
      await open(at(48 * HOUR), 1, bDoctor.id, organizationB);
      const startsAt = at(48 * HOUR).toISOString();
      await book(a, { doctorId: bDoctor.id, branchId: foreignBranch, startsAt }).expect(404);
      await book(a, { branchId: foreignBranch, startsAt }).expect(404);
      await get(`${portal}/orgs/m2a-a/branches/${foreignBranch}/slots`, a.cookie).expect(404);
    });

    it('R6-A4 a patient session gets 404 on every staff and platform route', async () => {
      const patient = await newPatient();
      const ids = await dossier(patient, owner, doctorId);
      const routes = collectControllerRoutes(http.app).filter(
        ({ path, isPublic }) =>
          !isPublic && (path.startsWith(`${api}/orgs/`) || path.startsWith(`${api}/admin/`)),
      );
      expect(routes.length).toBeGreaterThan(80);
      for (const route of routes) {
        const path = route.path
          .replace(':orgId', organizationA)
          .replace(':patientId', patient.patientId)
          .replace(':branchId', primaryBranch)
          .replace(':doctorId', doctorId)
          .replace(/:\w+/g, ids.invoice.id);
        const call = http.call(route.method.toLowerCase() as 'get', path, patient.cookie);
        const response = await (route.method === 'GET' ? call : call.send({}));
        expect(response.status, `${route.method} ${path}`).toBe(404);
      }
      console.info(`R6-A4 staff and platform routes probed: ${routes.length}`);
    });

    it('R6-A5 staff without a link, platform admins and anonymous callers reach no portal route', async () => {
      const victim = await newPatient();
      const ids = await dossier(victim, owner, doctorId);
      const admin = await http.member([], organizationA, true);
      const link = async (userId: string) =>
        sql('INSERT INTO patient_accounts (organization_id,patient_id,user_id) VALUES ($1,$2,$3)', [
          organizationA,
          await verifiedPatient(http),
          userId,
        ]);
      await link(admin.id); // Even a platform admin who holds a patient link is refused.
      const targets = portalTargets({ profile: victim.path, ...ids });
      for (const { key, send } of targets) {
        for (const staff of [owner, doctor, admin])
          expect((await send(staff.cookie)).status, key).toBe(404);
        expect((await send()).status, key).toBe(401);
      }
      // D57: staff with a link reach only their own chart, never another through a staff role.
      await link(doctor.id);
      for (const { key, send } of targets)
        if (!listRoutes.has(key) && !key.endsWith('/slots'))
          expect((await send(doctor.cookie)).status, key).toBe(404);
    });

    it('R6-A6 the link, chart, clinic and login are rechecked on every request', async () => {
      const victim = await newPatient();
      const ids = await dossier(victim, owner, doctorId);
      const targets = portalTargets({ profile: victim.path, ...ids });
      const refused = async (when: string, status = 404) => {
        for (const { key, send } of targets) {
          const response = await send(victim.cookie);
          if (status === 404 && listRoutes.has(key) && response.status === 200)
            expect(response.body, `${when} ${key}`).toEqual([]);
          else expect(response.status, `${when} ${key}`).toBe(status);
        }
      };
      const works = () => get(`${victim.path}/visits`, victim.cookie).expect(200);
      await works();
      await sql("UPDATE patients SET status='inactive' WHERE id=$1", [victim.patientId]);
      await refused('chart inactive');
      await sql("UPDATE patients SET status='active' WHERE id=$1", [victim.patientId]);
      await works();
      await sql("UPDATE organizations SET status='suspended' WHERE id=$1", [organizationA]);
      await refused('clinic suspended');
      await sql("UPDATE organizations SET status='active' WHERE id=$1", [organizationA]);
      await works();
      await sql('DELETE FROM patient_accounts WHERE user_id=$1', [victim.id]);
      await refused('unlinked');
      await sql("UPDATE users SET status='disabled' WHERE id=$1", [victim.id]);
      await refused('login disabled', 401);
    });

    it('R6-A7 a pending chart exposes no clinical or billing row, and selectors are per session', async () => {
      const victim = await newPatient();
      const ids = await dossier(victim, owner, doctorId);
      await sql(
        "UPDATE patients SET verification_status='pending',verified_at=NULL,verified_by=NULL WHERE id=$1",
        [victim.patientId],
      );
      for (const resource of ['visits', 'diagnoses', 'prescriptions', 'lab-results', 'invoices'])
        expect((await get(`${victim.path}/${resource}`, victim.cookie).expect(200)).body).toEqual(
          [],
        );
      await get(`${victim.path}/lab-results/${ids.report}/download`, victim.cookie).expect(404);
      await get(`${portal}/invoices/${ids.invoice.id}`, victim.cookie).expect(404);
      const { rawToken } = await http.app
        .get(SessionService)
        .create(victim.id, { ip: null, userAgent: null });
      await get(`${victim.path}/appointments`, `__Host-session=${rawToken}`).expect(404);
    });
  });

  describe('D5 visibility', () => {
    it('R6-D1 no hidden text or SOAP field appears in any portal response, header or download link', async () => {
      const patient = await newPatient();
      const ids = await dossier(patient, owner, doctorId);
      const seen: string[] = [];
      const targets = portalTargets({ profile: patient.path, ...ids });
      // The cancel goes last: it would change what the reads return.
      targets.sort((x, y) => Number(x.key.endsWith('/cancel')) - Number(y.key.endsWith('/cancel')));
      const fields = (value: unknown): string[] =>
        value && typeof value === 'object'
          ? Object.entries(value).flatMap(([key, child]) => [key, ...fields(child)])
          : [];
      const decoded = (text: string) =>
        text.replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
          String.fromCharCode(parseInt(hex, 16)),
        );
      for (const { key, send } of targets) {
        const response = await send(patient.cookie);
        const everything = decoded(decoded(response.text + JSON.stringify(response.headers)));
        seen.push(response.text);
        for (const [name, secret] of Object.entries(secrets))
          expect(everything, `${key} ${name}`).not.toContain(secret);
        for (const field of fields(response.body))
          expect(field, key).not.toMatch(
            /subjective|objective|assessment|^plan$|soap|note|reason|mrn|error/i,
          );
        expect(response.headers['cache-control'], key).toBe('no-store');
      }
      const all = seen.join('\n');
      for (const visible of [
        'VISIBLESUMMARY',
        'VISIBLEDIAGNOSIS',
        'VISIBLEACTIVERX',
        'VISIBLECOMPLETEDRX',
        'VISIBLEFACILITY',
        'VISIBLEIMPORTEDDX',
        'VISIBLELAB',
      ])
        expect(all, visible).toContain(visible);
      const { body } = await get(`${patient.path}/visits`, patient.cookie).expect(200);
      const visits = body as object[];
      expect(visits).toHaveLength(3);
      const imported = visits.find((visit) => 'facility' in visit)!;
      expect(Object.keys(imported).sort()).toEqual(['diagnoses', 'facility', 'startedAt']);
    });

    it('R6-08 a released result is visible during an open visit', async () => {
      const patient = await newPatient();
      const { openVisit } = await dossier(patient, owner, doctorId);
      await sql(
        `INSERT INTO observations (organization_id,patient_id,encounter_id,category,code,display,value_text,effective_at,released_to_patient_at)
         VALUES ($1,$2,$3,'laboratory','123','OPENVISITLAB','x',now(),now())`,
        [organizationA, patient.patientId, openVisit],
      );
      const read = async () =>
        (await get(`${patient.path}/lab-results`, patient.cookie).expect(200)).text;
      expect(await read()).toContain('OPENVISITLAB');
      await sql("UPDATE encounters SET status='closed',closed_at=now() WHERE id=$1", [openVisit]);
      expect(await read()).toContain('OPENVISITLAB');
    });
  });

  describe('registration', () => {
    /** Raw status line, raw header list and body: nothing is normalised by supertest. */
    async function raw(body: object, cookie?: string) {
      const server = http.app.getHttpServer();
      if (!server.listening)
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      const payload = JSON.stringify(body);
      return new Promise<{ wire: string; ms: number }>((resolve, reject) => {
        const started = performance.now();
        const call = rawRequest(
          {
            host: '127.0.0.1',
            port,
            path: registerPath,
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'content-length': Buffer.byteLength(payload),
              'x-requested-with': 'XMLHttpRequest',
              ...(cookie ? { cookie } : {}),
            },
          },
          (response) => {
            const chunks: Buffer[] = [];
            response.on('data', (chunk: Buffer) => chunks.push(chunk));
            response.on('end', () =>
              resolve({
                ms: performance.now() - started,
                wire: JSON.stringify([
                  response.statusCode,
                  response.statusMessage,
                  response.rawHeaders,
                  Buffer.concat(chunks).toString('utf8'),
                ]),
              }),
            );
          },
        );
        call.on('error', reject);
        call.end(payload);
      });
    }

    it('R6-R1 the response is byte-identical for new, duplicate, existing, pending, disabled and staff emails', async () => {
      mailbox();
      const details = (email: string, extra: object = {}) => ({
        ...person,
        email,
        password: signupPassword,
        ...extra,
      });
      const emailOf = async (id: string) =>
        (await sql<{ email: string }>('SELECT email FROM users WHERE id=$1', [id]))[0]!.email;
      const patient = await newPatient();
      const disabled = await newPatient();
      await sql("UPDATE users SET status='disabled' WHERE id=$1", [disabled.id]);
      const admin = await http.member([], organizationA, true);
      const first = await raw(
        details('r6-new@example.test', { lastName: 'Unmatched', dateOfBirth: '1971-01-01' }),
      );
      const cases: [string, object, string?][] = [
        ['duplicate chart', details('r6-dup@example.test', { lastName: 'Billing' })],
        ['active login', details(await emailOf(patient.id))],
        ['pending login', details('r6-new@example.test')],
        ['disabled login', details(await emailOf(disabled.id))],
        ['staff login', details(owner.email)],
        ['platform admin', details(admin.email)],
        ['signed in as another user', details('r6-other@example.test'), patient.cookie],
        ['signed in, own email', details(await emailOf(patient.id)), patient.cookie],
        ['dead cookie', details('r6-dead@example.test'), '__Host-session=unknown'],
      ];
      for (const [name, body, cookie] of cases) {
        freshIp();
        expect((await raw(body, cookie)).wire, name).toBe(first.wire);
      }
      console.info('R6-R1 wire', first.wire);
      expect(JSON.parse(first.wire)[0]).toBe(202);
      expect(first.wire.toLowerCase()).not.toMatch(/set-cookie|etag|x-request-id|"date"/);
    });

    it('R6-R2 timing over 60 samples per case (reported, loosely bounded)', async () => {
      mailbox();
      await verifiedPatient(http);
      await signup('r6-existing@example.test').expect(202);
      const samples = { unique: [], duplicate: [], existing: [] } as Record<
        'unique' | 'duplicate' | 'existing',
        number[]
      >;
      for (let round = 0; round < 63; round += 1) {
        // The limiter reads the injected clock, so each round starts with empty windows.
        clock.advance(16 * MINUTE);
        const bodies = {
          unique: {
            lastName: `Q${randomUUID().slice(0, 8)}`,
            dateOfBirth: '1950-01-01',
            email: `r6-u${round}@example.test`,
          },
          duplicate: { lastName: 'Billing', email: `r6-d${round}@example.test` },
          existing: { email: 'r6-existing@example.test' },
        };
        const order = ['unique', 'duplicate', 'existing'] as const;
        for (let index = 0; index < 3; index += 1) {
          const name = order[(index + round) % 3]!;
          freshIp();
          const { ms } = await raw({ ...person, password: signupPassword, ...bodies[name] });
          if (round >= 3) samples[name].push(ms); // Three warm-up rounds.
        }
      }
      const median = (values: number[]) =>
        [...values].sort((x, y) => x - y)[Math.floor(values.length / 2)]!;
      for (const [name, values] of Object.entries(samples)) {
        const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
        const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
        console.info(
          `R6-R2 ${name}: n=${values.length} median=${median(values).toFixed(2)} ms mean=${mean.toFixed(2)} ms sd=${Math.sqrt(variance).toFixed(2)} ms`,
        );
        expect(values).toHaveLength(60);
      }
      expect(Math.abs(median(samples.unique) - median(samples.duplicate))).toBeLessThan(100);
      expect(Math.abs(median(samples.unique) - median(samples.existing))).toBeLessThan(100);
    }, 180_000);

    it('R6-R3 login, reset and limits do not reveal a pending registration', async () => {
      const mail = mailbox();
      await signup('r6-pending@example.test').expect(202);
      const strip = (body: Record<string, unknown>) => ({ ...body, requestId: undefined });
      const known = await login('r6-pending@example.test').expect(401);
      const unknown = await login('r6-nobody@example.test').expect(401);
      expect(strip(known.body)).toEqual(strip(unknown.body));
      const forgot = (email: string) => post(`${api}/auth/password/forgot`).send({ email });
      expect((await forgot('r6-pending@example.test').expect(202)).text).toBe(
        (await forgot('r6-nobody@example.test').expect(202)).text,
      );
      const limited = async (email: string) => {
        for (let index = 0; index < 5; index += 1) {
          freshIp();
          await signup(email);
        }
        freshIp();
        const { status, body, headers } = await signup(email);
        return { status, body: strip(body), retryAfter: headers['retry-after'] };
      };
      const registeredEmail = await limited('r6-pending@example.test');
      expect(await limited('r6-fresh@example.test')).toEqual(registeredEmail);
      expect(registeredEmail.status).toBe(429);
      expect(registeredEmail.retryAfter).toMatch(/^[1-9]\d*$/);
      expect(mail.send.mock.calls.filter(([purpose]) => purpose === 'password_reset')).toEqual([]);
    });

    it('R6-R4 verification tokens are single use, expire, and cannot cross purposes or revive a disabled login', async () => {
      const mail = mailbox();
      const issued = async (email: string, count: number) => {
        freshIp();
        await signup(email).expect(202);
        await vi.waitFor(() => expect(mail.send).toHaveBeenCalledTimes(count));
        return mail.send.mock.calls[count - 1]![1];
      };
      const token = await issued('r6-token@example.test', 1);
      await post(`${api}/auth/password/reset`)
        .send({ token, password: 'Another-Pass-5591!!' })
        .expect(400);
      const userId = await one("SELECT id FROM users WHERE email='r6-token@example.test'");
      await verify(await http.app.get(AuthTokenService).issue(userId, 'password_reset')).expect(
        400,
      );
      await verify('x'.repeat(43)).expect(400);
      const racers = await Promise.all(Array.from({ length: 8 }, () => verify(token)));
      expect(racers.filter(({ status }) => status === 204)).toHaveLength(1);
      expect(racers.filter(({ status }) => status === 400)).toHaveLength(7);
      await login('r6-token@example.test').expect(200);

      const late = await issued('r6-late@example.test', 2);
      clock.advance(24 * HOUR);
      await verify(late).expect(400);
      await login('r6-late@example.test').expect(401);

      const disabled = await issued('r6-disabled@example.test', 3);
      await sql("UPDATE users SET status='disabled' WHERE email='r6-disabled@example.test'");
      await verify(disabled);
      expect(await sql("SELECT status FROM users WHERE email='r6-disabled@example.test'")).toEqual([
        { status: 'disabled' },
      ]);
    });

    it('R6-01 repeat registration replaces a lost link and concurrent invitations have one winner', async () => {
      const mail = mailbox();
      const email = 'r6-lost@example.test';
      await signup(email).expect(202); // The only link. An SMTP failure here is only logged.
      await vi.waitFor(() => expect(mail.send).toHaveBeenCalledTimes(1));
      freshIp();
      await signup(email).expect(202);
      await vi.waitFor(() => expect(mail.send).toHaveBeenCalledTimes(2));
      await login(email).expect(401);
      await post(`${api}/auth/password/forgot`).send({ email }).expect(202);
      await settle();
      expect(mail.send).toHaveBeenCalledTimes(2);
      const [link] = await sql<{ patient_id: string }>('SELECT patient_id FROM patient_accounts');
      const chart = link!.patient_id;
      const invite = (patientId: string) =>
        post(`${orgPath()}/portal-invitations`, owner.cookie).send({ patientId });
      await post(`${orgPath()}/patients/${chart}/verify`, owner.cookie).expect(200);
      await invite(chart).expect(201);
      const second = await verifiedPatient(http);
      await sql('UPDATE patients SET email=$1 WHERE id=$2', [email, second]);
      await invite(second).expect(201);
      const outcomes = await Promise.all(
        mail.invitation.mock.calls.map(([, , token]) =>
          post(`${api}/auth/invitations/${token}/accept`).send({
            fullName: 'Synthetic Reviewer',
            password: 'Another-Pass-5591!!',
          }),
        ),
      );
      expect(outcomes.map((r) => r.status).sort()).toEqual([204, 401]);
      const winner = outcomes.findIndex((r) => r.status === 204);
      expect(
        await sql(
          'SELECT status,email_verified_at IS NOT NULL AS verified FROM users WHERE email=$1',
          [email],
        ),
      ).toEqual([{ status: 'active', verified: true }]);
      expect(
        await sql(
          'SELECT patient_id FROM patient_accounts WHERE user_id=(SELECT id FROM users WHERE email=$1)',
          [email],
        ),
      ).toEqual([{ patient_id: [chart, second][winner] }]);
    });

    it('R6-02 staff invitations claim unverified registrations only', async () => {
      const mail = mailbox();
      const email = 'r6-new-doctor@example.test';
      const accept = async (role: string, branchId: string | null, to: string) => {
        await post(`${orgPath()}/invitations`, owner.cookie)
          .send({ role, branchId, email: to })
          .expect(201);
        const token = mail.invitation.mock.calls.at(-1)![2];
        return post(`${api}/auth/invitations/${token}/accept`).send({
          fullName: 'Synthetic Doctor',
          password: 'Another-Pass-5591!!',
        });
      };
      // Anyone can do this. The owner of the mailbox does nothing.
      await signup(email).expect(202);
      expect((await accept('doctor', primaryBranch, email)).status).toBe(204);
      const adminEmail = 'r6-new-admin@example.test';
      await signup(adminEmail).expect(202);
      expect((await accept('org_admin', null, adminEmail)).status).toBe(204);
      expect((await accept('org_admin', null, email)).status).toBe(401);
      await signup(email).expect(202);
      await login(email).expect(401);
      await login(email, 'Another-Pass-5591!!').expect(200);
      // Control: without that registration the same invitation is accepted.
      expect((await accept('doctor', primaryBranch, 'r6-control@example.test')).status).toBe(204);
    });

    it('R6-03 the latest registration replaces an unverified password and token', async () => {
      const mail = mailbox();
      const email = 'r6-victim@example.test';
      const attacker = 'Attacker-Chosen-4417!';
      await signup(email, { password: attacker }).expect(202);
      await vi.waitFor(() => expect(mail.send).toHaveBeenCalledTimes(1));
      freshIp();
      await signup(email, { firstName: 'Genuine', password: 'Owner-Chosen-8822!!' }).expect(202);
      await vi.waitFor(() => expect(mail.send).toHaveBeenCalledTimes(2));
      await verify(mail.send.mock.calls[0]![1]).expect(400);
      await verify(mail.send.mock.calls[1]![1]).expect(204);
      await login(email, attacker).expect(401);
      const cookie = cookieOf((await login(email, 'Owner-Chosen-8822!!').expect(200)).headers);
      await get(`${portal}/profiles`, cookie).expect(200);
      expect(await sql('SELECT first_name FROM patients')).toEqual([{ first_name: 'Synthetic' }]);
    });

    it('R6-12 staff invitation replaces a verified duplicate link (D19)', async () => {
      const patient = await registered('r6-duplicate@example.test');
      const existing = await verifiedPatient(http);
      await sql('UPDATE patients SET email=$1 WHERE id=$2', [
        'r6-duplicate@example.test',
        existing,
      ]);
      const chart = `${orgPath()}/patients/${patient.patientId}`;
      await post(`${chart}/verify`, owner.cookie).expect(200);
      await post(`${chart}/deactivate`, owner.cookie)
        .send({ reasonCode: 'duplicate_of_existing', existingPatientId: existing })
        .expect(200);
      // The desk follows D19: invite the same login to the surviving chart.
      const { invitation } = mailbox();
      await post(`${orgPath()}/portal-invitations`, owner.cookie)
        .send({ patientId: existing })
        .expect(201);
      const accepted = await post(
        `${api}/auth/invitations/${invitation.mock.calls[0]![2]}/accept`,
        patient.cookie,
      )
        .send({})
        .expect(204);
      expect(await sql('SELECT patient_id FROM patient_accounts')).toEqual([
        { patient_id: existing },
      ]);
      await get(`${portal}/profiles`, cookieOf(accepted.headers)).expect(200);
    });

    it('R6-R5 concurrent registrations create one login, chart and link; extra fields are refused', async () => {
      mailbox();
      const attempts = await Promise.all(
        Array.from({ length: 5 }, () => signup('r6-race@example.test')),
      );
      expect(attempts.map(({ status }) => status)).toEqual(Array(5).fill(202));
      expect(await sql('SELECT id FROM patient_accounts')).toHaveLength(1);
      expect(await sql('SELECT id FROM patients')).toHaveLength(1);
      for (const extra of [
        { verificationStatus: 'verified' },
        { status: 'active' },
        { patientId: randomUUID() },
        { organizationId: organizationB },
        { isPlatformAdmin: true },
      ]) {
        freshIp();
        await signup('r6-extra@example.test', extra).expect(400);
      }
      expect(await sql("SELECT id FROM users WHERE email='r6-extra@example.test'")).toEqual([]);
      // Address case variants share one login and one rate-limit bucket.
      freshIp();
      await signup('R6-RACE@Example.Test').expect(429);
    });

    it('R6-R6 the public directory lists only active branches and bookable doctors, with no contact data', async () => {
      const inactive = await newDoctor();
      await sql("UPDATE doctors SET is_active=false, display_name='Inactive Doctor' WHERE id=$1", [
        inactive.id,
      ]);
      const suspended = await newDoctor();
      await sql("UPDATE doctors SET display_name='Suspended Doctor' WHERE id=$1", [suspended.id]);
      await sql("UPDATE organization_members SET status='suspended' WHERE user_id=$1", [
        suspended.member.id,
      ]);
      await newPatient();
      const response = await get(`${portal}/orgs/m2a-a`).expect(200);
      expect(Object.keys(response.body).sort()).toEqual(['branches', 'name']);
      for (const branch of response.body.branches) {
        expect(Object.keys(branch).sort()).toEqual(['doctors', 'id', 'name', 'timezone']);
        for (const row of branch.doctors)
          expect(Object.keys(row).sort()).toEqual(['id', 'name', 'specialty']);
      }
      expect(response.text).not.toMatch(
        /@|Inactive Doctor|Suspended Doctor|Profile Name|Billing|MRN/,
      );
      expect(response.text).not.toContain(doctor.id);
      await sql("UPDATE organizations SET status='suspended' WHERE id=$1", [organizationA]);
      for (const slug of ['m2a-a', 'nope', "a'--", 'M2A-A'])
        await get(`${portal}/orgs/${encodeURIComponent(slug)}`).expect(404);
    });
  });

  describe('booking', () => {
    it('R6-B1 twelve concurrent retries book once; twelve patients racing one slot give one booking', async () => {
      await open(at(48 * HOUR), 2);
      const [first, second] = [48, 49].map((hour) => at(hour * HOUR).toISOString());
      const patient = await newPatient();
      const key = randomUUID();
      const same = await Promise.all(
        Array.from({ length: 12 }, () => book(patient, { startsAt: first }, key)),
      );
      expect(same.map(({ status }) => status)).toEqual(Array(12).fill(201));
      expect(new Set(same.map(({ text }) => text)).size).toBe(1);
      expect(await sql('SELECT id FROM appointments')).toHaveLength(1);
      expect(
        await sql("SELECT id FROM notifications WHERE template='appointment.confirmation'"),
      ).toHaveLength(1);

      const crowd: Patient[] = [];
      for (let index = 0; index < 12; index += 1) crowd.push(await newPatient());
      const race = await Promise.all(crowd.map((member) => book(member, { startsAt: second })));
      expect(race.filter(({ status }) => status === 201)).toHaveLength(1);
      for (const { status, body } of race)
        if (status !== 201) expect([status, body.code]).toEqual([409, 'SLOT_TAKEN']);
    });

    it('R6-B2 keys: other body 422, other patient independent, cross-route 422, required, replay after unlink 404', async () => {
      await open(at(48 * HOUR), 2);
      const [first, second] = [48, 49].map((hour) => at(hour * HOUR).toISOString());
      const patient = await newPatient();
      const other = await newPatient();
      const key = randomUUID();
      await book(patient, { startsAt: first }, key).expect(201);
      expect((await book(patient, { startsAt: second }, key).expect(422)).body.code).toBe(
        'IDEMPOTENCY_KEY_REUSED',
      );
      await book(other, { startsAt: second }, key).expect(201);
      const invoice = await issuedInvoice(http, owner.cookie, patient.patientId);
      const checkout = await post(`${portal}/invoices/${invoice.id}/checkout`, patient.cookie)
        .set('Idempotency-Key', key)
        .send({ amountMinor: invoice.totalMinor });
      expect([checkout.status, checkout.body.code]).toEqual([422, 'IDEMPOTENCY_KEY_REUSED']);
      const bare = await post(`${patient.path}/appointments`, patient.cookie)
        .send({ branchId: primaryBranch, doctorId, visitMode: 'in_person', startsAt: first })
        .expect(400);
      expect(bare.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
      await sql('DELETE FROM patient_accounts WHERE user_id=$1', [patient.id]);
      await book(patient, { startsAt: first }, key).expect(404);
    });

    it('R6-B3 the body cannot name a patient, override, reason or channel; D40 rules hold', async () => {
      await open(at(48 * HOUR));
      const patient = await newPatient();
      const startsAt = at(48 * HOUR).toISOString();
      for (const extra of [
        { patientId: (await newPatient()).patientId },
        { override: { durationMinutes: 10 } },
        { reason: 'x' },
        { bookingChannel: 'staff' },
        { visitMode: 'imported' },
      ])
        await book(patient, { startsAt, ...extra }).expect(400);
      const refused = async (body: object, status: number) =>
        (await book(patient, body).expect(status)).body.code;
      expect(await refused({ startsAt: at(0).toISOString() }, 422)).toBe('APPOINTMENT_IN_PAST');
      expect(await refused({ startsAt: at(48 * HOUR + MINUTE).toISOString() }, 409)).toBe(
        'OUTSIDE_AVAILABILITY',
      );
      await sql("UPDATE organization_members SET status='suspended' WHERE user_id=$1", [doctor.id]);
      expect(await refused({ startsAt }, 422)).toBe('DOCTOR_NOT_AT_BRANCH');
      expect(await sql('SELECT id FROM appointments')).toEqual([]);
    });

    it('R6-B4 a pending patient’s video booking queues D41 mail and one D55 session; billing is refused (R5)', async () => {
      const patient = await registered('r6-booker@example.test');
      await open(at(48 * HOUR));
      const booked = await book(patient, {
        startsAt: at(48 * HOUR).toISOString(),
        visitMode: 'video',
      }).expect(201);
      expect(Object.keys(booked.body).sort()).toEqual(['id', 'status', 'version']);
      expect(
        await sql('SELECT id FROM video_sessions WHERE appointment_id=$1', [booked.body.id]),
      ).toHaveLength(1);
      expect(await sql('SELECT template FROM notifications ORDER BY template')).toEqual([
        { template: 'appointment.confirmation' },
        { template: 'appointment.reminder_24h' },
      ]);
      expect(await sql('SELECT patient_id,booking_channel FROM appointments')).toEqual([
        { patient_id: patient.patientId, booking_channel: 'portal' },
      ]);
      const list = await get(`${patient.path}/appointments?upcoming=true`, patient.cookie);
      expect(list.body[0]).toMatchObject({ visitMode: 'video', sessionId: null });
      const draft = await post(`${orgPath()}/invoices`, owner.cookie).send({
        branchId: primaryBranch,
        patientId: patient.patientId,
        items: [{ description: 'x', unitPriceMinor: 100, quantity: 1 }],
        discountMinor: 0,
      });
      const issued =
        draft.status === 201
          ? await post(`${orgPath()}/invoices/${draft.body.id}/issue`, owner.cookie)
          : draft;
      expect([issued.status, issued.body.code]).toEqual([422, 'PATIENT_NOT_VERIFIED']);
    });

    it('R6-07 one unverified patient can hold at most three upcoming slots', async () => {
      const patient = await registered('r6-hoarder@example.test');
      await open(at(48 * HOUR), 5);
      const { body } = await get(
        `${portal}/orgs/m2a-a/branches/${primaryBranch}/slots?${slotsQuery()}`,
        patient.cookie,
      ).expect(200);
      expect(body.items.length).toBeGreaterThan(5);
      for (const [index, { startsAt }] of body.items.entries()) {
        const result = await book(patient, { startsAt }).expect(index < 3 ? 201 : 422);
        if (index >= 3) expect(result.body.code).toBe('PENDING_BOOKING_LIMIT');
      }
      expect(await sql('SELECT id FROM appointments')).toHaveLength(3);
    });
  });

  describe('cancellation', () => {
    const insert = (patient: Patient, startsAt: Date, status = 'scheduled') =>
      one(
        `INSERT INTO appointments (organization_id,branch_id,patient_id,doctor_id,starts_at,ends_at,visit_mode,status,booking_channel,booked_by)
         VALUES ($1,$2,$3,$4,$5,$6,'in_person',$7,'portal',$8) RETURNING id`,
        [
          organizationA,
          primaryBranch,
          patient.patientId,
          doctorId,
          startsAt,
          new Date(startsAt.getTime() + 30 * MINUTE),
          status,
          patient.id,
        ],
      );

    it('R6-C1 the boundary is 24 elapsed hours to the millisecond, and the list flag agrees', async () => {
      const patient = await newPatient();
      for (const [offset, allowed] of [
        [1, true],
        [0, false],
        [-1, false],
      ] as const) {
        const id = await insert(patient, at(24 * HOUR + offset));
        const list = await get(`${patient.path}/appointments`, patient.cookie).expect(200);
        expect(list.body.find((row: { id: string }) => row.id === id).canCancel).toBe(allowed);
        const response = await cancel(id, patient.cookie);
        expect([offset, response.status]).toEqual([offset, allowed ? 200 : 422]);
        if (!allowed) expect(response.body.code).toBe('CANCELLATION_WINDOW_CLOSED');
        await sql('DELETE FROM notifications');
        await sql('DELETE FROM appointments WHERE id=$1', [id]);
      }
    });

    it('R6-C2 DST in the branch time zone: the window counts elapsed hours, not wall-clock hours', async () => {
      const patient = await newPatient();
      await sql("UPDATE branches SET timezone='America/New_York' WHERE id=$1", [primaryBranch]);
      // 09:30 to 09:30 the next day is 23 h on 2032-03-14 and 25 h on 2032-11-07.
      for (const [now, start, status] of [
        ['2032-03-13T09:30:00-05:00', '2032-03-14T09:30:00-04:00', 422],
        ['2032-11-06T09:30:00-04:00', '2032-11-07T09:30:00-05:00', 200],
      ] as const) {
        clock.set(new Date(now));
        const { rawToken } = await http.app
          .get(SessionService)
          .create(patient.id, { ip: null, userAgent: null });
        const id = await insert(patient, new Date(start));
        await cancel(id, `__Host-session=${rawToken}`).expect(status);
      }
    });

    it('R6-C3 only scheduled or confirmed visits cancel; started and finished visits are refused', async () => {
      const patient = await newPatient();
      const statuses = ['confirmed', 'checked_in', 'in_progress', 'completed', 'no_show'];
      for (const [index, status] of statuses.entries()) {
        const id = await insert(patient, at((48 + index) * HOUR), status);
        await cancel(id, patient.cookie).expect(status === 'confirmed' ? 200 : 422);
        expect(await sql('SELECT status FROM appointments WHERE id=$1', [id])).toEqual([
          { status: status === 'confirmed' ? 'cancelled' : status },
        ]);
      }
    });

    it('R6-C4 races: two patient cancels, or a cancel against check-in, give one outcome and one notice', async () => {
      await open(at(48 * HOUR), 2);
      const patient = await newPatient();
      const bookAt = async (hour: number, visitMode: string) =>
        (await book(patient, { startsAt: at(hour * HOUR).toISOString(), visitMode }).expect(201))
          .body.id as string;
      const video = await bookAt(48, 'video');
      const [room] = await sql<{ name: string }>(
        'SELECT provider_room_name AS name FROM video_sessions',
      );
      const twice = await Promise.all([
        cancel(video, patient.cookie),
        cancel(video, patient.cookie),
      ]);
      expect(twice.map(({ status }) => status).sort()).toEqual([200, 422]);
      expect(
        await sql("SELECT id FROM notifications WHERE template='appointment.cancellation'"),
      ).toHaveLength(1);
      expect(
        await sql("SELECT status FROM notifications WHERE template='appointment.reminder_24h'"),
      ).toEqual([{ status: 'cancelled' }]);
      expect(http.app.get<FakeDailyClient>(DAILY).calls).toContainEqual({
        step: 'delete',
        name: room!.name,
      });
      const visit = await bookAt(49, 'in_person');
      const [mine, desk] = await Promise.all([
        cancel(visit, patient.cookie),
        post(`${orgPath()}/appointments/${visit}/check-in`, doctor.cookie),
      ]);
      expect([mine.status, desk.status].filter((status) => status === 200)).toHaveLength(1);
    });

    it('R6-C5 a video provider outage does not undo or fail the cancellation', async () => {
      await open(at(48 * HOUR));
      const patient = await newPatient();
      const { body } = await book(patient, {
        startsAt: at(48 * HOUR).toISOString(),
        visitMode: 'video',
      }).expect(201);
      vi.spyOn(http.app.get<FakeDailyClient>(DAILY), 'deleteRoom').mockRejectedValue(
        new Error('synthetic outage'),
      );
      await cancel(body.id, patient.cookie).expect(200);
    });
  });

  describe('audit', () => {
    it('R6-U1 every non-empty portal read writes patient rows without content; empty reads and unchanged polls write none', async () => {
      const patient = await newPatient();
      const ids = await dossier(patient, owner, doctorId);
      await open(at(48 * HOUR));
      const empty = await newPatient();
      for (const { key, send } of portalTargets({ profile: patient.path, ...ids })) {
        // The chat opens with the visit window; its D46 audit is covered by the M4 suite.
        if (!key.startsWith('GET') || key.endsWith('/messages')) continue;
        await sql('TRUNCATE audit_logs');
        expect((await send(patient.cookie)).status, key).toBe(200);
        const rows = await sql('SELECT * FROM audit_logs');
        expect(rows.length, key).toBeGreaterThan(0);
        for (const row of rows) {
          expect(row, key).toMatchObject({
            action: 'portal.record.read',
            patient_id: patient.patientId,
            actor_user_id: patient.id,
            actor_roles: ['patient'],
            organization_id: organizationA,
          });
          expect(JSON.stringify(row), key).not.toMatch(/VISIBLE|LEAK|INV-|Synthetic/);
        }
      }
      await sql('TRUNCATE audit_logs');
      for (const suffix of [
        'visits',
        'diagnoses',
        'prescriptions',
        'lab-results',
        'invoices',
        'appointments',
      ])
        await get(`${empty.path}/${suffix}`, empty.cookie).expect(200);
      for (const path of ['invoices', 'video-visits'])
        await get(`${portal}/${path}`, empty.cookie).expect(200);
      expect(await sql('SELECT id FROM audit_logs')).toEqual([]);
      const room = `${portal}/clinics/${organizationA}/video-sessions/${ids.session}`;
      const revision = (await get(room, patient.cookie).expect(200)).headers['x-visit-revision']!;
      await get(room, patient.cookie).set('X-Visit-Revision', revision).expect(200);
      expect(await sql('SELECT id FROM audit_logs')).toHaveLength(1);
    });

    it('R6-04 staff "Record access" includes and labels the patient’s own reads', async () => {
      const patient = await newPatient();
      await dossier(patient, owner, doctorId);
      await sql('TRUNCATE audit_logs');
      await get(`${patient.path}/visits`, patient.cookie).expect(200);
      const logs = async (query: string) =>
        (
          await get(
            `${orgPath()}/audit-logs?patientId=${patient.patientId}${query}`,
            owner.cookie,
          ).expect(200)
        ).body.items;
      // These are the three queries the Record access panel can send.
      for (const query of [
        '&clinicalReads=all',
        '&action=clinical.read',
        '&action=clinical.read.denied',
      ])
        expect(await logs(query), query).toHaveLength(query.endsWith('denied') ? 0 : 1);
      const [row] = await logs('');
      expect(row).toMatchObject({
        action: 'portal.record.read',
        resourceType: 'visits',
        actorName: null,
        actorLabel: 'Patient (self)',
      });
      expect(row).not.toHaveProperty('actorRoles');
    });
  });

  describe('sessions', () => {
    it('R6-S1 the patient session slides for 30 idle minutes, then ends and clears the cookie', async () => {
      const patient = await newPatient();
      for (let index = 0; index < 4; index += 1) {
        clock.advance(29 * MINUTE);
        await get(`${patient.path}/visits`, patient.cookie).expect(200);
      }
      clock.advance(30 * MINUTE);
      const ended = await get(`${patient.path}/visits`, patient.cookie).expect(401);
      expect(String(ended.headers['set-cookie'])).toMatch(/__Host-session=;/);
    });

    it('R6-S2 logout during checkout: the webhook still settles, and only a new login sees it', async () => {
      const email = 'r6-payer@example.test';
      const { cookie, patientId, setCookie } = await registered(email);
      for (const attribute of ['__Host-session=', 'SameSite=Lax', 'HttpOnly', 'Secure', 'Path=/'])
        expect(setCookie).toContain(attribute);
      expect(setCookie).not.toMatch(/Domain=/i);
      await post(`${orgPath()}/patients/${patientId}/verify`, owner.cookie).expect(200);
      const invoice = await issuedInvoice(http, owner.cookie, patientId);
      const url = `${portal}/invoices/${invoice.id}`;
      await post(`${url}/checkout`, cookie)
        .set('Idempotency-Key', randomUUID())
        .send({ amountMinor: invoice.totalMinor })
        .expect(201);
      await post(`${api}/auth/logout`, cookie).expect(204);
      await get(url, cookie).expect(401);
      const [payment] = await sql<{ id: string; session: string }>(
        'SELECT id, stripe_checkout_session_id AS session FROM payments',
      );
      const event = sessionEvent({
        sessionId: payment!.session,
        organizationId: organizationA,
        invoiceId: invoice.id,
        paymentId: payment!.id,
        amountTotal: invoice.totalMinor,
      });
      await postWebhook(http, event, clock.now().getTime()).expect(200);
      const again = cookieOf((await login(email).expect(200)).headers);
      expect((await get(url, again).expect(200)).body.status).toBe('paid');
    });
  });

  // Fix verification, 2026-12-21. Appended after the builder's review fixes; everything above is
  // the original review plus the builder's marked inversions.
  describe('fix verification', () => {
    const ownerPassword = 'Mailbox-Owner-7731!!';
    const accept = (token: string, password = ownerPassword, cookie?: string) =>
      post(`${api}/auth/invitations/${token}/accept`, cookie).send({
        fullName: 'Synthetic Owner',
        password,
      });
    const userRow = (email: string) =>
      sql(
        'SELECT id,password_hash,full_name,status,email_verified_at,updated_at FROM users WHERE email=$1',
        [email],
      );
    const linksOf = (email: string) =>
      sql(
        'SELECT a.organization_id,a.patient_id FROM patient_accounts a JOIN users u ON u.id=a.user_id WHERE u.email=$1 ORDER BY 1,2',
        [email],
      );
    const sessionsOf = (email: string) =>
      sql(
        'SELECT s.id,s.revoked_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE u.email=$1 ORDER BY 1',
        [email],
      );
    const liveTokens = (email: string) =>
      sql(
        "SELECT t.id FROM auth_tokens t JOIN users u ON u.id=t.user_id WHERE u.email=$1 AND t.purpose='email_verify' AND t.consumed_at IS NULL",
        [email],
      );
    const inviteStaff = (email: string, role = 'doctor', staff = owner, orgId = organizationA) =>
      post(`${orgPath(orgId)}/invitations`, staff.cookie)
        .send({ role, email, branchId: role === 'doctor' ? branchOf(orgId) : null })
        .expect(201);
    const chartFor = async (email: string) => {
      const chart = await verifiedPatient(http);
      await sql('UPDATE patients SET email=$1 WHERE id=$2', [email, chart]);
      return chart;
    };

    it('R6-V1 each repeat for an unverified login rotates the password and leaves one live link; limits still apply', async () => {
      const mail = mailbox();
      const email = 'r6-v1@example.test';
      const passwords = ['First-Choice-2231!!', 'Second-Choice-4471!!', 'Third-Choice-6613!!'];
      const answers: string[] = [];
      for (const [index, password] of passwords.entries()) {
        freshIp();
        const response = await signup(email, { password }).expect(202);
        const { 'content-type': type, 'content-length': length } = response.headers;
        answers.push(JSON.stringify([response.text, type, length, response.headers['set-cookie']]));
        await vi.waitFor(() => expect(mail.send).toHaveBeenCalledTimes(index + 1));
        expect(await liveTokens(email)).toHaveLength(1);
      }
      expect(new Set(answers).size).toBe(1);
      expect(mail.reminder).not.toHaveBeenCalled();
      const tokens = mail.send.mock.calls.map((call) => call[1]);
      await verify(tokens[0]!).expect(400);
      await verify(tokens[1]!).expect(400);
      await verify(tokens[2]!).expect(204);
      await login(email, passwords[0]).expect(401);
      await login(email, passwords[1]).expect(401);
      await login(email, passwords[2]).expect(200);
      expect(await linksOf(email)).toHaveLength(1);
      // Five per address in fifteen minutes, from any client address.
      for (const status of [202, 202, 429]) {
        freshIp();
        const response = await signup(email).expect(status);
        if (status === 429) expect(response.headers['retry-after']).toMatch(/^[1-9]\d*$/);
      }
    });

    it('R6-V2 registration never changes a verified login: credentials, name, links and sessions', async () => {
      const email = 'r6-v2@example.test';
      const account = await registered(email);
      const mail = mailbox();
      const sends = mail.send.mock.calls.length;
      const reminders = mail.reminder.mock.calls.length;
      const state = async () => ({
        user: await userRow(email),
        links: await linksOf(email),
        sessions: await sessionsOf(email),
      });
      const before = await state();
      const attempt = {
        ...person,
        firstName: 'Other',
        email,
        password: 'Overwrite-Attempt-5521!!',
      };
      for (const path of [registerPath, `${portal}/orgs/m2a-b/register`]) {
        freshIp();
        await post(path).send(attempt).expect(202);
      }
      // Signed in at the same clinic and still sending a password.
      freshIp();
      await post(registerPath, account.cookie).send(attempt).expect(202);
      await vi.waitFor(() => expect(mail.reminder).toHaveBeenCalledTimes(reminders + 3));
      expect(mail.send).toHaveBeenCalledTimes(sends);
      expect(await state()).toEqual(before);
      await login(email, 'Overwrite-Attempt-5521!!').expect(401);
      await get(`${portal}/profiles`, account.cookie).expect(200);

      // Redeemed but not activated (verified and still pending): neither a repeat nor an
      // invitation may take it over.
      const stuck = 'r6-v2-stuck@example.test';
      freshIp();
      await signup(stuck).expect(202);
      await vi.waitFor(() => expect(mail.send).toHaveBeenCalledTimes(sends + 1));
      await sql('UPDATE users SET email_verified_at=now() WHERE email=$1', [stuck]);
      const held = await userRow(stuck);
      freshIp();
      await signup(stuck, { password: 'Overwrite-Attempt-5521!!' }).expect(202);
      await vi.waitFor(() => expect(mail.reminder).toHaveBeenCalledTimes(reminders + 4));
      expect(mail.send).toHaveBeenCalledTimes(sends + 1);
      await inviteStaff(stuck);
      await accept(mail.invitation.mock.calls.at(-1)![2]).expect(401);
      expect(await userRow(stuck)).toEqual(held);
    });

    it('R6-V3 current behaviour: a claim activates the login without ending its earlier sessions', async () => {
      const mail = mailbox();
      const email = 'r6-v3@example.test';
      await signup(email).expect(202);
      await vi.waitFor(() => expect(mail.send).toHaveBeenCalledTimes(1));
      const [{ id }] = (await userRow(email)) as [{ id: string }];
      // No product path creates a session for a pending login, so one is injected directly.
      const { rawToken } = await http.app
        .get(SessionService)
        .create(id, { ip: null, userAgent: null });
      const squatter = `__Host-session=${rawToken}`;
      await get(`${portal}/profiles`, squatter).expect(401);
      await inviteStaff(email);
      await accept(mail.invitation.mock.calls[0]![2]).expect(204);
      // R6-13: the claim revokes nothing, so the earlier session now authenticates. Fixed, this is 401.
      await get(`${api}/auth/me`, squatter).expect(200);
    });

    it('R6-V9 current behaviour: a repeat at another clinic keeps the first clinic and its details', async () => {
      const mail = mailbox();
      const email = 'r6-v9@example.test';
      await signup(email, { lastName: 'Earlier' }).expect(202);
      freshIp();
      await post(`${portal}/orgs/m2a-b/register`)
        .send({ ...person, lastName: 'Owner', email, password: ownerPassword })
        .expect(202);
      await vi.waitFor(() => expect(mail.send).toHaveBeenCalledTimes(2));
      await verify(mail.send.mock.calls[1]![1]).expect(204);
      const cookie = cookieOf((await login(email, ownerPassword).expect(200)).headers);
      const profiles = (await get(`${portal}/profiles`, cookie).expect(200)).body as {
        slug: string;
      }[];
      // R6-14: the person registered at clinic B, but only the chart from clinic A exists.
      expect(profiles.map(({ slug }) => slug)).toEqual(['m2a-a']);
      expect(
        await sql(
          'SELECT p.last_name FROM patients p JOIN patient_accounts a ON a.patient_id=p.id JOIN users u ON u.id=a.user_id WHERE u.email=$1',
          [email],
        ),
      ).toEqual([{ last_name: 'Earlier' }]);
    });

    it('R6-V4 claims racing each other, a repeat registration or email verification leave one owner', async () => {
      const mail = mailbox();
      // Two clinics at once: a patient invitation in A and an administrator invitation in B.
      const email = 'r6-v4@example.test';
      await signup(email).expect(202);
      const chart = await chartFor(email);
      await post(`${orgPath()}/portal-invitations`, owner.cookie)
        .send({ patientId: chart })
        .expect(201);
      await inviteStaff(email, 'org_admin', foreignOwner, organizationB);
      const [patientToken, adminToken] = mail.invitation.mock.calls.map((call) => call[2]);
      const passwords = ['Patient-Claim-5512!!', 'Admin-Claim-7741!!'];
      const race = await Promise.all([
        accept(patientToken!, passwords[0]),
        accept(adminToken!, passwords[1]),
      ]);
      expect(race.map(({ status }) => status).sort()).toEqual([204, 401]);
      const won = race.findIndex(({ status }) => status === 204);
      await login(email, passwords[won]).expect(200);
      await login(email, passwords[1 - won]).expect(401);
      await login(email).expect(401);
      expect(await linksOf(email)).toEqual(
        won === 0 ? [{ organization_id: organizationA, patient_id: chart }] : [],
      );
      expect(
        await sql(
          'SELECT organization_id FROM organization_members m JOIN users u ON u.id=m.user_id WHERE u.email=$1',
          [email],
        ),
      ).toEqual(won === 1 ? [{ organization_id: organizationB }] : []);

      // A claim racing a repeat registration, and a claim racing the emailed link.
      for (let round = 0; round < 4; round += 1) {
        const address = `r6-v4-${round}@example.test`;
        freshIp();
        await signup(address).expect(202);
        await vi.waitFor(() => expect(liveTokens(address)).resolves.toHaveLength(1));
        const link = mail.send.mock.calls.at(-1)![1];
        await inviteStaff(address);
        const token = mail.invitation.mock.calls.at(-1)![2];
        if (round % 2 === 0) {
          freshIp();
          const [claimed] = await Promise.all([
            accept(token),
            signup(address, { password: 'Late-Registration-3391!!' }),
          ]);
          expect(claimed.status).toBe(204);
          await login(address, ownerPassword).expect(200);
          await login(address, 'Late-Registration-3391!!').expect(401);
          await vi.waitFor(() => expect(liveTokens(address)).resolves.toHaveLength(0));
        } else {
          const [redeemed, claimed] = await Promise.all([verify(link), accept(token)]);
          expect([redeemed.status, claimed.status].sort()).toEqual(
            redeemed.status === 204 ? [204, 401] : [204, 400],
          );
          await login(address, redeemed.status === 204 ? signupPassword : ownerPassword).expect(
            200,
          );
          await login(address, redeemed.status === 204 ? ownerPassword : signupPassword).expect(
            401,
          );
        }
      }
    });

    it('R6-V5 after a relink only the surviving chart is visible, and an unrelated chart cannot be claimed', async () => {
      await open(at(48 * HOUR), 3);
      const email = 'r6-v5@example.test';
      const patient = await registered(email);
      const duplicate = patient.patientId;
      const visit = await book(patient, { startsAt: at(48 * HOUR).toISOString() }).expect(201);
      const video = await book(patient, {
        startsAt: at(49 * HOUR).toISOString(),
        visitMode: 'video',
      }).expect(201);
      const survivor = await chartFor(email);
      const unrelated = await chartFor(email);
      const kept = await post(`${orgPath()}/appointments`, owner.cookie)
        .set('Idempotency-Key', randomUUID())
        .send({
          patientId: survivor,
          branchId: primaryBranch,
          doctorId,
          visitMode: 'in_person',
          startsAt: at(50 * HOUR).toISOString(),
        })
        .expect(201);
      await post(`${orgPath()}/patients/${duplicate}/mark-duplicate`, owner.cookie)
        .send({ existingPatientId: survivor })
        .expect(200);
      const mail = mailbox();
      const invite = async (patientId: string) => {
        await post(`${orgPath()}/portal-invitations`, owner.cookie).send({ patientId }).expect(201);
        return mail.invitation.mock.calls.at(-1)![2];
      };
      // Staff recorded `survivor` as the duplicate target, not `unrelated`.
      const wrong = await invite(unrelated);
      await post(`${api}/auth/invitations/${wrong}/accept`, patient.cookie).send({}).expect(404);
      expect(await linksOf(email)).toEqual([
        { organization_id: organizationA, patient_id: duplicate },
      ]);
      const right = await invite(survivor);
      const accepted = await post(`${api}/auth/invitations/${right}/accept`, patient.cookie)
        .send({})
        .expect(204);
      const cookie = cookieOf(accepted.headers);
      expect(await linksOf(email)).toEqual([
        { organization_id: organizationA, patient_id: survivor },
      ]);
      const profiles = (await get(`${portal}/profiles`, cookie).expect(200)).body as object[];
      expect(profiles).toHaveLength(1);
      const path = await reference(cookie);
      const seen = (await get(`${path}/appointments`, cookie).expect(200)).body as {
        id: string;
      }[];
      expect(seen.map(({ id }) => id)).toEqual([kept.body.id]);
      const videos = (await get(`${portal}/video-visits`, cookie).expect(200)).text;
      expect(videos).not.toContain(video.body.id);
      await cancel(visit.body.id, cookie).expect(404);
      // D64: both charts and their appointments stay where they were.
      expect(
        await sql('SELECT patient_id FROM appointments WHERE id = ANY($1) ORDER BY patient_id', [
          [visit.body.id, video.body.id],
        ]),
      ).toEqual([{ patient_id: duplicate }, { patient_id: duplicate }]);
    });

    it('R6-V6 released results show during an open visit; unreleased and entered-in-error ones, and the visit, do not', async () => {
      const patient = await newPatient();
      const { openVisit } = await dossier(patient, owner, doctorId);
      const report = await one(
        `INSERT INTO files (organization_id,patient_id,uploaded_by,storage_key,original_name,content_type,size_bytes,purpose,status)
         VALUES ($1,$2,$3,$4,'synthetic.pdf','application/pdf',42,'lab_report','available') RETURNING id`,
        [organizationA, patient.patientId, owner.id, `${organizationA}/${randomUUID()}`],
      );
      const errorReport = await one(
        `INSERT INTO files (organization_id,patient_id,uploaded_by,storage_key,original_name,content_type,size_bytes,purpose,status)
         VALUES ($1,$2,$3,$4,'synthetic.pdf','application/pdf',42,'lab_report','available') RETURNING id`,
        [organizationA, patient.patientId, owner.id, `${organizationA}/${randomUUID()}`],
      );
      await sql(
        `INSERT INTO observations (organization_id,patient_id,encounter_id,category,code,display,value_text,effective_at,status,released_to_patient_at,file_id)
         VALUES ($1,$2,$3,'laboratory','1','OPENRELEASED','x',now(),'final',now(),$4),
                ($1,$2,$3,'laboratory','2','OPENUNRELEASED','x',now(),'final',NULL,NULL),
                ($1,$2,$3,'laboratory','3','OPENERROR','x',now(),'entered_in_error',now(),$5),
                ($1,$2,$3,'vital_signs','4','OPENVITAL','x',now(),'final',now(),NULL)`,
        [organizationA, patient.patientId, openVisit, report, errorReport],
      );
      const labs = (await get(`${patient.path}/lab-results`, patient.cookie).expect(200)).text;
      expect(labs).toContain('OPENRELEASED');
      for (const hidden of ['OPENUNRELEASED', 'OPENERROR', 'OPENVITAL'])
        expect(labs).not.toContain(hidden);
      await get(`${patient.path}/lab-results/${report}/download`, patient.cookie).expect(200);
      await get(`${patient.path}/lab-results/${errorReport}/download`, patient.cookie).expect(404);
      // The open visit itself, and its diagnoses and prescriptions, stay closed-only.
      const visits = (await get(`${patient.path}/visits`, patient.cookie).expect(200)).text;
      const records = [
        visits,
        (await get(`${patient.path}/diagnoses`, patient.cookie).expect(200)).text,
        (await get(`${patient.path}/prescriptions`, patient.cookie).expect(200)).text,
      ].join();
      expect(records).not.toContain(secrets.openDiagnosis);
      expect((JSON.parse(visits) as object[]).length).toBe(3);
    });

    it('R6-V7 a doctor who is also a patient is named for staff reads and labelled the patient only for their own portal reads', async () => {
      const patient = await newPatient();
      const ownChart = await verifiedPatient(http);
      await sql(
        'INSERT INTO patient_accounts (organization_id,patient_id,user_id) VALUES ($1,$2,$3)',
        [organizationA, ownChart, doctor.id],
      );
      await sql('TRUNCATE audit_logs');
      await get(`${orgPath()}/patients/${patient.patientId}/chart`, doctor.cookie).expect(200);
      const own = await reference(doctor.cookie);
      await get(`${own}/visits`, doctor.cookie).expect(200);
      const panel = async (patientId: string) =>
        (
          await get(
            `${orgPath()}/audit-logs?patientId=${patientId}&clinicalReads=all`,
            owner.cookie,
          ).expect(200)
        ).body.items as object[];
      expect(await panel(patient.patientId)).toEqual([
        expect.objectContaining({ actorName: doctor.fullName, actorLabel: 'member' }),
      ]);
      expect(await panel(ownChart)).toEqual([
        expect.objectContaining({
          action: 'portal.record.read',
          actorName: null,
          actorLabel: 'Patient (self)',
        }),
      ]);
    });

    it('R6-V8 timing over 60 samples: new, duplicate, unverified and verified addresses (reported)', async () => {
      mailbox();
      await verifiedPatient(http);
      await registered('r6-v8-active@example.test');
      freshIp();
      await signup('r6-v8-pending@example.test').expect(202);
      const server = http.app.getHttpServer();
      if (!server.listening)
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      const timed = (body: object) =>
        new Promise<number>((resolve, reject) => {
          const payload = JSON.stringify(body);
          const started = performance.now();
          const call = rawRequest(
            {
              host: '127.0.0.1',
              port,
              path: registerPath,
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'content-length': Buffer.byteLength(payload),
                'x-requested-with': 'XMLHttpRequest',
              },
            },
            (response) => {
              response.resume();
              response.on('end', () =>
                response.statusCode === 202
                  ? resolve(performance.now() - started)
                  : reject(new Error(`status ${response.statusCode}`)),
              );
            },
          );
          call.on('error', reject);
          call.end(payload);
        });
      const names = ['new', 'duplicate', 'pending', 'active'] as const;
      const samples = Object.fromEntries(names.map((name) => [name, [] as number[]])) as Record<
        (typeof names)[number],
        number[]
      >;
      for (let round = 0; round < 63; round += 1) {
        clock.advance(16 * MINUTE);
        const bodies = {
          new: {
            lastName: `Q${randomUUID().slice(0, 8)}`,
            dateOfBirth: '1950-01-01',
            email: `r6-v8-n${round}@example.test`,
          },
          duplicate: { lastName: 'Billing', email: `r6-v8-d${round}@example.test` },
          pending: { email: 'r6-v8-pending@example.test' },
          active: { email: 'r6-v8-active@example.test' },
        };
        for (let index = 0; index < names.length; index += 1) {
          const name = names[(index + round) % names.length]!;
          freshIp();
          const ms = await timed({ ...person, password: signupPassword, ...bodies[name] });
          if (round >= 3) samples[name].push(ms);
        }
      }
      const median = (values: number[]) =>
        [...values].sort((x, y) => x - y)[Math.floor(values.length / 2)]!;
      const medians = names.map((name) => median(samples[name]));
      for (const name of names) {
        const values = samples[name];
        const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
        const sd = Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length);
        const sorted = [...values].sort((x, y) => x - y);
        console.info(
          `R6-V8 ${name}: n=${values.length} median=${median(values).toFixed(2)} sd=${sd.toFixed(2)} p10=${sorted[6]!.toFixed(2)} p90=${sorted[53]!.toFixed(2)} ms`,
        );
        expect(values).toHaveLength(60);
      }
      console.info(`R6-V8 spread=${(Math.max(...medians) - Math.min(...medians)).toFixed(2)} ms`);
      expect(Math.max(...medians) - Math.min(...medians)).toBeLessThan(10);
    }, 240_000);
  });
});

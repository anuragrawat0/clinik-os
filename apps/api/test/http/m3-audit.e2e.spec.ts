/**
 * M3 audit probes (2026-12-14). Synthetic data only. Every probe either guards behaviour the
 * audit verified, or records a confirmed finding (named FINDING) by asserting current behaviour.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { symbols, type DestinationStream } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATABASE, type DatabaseConnection } from '../../src/core/db/database.module';
import { logger } from '../../src/core/logging/logger';
import { seedDirectory } from '../../src/modules/fhir-import/seed';
import { S3Storage } from '../../src/modules/files/storage';
import { organizationA, organizationB } from '../db/harness';
import { collectControllerRoutes } from '../helpers/express-routes';
import {
  foreignBranch,
  orgPath,
  pendingPatient,
  primaryBranch,
  secondaryBranch,
  startM2aHttp,
  type M2aHttp,
} from '../helpers/m2a-http';
import { openAndSignVisit } from '../helpers/m3a-visit';

const requireTestcontainers = createRequire(
  createRequire(import.meta.url).resolve('@testcontainers/postgresql'),
);
const { GenericContainer, Wait } = requireTestcontainers('testcontainers');
const minioImage =
  'ghcr.io/coollabsio/minio:RELEASE.2025-10-15T17-29-55Z@sha256:69b55a1c1c5dc285ce04db96689f5b2102317fc77a50680a1874ca6efd1c87f9';
const accessKey = 'm3-audit-key';
const secretKey = 'm3-audit-secret';
const bucket = 'clinik-m3-audit';
const pdf = Buffer.from('%PDF-1.4\nsynthetic audit content\n%%EOF\n');
const sentinel = {
  fileName: 'audit-sentinel-report-name.pdf',
  soap: 'audit-sentinel-soap-text',
  drug: 'audit-sentinel-drug-name',
  result: 'audit-sentinel-result-value',
  summary: 'audit-sentinel-summary-text',
  test: 'audit-sentinel-test-name',
};
const org = orgPath();
const fixtureDir = resolve(process.cwd(), '../../database/seed/synthea');
const m3Controllers = new Set(['EmrController', 'LabController', 'FilesController']);
const m3Tables = [
  'encounters',
  'soap_notes',
  'diagnoses',
  'allergies',
  'prescriptions',
  'prescription_items',
  'lab_orders',
  'lab_order_tests',
  'observations',
  'files',
];

type Staff = Awaited<ReturnType<M2aHttp['member']>>;
type Reply = { status: number; body: Record<string, unknown> & { code?: string } };
let http: M2aHttp;
let minio: { getHost(): string; getMappedPort(port: number): number; stop(): Promise<void> };
let storage: S3Storage;
let origin: string;
let author: Staff;
let colleague: Staff;
let receptionist: Staff;
let otherReceptionist: Staff;
let owner: Staff;
let foreignDoctor: Staff;
let doctorId: string;
let patientId: string;
let day = 0;

const direct = (url: string) => `${origin}${url.slice('/storage'.length)}`;
const sha = (content: Buffer) => createHash('sha256').update(content).digest('hex');

async function appointment(patient = patientId) {
  day += 1;
  const id = randomUUID();
  const start = new Date(Date.UTC(2025, 0, 1 + day, 9));
  await http.harness.adminPool.query(
    `INSERT INTO appointments(id,organization_id,branch_id,patient_id,doctor_id,booked_by,
      booking_channel,status,visit_mode,starts_at,ends_at)
     VALUES ($1,$2,$3,$4,$5,$6,'staff','checked_in','in_person',$7,$8)`,
    [
      id,
      organizationA,
      primaryBranch,
      patient,
      doctorId,
      author.id,
      start,
      new Date(start.getTime() + 30 * 60_000),
    ],
  );
  return { id, path: `${org}/appointments/${id}` };
}

async function openVisit() {
  const booked = await appointment();
  const opened = await http.call('post', `${booked.path}/encounter`, author.cookie).expect(201);
  return {
    appointment: booked,
    id: opened.body.id as string,
    path: `${org}/encounters/${opened.body.id}`,
  };
}

async function upload(
  path: string,
  content: Buffer,
  contentType = 'application/pdf',
  originalName = sentinel.fileName,
) {
  const started = await http
    .call('post', `${path}/files`, author.cookie)
    .send({ originalName, contentType, sizeBytes: content.length, sha256: sha(content) })
    .expect(201);
  const { id, url } = started.body as { id: string; url: string };
  const put = await fetch(direct(url), {
    method: 'PUT',
    headers: { 'content-type': contentType, 'if-none-match': '*' },
    body: Buffer.from(content),
  });
  expect(put.status).toBe(200);
  const confirmed = await http
    .call('post', `${org}/files/${id}/confirm`, author.cookie)
    .expect(200);
  return { id, url, status: confirmed.body.status as string };
}

async function order(path: string, tests = [{ loincCode: '4548-4', testName: sentinel.test }]) {
  const created = await http
    .call('post', `${path}/lab-orders`, author.cookie)
    .send({ tests })
    .expect(201);
  const listed = await http.call('get', `${path}/lab-orders`, author.cookie).expect(200);
  return listed.body.find((row: { id: string }) => row.id === created.body.id) as {
    id: string;
    tests: { id: string }[];
  };
}

async function settle(calls: PromiseLike<Reply>[]) {
  return (await Promise.all(calls)).map(({ status, body }) => ({ status, code: body?.code }));
}

async function tableCounts() {
  const counts: Record<string, string> = {};
  for (const table of m3Tables) {
    const { rows } = await http.harness.adminPool.query(
      `SELECT count(*)::text AS n, coalesce(max(${table === 'files' || table === 'lab_order_tests' || table === 'prescription_items' ? 'NULL::timestamptz' : 'updated_at'})::text, '') AS m FROM ${table}`,
    );
    counts[table] = `${rows[0].n}/${rows[0].m}`;
  }
  return counts;
}

describe('M3 audit probes', () => {
  beforeAll(async () => {
    minio = await new GenericContainer(minioImage)
      .withCommand(['server', '/data'])
      .withEnvironment({ MINIO_ROOT_USER: accessKey, MINIO_ROOT_PASSWORD: secretKey })
      .withExposedPorts(9000)
      .withWaitStrategy(Wait.forHttp('/minio/health/ready', 9000))
      .start();
    origin = `http://${minio.getHost()}:${minio.getMappedPort(9000)}`;
    storage = new S3Storage({
      STORAGE_INTERNAL_ORIGIN: origin,
      STORAGE_BUCKET: bucket,
      STORAGE_ACCESS_KEY: accessKey,
      STORAGE_SECRET_KEY: secretKey,
    });
    await storage.initialize();
    http = await startM2aHttp(undefined, undefined, storage);
  }, 180_000);

  afterAll(async () => {
    try {
      await http?.close();
    } finally {
      storage?.onModuleDestroy();
      await minio?.stop();
    }
  });

  beforeEach(async () => {
    await http.seed();
    [author, colleague, receptionist, otherReceptionist, owner, foreignDoctor] = await Promise.all([
      http.member([{ role: 'doctor', branchId: primaryBranch }]),
      http.member([{ role: 'doctor', branchId: secondaryBranch }]),
      http.member([{ role: 'receptionist', branchId: primaryBranch }]),
      http.member([{ role: 'receptionist', branchId: secondaryBranch }]),
      http.member([{ role: 'org_owner', branchId: null }]),
      http.member([{ role: 'doctor', branchId: foreignBranch }], organizationB),
    ]);
    ({
      rows: [{ id: doctorId }],
    } = await http.harness.adminPool.query(
      `INSERT INTO doctors(organization_id,user_id,display_name) VALUES ($1,$2,'Synthetic clinician') RETURNING id`,
      [organizationA, author.id],
    ));
    await http.harness.adminPool.query(
      `INSERT INTO doctors(organization_id,user_id,display_name) VALUES ($1,$2,'Synthetic foreign clinician')`,
      [organizationB, foreignDoctor.id],
    );
    patientId = await pendingPatient(http.harness);
    await http.harness.adminPool.query(
      "UPDATE patients SET verification_status = 'verified', verified_at = now() WHERE id = $1",
      [patientId],
    );
  });

  it('A/F: every EMR and file GET writes one allowed and one denied audit row with the patient and actorRoles only', async () => {
    const visit = await openVisit();
    const workspace = await http.call('get', visit.path, author.cookie).expect(200);
    await http
      .call('post', `${visit.path}/soap-note/sign`, author.cookie)
      .set('If-Match', workspace.body.draft.etag)
      .expect(200);
    const file = await upload(visit.path, pdf);
    expect(file.status).toBe('available');
    await order(visit.path);
    await http.harness.adminPool.query('TRUNCATE audit_logs');

    const routes = collectControllerRoutes(http.app).filter(
      ({ controller, method }) => m3Controllers.has(controller.name) && method === 'GET',
    );
    expect(routes.map(({ path }) => path).sort()).toEqual(
      [
        '/api/v1/orgs/:orgId/appointments/:id/encounter',
        '/api/v1/orgs/:orgId/appointments/:id/lab-status',
        '/api/v1/orgs/:orgId/encounters/:id',
        '/api/v1/orgs/:orgId/encounters/:id/diagnoses',
        '/api/v1/orgs/:orgId/encounters/:id/lab-orders',
        '/api/v1/orgs/:orgId/encounters/:id/patient-summary',
        '/api/v1/orgs/:orgId/encounters/:id/prescriptions',
        '/api/v1/orgs/:orgId/encounters/:id/soap-notes',
        '/api/v1/orgs/:orgId/files/:id/download',
        '/api/v1/orgs/:orgId/my-open-visits',
        '/api/v1/orgs/:orgId/patients/:id/chart',
        '/api/v1/orgs/:orgId/patients/:id/chart/lab-results',
        '/api/v1/orgs/:orgId/patients/:id/chart/visits',
      ].sort(),
    );
    for (const { path } of routes) {
      const id = path.includes('/appointments/')
        ? visit.appointment.id
        : path.includes('/patients/')
          ? patientId
          : path.includes('/files/')
            ? file.id
            : visit.id;
      const concrete = path.replace(':orgId', organizationA).replace(':id', id);
      const statusOnly = path.endsWith('/lab-status');
      const allowedActor = statusOnly
        ? receptionist
        : path.endsWith('/my-open-visits')
          ? author
          : colleague;
      const deniedActors = statusOnly ? [owner, otherReceptionist] : [owner, receptionist];
      const allowed = await http.call('get', concrete, allowedActor.cookie);
      expect(allowed.status, path).toBe(200);
      const responses = [{ response: allowed, action: 'clinical.read' }];
      for (const actor of deniedActors) {
        const denied = await http.call('get', concrete, actor.cookie);
        expect(denied.status, path).toBe(403);
        responses.push({ response: denied, action: 'clinical.read.denied' });
      }
      for (const { response, action } of responses) {
        const { rows } = await http.harness.adminPool.query(
          'SELECT action, outcome, patient_id, metadata FROM audit_logs WHERE request_id = $1',
          [response.headers['x-request-id']],
        );
        expect(rows, `${action} ${path}`).toHaveLength(1);
        expect(rows[0].action).toBe(action);
        expect(rows[0].outcome).toBe(action === 'clinical.read' ? 'success' : 'denied');
        expect(rows[0].patient_id, path).toBe(
          path.endsWith('/my-open-visits') && action !== 'clinical.read' ? null : patientId,
        );
        expect(Object.keys(rows[0].metadata).sort()).toEqual([
          'actorRoles',
          'resource',
          'resourceId',
        ]);
        expect(rows[0].metadata.actorRoles.every((role: string) => typeof role === 'string')).toBe(
          true,
        );
      }
    }
    const head = await http.call(
      'head' as 'get',
      `${org}/patients/${patientId}/chart`,
      colleague.cookie,
    );
    expect(head.status).toBe(200);
    const headRows = await http.harness.adminPool.query(
      "SELECT 1 FROM audit_logs WHERE request_id = $1 AND action = 'clinical.read'",
      [head.headers['x-request-id']],
    );
    expect(headRows.rows).toHaveLength(1);
  });

  it('D: an org B doctor using org A identifiers gets 404 on every M3 route and nothing changes', async () => {
    const visit = await openVisit();
    const workspace = await http.call('get', visit.path, author.cookie).expect(200);
    await http
      .call('patch', `${visit.path}/soap-note`, author.cookie)
      .set('If-Match', workspace.body.draft.etag)
      .send({ subjective: sentinel.soap, objective: null, assessment: null, plan: null })
      .expect(200);
    const diagnosis = await http
      .call('post', `${visit.path}/diagnoses`, author.cookie)
      .send({ codeSystem: 'icd10', code: 'I10', display: 'Synthetic display' })
      .expect(201);
    const rx = await http
      .call('post', `${visit.path}/prescriptions`, author.cookie)
      .send({ items: [{ medicationDisplay: sentinel.drug }] })
      .expect(201);
    const allergy = await http
      .call('post', `${org}/patients/${patientId}/allergies`, author.cookie)
      .send({ substanceDisplay: 'Synthetic substance' })
      .expect(201);
    const labOrder = await order(visit.path);
    const result = await http
      .call(
        'post',
        `${visit.path}/lab-orders/${labOrder.id}/tests/${labOrder.tests[0].id}/results`,
        author.cookie,
      )
      .send({ valueText: sentinel.result })
      .expect(201);
    const file = await upload(visit.path, pdf);
    const before = await tableCounts();
    const auditBefore = await http.harness.adminPool.query(
      'SELECT count(*)::int AS n FROM audit_logs',
    );

    const ids: Record<string, string> = {
      ':orderId': labOrder.id,
      ':testId': labOrder.tests[0].id,
      ':resultId': result.body.id,
      ':diagnosisId': diagnosis.body.id,
      ':prescriptionId': rx.body.id,
      ':allergyId': allergy.body.id,
      ':action': 'sign',
    };
    const bodies: [RegExp, object][] = [
      [/soap-note$/, { subjective: 'x', objective: null, assessment: null, plan: null }],
      [/amend$/, { reason: 'Synthetic reason' }],
      [/diagnoses$/, { codeSystem: 'icd10', code: 'I10', display: 'Synthetic display' }],
      [/diagnoses\/:diagnosisId$/, { clinicalStatus: 'resolved' }],
      [/prescriptions(\/:prescriptionId)?$/, { items: [{ medicationDisplay: 'Synthetic' }] }],
      [/allergies(\/:allergyId)?$/, { substanceDisplay: 'Synthetic' }],
      [/lab-orders$/, { tests: [{ loincCode: '4548-4', testName: 'Synthetic' }] }],
      [/results$/, { valueNumeric: '5' }],
      [/correct$/, { valueNumeric: '5', reason: 'Synthetic reason' }],
      [/patient-summary$/, { text: 'Synthetic' }],
      [
        /\/files$/,
        { originalName: 'a.pdf', contentType: 'application/pdf', sizeBytes: 5, sha256: sha(pdf) },
      ],
    ];
    const routes = collectControllerRoutes(http.app).filter(({ controller }) =>
      m3Controllers.has(controller.name),
    );
    expect(routes.some(({ method }) => method === 'DELETE')).toBe(false);
    expect(routes.length).toBeGreaterThanOrEqual(30);
    for (const { method, path } of routes) {
      if (path.endsWith('/my-open-visits')) {
        const own = await http.call(
          'get',
          path.replace(':orgId', organizationB),
          foreignDoctor.cookie,
        );
        expect(own.status).toBe(200);
        expect(own.body).toEqual([]);
        continue;
      }
      const id = path.includes('/appointments/')
        ? visit.appointment.id
        : path.includes('/patients/')
          ? patientId
          : path.includes('/files/')
            ? file.id
            : visit.id;
      let concrete = path.replace(':orgId', organizationB).replace(':id', id);
      for (const [name, value] of Object.entries(ids)) concrete = concrete.replace(name, value);
      const verb = method.toLowerCase() as 'get' | 'post' | 'patch';
      let call = http.call(verb, concrete, foreignDoctor.cookie);
      if (path.includes('soap-note')) call = call.set('If-Match', '"1-1"');
      const body = bodies.find(([pattern]) => pattern.test(path))?.[1];
      if (verb !== 'get' && body) call = call.send(body);
      const response = await call;
      expect(response.status, `${method} ${path}`).toBe(404);
      expect(JSON.stringify(response.body)).not.toContain(sentinel.soap);
    }
    expect(await tableCounts()).toEqual(before);
    const auditAfter = await http.harness.adminPool.query(
      'SELECT count(*)::int AS n FROM audit_logs WHERE organization_id = $1',
      [organizationA],
    );
    expect(auditAfter.rows[0].n).toBe(auditBefore.rows[0].n);

    const { url } = (
      await http.call('get', `${org}/files/${file.id}/download`, colleague.cookie).expect(200)
    ).body as { url: string };
    const forged = direct(url).replace(`/${organizationA}/`, `/${organizationB}/`);
    expect((await fetch(forged)).status).toBe(403);
    const otherBucket = direct(url).replace(`/${bucket}/`, '/clinik-other-bucket/');
    expect([403, 404]).toContain((await fetch(otherBucket)).status);
  });

  it('E: SOAP autosave/sign races, Rx sign after close, completion without a signed note, pending patients and authorship', async () => {
    const visit = await openVisit();
    const { body } = await http.call('get', visit.path, author.cookie).expect(200);
    const etag = body.draft.etag as string;
    const note = { subjective: 'Synthetic', objective: null, assessment: null, plan: null };
    const outcomes = await settle([
      ...Array.from({ length: 4 }, (_, index) =>
        http
          .call('patch', `${visit.path}/soap-note`, author.cookie)
          .set('If-Match', etag)
          .send({ ...note, plan: `Synthetic ${index}` }),
      ),
      http.call('post', `${visit.path}/soap-note/sign`, author.cookie).set('If-Match', etag),
    ]);
    expect(outcomes.filter(({ status }) => status === 200)).toHaveLength(1);
    for (const outcome of outcomes.filter(({ status }) => status !== 200))
      expect(['VERSION_CONFLICT', 'NOTE_NOT_DRAFT']).toContain(outcome.code);
    const notes = await http.harness.adminPool.query(
      'SELECT status, draft_revision FROM soap_notes WHERE encounter_id = $1',
      [visit.id],
    );
    expect(notes.rows).toHaveLength(1);
    expect(
      notes.rows[0].status === 'signed'
        ? notes.rows[0].draft_revision
        : notes.rows[0].draft_revision - 1,
    ).toBe(1);

    const second = await appointment();
    const starts = await settle([
      http.call('post', `${second.path}/encounter`, author.cookie),
      http.call('post', `${second.path}/encounter`, author.cookie),
    ]);
    expect(starts.map(({ status }) => status).sort()).toEqual([201, 409]);
    const unsigned = await http.harness.adminPool.query(
      'SELECT id FROM encounters WHERE appointment_id = $1',
      [second.id],
    );
    expect(unsigned.rows).toHaveLength(1);
    const unsignedPath = `${org}/encounters/${unsigned.rows[0].id}`;
    const notSigned = await http.call('post', `${unsignedPath}/close`, author.cookie);
    expect([notSigned.status, notSigned.body.code]).toEqual([409, 'ENCOUNTER_NOT_SIGNED']);

    const signed = await openAndSignVisit(http.call, (await appointment()).path, author.cookie);
    for (const [verb, suffix, payload] of [
      ['post', '/prescriptions', { items: [{ medicationDisplay: 'Synthetic' }] }],
      ['post', '/diagnoses', { codeSystem: 'icd10', code: 'I10', display: 'Synthetic display' }],
    ] as const) {
      const refused = await http
        .call(verb, `${signed.path}${suffix}`, colleague.cookie)
        .send(payload);
      expect(refused.status, suffix).toBe(403);
    }
    const rx = await http
      .call('post', `${signed.path}/prescriptions`, author.cookie)
      .send({ items: [{ medicationDisplay: 'Synthetic' }] })
      .expect(201);
    const colleagueSign = await http.call(
      'post',
      `${signed.path}/prescriptions/${rx.body.id}/sign`,
      colleague.cookie,
    );
    expect(colleagueSign.status).toBe(403);
    await http.call('post', `${signed.path}/close`, author.cookie).expect(200);
    const late = await http.call(
      'post',
      `${signed.path}/prescriptions/${rx.body.id}/sign`,
      author.cookie,
    );
    expect([late.status, late.body.code]).toEqual([409, 'ENCOUNTER_CLOSED']);
    await http
      .call('post', `${signed.path}/prescriptions/${rx.body.id}/cancel`, author.cookie)
      .expect(200);

    const pending = await pendingPatient(http.harness, organizationA, 'Fixture', 'Unverified');
    const pendingVisit = await appointment(pending);
    const refused = await http.call('post', `${pendingVisit.path}/encounter`, author.cookie);
    expect([refused.status, refused.body.code]).toEqual([422, 'PATIENT_NOT_VERIFIED']);
    const none = await http.harness.adminPool.query(
      'SELECT 1 FROM encounters WHERE patient_id = $1',
      [pending],
    );
    expect(none.rows).toHaveLength(0);
  });

  it('E: parallel lab result entry and release, and summary edit racing release', async () => {
    const visit = await openVisit();
    const labOrder = await order(visit.path, [
      { loincCode: '4548-4', testName: 'Synthetic A' },
      { loincCode: '2345-7', testName: 'Synthetic B' },
    ]);
    const resultsPath = (index: number) =>
      `${visit.path}/lab-orders/${labOrder.id}/tests/${labOrder.tests[index].id}/results`;
    const entered = await settle([
      http.call('post', resultsPath(0), author.cookie).send({ valueNumeric: '5' }),
      http.call('post', resultsPath(1), author.cookie).send({ valueNumeric: '6' }),
      http.call('post', resultsPath(0), author.cookie).send({ valueNumeric: '7' }),
    ]);
    expect(entered.filter(({ status }) => status === 201)).toHaveLength(2);
    expect(entered.filter(({ status }) => status === 409)).toHaveLength(1);
    const state = await http.harness.adminPool.query(
      `SELECT o.status, (SELECT count(*)::int FROM observations WHERE lab_order_test_id = ANY($2)) AS results,
              (SELECT array_agg(status ORDER BY status) FROM lab_order_tests WHERE lab_order_id = o.id) AS tests
         FROM lab_orders o WHERE o.id = $1`,
      [labOrder.id, labOrder.tests.map(({ id }) => id)],
    );
    expect(state.rows[0]).toEqual({
      status: 'resulted',
      results: 2,
      tests: ['resulted', 'resulted'],
    });
    const [first] = (
      await http.harness.adminPool.query(
        'SELECT id FROM observations WHERE lab_order_test_id = $1',
        [labOrder.tests[0].id],
      )
    ).rows;
    const releases = await settle([
      http.call('post', `${resultsPath(0)}/${first.id}/release`, author.cookie),
      http.call('post', `${resultsPath(0)}/${first.id}/release`, author.cookie),
    ]);
    expect(releases.map(({ status }) => status).sort()).toEqual([200, 409]);
    const released = await http.harness.adminPool.query(
      "SELECT count(*)::int AS n FROM audit_logs WHERE action = 'lab_result.release' AND resource_id = $1",
      [first.id],
    );
    expect(released.rows[0].n).toBe(1);

    const workspace = await http.call('get', visit.path, author.cookie).expect(200);
    await http
      .call('post', `${visit.path}/soap-note/sign`, author.cookie)
      .set('If-Match', workspace.body.draft.etag)
      .expect(200);
    await http
      .call('patch', `${visit.path}/patient-summary`, author.cookie)
      .send({ text: 'Synthetic summary one' })
      .expect(200);
    await http.call('post', `${visit.path}/close`, author.cookie).expect(200);
    const race = await Promise.all([
      http
        .call('patch', `${visit.path}/patient-summary`, author.cookie)
        .send({ text: 'Synthetic summary two' }),
      http.call('post', `${visit.path}/patient-summary/release`, author.cookie),
    ]);
    expect(race[1].status).toBe(200);
    expect([200, 409]).toContain(race[0].status);
    const stored = await http.harness.adminPool.query(
      'SELECT patient_summary, patient_summary_released_at FROM encounters WHERE id = $1',
      [visit.id],
    );
    expect(stored.rows[0].patient_summary).toBe(race[1].body.text);
    expect(stored.rows[0].patient_summary_released_at).not.toBeNull();
    const after = await http
      .call('patch', `${visit.path}/patient-summary`, author.cookie)
      .send({ text: 'Synthetic summary three' });
    expect([after.status, after.body.code]).toEqual([409, 'SUMMARY_RELEASED']);
  });

  it('I/G: spoofed MIME is rejected and deleted; URLs and problem bodies carry no names or clinical values', async () => {
    const visit = await openVisit();
    const html = Buffer.from('<html><body>synthetic</body></html>');
    const spoofed = await upload(visit.path, html, 'application/pdf', 'spoof.pdf');
    expect(spoofed.status).toBe('rejected');
    expect(await storage.inspect(`${organizationA}/${spoofed.id}`)).toBeNull();
    const refused = await http.call('get', `${org}/files/${spoofed.id}/download`, colleague.cookie);
    expect([refused.status, refused.body.code]).toEqual([409, 'FILE_NOT_AVAILABLE']);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    expect((await upload(visit.path, png, 'image/jpeg', 'spoof.jpg')).status).toBe('rejected');

    const good = await upload(visit.path, pdf);
    expect(good.url).not.toContain(encodeURIComponent(sentinel.fileName));
    expect(good.url).not.toContain(patientId);
    expect(new URL(good.url, 'http://x').searchParams.get('X-Amz-Expires')).toBe('300');
    const download = await http
      .call('get', `${org}/files/${good.id}/download`, colleague.cookie)
      .expect(200);
    const signed = new URL(download.body.url, 'http://x');
    expect(signed.searchParams.get('X-Amz-Expires')).toBe('60');
    expect(signed.searchParams.get('response-content-disposition')).toBe(
      `attachment; filename="lab-report-${good.id}.pdf"`,
    );
    expect(download.body.url).not.toContain(encodeURIComponent(sentinel.fileName));
    expect(download.body.url).not.toContain(patientId);
    const fetched = await fetch(direct(download.body.url));
    expect(fetched.headers.get('content-disposition')).toBe(
      `attachment; filename="lab-report-${good.id}.pdf"`,
    );

    const output: string[] = [];
    // The logger writes to its own stream, not through process.stdout.
    const stream = Reflect.get(logger, symbols.streamSym) as DestinationStream;
    const write = vi.spyOn(stream, 'write').mockImplementation((line) => {
      output.push(line);
    });
    const problems: unknown[] = [];
    let known = '';
    try {
      const labOrder = await order(visit.path);
      const resultPath = `${visit.path}/lab-orders/${labOrder.id}/tests/${labOrder.tests[0].id}/results`;
      problems.push(
        (await http.call('post', resultPath, author.cookie).send({ valueNumeric: sentinel.result }))
          .body,
        (
          await http
            .call('post', resultPath, author.cookie)
            .send({ valueText: sentinel.result, referenceLow: '9', referenceHigh: '1' })
        ).body,
        (
          await http
            .call('post', `${visit.path}/prescriptions`, author.cookie)
            .send({ items: [{ medicationDisplay: sentinel.drug, quantity: '-1' }] })
        ).body,
        (
          await http
            .call('patch', `${visit.path}/soap-note`, author.cookie)
            .set('If-Match', '"9-9"')
            .send({ subjective: sentinel.soap, objective: null, assessment: null, plan: null })
        ).body,
        (
          await http
            .call('patch', `${visit.path}/patient-summary`, author.cookie)
            .send({ text: sentinel.summary.repeat(200) })
        ).body,
        (
          await http.call('post', `${visit.path}/files`, author.cookie).send({
            originalName: sentinel.fileName,
            contentType: 'text/html',
            sizeBytes: 5,
            sha256: sha(pdf),
          })
        ).body,
      );
      await http
        .call('post', resultPath, author.cookie)
        .send({ valueText: sentinel.result })
        .expect(201);
      await http
        .call('patch', `${visit.path}/patient-summary`, author.cookie)
        .send({ text: sentinel.summary })
        .expect(200);
      const read = await http
        .call('get', `${org}/patients/${patientId}/chart`, colleague.cookie)
        .expect(200);
      known = read.headers['x-request-id'];
    } finally {
      write.mockRestore();
    }
    const { rows } = await http.harness.adminPool.query(
      'SELECT action, metadata, resource_type FROM audit_logs',
    );
    expect(known).not.toBe('');
    expect(output.join('')).toContain(`"id":"${known}","method":"GET"`);
    const captured = JSON.stringify([output, problems, rows]);
    for (const secret of Object.values(sentinel))
      expect(captured.includes(secret), secret).toBe(false);
    expect(
      problems.every((body) => typeof body === 'object' && body !== null && 'code' in body),
    ).toBe(true);
  });

  it('J: seeds six bundles into the target org only, reruns as zero, leaves native rows untouched and times the largest chart', async () => {
    const db = http.app.get<DatabaseConnection>(DATABASE);
    const native = async () =>
      (
        await http.harness.adminPool.query(
          'SELECT to_jsonb(p) AS row FROM patients p WHERE id = $1',
          [patientId],
        )
      ).rows[0].row;
    const nativeBefore = await native();
    const orgBBefore = await http.harness.adminPool.query(
      `SELECT ${m3Tables.map((t) => `(SELECT count(*) FROM ${t} WHERE organization_id = $1)`).join('+')}::int AS n`,
      [organizationB],
    );
    const output: string[] = [];
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation((data: unknown) => {
      output.push(String(data));
      return true;
    });
    let first: Awaited<ReturnType<typeof seedDirectory>>;
    let second: Awaited<ReturnType<typeof seedDirectory>>;
    let seedMs: number;
    try {
      const t0 = performance.now();
      first = await seedDirectory(db, 'm2a-a', fixtureDir);
      seedMs = performance.now() - t0;
      second = await seedDirectory(db, 'm2a-a', fixtureDir);
    } finally {
      stdout.mockRestore();
    }
    expect(first.failedBundles).toEqual([]);
    expect(first.resources).toEqual({
      Patient: { inserted: 6, alreadyPresent: 0 },
      Encounter: { inserted: 362, alreadyPresent: 0 },
      Condition: { inserted: 207, alreadyPresent: 0 },
      AllergyIntolerance: { inserted: 9, alreadyPresent: 0 },
      MedicationRequest: { inserted: 194, alreadyPresent: 0 },
      Observation: { inserted: 2835, alreadyPresent: 0 },
    });
    for (const counts of Object.values(second.resources)) expect(counts.inserted).toBe(0);
    expect(await native()).toEqual(nativeBefore);
    const orgBAfter = await http.harness.adminPool.query(
      `SELECT ${m3Tables.map((t) => `(SELECT count(*) FROM ${t} WHERE organization_id = $1)`).join('+')}::int AS n`,
      [organizationB],
    );
    expect(orgBAfter.rows[0].n).toBe(orgBBefore.rows[0].n);
    const imported = await http.harness.adminPool.query(
      `SELECT
         (SELECT array_agg(DISTINCT verification_status) FROM patients WHERE source_system = 'synthea') AS patients,
         (SELECT array_agg(DISTINCT status) FROM encounters WHERE source_system = 'synthea') AS statuses,
         (SELECT count(*)::int FROM encounters WHERE source_system = 'synthea' AND (doctor_id IS NOT NULL OR branch_id IS NOT NULL OR appointment_id IS NOT NULL)) AS linked,
         (SELECT count(*)::int FROM encounters WHERE source_system = 'synthea' AND closed_at IS NULL) AS no_closed_at`,
    );
    expect(imported.rows[0]).toMatchObject({
      patients: ['verified'],
      statuses: ['closed'],
      linked: 0,
    });
    const audits = await http.harness.adminPool.query(
      "SELECT metadata FROM audit_logs WHERE action = 'synthea.bundle_imported'",
    );
    expect(audits.rows).toHaveLength(12);
    for (const { metadata } of audits.rows)
      expect(Object.keys(metadata).sort()).toEqual([
        'AllergyIntolerance',
        'Condition',
        'Encounter',
        'MedicationRequest',
        'Observation',
        'Patient',
        'skipped',
      ]);

    const [largest] = (
      await http.harness.adminPool.query(
        `SELECT patient_id, count(*)::int AS n FROM observations WHERE source_system = 'synthea'
          GROUP BY patient_id ORDER BY n DESC LIMIT 1`,
      )
    ).rows;
    const timings: number[] = [];
    let bytes = 0;
    let chart: Record<string, unknown[]> = {};
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const t0 = performance.now();
      const response = await http
        .call('get', `${org}/patients/${largest.patient_id}/chart`, colleague.cookie)
        .expect(200);
      timings.push(Math.round(performance.now() - t0));
      bytes = Buffer.byteLength(JSON.stringify(response.body));
      chart = response.body;
    }
    console.info(
      'M3 audit timing',
      JSON.stringify({
        seedMs: Math.round(seedMs),
        chartMs: timings,
        chartBytes: bytes,
        observationsForPatient: largest.n,
        timeline: chart.timeline.length,
        labs: chart.labs.length,
        vitals: chart.vitals.length,
        problems: chart.problems.length,
        medications: chart.medications.length,
        importedEncountersWithoutClosedAt: imported.rows[0].no_closed_at,
      }),
    );
    // The chart holds the latest 20 visits (D72). Its cursor leads to every older one.
    expect(chart.timeline).toHaveLength(20);
    const visits = [...chart.timeline] as { id: string }[];
    let cursor: unknown = chart.timelineNextCursor;
    expect(cursor).toEqual(expect.any(String));
    while (cursor) {
      const page = await http
        .call(
          'get',
          `${org}/patients/${largest.patient_id}/chart/visits?cursor=${String(cursor)}`,
          colleague.cookie,
        )
        .expect(200);
      expect(page.body.items.length).toBeGreaterThan(0);
      visits.push(...page.body.items);
      cursor = page.body.nextCursor;
    }
    const stored = await http.harness.adminPool.query(
      'SELECT id FROM encounters WHERE patient_id = $1 ORDER BY started_at DESC, id',
      [largest.patient_id],
    );
    expect(visits.map(({ id }) => id)).toEqual(stored.rows.map(({ id }) => id));
    expect(new Set(visits.map(({ id }) => id)).size).toBe(visits.length);
    expect(visits.length).toBeGreaterThan(100);
  }, 180_000);
});

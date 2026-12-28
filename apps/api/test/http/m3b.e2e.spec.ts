import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { symbols, type DestinationStream } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HIDE_FROM_PLATFORM_ADMIN } from '../../src/core/access/access';
import { CLINICAL_READ_RESOURCE } from '../../src/core/access/clinical-read-access';
import { DATABASE, type DatabaseConnection } from '../../src/core/db/database.module';
import { logger } from '../../src/core/logging/logger';
import { seedDirectory } from '../../src/modules/fhir-import/seed';
import { S3Storage } from '../../src/modules/files/storage';
import { organizationA, organizationB } from '../db/harness';
import { m3bRouteRows } from '../fixtures/rbac-matrix';
import { collectControllerRoutes } from '../helpers/express-routes';
import {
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
const accessKey = 'm3b-test-key';
const secretKey = 'm3b-test-secret';
const bucket = 'clinik-m3b-test';
const pdf = Buffer.from('%PDF-1.4\nsynthetic test content\n%%EOF\n');
const privateName = 'synthetic-private-report.pdf';
const resultValue = 'synthetic-private-result';
const summaryText = 'synthetic-private-summary';
const testName = 'synthetic-private-test';
const org = orgPath();
const fixtureDir = resolve(process.cwd(), '../../database/seed/synthea');
type Staff = Awaited<ReturnType<M2aHttp['member']>>;
let http: M2aHttp;
let minio: { getHost(): string; getMappedPort(port: number): number; stop(): Promise<void> };
let storage: S3Storage;
let origin: string;
let author: Staff;
let colleague: Staff;
let receptionist: Staff;
let otherBranch: Staff;
let owner: Staff;
let foreign: Staff;
let platform: Staff;
let visit: { path: string; id: string };
let patientId: string;
let appointment: string;

const orderInput = {
  tests: [
    { loincCode: '4548-4', testName },
    { loincCode: '2345-7', testName: 'Glucose fixture' },
  ],
};

function direct(url: string) {
  return `${origin}${url.slice('/storage'.length)}`;
}

async function newOrder(tests = orderInput.tests) {
  const created = await http
    .call('post', `${visit.path}/lab-orders`, author.cookie)
    .send({ tests })
    .expect(201);
  const listed = await http.call('get', `${visit.path}/lab-orders`, author.cookie).expect(200);
  return listed.body.find((order: { id: string }) => order.id === created.body.id) as {
    id: string;
    tests: { id: string }[];
  };
}

function resultPath(order: { id: string; tests: { id: string }[] }, index = 0) {
  return `${visit.path}/lab-orders/${order.id}/tests/${order.tests[index].id}/results`;
}

async function startFile(
  content: Buffer,
  contentType = 'application/pdf',
  originalName = privateName,
) {
  const response = await http
    .call('post', `${visit.path}/files`, author.cookie)
    .send({
      originalName,
      contentType,
      sizeBytes: content.length,
      sha256: createHash('sha256').update(content).digest('hex'),
    })
    .expect(201);
  const { id, url } = response.body as { id: string; url: string };
  expect(url).toMatch(new RegExp(`^/storage/${bucket}/${organizationA}/${id}\\?`));
  expect(url).not.toContain(encodeURIComponent(originalName));
  expect(url).not.toContain(patientId);
  const uploaded = await fetch(direct(url), {
    method: 'PUT',
    headers: { 'content-type': contentType, 'if-none-match': '*' },
    body: Buffer.from(content),
  });
  expect(uploaded.status).toBe(200);
  return { id, url };
}

async function code(call: ReturnType<M2aHttp['call']>, status: number, expected: string) {
  const result = await call.expect(status);
  expect(result.body.code).toBe(expected);
}

describe('M3b HTTP and MinIO', () => {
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
    [author, colleague, receptionist, otherBranch, owner, foreign, platform] = await Promise.all([
      http.member([{ role: 'doctor', branchId: primaryBranch }]),
      http.member([{ role: 'doctor', branchId: secondaryBranch }]),
      http.member([{ role: 'receptionist', branchId: primaryBranch }]),
      http.member([{ role: 'receptionist', branchId: secondaryBranch }]),
      http.member([{ role: 'org_owner', branchId: null }]),
      http.member([{ role: 'org_owner', branchId: null }], organizationB),
      http.member([], organizationA, true),
    ]);
    const {
      rows: [{ id: doctorId }],
    } = await http.harness.adminPool.query(
      `INSERT INTO doctors(organization_id,user_id,display_name)
      VALUES ($1,$2,'Synthetic clinician') RETURNING id`,
      [organizationA, author.id],
    );
    patientId = await pendingPatient(http.harness);
    await http.harness.adminPool.query(
      "UPDATE patients SET verification_status = 'verified', verified_at = now() WHERE id = $1",
      [patientId],
    );
    const id = randomUUID();
    await http.harness.adminPool.query(
      `INSERT INTO appointments(id,organization_id,branch_id,patient_id,doctor_id,booked_by,
      booking_channel,status,visit_mode,starts_at,ends_at)
      VALUES ($1,$2,$3,$4,$5,$6,'staff','checked_in','in_person','2025-02-01T09:00Z','2025-02-01T09:30Z')`,
      [id, organizationA, primaryBranch, patientId, doctorId, author.id],
    );
    appointment = `${org}/appointments/${id}`;
    visit = await openAndSignVisit(http.call, appointment, author.cookie);
  });

  it('orders multiple tests, collects, enters after close, corrects and releases exactly once', async () => {
    const order = await newOrder();
    const orderPath = `${visit.path}/lab-orders/${order.id}`;
    const result = resultPath(order);
    await http.call('post', `${orderPath}/collect`, author.cookie).expect(200);
    await code(http.call('post', `${orderPath}/collect`, author.cookie), 409, 'INVALID_TRANSITION');
    await http.call('post', `${visit.path}/close`, author.cookie).expect(200);
    await code(
      http.call('post', `${visit.path}/lab-orders`, author.cookie).send(orderInput),
      409,
      'INVALID_TRANSITION',
    );
    await code(
      http.call('post', result, colleague.cookie).send({ valueText: resultValue }),
      403,
      'FORBIDDEN',
    );
    const first = await http
      .call('post', result, author.cookie)
      .send({ valueText: resultValue })
      .expect(201);
    await code(
      http.call('post', result, author.cookie).send({ valueNumeric: '5' }),
      409,
      'INVALID_TRANSITION',
    );
    await code(http.call('post', `${orderPath}/cancel`, author.cookie), 409, 'INVALID_TRANSITION');
    await code(
      http.call('post', `${result}/${first.body.id}/release`, colleague.cookie),
      403,
      'FORBIDDEN',
    );
    await http.call('post', `${result}/${first.body.id}/release`, author.cookie).expect(200);
    await code(
      http.call('post', `${result}/${first.body.id}/release`, author.cookie),
      409,
      'INVALID_TRANSITION',
    );
    const replacement = await http
      .call('post', `${result}/${first.body.id}/correct`, author.cookie)
      .send({ valueNumeric: '6', unit: '%', reason: 'Synthetic correction reason' })
      .expect(201);
    expect(replacement.body).toMatchObject({ status: 'amended', releasedAt: null });
    await code(
      http.call('post', `${result}/${first.body.id}/release`, author.cookie),
      409,
      'INVALID_TRANSITION',
    );
    await code(
      http
        .call('post', `${result}/${first.body.id}/correct`, author.cookie)
        .send({ reason: 'Synthetic reason', valueNumeric: '7' }),
      409,
      'INVALID_TRANSITION',
    );
    await http.call('post', `${result}/${replacement.body.id}/release`, author.cookie).expect(200);
    await http
      .call('post', resultPath(order, 1), author.cookie)
      .send({ valueNumeric: '4' })
      .expect(201);
    await code(http.call('post', `${orderPath}/collect`, author.cookie), 409, 'INVALID_TRANSITION');
    const status = await http
      .call('get', `${appointment}/lab-status`, receptionist.cookie)
      .expect(200);
    expect(status.body).toEqual([
      {
        id: order.id,
        status: 'resulted',
        tests: order.tests.map(({ id }) => ({ id, status: 'resulted' })),
      },
    ]);
    await code(http.call('get', `${appointment}/lab-status`, otherBranch.cookie), 403, 'FORBIDDEN');
    await code(http.call('get', `${visit.path}/lab-orders`, receptionist.cookie), 403, 'FORBIDDEN');
    const chart = await http
      .call('get', `${org}/patients/${patientId}/chart`, colleague.cookie)
      .expect(200);
    expect(chart.body.labs).toHaveLength(2);
    expect(chart.body.labs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: replacement.body.id,
          valueNumeric: '6',
          releasedAt: expect.any(String),
        }),
      ]),
    );
    expect(JSON.stringify(chart.body.labs)).not.toContain(resultValue);
  });

  it('cancels a pending order and freezes a released closed-visit summary', async () => {
    const order = await newOrder();
    const cancel = `${visit.path}/lab-orders/${order.id}/cancel`;
    const summary = `${visit.path}/patient-summary`;
    await http.call('post', cancel, author.cookie).expect(200);
    await code(http.call('post', cancel, author.cookie), 409, 'INVALID_TRANSITION');
    await code(
      http.call('post', resultPath(order), author.cookie).send({ valueText: resultValue }),
      409,
      'INVALID_TRANSITION',
    );
    await code(http.call('post', `${summary}/release`, author.cookie), 409, 'INVALID_TRANSITION');
    await code(
      http.call('patch', summary, colleague.cookie).send({ text: summaryText }),
      403,
      'FORBIDDEN',
    );
    await http.call('patch', summary, author.cookie).send({ text: summaryText }).expect(200);
    await code(http.call('post', `${summary}/release`, author.cookie), 409, 'INVALID_TRANSITION');
    await http.call('post', `${visit.path}/close`, author.cookie).expect(200);
    const published = await http.call('post', `${summary}/release`, author.cookie).expect(200);
    expect(published.body).toMatchObject({
      text: summaryText,
      canEdit: false,
      releasedAt: expect.any(String),
    });
    await code(
      http.call('patch', summary, author.cookie).send({ text: 'Synthetic replacement' }),
      409,
      'SUMMARY_RELEASED',
    );
    await code(http.call('post', `${summary}/release`, author.cookie), 409, 'SUMMARY_RELEASED');
    await http
      .call('get', summary, colleague.cookie)
      .expect(200)
      .expect(({ body }) => expect(body).toEqual(published.body));
  });

  it('returns field codes for invalid lab results and corrections without echoing submitted values', async () => {
    const path = resultPath(await newOrder());
    const invalid = await http
      .call('post', path, author.cookie)
      .send({ valueNumeric: resultValue, referenceLow: '1e3', referenceHigh: resultValue })
      .expect(400);
    expect(invalid.body).toMatchObject({
      code: 'INVALID_REQUEST',
      fieldErrors: {
        valueNumeric: 'INVALID_DECIMAL',
        referenceLow: 'INVALID_DECIMAL',
        referenceHigh: 'INVALID_DECIMAL',
      },
    });
    expect(JSON.stringify(invalid.body)).not.toContain(resultValue);

    const valid = await http
      .call('post', path, author.cookie)
      .send({ valueNumeric: '6.8' })
      .expect(201);
    const correction = await http
      .call('post', `${path}/${valid.body.id}/correct`, author.cookie)
      .send({
        valueNumeric: '6.7',
        referenceLow: '9999999999999999.0000000001',
        referenceHigh: '9999999999999999',
        reason: '',
      })
      .expect(400);
    expect(correction.body).toMatchObject({
      code: 'INVALID_REQUEST',
      fieldErrors: {
        referenceHigh: 'INVALID_REFERENCE_RANGE',
        reason: 'INVALID_CORRECTION_REASON',
      },
    });
  });

  it('verifies PDF bytes and digest, deletes spoofed files, and issues safe expiring downloads', async () => {
    const good = await startFile(pdf);
    const confirm = `${org}/files/${good.id}/confirm`;
    await http
      .call('post', confirm, author.cookie)
      .expect(200)
      .expect(({ body }) => expect(body.status).toBe('available'));
    const key = `${organizationA}/${good.id}`;
    expect((await storage.inspect(key))?.sha256).toEqual(createHash('sha256').update(pdf).digest());
    const again = await fetch(direct(good.url), {
      method: 'PUT',
      headers: { 'content-type': 'application/pdf', 'if-none-match': '*' },
      body: pdf,
    });
    expect(again.status).toBe(412);
    const download = (
      await http.call('get', `${org}/files/${good.id}/download`, colleague.cookie).expect(200)
    ).body.url;
    expect(download).not.toContain(privateName);
    const response = await fetch(direct(download));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="lab-report-${good.id}.pdf"`,
    );
    expect(Buffer.from(await response.arrayBuffer())).toEqual(pdf);
    const row = (
      await http.harness.adminPool.query(
        'SELECT id, content_type AS "contentType", storage_key AS "storageKey" FROM files WHERE id = $1',
        [good.id],
      )
    ).rows[0];
    let expired: string;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(Date.now() - 120_000));
      expired = await storage.download(row);
    } finally {
      vi.useRealTimers();
    }
    expect((await fetch(direct(expired))).status).toBe(403);
    for (const spoof of [
      { data: pdf, type: 'image/png', name: 'misleading.png' },
      { data: Buffer.from('<html>bad</html>'), type: 'application/pdf', name: 'misleading.pdf' },
    ]) {
      const rejected = await startFile(spoof.data, spoof.type, spoof.name);
      await http
        .call('post', `${org}/files/${rejected.id}/confirm`, author.cookie)
        .expect(200)
        .expect(({ body }) => expect(body.status).toBe('rejected'));
      expect(await storage.inspect(`${organizationA}/${rejected.id}`)).toBeNull();
    }
    const body = {
      contentType: 'application/pdf',
      originalName: privateName,
      sizeBytes: pdf.length,
      sha256: 'a'.repeat(64),
    };
    await http
      .call('post', `${visit.path}/files`, author.cookie)
      .send({ ...body, sizeBytes: 20 * 1024 * 1024 + 1 })
      .expect(400);
    await http
      .call('post', `${visit.path}/files`, author.cookie)
      .send({ ...body, storageKey: 'user-controlled' })
      .expect(400);
  });

  it('returns safe per-item field codes when creating or editing a prescription', async () => {
    const path = `${visit.path}/prescriptions`;
    const draft = await http
      .call('post', path, author.cookie)
      .send({ items: [{ medicationDisplay: 'Synthetic medication' }] })
      .expect(201);
    const payload = {
      items: [
        { medicationDisplay: 'Synthetic medication', durationDays: 0 },
        {
          medicationDisplay: 'Synthetic second medication',
          quantity: 'synthetic-invalid-quantity',
          refills: 13,
        },
      ],
    };
    for (const request of [
      http.call('post', path, author.cookie),
      http.call('patch', `${path}/${draft.body.id}`, author.cookie),
    ]) {
      const response = await request.send(payload).expect(400);
      expect(response.body.code).toBe('INVALID_REQUEST');
      expect(response.body.fieldErrors).toEqual({
        'items.0.durationDays': 'INVALID_PRESCRIPTION_DURATION',
        'items.1.quantity': 'INVALID_PRESCRIPTION_QUANTITY',
        'items.1.refills': 'INVALID_PRESCRIPTION_REFILLS',
      });
      expect(response.text).not.toContain('synthetic-invalid-quantity');
      expect(response.text).not.toContain('Synthetic second medication');
    }
  });

  it.each(['inspect', 'remove'] as const)(
    'bounds a hung storage %s and logs its step',
    async (step) => {
      const { id } = await startFile(Buffer.from('synthetic-invalid-file'));
      const realTimeout = AbortSignal.timeout.bind(AbortSignal);
      const ms = step === 'inspect' ? 15_000 : 5_000;
      const timeout = vi
        .spyOn(AbortSignal, 'timeout')
        .mockImplementation((duration) => realTimeout(duration === ms ? 50 : duration));
      const stalled = vi
        .spyOn(storage, step)
        .mockImplementation(() => new Promise<never>(() => {}));
      const log = vi.spyOn(logger, 'error');
      try {
        const result = await http
          .call('post', `${org}/files/${id}/confirm`, author.cookie)
          .timeout({ deadline: 2_000 })
          .expect(503);
        expect(result.body.code).toBe('STORAGE_UNAVAILABLE');
        expect(stalled.mock.calls[0]?.[1]?.aborted).toBe(true);
        expect(log).toHaveBeenCalledWith(
          {
            step: `storage.${step}`,
            errorClass: 'Error',
            code: 'TimeoutError',
            systemCode: null,
            httpStatus: null,
            s3ErrorName: 'TimeoutError',
          },
          'File storage request failed',
        );
        const { rows } = await http.harness.adminPool.query(
          'SELECT status FROM files WHERE id = $1',
          [id],
        );
        expect(rows).toEqual([{ status: 'pending_upload' }]);
      } finally {
        log.mockRestore();
        stalled.mockRestore();
        timeout.mockRestore();
      }
    },
  );

  it('refuses a second doctor confirming an uploaded report and retains its pending state', async () => {
    const { id } = await startFile(pdf);
    const path = `${org}/files/${id}/confirm`;

    await code(http.call('post', path, colleague.cookie), 403, 'FORBIDDEN');
    const pending = await http.harness.adminPool.query('SELECT status FROM files WHERE id = $1', [
      id,
    ]);
    expect(pending.rows).toEqual([{ status: 'pending_upload' }]);
    await http.call('post', path, author.cookie).expect(200, { id, status: 'available' });
  });

  it('lists and audits only the current doctor’s open visits in the same organization', async () => {
    const otherPatientId = await pendingPatient(http.harness, organizationA, 'Second');
    await http.harness.adminPool.query(
      "UPDATE patients SET verification_status = 'verified', verified_at = now() WHERE id = $1",
      [otherPatientId],
    );
    const {
      rows: [{ id: otherDoctorId }],
    } = await http.harness.adminPool.query<{ id: string }>(
      `INSERT INTO doctors (organization_id, user_id, display_name)
       VALUES ($1, $2, 'Second synthetic clinician') RETURNING id`,
      [organizationA, colleague.id],
    );
    const {
      rows: [{ id: otherVisitId }],
    } = await http.harness.adminPool.query<{ id: string }>(
      `INSERT INTO encounters (organization_id, branch_id, patient_id, doctor_id, encounter_type, started_at)
       VALUES ($1, $2, $3, $4, 'in_person', now()) RETURNING id`,
      [organizationA, secondaryBranch, otherPatientId, otherDoctorId],
    );

    const path = `${org}/my-open-visits`;
    const otherVisits = await http.call('get', path, colleague.cookie).expect(200);
    expect(otherVisits.body.map(({ id }: { id: string }) => id)).toEqual([otherVisitId]);
    const ownVisits = await http.call('get', path, author.cookie).expect(200);
    expect(ownVisits.body.map(({ id }: { id: string }) => id)).toEqual([visit.id]);
    const audited = await http.harness.adminPool.query(
      `SELECT patient_id, resource_id FROM audit_logs
       WHERE action = 'clinical.read' AND request_id = $1`,
      [ownVisits.headers['x-request-id']],
    );
    expect(audited.rows).toEqual([{ patient_id: patientId, resource_id: visit.id }]);
  });

  it('enumerates each route and checks tenant isolation, RBAC and allowed/denied read auditing', async () => {
    const { LabController } = await import('../../src/modules/emr/lab.controller');
    const { FilesController } = await import('../../src/modules/files/files.controller');
    const routes = collectControllerRoutes(http.app).filter(
      ({ controller }) => controller === LabController || controller === FilesController,
    );
    const actual = routes.map(({ method, path, permission }) => ({
      row: `${method} ${path.replace('/api/v1/orgs/:orgId', '')}`,
      permission,
    }));
    expect(actual).toEqual(
      expect.arrayContaining(m3bRouteRows.map(({ row, permission }) => ({ row, permission }))),
    );
    expect(actual).toHaveLength(m3bRouteRows.length);
    const available = await startFile(pdf);
    await http.call('post', `${org}/files/${available.id}/confirm`, author.cookie).expect(200);
    const { pool } = http.app.get<DatabaseConnection>(DATABASE);
    const connect = vi.spyOn(pool, 'connect');
    try {
      await http.call('get', `${org}/patients/${patientId}`, colleague.cookie).expect(200);
      const baseline = connect.mock.calls.length;
      for (const { method, path, controller } of routes) {
        expect(Reflect.getMetadata(HIDE_FROM_PLATFORM_ADMIN, controller)).toBe(true);
        expect(
          http.openapi.paths[path.replace(/:(\w+)/g, '{$1}')]?.[method.toLowerCase() as 'get'],
        ).toBeDefined();
        const id = path.includes('/appointments/')
          ? appointment.split('/').at(-1)
          : path.includes('/files/:id')
            ? available.id
            : visit.id;
        const concrete = path
          .replace(':orgId', organizationA)
          .replace(':id', id!)
          .replace(/:\w+Id/g, randomUUID());
        await http.call(method.toLowerCase() as 'get', concrete, foreign.cookie).expect(404);
        await http.call(method.toLowerCase() as 'get', concrete, platform.cookie).expect(404);
        if (method !== 'GET') {
          await http.call(method.toLowerCase() as 'post', concrete, owner.cookie).expect(403);
          continue;
        }
        const readKeys = Object.getOwnPropertyNames(controller.prototype).filter((key) =>
          Reflect.getMetadata(CLINICAL_READ_RESOURCE, controller.prototype[key]),
        );
        expect(readKeys.length).toBeGreaterThan(0);
        const allowedActor = path.endsWith('/my-open-visits') ? author : colleague;
        connect.mockClear();
        const allowed = await http.call('get', concrete, allowedActor.cookie).expect(200);
        expect(connect.mock.calls.length).toBe(baseline);
        const denied = await http.call('get', concrete, owner.cookie).expect(403);
        for (const [response, action] of [
          [allowed, 'clinical.read'],
          [denied, 'clinical.read.denied'],
        ] as const) {
          const rows = await http.harness.adminPool.query(
            'SELECT action, metadata FROM audit_logs WHERE request_id = $1',
            [response.headers['x-request-id']],
          );
          expect(rows.rows).toHaveLength(1);
          expect(rows.rows[0]).toMatchObject({ action });
          expect(Object.keys(rows.rows[0].metadata).sort()).toEqual([
            'actorRoles',
            'resource',
            'resourceId',
          ]);
        }
      }
    } finally {
      connect.mockRestore();
    }
  });

  it('keeps clinical content and fixture identifiers out of logs, problem bodies and audit metadata', async () => {
    const output: string[] = [];
    // The logger writes to its own stream, not through process.stdout.
    const stream = Reflect.get(logger, symbols.streamSym) as DestinationStream;
    const write = vi.spyOn(stream, 'write').mockImplementation((line) => {
      output.push(line);
    });
    const db = http.app.get<DatabaseConnection>(DATABASE);
    try {
      const seeded = await seedDirectory(db, 'm2a-a', fixtureDir);
      expect(seeded.failedBundles).toEqual([]);
      await http
        .call('patch', `${visit.path}/patient-summary`, author.cookie)
        .send({ text: summaryText })
        .expect(200);
      const order = await newOrder();
      await http
        .call('post', resultPath(order), author.cookie)
        .send({ valueText: resultValue })
        .expect(201);
      await startFile(pdf);
      const invalid = await http
        .call('get', `${org}/files/${privateName}/download`, author.cookie)
        .expect(404);
      const { rows } = await http.harness.adminPool.query('SELECT metadata FROM audit_logs');
      const sample = JSON.parse(
        readFileSync(
          resolve(fixtureDir, readdirSync(fixtureDir).filter((name) => name.endsWith('.json'))[0]),
          'utf8',
        ),
      );
      const person = sample.entry.find(
        (item: { resource: { resourceType: string } }) => item.resource.resourceType === 'Patient',
      ).resource;
      expect(output.join('')).toContain(`"id":"${invalid.headers['x-request-id']}","method":"GET"`);
      const captured = JSON.stringify([output, invalid.body, rows]);
      for (const secret of [
        privateName,
        resultValue,
        summaryText,
        testName,
        person.name[0].family,
        person.name[0].given[0],
        person.birthDate,
      ]) {
        expect(captured.includes(secret)).toBe(false);
      }
    } finally {
      write.mockRestore();
    }
  });
});

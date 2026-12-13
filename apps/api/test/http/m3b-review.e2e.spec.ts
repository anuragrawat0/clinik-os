// M3b review probes (Opus, 2026-12-13). Synthetic data only; no fixture names are printed.
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATABASE, type DatabaseConnection } from '../../src/core/db/database.module';
import { S3Storage } from '../../src/modules/files/storage';
import { organizationA, organizationB } from '../db/harness';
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
const accessKey = 'm3b-review-key';
const secretKey = 'm3b-review-secret';
const bucket = 'clinik-m3b-review';
const pdf = Buffer.from('%PDF-1.4\nsynthetic review content\n%%EOF\n');
const privateName = 'review-private-report.pdf';
const resultValue = 'review-private-result';
const testName = 'review-private-test';
const org = orgPath();
type Staff = Awaited<ReturnType<M2aHttp['member']>>;
let http: M2aHttp;
let minio: { getHost(): string; getMappedPort(port: number): number; stop(): Promise<void> };
let storage: S3Storage;
let origin: string;
let author: Staff;
let colleague: Staff;
let receptionist: Staff;
let owner: Staff;
let foreign: Staff;
let visit: { path: string; id: string };
let patientId: string;
let doctorId: string;
let appointment: string;

const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const direct = (url: string) => `${origin}${url.slice('/storage'.length)}`;

async function code(call: ReturnType<M2aHttp['call']>, status: number, expected: string) {
  const result = await call.expect(status);
  expect(result.body.code).toBe(expected);
  return result;
}

async function begin(
  content: Buffer,
  contentType = 'application/pdf',
  originalName = privateName,
  declared?: { sizeBytes?: number; sha256?: string },
) {
  const response = await http
    .call('post', `${visit.path}/files`, author.cookie)
    .send({
      originalName,
      contentType,
      sizeBytes: declared?.sizeBytes ?? content.length,
      sha256: declared?.sha256 ?? sha(content),
    })
    .expect(201);
  return response.body as { id: string; url: string };
}

async function put(url: string, content: Buffer, contentType = 'application/pdf') {
  return fetch(direct(url), {
    method: 'PUT',
    headers: { 'content-type': contentType, 'if-none-match': '*' },
    body: Buffer.from(content),
  });
}

async function fileRow(id: string) {
  return (
    await http.harness.adminPool.query(
      'SELECT status, storage_key AS "storageKey", original_name AS "originalName" FROM files WHERE id = $1',
      [id],
    )
  ).rows[0] as { status: string; storageKey: string; originalName: string };
}

async function auditFor(requestId: string) {
  return (
    await http.harness.adminPool.query(
      'SELECT action, resource_type AS "resourceType", metadata FROM audit_logs WHERE request_id = $1',
      [requestId],
    )
  ).rows;
}

async function newOrder() {
  const created = await http
    .call('post', `${visit.path}/lab-orders`, author.cookie)
    .send({ tests: [{ loincCode: '4548-4', testName }] })
    .expect(201);
  const listed = await http.call('get', `${visit.path}/lab-orders`, author.cookie).expect(200);
  const order = listed.body.find((row: { id: string }) => row.id === created.body.id) as {
    id: string;
    tests: { id: string }[];
  };
  return {
    ...order,
    results: `${visit.path}/lab-orders/${order.id}/tests/${order.tests[0].id}/results`,
  };
}

// Counts concurrently checked-out pg clients (promise and callback forms of Pool.connect).
function trackConnections(pool: DatabaseConnection['pool']) {
  let active = 0;
  let max = 0;
  let total = 0;
  const original = pool.connect.bind(pool) as (...args: unknown[]) => unknown;
  const wrap = <C extends { release: (...args: unknown[]) => unknown }>(client: C) => {
    active += 1;
    total += 1;
    max = Math.max(max, active);
    const release = client.release.bind(client);
    let released = false;
    client.release = (...args: unknown[]) => {
      if (!released) {
        released = true;
        active -= 1;
      }
      return release(...args);
    };
    return client;
  };
  const spy = vi.spyOn(pool, 'connect').mockImplementation(((...args: unknown[]) => {
    const [callback] = args;
    if (typeof callback === 'function')
      return original((error: unknown, client: never, done: unknown) =>
        (callback as (...a: unknown[]) => unknown)(error, client ? wrap(client) : client, done),
      );
    return (original() as Promise<never>).then(wrap);
  }) as never);
  return {
    reset() {
      max = active;
      total = 0;
    },
    stats: () => ({ max, total }),
    restore: () => spy.mockRestore(),
  };
}

describe('M3b review probes', () => {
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
    [author, colleague, receptionist, owner, foreign] = await Promise.all([
      http.member([{ role: 'doctor', branchId: primaryBranch }]),
      http.member([{ role: 'doctor', branchId: secondaryBranch }]),
      http.member([{ role: 'receptionist', branchId: primaryBranch }]),
      http.member([{ role: 'org_owner', branchId: null }]),
      http.member([{ role: 'org_owner', branchId: null }], organizationB),
    ]);
    doctorId = (
      await http.harness.adminPool.query<{ id: string }>(
        `INSERT INTO doctors(organization_id,user_id,display_name)
        VALUES ($1,$2,'Synthetic reviewer') RETURNING id`,
        [organizationA, author.id],
      )
    ).rows[0].id;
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

  it('R3b-F1 accepts a PDF-prefixed polyglot (magic bytes only) but serves it only as an attachment', async () => {
    const polyglot = Buffer.from('%PDF-1.4\n<html><script>window.x=1</script></html>\n%%EOF\n');
    const file = await begin(polyglot);
    expect((await put(file.url, polyglot)).status).toBe(200);
    const confirmed = await http
      .call('post', `${org}/files/${file.id}/confirm`, author.cookie)
      .expect(200);
    expect(confirmed.body.status).toBe('available');
    const { url } = (
      await http.call('get', `${org}/files/${file.id}/download`, colleague.cookie).expect(200)
    ).body;
    const response = await fetch(direct(url));
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="lab-report-${file.id}.pdf"`,
    );
  });

  it('R3b-F2 rejects JPEG bytes declared as PNG and deletes the object', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const file = await begin(jpeg, 'image/png', 'scan.png');
    expect((await put(file.url, jpeg, 'image/png')).status).toBe(200);
    await http
      .call('post', `${org}/files/${file.id}/confirm`, author.cookie)
      .expect(200)
      .expect(({ body }) => expect(body.status).toBe('rejected'));
    expect(await storage.inspect(`${organizationA}/${file.id}`)).toBeNull();
    await code(
      http.call('get', `${org}/files/${file.id}/download`, author.cookie),
      409,
      'FILE_NOT_AVAILABLE',
    );
  });

  it('R3b-F3 a body larger than the declared size cannot be stored and confirm reports the missing upload', async () => {
    const file = await begin(pdf);
    const bigger = Buffer.concat([pdf, Buffer.from('x')]);
    expect((await put(file.url, bigger)).status).not.toBe(200);
    await code(
      http.call('post', `${org}/files/${file.id}/confirm`, author.cookie),
      409,
      'FILE_UPLOAD_MISSING',
    );
    expect((await fileRow(file.id)).status).toBe('pending_upload');
  });

  it('R3b-F4 bytes with a different SHA-256 never become available', async () => {
    const other = Buffer.from('%PDF-1.4\nsynthetic review contenX\n%%EOF\n');
    expect(other.length).toBe(pdf.length);
    const file = await begin(other, 'application/pdf', privateName, { sha256: sha(pdf) });
    const stored = await put(file.url, other);
    const confirm = await http.call('post', `${org}/files/${file.id}/confirm`, author.cookie);
    if (stored.status === 200) {
      expect(confirm.status).toBe(200);
      expect(confirm.body.status).toBe('rejected');
    } else {
      expect(confirm.status).toBe(409);
      expect(confirm.body.code).toBe('FILE_UPLOAD_MISSING');
    }
    expect((await fileRow(file.id)).status).not.toBe('available');
  });

  it('R3b-F5 another doctor cannot confirm the file; another organization gets 404; status is unchanged', async () => {
    const file = await begin(pdf);
    expect((await put(file.url, pdf)).status).toBe(200);
    await code(
      http.call('post', `${org}/files/${file.id}/confirm`, colleague.cookie),
      403,
      'FORBIDDEN',
    );
    await http.call('post', `${org}/files/${file.id}/confirm`, foreign.cookie).expect(404);
    // Org B owner on its own org: no file permission, so 403 before any lookup (no existence oracle).
    await http
      .call('post', `${orgPath(organizationB)}/files/${file.id}/confirm`, foreign.cookie)
      .expect(403);
    expect((await fileRow(file.id)).status).toBe('pending_upload');
    await http
      .call('post', `${org}/files/${file.id}/confirm`, author.cookie)
      .expect(200)
      .expect(({ body }) => expect(body.status).toBe('available'));
  });

  it('R3b-F6 the storage key ignores traversal in the name and the URLs carry no name or patient ID', async () => {
    const hostile = `../../${organizationB}/${privateName}`;
    const file = await begin(pdf, 'application/pdf', hostile);
    expect(file.url.split('?')[0]).toBe(`/storage/${bucket}/${organizationA}/${file.id}`);
    for (const fragment of [privateName, encodeURIComponent(privateName), patientId, organizationB])
      expect(file.url).not.toContain(fragment);
    expect(await fileRow(file.id)).toMatchObject({
      storageKey: `${organizationA}/${file.id}`,
      originalName: hostile,
    });
    expect((await put(file.url, pdf)).status).toBe(200);
    await http.call('post', `${org}/files/${file.id}/confirm`, author.cookie).expect(200);
    const download = (
      await http.call('get', `${org}/files/${file.id}/download`, author.cookie).expect(200)
    ).body.url as string;
    expect(new URL(download, 'http://x').searchParams.get('X-Amz-Expires')).toBe('60');
    for (const fragment of [privateName, encodeURIComponent(privateName), patientId])
      expect(download).not.toContain(fragment);
    // Replay inside the TTL is allowed by design (bearer URL, 60 s).
    expect((await fetch(direct(download))).status).toBe(200);
    expect((await fetch(direct(download))).status).toBe(200);
    // Tampering with the signed query is refused.
    const tampered = direct(download).replace(
      'response-content-disposition=',
      'response-content-disposition=inline%3B',
    );
    expect((await fetch(tampered)).status).toBe(403);
    const { rows } = await http.harness.adminPool.query('SELECT metadata FROM audit_logs');
    expect(JSON.stringify(rows)).not.toContain(privateName);
  });

  it('R3b-F7 download URLs are audited for allowed and denied actors; unavailable files issue no URL', async () => {
    const file = await begin(pdf);
    expect((await put(file.url, pdf)).status).toBe(200);
    await http.call('post', `${org}/files/${file.id}/confirm`, author.cookie).expect(200);
    const path = `${org}/files/${file.id}/download`;
    const allowed = await http.call('get', path, colleague.cookie).expect(200);
    expect(await auditFor(allowed.headers['x-request-id'])).toEqual([
      expect.objectContaining({ action: 'clinical.read', resourceType: 'file_download' }),
    ]);
    for (const actor of [receptionist, owner]) {
      const denied = await http.call('get', path, actor.cookie).expect(403);
      expect(await auditFor(denied.headers['x-request-id'])).toEqual([
        expect.objectContaining({ action: 'clinical.read.denied' }),
      ]);
    }
    const pending = await begin(pdf);
    const unavailable = await code(
      http.call('get', `${org}/files/${pending.id}/download`, colleague.cookie),
      409,
      'FILE_NOT_AVAILABLE',
    );
    expect(unavailable.body.url).toBeUndefined();
    // Recorded for the report: number of audit rows for a refused (409) download.
    console.info(
      `R3b-F7 audit rows for 409 download: ${(await auditFor(unavailable.headers['x-request-id'])).length}`,
    );
  });

  it('R3b-F8 upload start, confirm and download each hold at most one database connection at a time', async () => {
    const { pool } = http.app.get<DatabaseConnection>(DATABASE);
    const tracker = trackConnections(pool);
    try {
      tracker.reset();
      const file = await begin(pdf);
      const start = tracker.stats();
      expect((await put(file.url, pdf)).status).toBe(200);
      tracker.reset();
      await http.call('post', `${org}/files/${file.id}/confirm`, author.cookie).expect(200);
      const confirm = tracker.stats();
      tracker.reset();
      await http.call('get', `${org}/files/${file.id}/download`, colleague.cookie).expect(200);
      const download = tracker.stats();
      console.info(`R3b-F8 connections ${JSON.stringify({ start, confirm, download })}`);
      expect(start.max).toBe(1);
      expect(confirm.max).toBe(1);
      expect(download.max).toBe(1);
    } finally {
      tracker.restore();
    }
  });

  it('R3b-L1 lab results reject unavailable files and concurrent duplicate entry/release', async () => {
    const order = await newOrder();
    const pending = await begin(pdf);
    await code(
      http.call('post', order.results, author.cookie).send({ fileId: pending.id }),
      409,
      'FILE_NOT_AVAILABLE',
    );
    await code(
      http.call('post', order.results, author.cookie).send({ fileId: randomUUID() }),
      404,
      'NOT_FOUND',
    );
    const entries = await Promise.all(
      [1, 2].map((n) =>
        http.call('post', order.results, author.cookie).send({ valueText: `${resultValue}-${n}` }),
      ),
    );
    expect(entries.map(({ status }) => status).sort()).toEqual([201, 409]);
    const created = entries.find(({ status }) => status === 201)!.body.id as string;
    const releases = await Promise.all(
      [1, 2].map(() => http.call('post', `${order.results}/${created}/release`, author.cookie)),
    );
    expect(releases.map(({ status }) => status).sort()).toEqual([200, 409]);
    const { rows } = await http.harness.adminPool.query(
      "SELECT count(*)::int AS n FROM audit_logs WHERE action = 'lab_result.release'",
    );
    expect(rows[0].n).toBe(1);
  });

  it('R3b-L2 receptionist status projection has no values, names or files, is audited, and 404s without an encounter', async () => {
    const order = await newOrder();
    const file = await begin(pdf);
    expect((await put(file.url, pdf)).status).toBe(200);
    await http.call('post', `${org}/files/${file.id}/confirm`, author.cookie).expect(200);
    await http
      .call('post', order.results, author.cookie)
      .send({ valueText: resultValue, fileId: file.id })
      .expect(201);
    const status = await http
      .call('get', `${appointment}/lab-status`, receptionist.cookie)
      .expect(200);
    const text = JSON.stringify(status.body);
    for (const fragment of [resultValue, testName, file.id, '4548-4', patientId])
      expect(text).not.toContain(fragment);
    expect(await auditFor(status.headers['x-request-id'])).toEqual([
      expect.objectContaining({ action: 'clinical.read', resourceType: 'lab_status' }),
    ]);
    const bare = randomUUID();
    await http.harness.adminPool.query(
      `INSERT INTO appointments(id,organization_id,branch_id,patient_id,doctor_id,booked_by,
      booking_channel,status,visit_mode,starts_at,ends_at)
      VALUES ($1,$2,$3,$4,$5,$6,'staff','scheduled','in_person','2025-03-01T09:00Z','2025-03-01T09:30Z')`,
      [bare, organizationA, primaryBranch, patientId, doctorId, author.id],
    );
    await http
      .call('get', `${org}/appointments/${bare}/lab-status`, receptionist.cookie)
      .expect(404);
  });

  it('R3b-S1 summary: blank text cannot be released, oversize is refused, and the released text equals the frozen text', async () => {
    const summary = `${visit.path}/patient-summary`;
    await http.call('patch', summary, author.cookie).send({ text: '   ' }).expect(200);
    await http.call('post', `${visit.path}/close`, author.cookie).expect(200);
    await code(http.call('post', `${summary}/release`, author.cookie), 409, 'INVALID_TRANSITION');
    await http
      .call('patch', summary, author.cookie)
      .send({ text: 'x'.repeat(4001) })
      .expect(400);
    await http.call('patch', summary, author.cookie).send({ text: 'Synthetic one' }).expect(200);
    const [patched, released] = await Promise.all([
      http.call('patch', summary, author.cookie).send({ text: 'Synthetic two' }),
      http.call('post', `${summary}/release`, author.cookie),
    ]);
    expect(released.status).toBe(200);
    expect([200, 409]).toContain(patched.status);
    const read = await http.call('get', summary, colleague.cookie).expect(200);
    expect(read.body.text).toBe(released.body.text);
    await code(
      http.call('patch', summary, author.cookie).send({ text: 'Synthetic three' }),
      409,
      'SUMMARY_RELEASED',
    );
    const audited = await auditFor(read.headers['x-request-id']);
    expect(audited).toEqual([
      expect.objectContaining({ action: 'clinical.read', resourceType: 'visit_summary' }),
    ]);
  });
});

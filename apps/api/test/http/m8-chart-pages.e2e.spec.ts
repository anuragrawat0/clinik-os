import { randomUUID } from 'node:crypto';
import { symbols, type DestinationStream } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATABASE, type DatabaseConnection } from '../../src/core/db/database.module';
import { logger } from '../../src/core/logging/logger';
import { organizationA, organizationB } from '../db/harness';
import {
  foreignBranch,
  orgPath,
  pendingPatient,
  primaryBranch,
  startM2aHttp,
  type M2aHttp,
} from '../helpers/m2a-http';

type Staff = Awaited<ReturnType<M2aHttp['member']>>;
type Item = { id: string };
const org = orgPath();
let http: M2aHttp;
let doctor: Staff;
let colleague: Staff;
let owner: Staff;
let foreignDoctor: Staff;
let patientId: string;
let appointmentId: string;
let doctorId: string;
let sessionId: string;

const query = (text: string, values: unknown[] = []) =>
  http.harness.adminPool.query(text, values).then(({ rows }) => rows);

/** `at` is a SQL expression over `n`, the number of the row. */
async function addLabs(
  count: number,
  at = "timestamptz '2030-01-01Z' - n * interval '1 day'",
  created = "timestamptz '2030-02-01Z'",
  patient = patientId,
  orgId = organizationA,
) {
  await query(
    `INSERT INTO observations (organization_id, patient_id, category, code, display, value_numeric, effective_at, created_at)
     SELECT $1, $2, 'laboratory', '4548-4', 'Synthetic result', n, ${at}, ${created}
       FROM generate_series(1, ${count}) n`,
    [orgId, patient],
  );
}

async function addVisits(
  count: number,
  at = "timestamptz '2030-01-01Z' - n * interval '1 day'",
  patient = patientId,
  orgId = organizationA,
) {
  await query(
    `INSERT INTO encounters (organization_id, patient_id, encounter_type, status, source_system, started_at)
     SELECT $1, $2, 'imported', 'closed', 'synthea', ${at} FROM generate_series(1, ${count}) n`,
    [orgId, patient],
  );
}

const expectedLabs = () =>
  query(
    `SELECT id FROM observations WHERE patient_id = $1 AND category = 'laboratory' AND status <> 'entered_in_error'
      ORDER BY effective_at DESC, created_at DESC, id`,
    [patientId],
  ).then((rows) => rows.map(({ id }) => id as string));
const expectedVisits = () =>
  query('SELECT id FROM encounters WHERE patient_id = $1 ORDER BY started_at DESC, id', [
    patientId,
  ]).then((rows) => rows.map(({ id }) => id as string));

const lists = [
  {
    name: 'lab results',
    path: 'lab-results',
    list: 'labs',
    next: 'labsNextCursor',
    add: (count: number, at?: string) => addLabs(count, at),
    expected: expectedLabs,
  },
  {
    name: 'visits',
    path: 'visits',
    list: 'timeline',
    next: 'timelineNextCursor',
    add: (count: number, at?: string) => addVisits(count, at),
    expected: expectedVisits,
  },
] as const;

/** Reads the chart and then every older page, returning the ids of each page. */
async function readAll(base: string, kind: (typeof lists)[number], cookie = doctor.cookie) {
  const chart = await http.call('get', base, cookie).expect(200);
  const pages: string[][] = [chart.body[kind.list].map(({ id }: Item) => id)];
  let cursor: string | null = chart.body[kind.next];
  while (cursor) {
    const page = await http
      .call('get', `${base}/${kind.path}?cursor=${cursor}`, cookie)
      .expect(200);
    expect(Object.keys(page.body).sort()).toEqual(['items', 'nextCursor']);
    pages.push(page.body.items.map(({ id }: Item) => id));
    cursor = page.body.nextCursor;
    expect(pages.length).toBeLessThan(20);
  }
  return pages;
}

/** Runs one request and returns every statement the API sent, with the rows it got back. */
async function recordQueries<T>(run: () => PromiseLike<T>) {
  const { pool } = http.app.get<DatabaseConnection>(DATABASE);
  const statements: { text: string; rows: unknown[][] }[] = [];
  const client = await pool.connect();
  const prototype = Object.getPrototypeOf(client) as {
    query: (this: unknown, ...args: unknown[]) => Promise<{ rows?: unknown[][] }>;
  };
  client.release();
  const original = prototype.query;
  const spy = vi.spyOn(prototype, 'query').mockImplementation(async function (
    this: unknown,
    ...args
  ) {
    const answer = await original.apply(this, args);
    const [input] = args as [string | { text: string }];
    statements.push({
      text: typeof input === 'string' ? input : input.text,
      rows: (answer?.rows ?? []).filter(Array.isArray),
    });
    return answer;
  });
  try {
    return { result: await run(), statements };
  } finally {
    spy.mockRestore();
  }
}

const patientChart = () => `${org}/patients/${patientId}/chart`;
const sessionChart = () => `${org}/video-sessions/${sessionId}/chart`;

describe('chart pages', () => {
  beforeAll(async () => {
    http = await startM2aHttp();
  }, 180_000);
  afterAll(async () => http?.close());
  beforeEach(async () => {
    await http.seed();
    owner = await http.member([{ role: 'org_owner', branchId: null }]);
    doctor = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
    colleague = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
    foreignDoctor = await http.member([{ role: 'doctor', branchId: foreignBranch }], organizationB);
    patientId = await pendingPatient(http.harness);
    [{ id: doctorId }] = await query(
      "INSERT INTO doctors (organization_id, user_id, display_name) VALUES ($1, $2, 'Synthetic Doctor') RETURNING id",
      [organizationA, doctor.id],
    );
    appointmentId = randomUUID();
    await query(
      `INSERT INTO appointments (id, organization_id, branch_id, patient_id, doctor_id, booked_by, booking_channel, status, visit_mode, starts_at, ends_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'staff', 'confirmed', 'video', now(), now() + interval '30 minutes')`,
      [appointmentId, organizationA, primaryBranch, patientId, doctorId, doctor.id],
    );
    [{ id: sessionId }] = await query(
      `INSERT INTO video_sessions (organization_id, appointment_id, provider_room_name, opens_at, closes_at)
       VALUES ($1, $2, 'synthetic-room', now(), now() + interval '1 hour') RETURNING id`,
      [organizationA, appointmentId],
    );
  });

  describe.each(lists)('$name', (kind) => {
    it('splits 0, 19, 20, 21, 40 and 41 records into pages of 20', async () => {
      let total = 0;
      for (const [count, sizes] of [
        [0, [0]],
        [19, [19]],
        [20, [20]],
        [21, [20, 1]],
        [40, [20, 20]],
        [41, [20, 20, 1]],
      ] as const) {
        if (count > total) await kind.add(count - total);
        total = count;
        for (const base of [patientChart(), sessionChart()]) {
          const pages = await readAll(base, kind);
          expect(
            pages.map((page) => page.length),
            `${count} records`,
          ).toEqual(sizes);
          expect(pages.flat()).toEqual(await kind.expected());
        }
      }
    });

    it('neither repeats nor skips a record when times are equal or a microsecond apart', async () => {
      for (const at of [
        "timestamptz '2030-01-01Z'",
        "timestamptz '2030-01-01Z' + n * interval '1 microsecond'",
        "timestamptz '2030-01-01Z' + (n / 7) * interval '1 microsecond'",
      ]) {
        patientId = await pendingPatient(http.harness);
        await kind.add(45, at);
        const ids = (await readAll(patientChart(), kind)).flat();
        expect(new Set(ids).size, at).toBe(45);
        expect(ids, at).toEqual(await kind.expected());
      }
    });

    it('keeps its place when a newer record arrives between pages', async () => {
      await kind.add(41);
      const before = await kind.expected();
      const chart = await http.call('get', patientChart(), doctor.cookie).expect(200);
      await kind.add(3, "timestamptz '2031-01-01Z'");
      const page = await http
        .call(
          'get',
          `${patientChart()}/${kind.path}?cursor=${chart.body[kind.next]}`,
          doctor.cookie,
        )
        .expect(200);
      expect(page.body.items.map(({ id }: Item) => id)).toEqual(before.slice(20, 40));
    });

    it('returns 404 to another clinic and 403 to other roles and unassigned doctors', async () => {
      await kind.add(21);
      const { body } = await http.call('get', patientChart(), doctor.cookie).expect(200);
      const page = `/${kind.path}?cursor=${body[kind.next]}`;
      // Not a member of clinic A.
      await http.call('get', patientChart() + page, foreignDoctor.cookie).expect(404);
      await http.call('get', sessionChart() + page, foreignDoctor.cookie).expect(404);
      // A member of clinic B asking its own clinic for clinic A's records.
      for (const path of [`patients/${patientId}`, `video-sessions/${sessionId}`])
        await http
          .call('get', `${orgPath(organizationB)}/${path}/chart${page}`, foreignDoctor.cookie)
          .expect(404);
      for (const role of ['org_owner', 'org_admin', 'branch_manager', 'receptionist'] as const) {
        if (role === 'org_owner') {
          await http.call('get', patientChart() + page, owner.cookie).expect(403);
          await http.call('get', sessionChart() + page, owner.cookie).expect(403);
          continue;
        }
        const branchId = role === 'org_admin' ? null : primaryBranch;
        const { cookie } = await http.member([{ role, branchId }]);
        await http.call('get', patientChart() + page, cookie).expect(403);
        await http.call('get', sessionChart() + page, cookie).expect(403);
      }
      // A colleague may read the patient's chart but not through a call assigned to someone else.
      await http.call('get', patientChart() + page, colleague.cookie).expect(200);
      await http.call('get', sessionChart() + page, colleague.cookie).expect(403);
    });

    it('treats a cursor as a position only, never as access to its patient', async () => {
      await kind.add(21);
      const { body } = await http.call('get', patientChart(), doctor.cookie).expect(200);
      const other = await pendingPatient(http.harness);
      const page = await http
        .call(
          'get',
          `${org}/patients/${other}/chart/${kind.path}?cursor=${body[kind.next]}`,
          doctor.cookie,
        )
        .expect(200);
      expect(page.body).toEqual({ items: [], nextCursor: null });
    });

    it('writes one audit row for each page read, and none for a refused cursor', async () => {
      await kind.add(41);
      for (const [base, resourceId] of [
        [patientChart(), patientId],
        [sessionChart(), sessionId],
      ] as const) {
        const { body } = await http.call('get', base, doctor.cookie).expect(200);
        const page = `${base}/${kind.path}`;
        const second = await http
          .call('get', `${page}?cursor=${body[kind.next]}`, doctor.cookie)
          .expect(200);
        const third = await http
          .call('get', `${page}?cursor=${second.body.nextCursor}`, doctor.cookie)
          .expect(200);
        for (const response of [second, third]) {
          const rows = await query(
            'SELECT action, outcome, actor_user_id, patient_id, resource_type, resource_id, metadata FROM audit_logs WHERE request_id = $1',
            [response.headers['x-request-id']],
          );
          expect(rows).toEqual([
            {
              action: 'clinical.read',
              outcome: 'success',
              actor_user_id: doctor.id,
              patient_id: patientId,
              resource_type: 'chart',
              resource_id: resourceId,
              metadata: { resource: 'chart', resourceId, actorRoles: ['doctor'] },
            },
          ]);
        }
        const denied = await http
          .call('get', `${page}?cursor=${body[kind.next]}`, owner.cookie)
          .expect(403);
        expect(
          await query('SELECT action FROM audit_logs WHERE request_id = $1', [
            denied.headers['x-request-id'],
          ]),
        ).toEqual([{ action: 'clinical.read.denied' }]);
        for (const cursor of ['nonsense', '', Buffer.from('["x"]').toString('base64url')]) {
          const refused = await http
            .call('get', `${page}?cursor=${cursor}`, doctor.cookie)
            .expect(400);
          expect(refused.body.code).toBe('INVALID_CURSOR');
          expect(
            await query('SELECT 1 FROM audit_logs WHERE request_id = $1', [
              refused.headers['x-request-id'],
            ]),
          ).toEqual([]);
        }
      }
    });
  });

  it('orders results with one time by when they were recorded', async () => {
    await addLabs(
      45,
      "timestamptz '2030-01-01Z'",
      "timestamptz '2030-02-01Z' + n * interval '1 microsecond'",
    );
    expect((await readAll(patientChart(), lists[0])).flat()).toEqual(await expectedLabs());
  });

  it('leaves out results entered in error on every page', async () => {
    await addLabs(45);
    await query(
      "UPDATE observations SET status = 'entered_in_error', error_reason = 'Synthetic' WHERE patient_id = $1 AND value_numeric IN (3, 20, 21, 30)",
      [patientId],
    );
    const ids = (await readAll(patientChart(), lists[0])).flat();
    expect(ids).toHaveLength(41);
    expect(ids).toEqual(await expectedLabs());
  });

  it('never limits allergies, problems or medications', async () => {
    await addLabs(45);
    await addVisits(45);
    const each = 'FROM generate_series(1, 130) n';
    await query(
      `INSERT INTO allergies (organization_id, patient_id, substance_display, source_system) SELECT $1, $2, 'Allergen ' || n, 'synthea' ${each}`,
      [organizationA, patientId],
    );
    await query(
      `INSERT INTO diagnoses (organization_id, patient_id, code_system, code, display, source_system) SELECT $1, $2, 'snomed', n::text, 'Problem ' || n, 'synthea' ${each}`,
      [organizationA, patientId],
    );
    await query(
      `WITH rx AS (
         INSERT INTO prescriptions (organization_id, patient_id, status, signed_at, source_system)
         SELECT $1, $2, 'active', now(), 'synthea' ${each} RETURNING id)
       INSERT INTO prescription_items (organization_id, prescription_id, medication_display)
       SELECT $1, id, 'Medication ' || row_number() OVER () FROM rx`,
      [organizationA, patientId],
    );
    const names = (what: string) =>
      Array.from({ length: 130 }, (_, n) => `${what} ${n + 1}`).sort();
    for (const base of [patientChart(), sessionChart()]) {
      const { body } = await http.call('get', base, doctor.cookie).expect(200);
      expect(body.labs).toHaveLength(20);
      expect(body.timeline).toHaveLength(20);
      expect(
        body.allergies.map((row: { substanceDisplay: string }) => row.substanceDisplay).sort(),
      ).toEqual(names('Allergen'));
      expect(body.problems.map((row: { display: string }) => row.display).sort()).toEqual(
        names('Problem'),
      );
      expect(
        body.medications
          .flatMap((row: { items: { medicationDisplay: string }[] }) => row.items)
          .map((item: { medicationDisplay: string }) => item.medicationDisplay)
          .sort(),
      ).toEqual(names('Medication'));
    }
  });

  it('reads only the latest valid vital for each code from the database', async () => {
    const vital = (code: string, value: number, at: string, status = 'final', created = at) =>
      query(
        `INSERT INTO observations (organization_id, patient_id, category, code, display, value_numeric, effective_at, status, created_at)
         VALUES ($1, $2, 'vital_signs', $3, 'Synthetic vital', $4, $5, $6, $7)`,
        [organizationA, patientId, code, value, at, status, created],
      );
    for (let day = 1; day <= 9; day++) await vital('8480-6', day, `2030-01-0${day}T00:00:00Z`);
    await vital('8480-6', 99, '2030-01-10T00:00:00Z', 'entered_in_error');
    await vital('8867-4', 1, '2030-01-05T00:00:00Z', 'final', '2030-01-05T00:00:00Z');
    await vital('8867-4', 2, '2030-01-05T00:00:00Z', 'final', '2030-01-05T00:00:01Z');
    await vital('8310-5', 7, '2030-01-20T00:00:00Z');
    const { result, statements } = await recordQueries(() =>
      http.call('get', patientChart(), doctor.cookie).expect(200),
    );
    const body = result.body as { vitals: { code: string; valueNumeric: string }[] };
    expect(body.vitals.map(({ code, valueNumeric }) => [code, valueNumeric])).toEqual([
      ['8310-5', '7'],
      ['8480-6', '9'],
      ['8867-4', '2'],
    ]);
    const returned = statements.flatMap(({ rows }) => rows);
    expect(returned.filter((row) => row.includes('Synthetic vital'))).toHaveLength(3);
  });

  it('returns the patient name from audited chart and visit reads only, and never records it', async () => {
    const [firstName, lastName] = ['Sentinel-Aurelia', 'Sentinel-Fernsby'];
    await query(
      "UPDATE patients SET first_name = $2, last_name = $3, verification_status = 'verified', verified_at = now() WHERE id = $1",
      [patientId, firstName, lastName],
    );
    const [{ id: encounterId }] = await query(
      `INSERT INTO encounters (organization_id, patient_id, branch_id, doctor_id, appointment_id, encounter_type, started_at)
       VALUES ($1, $2, $3, $4, $5, 'video', now()) RETURNING id`,
      [organizationA, patientId, primaryBranch, doctorId, appointmentId],
    );
    await addLabs(21);
    await addVisits(21);
    const output: string[] = [];
    // The logger writes to its own stream, not through process.stdout.
    const stream = Reflect.get(logger, symbols.streamSym) as DestinationStream;
    const write = vi.spyOn(stream, 'write').mockImplementation((line) => {
      output.push(line);
    });
    try {
      const named = [
        patientChart(),
        sessionChart(),
        `${org}/encounters/${encounterId}`,
        `${org}/appointments/${appointmentId}/encounter`,
      ];
      for (const path of named) {
        const { body, headers } = await http.call('get', path, doctor.cookie).expect(200);
        expect(body.patientName, path).toBe(`${firstName} ${lastName}`);
        expect(body.mrn, path).toMatch(/^MRN-/);
        expect(Object.keys(body), path).not.toContain('firstName');
        expect(
          await query('SELECT action, patient_id FROM audit_logs WHERE request_id = $1', [
            headers['x-request-id'],
          ]),
          path,
        ).toEqual([{ action: 'clinical.read', patient_id: patientId }]);
        const denied = await http.call('get', path, owner.cookie).expect(403);
        const hidden = await http
          .call('get', path.replace(organizationA, organizationB), foreignDoctor.cookie)
          .expect(404);
        expect(JSON.stringify([denied.body, hidden.body]), path).not.toContain('Sentinel');
      }
      // Older pages and the room are not reads of the patient's identity.
      const { body: chart } = await http.call('get', patientChart(), doctor.cookie).expect(200);
      for (const path of [
        `${patientChart()}/lab-results?cursor=${chart.labsNextCursor}`,
        `${sessionChart()}/visits?cursor=${chart.timelineNextCursor}`,
        `${org}/appointments/${appointmentId}/video-session`,
      ]) {
        const { text } = await http.call('get', path, doctor.cookie).expect(200);
        expect(text, path).not.toContain('Sentinel');
      }
    } finally {
      write.mockRestore();
    }
    expect(output.length).toBeGreaterThanOrEqual(12);
    expect(output.join('')).toContain('"method":"GET"');
    expect(output.join('')).not.toContain('Sentinel');
    expect(JSON.stringify(await query('SELECT * FROM audit_logs'))).not.toContain('Sentinel');
  });

  describe('membership and roles', () => {
    const branches = `${org}/branches`;

    it('applies a removed role on the very next request', async () => {
      await http.call('get', patientChart(), doctor.cookie).expect(200);
      await query('DELETE FROM staff_role_assignments WHERE user_id = $1', [doctor.id]);
      await http.call('get', patientChart(), doctor.cookie).expect(403);
      await query(
        "INSERT INTO staff_role_assignments (organization_id, user_id, role, branch_id) VALUES ($1, $2, 'doctor', $3)",
        [organizationA, doctor.id, primaryBranch],
      );
      await http.call('get', patientChart(), doctor.cookie).expect(200);
    });

    it('applies a suspended or removed member on the very next request', async () => {
      await http.call('get', branches, doctor.cookie).expect(200);
      await query("UPDATE organization_members SET status = 'suspended' WHERE user_id = $1", [
        doctor.id,
      ]);
      const suspended = await http.call('get', branches, doctor.cookie).expect(404);
      expect(suspended.body.code).toBe('NOT_FOUND');
      await query("UPDATE organization_members SET status = 'active' WHERE user_id = $1", [
        doctor.id,
      ]);
      await http.call('get', branches, doctor.cookie).expect(200);
      await query('DELETE FROM organization_members WHERE user_id = $1', [owner.id]);
      const removed = await http.call('get', branches, owner.cookie).expect(404);
      expect(removed.body.code).toBe('NOT_FOUND');
    });

    it('hides a suspended clinic, and answers a member without roles with 403', async () => {
      const { cookie } = await http.member([]);
      await http.call('get', patientChart(), cookie).expect(403);
      await query("UPDATE organizations SET status = 'suspended' WHERE id = $1", [organizationA]);
      await http.call('get', branches, doctor.cookie).expect(404);
      await http.call('get', patientChart(), cookie).expect(404);
    });

    it('uses only the roles held in the requested clinic', async () => {
      await query('INSERT INTO organization_members (organization_id, user_id) VALUES ($1, $2)', [
        organizationB,
        owner.id,
      ]);
      await query(
        "INSERT INTO staff_role_assignments (organization_id, user_id, role, branch_id) VALUES ($1, $2, 'doctor', $3)",
        [organizationB, owner.id, foreignBranch],
      );
      await http.call('get', patientChart(), owner.cookie).expect(403);
    });

    it('reads membership, clinic and roles in one query', async () => {
      const { statements } = await recordQueries(() =>
        http.call('get', branches, doctor.cookie).expect(200),
      );
      expect(statements.length).toBeGreaterThan(5);
      expect(
        statements.filter(({ text }) =>
          /from "(?:organization_members|organizations|staff_role_assignments)"/.test(text),
        ),
      ).toHaveLength(1);
    });
  });
});

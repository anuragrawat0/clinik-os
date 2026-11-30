import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditWriter } from '../../src/core/audit';
import { DATABASE, type DatabaseConnection } from '../../src/core/db/database.module';
import { DomainEventBus } from '../../src/core/events';
import { organizationA, organizationB } from '../db/harness';
import { m2bRouteRows } from '../fixtures/rbac-matrix';
import {
  api,
  foreignBranch,
  orgPath,
  primaryBranch,
  secondaryBranch,
  startM2aHttp,
  type Assignment,
  type M2aHttp,
} from '../helpers/m2a-http';

const now = new Date('2026-10-24T23:30:00Z');
const today = '2026-10-25';
const owner = { role: 'org_owner', branchId: null } as const;
const admin = { role: 'org_admin', branchId: null } as const;
const doctorRole = { role: 'doctor', branchId: primaryBranch } as const;
const secondRole = { role: 'doctor', branchId: secondaryBranch } as const;
const manager = { role: 'branch_manager', branchId: primaryBranch } as const;
const desk = { role: 'receptionist', branchId: primaryBranch } as const;
const org = orgPath();
const week = { from: '2026-10-25T00:00:00Z', to: '2026-10-31T00:00:00Z' };
const block = {
  isoWeekday: 7,
  startMinute: 540,
  endMinute: 600,
  slotMinutes: 30,
  visitMode: 'both',
};
const leave = {
  kind: 'unavailable',
  startsAt: '2026-10-25T09:15:00Z',
  endsAt: '2026-10-25T09:45:00Z',
  reason: 'Synthetic leave reason',
};
const extra = {
  kind: 'extra',
  startsAt: '2026-10-25T11:05:00Z',
  endsAt: '2026-10-25T11:40:00Z',
  branchId: primaryBranch,
};

describe('M2b scheduling HTTP', () => {
  let http: M2aHttp;
  beforeAll(async () => {
    http = await startM2aHttp({ now: () => now });
  }, 180_000);
  beforeEach(async () => {
    await http.seed();
    await http.harness.adminPool.query(
      "UPDATE branches SET timezone = 'Europe/London' WHERE id = $1",
      [primaryBranch],
    );
  });
  afterAll(async () => {
    await http?.close();
  });

  async function clinician(roles: Assignment[] = [doctorRole], orgId = organizationA) {
    const member = await http.member(roles, orgId);
    const {
      rows: [{ id: doctorId }],
    } = await http.harness.adminPool.query<{ id: string }>(
      'INSERT INTO doctors (organization_id, user_id, display_name, default_slot_minutes) VALUES ($1, $2, $3, 15) RETURNING id',
      [orgId, member.id, member.fullName],
    );
    return { ...member, doctorId, path: `${orgPath(orgId)}/doctors/${doctorId}` };
  }

  function put(
    path: string,
    cookie: string,
    effectiveFrom: string,
    rules = [block],
    branchId = primaryBranch,
  ) {
    return http
      .call('put', `${path}/availability-rules`, cookie)
      .send({ branchId, effectiveFrom, rules });
  }
  function getRules(path: string, cookie: string, on = today, branchId = primaryBranch) {
    return http.call('get', `${path}/availability-rules`, cookie).query({ on, branchId });
  }

  it('returns exact doctor branch IDs for organization-wide and branch-scoped readers', async () => {
    const target = await clinician([doctorRole, secondRole]);
    const scopedDoctor = await clinician();
    const readers = [
      { cookie: (await http.member([owner])).cookie, branchIds: [primaryBranch, secondaryBranch] },
      { cookie: (await http.member([admin])).cookie, branchIds: [primaryBranch, secondaryBranch] },
      { cookie: (await http.member([manager])).cookie, branchIds: [primaryBranch] },
      { cookie: scopedDoctor.cookie, branchIds: [primaryBranch] },
      {
        cookie: (await http.member([{ ...desk, branchId: secondaryBranch }])).cookie,
        branchIds: [secondaryBranch],
      },
    ];
    for (const { cookie, branchIds } of readers) {
      const detail = await http.call('get', target.path, cookie).expect(200);
      expect(detail.body.branchIds).toEqual(branchIds);
    }
    const self = await http.call('get', scopedDoctor.path, scopedDoctor.cookie).expect(200);
    expect(self.body.branchIds).toEqual([primaryBranch]);
  });

  it('rejects yesterday and accepts today in the branch time zone when UTC is still yesterday', async () => {
    const target = await clinician();
    const rejected = await put(target.path, target.cookie, '2026-10-24').expect(422);
    expect(rejected.body.code).toBe('EFFECTIVE_DATE_IN_PAST');
    expect((await getRules(target.path, target.cookie).expect(200)).body).toEqual([]);

    await put(target.path, target.cookie, today).expect(204);
    const saved = await getRules(target.path, target.cookie).expect(200);
    expect(saved.body).toMatchObject([{ ...block, effectiveFrom: today }]);
  });

  it('replaces only the branch template, preserves completed history, and rolls back an overlap', async () => {
    const target = await clinician([doctorRole, secondRole]);
    const a = target.cookie;
    await put(target.path, a, today).expect(204);
    await put(
      target.path,
      a,
      '2026-11-15',
      [{ ...block, startMinute: 600, endMinute: 660 }],
      secondaryBranch,
    ).expect(204);
    await put(target.path, a, '2026-11-22', [{ ...block, startMinute: 480 }]).expect(204);
    const rejected = await put(target.path, a, '2026-11-01', [{ ...block, endMinute: 660 }]).expect(
      409,
    );
    expect(rejected.body.code).toBe('AVAILABILITY_OVERLAP');
    expect((await getRules(target.path, a, '2026-11-22').expect(200)).body[0].startMinute).toBe(
      480,
    );
    await put(target.path, a, '2026-11-01', [
      { ...block, startMinute: 450, endMinute: 510 },
    ]).expect(204);
    expect((await getRules(target.path, a, '2026-10-31').expect(200)).body).toMatchObject([
      { startMinute: 540, effectiveTo: '2026-10-31' },
    ]);
    expect((await getRules(target.path, a, '2026-11-22').expect(200)).body).toMatchObject([
      { startMinute: 450, effectiveFrom: '2026-11-01', effectiveTo: null },
    ]);
    expect(
      (await getRules(target.path, a, '2026-11-22', secondaryBranch).expect(200)).body,
    ).toMatchObject([{ startMinute: 600 }]);
    const { rows } = await http.harness.adminPool.query(
      `SELECT metadata FROM audit_logs WHERE action = 'availability.rules_replaced' ORDER BY id`,
    );
    expect(rows).toHaveLength(4);
    expect(rows.at(-1)?.metadata).toEqual({
      branchId: primaryBranch,
      closedCount: 1,
      deletedCount: 1,
      insertedCount: 1,
    });
  });

  it('validates state and grants availability writes only to the doctor or a covered receptionist', async () => {
    const ownerOnly = await http.member([owner]);
    const staff = await http.member([admin]);
    const branchManager = await http.member([manager]);
    const receptionist = await http.member([desk]);
    const otherReceptionist = await http.member([{ ...desk, branchId: secondaryBranch }]);
    const target = await clinician();
    const different = await clinician();
    await put(target.path, target.cookie, today).expect(204);
    for (const reader of [ownerOnly, staff, branchManager]) {
      await put(target.path, reader.cookie, today).expect(403);
      await getRules(target.path, reader.cookie).expect(200);
    }
    await put(target.path, different.cookie, today).expect(403);
    await put(target.path, receptionist.cookie, today).expect(204);
    await put(target.path, receptionist.cookie, today, [], secondaryBranch).expect(403);
    await getRules(target.path, receptionist.cookie).expect(200);
    await getRules(target.path, different.cookie).expect(200);
    await http
      .call('post', `${target.path}/availability-exceptions`, different.cookie)
      .send(leave)
      .expect(403);
    await http
      .call('post', `${target.path}/availability-exceptions`, branchManager.cookie)
      .send(leave)
      .expect(403);
    const denied = await http
      .call('post', `${target.path}/availability-exceptions`, branchManager.cookie)
      .send({ ...leave, branchId: primaryBranch })
      .expect(403);
    expect(denied.body.code).toBe('FORBIDDEN');
    const exception = await http
      .call('post', `${target.path}/availability-exceptions`, receptionist.cookie)
      .send({ ...leave, branchId: primaryBranch })
      .expect(201);
    await http
      .call('post', `${target.path}/availability-exceptions`, receptionist.cookie)
      .send(leave)
      .expect(403);
    const exceptionPath = `${target.path}/availability-exceptions/${exception.body.id}`;
    await http.call('delete', exceptionPath, otherReceptionist.cookie).expect(403);
    await http.call('delete', exceptionPath, receptionist.cookie).expect(204);
    expect(
      (await put(target.path, otherReceptionist.cookie, today, [], secondaryBranch).expect(422))
        .body.code,
    ).toBe('DOCTOR_NOT_AT_BRANCH');
    await http.harness.adminPool.query("UPDATE branches SET status = 'inactive' WHERE id = $1", [
      primaryBranch,
    ]);
    expect((await put(target.path, receptionist.cookie, today).expect(422)).body.code).toBe(
      'BRANCH_INACTIVE',
    );
    await http.harness.adminPool.query("UPDATE branches SET status = 'active' WHERE id = $1", [
      primaryBranch,
    ]);
    await http.harness.adminPool.query('UPDATE doctors SET is_active = false WHERE id = $1', [
      target.doctorId,
    ]);
    expect((await put(target.path, receptionist.cookie, today).expect(422)).body.code).toBe(
      'DOCTOR_INACTIVE',
    );
  });

  it('validates exceptions and slot ranges, applies leave and extra hours, and audits only ids', async () => {
    const staff = await http.member([owner]);
    const target = await clinician();
    const exceptions = `${target.path}/availability-exceptions`;
    const slots = `${org}/branches/${primaryBranch}/slots`;
    for (const invalid of [
      { ...extra, branchId: null },
      { ...leave, endsAt: leave.startsAt },
      { ...leave, endsAt: '2026-11-26T10:00:00Z' },
      { ...leave, reason: 'x'.repeat(501) },
    ])
      await http.call('post', exceptions, target.cookie).send(invalid).expect(400);
    for (const invalid of [
      { ...week, to: week.from },
      { ...week, to: '2026-11-26T00:00:00Z' },
    ])
      await http
        .call('get', slots, staff.cookie)
        .query({ ...invalid, doctorId: target.doctorId })
        .expect(400);
    await put(target.path, target.cookie, today).expect(204);
    const unavailable = (await http.call('post', exceptions, target.cookie).send(leave).expect(201))
      .body;
    const addition = (await http.call('post', exceptions, target.cookie).send(extra).expect(201))
      .body;
    expect((await http.call('get', exceptions, staff.cookie).query(week).expect(200)).body).toEqual(
      [unavailable, addition],
    );
    const preview = () =>
      http
        .call('get', slots, staff.cookie)
        .query({ ...week, doctorId: target.doctorId, mode: 'video' });
    const extraSlots = [
      {
        startsAt: '2026-10-25T11:05:00.000Z',
        endsAt: '2026-10-25T11:20:00.000Z',
        visitModes: ['in_person', 'video'],
      },
      {
        startsAt: '2026-10-25T11:20:00.000Z',
        endsAt: '2026-10-25T11:35:00.000Z',
        visitModes: ['in_person', 'video'],
      },
    ];
    expect((await preview().expect(200)).body).toEqual({ items: extraSlots });
    await http.call('delete', `${exceptions}/${unavailable.id}`, target.cookie).expect(204);
    expect((await preview().expect(200)).body.items).toHaveLength(4);
    const { rows } = await http.harness.adminPool.query(
      `SELECT action, resource_id, metadata FROM audit_logs WHERE action LIKE 'availability.exception_%' ORDER BY id`,
    );
    expect(rows).toEqual([
      {
        action: 'availability.exception_created',
        resource_id: unavailable.id,
        metadata: { doctorId: target.doctorId },
      },
      {
        action: 'availability.exception_created',
        resource_id: addition.id,
        metadata: { doctorId: target.doctorId, branchId: primaryBranch },
      },
      {
        action: 'availability.exception_deleted',
        resource_id: unavailable.id,
        metadata: { doctorId: target.doctorId },
      },
    ]);
  });

  it('sweeps every availability route for foreign tenants and platform administration', async () => {
    const staff = await http.member([owner, desk]);
    const platform = await http.member([admin], organizationA, true);
    const platformOnly = await http.member([], organizationA, true);
    const foreign = await clinician([{ role: 'doctor', branchId: foreignBranch }], organizationB);
    const a = await clinician();
    const bException = (
      await http
        .call('post', `${foreign.path}/availability-exceptions`, foreign.cookie)
        .send(leave)
        .expect(201)
    ).body;
    const aException = (
      await http.call('post', `${a.path}/availability-exceptions`, a.cookie).send(leave).expect(201)
    ).body;
    expect(
      (
        await http.harness.adminPool.query('SELECT 1 FROM organization_members WHERE user_id=$1', [
          platformOnly.id,
        ])
      ).rows,
    ).toEqual([]);
    await http.call('get', a.path, platformOnly.cookie).expect(404);
    await http.call('patch', a.path, platformOnly.cookie).send({ bio: 'Hidden' }).expect(404);
    const m2bMethods = m2bRouteRows.map(
      ({ row }) => row.split(' ')[0].toLowerCase() as 'get' | 'put' | 'post' | 'delete',
    );
    for (const [index, { row }] of m2bRouteRows.entries()) {
      const method = m2bMethods[index];
      const [, route] = row.split(' ');
      const fill = (doctorId: string, branchId: string, exceptionId: string) =>
        route
          .replace(':doctorId', doctorId)
          .replace(':branchId', branchId)
          .replace(':id', exceptionId);
      const hit = (
        orgId: string,
        pathDoctor: string,
        pathBranch: string,
        queryBranch: string,
        cookie: string,
        exceptionId = bException.id,
      ) => {
        const req = http.call(
          method,
          orgPath(orgId) + fill(pathDoctor, pathBranch, exceptionId),
          cookie,
        );
        if (row.endsWith('/slots')) return req.query({ ...week, doctorId: pathDoctor });
        if (row === 'GET /doctors/:doctorId/availability-rules')
          return req.query({ on: today, branchId: queryBranch });
        if (method === 'put')
          return req.send({ branchId: queryBranch, effectiveFrom: today, rules: [block] });
        if (method === 'post') return req.send({ ...extra, branchId: queryBranch });
        return req;
      };
      await hit(organizationB, foreign.doctorId, foreignBranch, foreignBranch, staff.cookie).expect(
        404,
      );
      await hit(organizationA, foreign.doctorId, primaryBranch, primaryBranch, staff.cookie).expect(
        404,
      );
      await hit(
        organizationA,
        a.doctorId,
        primaryBranch,
        primaryBranch,
        platform.cookie,
        aException.id,
      ).expect(404);
      await hit(
        organizationA,
        a.doctorId,
        primaryBranch,
        primaryBranch,
        platformOnly.cookie,
        aException.id,
      ).expect(404);
      if (method === 'delete')
        await hit(organizationA, a.doctorId, primaryBranch, primaryBranch, staff.cookie).expect(
          404,
        );
    }
    await getRules(a.path, staff.cookie, today, foreignBranch).expect(404);
    await put(a.path, staff.cookie, today, [block], foreignBranch).expect(404);
    await http
      .call('post', `${a.path}/availability-exceptions`, staff.cookie)
      .send({ ...extra, branchId: foreignBranch })
      .expect(404);
    await http
      .call('get', `${org}/branches/${foreignBranch}/slots`, staff.cookie)
      .query({ ...week, doctorId: a.doctorId })
      .expect(404);
    await http
      .call('get', `${org}/branches/${secondaryBranch}/slots`, a.cookie)
      .query({ ...week, doctorId: a.doctorId })
      .expect(403);
    await http
      .call('get', `${a.path}/availability-exceptions`, (await http.member([])).cookie)
      .expect(403);
  });

  it('vetoes branch-role and member removal, rolls back profile, audit and session changes, and allows expired schedules', async () => {
    const staff = await http.member([owner]);
    const target = await clinician([doctorRole, secondRole, desk]);
    const roles = `${org}/members/${target.id}/roles`;
    const remove = `${org}/members/${target.id}`;
    await http.harness.adminPool.query(
      `INSERT INTO availability_rules (organization_id, doctor_id, branch_id, iso_weekday,
        start_minute, end_minute, slot_minutes, effective_from, effective_to)
       VALUES ($1, $2, $3, 7, 540, 600, 30, '2026-10-01', '2026-10-24')`,
      [organizationA, target.doctorId, primaryBranch],
    );
    await put(target.path, target.cookie, today).expect(204);
    await put(target.path, target.cookie, '2026-10-26', []).expect(204);
    expect(
      (
        await http
          .call('put', roles, staff.cookie)
          .send({ roles: [secondRole, desk] })
          .expect(409)
      ).body.code,
    ).toBe('DOCTOR_HAS_SCHEDULE');
    await put(target.path, target.cookie, today, []).expect(204);
    const created = (
      await http
        .call('post', `${target.path}/availability-exceptions`, target.cookie)
        .send(leave)
        .expect(201)
    ).body;
    expect((await http.call('delete', remove, staff.cookie).expect(409)).body.code).toBe(
      'DOCTOR_HAS_SCHEDULE',
    );
    const me = await http.call('get', `${api}/auth/me`, target.cookie).expect(200);
    expect(me.body.memberships[0].roles).toEqual([doctorRole, secondRole, desk]);
    const { rows } = await http.harness.adminPool.query(
      `SELECT is_active FROM doctors WHERE id=$1`,
      [target.doctorId],
    );
    expect(rows).toEqual([{ is_active: true }]);
    expect(
      (
        await http.harness.adminPool.query(
          `SELECT id FROM audit_logs WHERE action IN ('member.removed','member.roles_replaced','doctor.profile.deactivated')`,
        )
      ).rows,
    ).toEqual([]);
    await http
      .call('delete', `${target.path}/availability-exceptions/${created.id}`, target.cookie)
      .expect(204);
    await http.call('delete', remove, staff.cookie).expect(204);
    await http.call('get', `${api}/auth/me`, target.cookie).expect(401);
  });

  it('passes the caller transaction to lifecycle audits without acquiring a pool connection in event handlers', async () => {
    const staff = await http.member([owner]);
    const target = await http.member([desk]);
    const bus = http.app.get(DomainEventBus);
    const pool = http.app.get<DatabaseConnection>(DATABASE).pool;
    const audit = http.app.get(AuditWriter);
    const emit = bus.emit.bind(bus);
    const handlerAudits: unknown[] = [];
    const spy = vi.spyOn(bus, 'emit').mockImplementation(async (type, event, context) => {
      const connect = vi.spyOn(pool, 'connect');
      const record = vi.spyOn(audit, 'record');
      try {
        await emit(type, event, context);
        expect(connect).not.toHaveBeenCalled();
        for (const [entry, tx] of record.mock.calls) {
          expect(tx).toBe(context.tx);
          handlerAudits.push(entry.action);
        }
      } finally {
        record.mockRestore();
        connect.mockRestore();
      }
    });
    try {
      await http
        .call('put', `${org}/members/${target.id}/roles`, staff.cookie)
        .send({ roles: [doctorRole, desk] })
        .expect(204);
      await http.call('delete', `${org}/members/${target.id}`, staff.cookie).expect(204);
      expect(handlerAudits).toEqual(['doctor.profile.created', 'doctor.profile.deactivated']);
    } finally {
      spy.mockRestore();
    }
  });

  it('serializes availability writes with branch-role removal', async () => {
    const staff = await http.member([owner]);
    const receptionist = await http.member([desk]);
    const target = await clinician([doctorRole, desk]);
    const [write, removal] = await Promise.all([
      put(target.path, receptionist.cookie, today),
      http.call('put', `${org}/members/${target.id}/roles`, staff.cookie).send({ roles: [desk] }),
    ]);
    expect([
      [204, 409],
      [422, 204],
    ]).toContainEqual([write.status, removal.status]);
    const { rows } = await http.harness.adminPool.query(
      'SELECT id FROM availability_rules WHERE doctor_id = $1',
      [target.doctorId],
    );
    expect(rows).toHaveLength(write.status === 204 ? 1 : 0);
  });

  it('orders reverse-inserted roles for both auth/me and members by role, branch name, then id', async () => {
    const tieBranch = '20000000-0000-0000-0000-000000000004';
    await http.harness.adminPool.query(`UPDATE branches SET name = 'Z branch' WHERE id=$1`, [
      primaryBranch,
    ]);
    await http.harness.adminPool.query(`UPDATE branches SET name = 'A branch' WHERE id=$1`, [
      secondaryBranch,
    ]);
    await http.harness.adminPool.query(
      `INSERT INTO branches (id, organization_id, name, code, timezone) VALUES ($1, $2, 'A branch', 'TIE', 'UTC')`,
      [tieBranch, organizationA],
    );
    const expected = [
      owner,
      admin,
      manager,
      secondRole,
      { ...doctorRole, branchId: tieBranch },
      doctorRole,
      desk,
    ];
    const target = await http.member([...expected].reverse());
    const me = await http.call('get', `${api}/auth/me`, target.cookie).expect(200);
    const members = await http.call('get', `${org}/members`, target.cookie).expect(200);
    expect(me.body.memberships[0].roles).toEqual(expected);
    expect(
      members.body.find(({ userId }: { userId: string }) => userId === target.id).roles,
    ).toEqual(expected);
  });
});

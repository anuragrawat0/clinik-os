import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainEventBus, type DomainEvents } from '../../src/core/events';
import { SessionService, TokenService } from '../../src/modules/identity/core';
import { organizationA } from '../db/harness';
import {
  api,
  orgPath,
  password,
  primaryBranch,
  secondaryBranch,
  startM2aHttp,
  type Assignment,
  type M2aHttp,
} from '../helpers/m2a-http';
import type { FixtureMeta } from '../helpers/request-meta';

const owner: Assignment = { role: 'org_owner', branchId: null };
const doctor: Assignment = { role: 'doctor', branchId: primaryBranch };
const otherDoctor: Assignment = { role: 'doctor', branchId: secondaryBranch };
const desk: Assignment = { role: 'receptionist', branchId: primaryBranch };
const manager: Assignment = { role: 'branch_manager', branchId: primaryBranch };
const org = orgPath();

describe('M2a doctor profile lifecycle and authorization', () => {
  let http: M2aHttp;
  const events: DomainEvents['staff.role_changed'][] = [];
  let failForUser: string | undefined;
  beforeAll(async () => {
    http = await startM2aHttp();
    http.app.get(DomainEventBus).subscribe('staff.role_changed', (event) => {
      events.push(event);
      if (event.userId === failForUser) throw new Error('Synthetic event handler failure');
    });
  }, 180_000);
  beforeEach(async () => {
    await http.seed();
    events.length = 0;
    failForUser = undefined;
  });
  afterAll(async () => {
    await http?.close();
  });

  async function profile(userId: string) {
    const { rows } = await http.harness.adminPool.query(
      'SELECT * FROM doctors WHERE organization_id=$1 AND user_id=$2',
      [organizationA, userId],
    );
    return rows[0];
  }
  async function actions() {
    const { rows } = await http.harness.adminPool.query(
      'SELECT action FROM audit_logs WHERE organization_id=$1 ORDER BY id',
      [organizationA],
    );
    return rows.map(({ action }) => action);
  }
  function roles(userId: string, cookie: string, assignments: Assignment[]) {
    return http.call('put', `${org}/members/${userId}/roles`, cookie).send({ roles: assignments });
  }

  it('grants, revokes the last doctor role, reactivates the same row, and deactivates on removal', async () => {
    const staff = await http.member([owner]);
    const target = await http.member([desk]);
    await roles(target.id, staff.cookie, [desk, doctor, otherDoctor]).expect(204);
    const created = await profile(target.id);
    expect(created).toMatchObject({
      display_name: target.fullName,
      default_slot_minutes: 15,
      is_active: true,
    });
    await roles(target.id, staff.cookie, [desk, otherDoctor]).expect(204);
    expect((await profile(target.id)).is_active).toBe(true);
    await roles(target.id, staff.cookie, [desk]).expect(204);
    expect(await profile(target.id)).toMatchObject({ id: created.id, is_active: false });
    await roles(target.id, staff.cookie, [desk, doctor]).expect(204);
    expect(await profile(target.id)).toMatchObject({ id: created.id, is_active: true });
    await http.call('delete', `${org}/members/${target.id}`, staff.cookie).expect(204);
    expect(await profile(target.id)).toMatchObject({ id: created.id, is_active: false });
    expect(await actions()).toEqual([
      'member.roles_replaced',
      'doctor.profile.created',
      'member.roles_replaced',
      'member.roles_replaced',
      'doctor.profile.deactivated',
      'member.roles_replaced',
      'doctor.profile.reactivated',
      'member.removed',
      'doctor.profile.deactivated',
    ]);
  });

  it('keeps existing doctor profiles on ownership transfer and emits both role sets', async () => {
    const staff = await http.member([owner]);
    const target = await http.member([desk]);
    await roles(target.id, staff.cookie, [desk, doctor]).expect(204);
    const before = await profile(target.id);
    events.length = 0;
    await http
      .call('post', `${org}/ownership-transfer`, staff.cookie)
      .send({ newOwnerUserId: target.id, currentPassword: password })
      .expect(204);
    expect(await profile(target.id)).toEqual(before);
    expect(await profile(staff.id)).toBeUndefined();
    expect(events).toHaveLength(2);
    expect(
      events.map(({ userId, before: previous, after }) => ({
        userId,
        before: previous.map(({ role }) => role).sort(),
        after: after.map(({ role }) => role).sort(),
      })),
    ).toEqual([
      { userId: staff.id, before: ['org_owner'], after: ['org_admin'] },
      {
        userId: target.id,
        before: ['doctor', 'receptionist'],
        after: ['doctor', 'org_owner', 'receptionist'],
      },
    ]);
    expect(await actions()).toEqual([
      'member.roles_replaced',
      'doctor.profile.created',
      'organization.ownership_transferred',
    ]);
  });

  it('creates a profile for accepted doctor invitations and writes the acceptance audit first', async () => {
    const staff = await http.member([owner]);
    const invitation = await http.invitation(staff.id, 'doctor', primaryBranch);
    const accept = await http
      .call('post', invitation.path + '/accept')
      .send({ fullName: 'Invited Doctor', password })
      .expect(204);
    expect(accept.headers['set-cookie']).toBeDefined();
    const [event] = events;
    expect(event).toEqual({
      orgId: organizationA,
      userId: expect.any(String),
      before: [],
      after: [doctor],
    });
    expect(await profile(event.userId)).toMatchObject({
      display_name: 'Invited Doctor',
      is_active: true,
    });
    expect(await actions()).toEqual(['invitation.accepted', 'doctor.profile.created']);
  });

  it('emits an owner role event for a platform-admin invitation without creating a doctor profile', async () => {
    const platformAdmin = await http.member([], organizationA, true);
    const invitation = await http.invitation(platformAdmin.id, 'org_owner', null);
    await http
      .call('post', invitation.path + '/accept')
      .send({ fullName: 'Invited Owner', password })
      .expect(204);
    expect(events).toEqual([
      { orgId: organizationA, userId: expect.any(String), before: [], after: [owner] },
    ]);
    expect(await profile(events[0].userId)).toBeUndefined();
    expect(await actions()).toEqual(['invitation.accepted']);
  });

  it('creates no doctor profile when revocation wins the invitation race', async () => {
    const staff = await http.member([owner]);
    const invitation = await http.invitation(staff.id, 'doctor', primaryBranch);
    const { adminPool } = http.harness;
    const gate = await adminPool.connect();
    const blockedApiConnections = async () => {
      const {
        rows: [row],
      } = await adminPool.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM pg_stat_activity
         WHERE application_name = 'clinik-api' AND wait_event_type = 'Lock'`,
      );
      return row.count;
    };
    try {
      await gate.query('BEGIN');
      await gate.query('SELECT id FROM invitations WHERE id = $1 FOR NO KEY UPDATE', [
        invitation.id,
      ]);
      // DELETE holds the organization lock while it waits for the invitation row.
      const revoke = http
        .call('delete', `${org}/invitations/${invitation.id}`, staff.cookie)
        .then((r) => r);
      await vi.waitFor(async () => expect(await blockedApiConnections()).toBe(1));
      const accept = http
        .call('post', invitation.path + '/accept')
        .send({ fullName: 'Revoked Doctor', password })
        .then((r) => r);
      await vi.waitFor(async () => expect(await blockedApiConnections()).toBe(2));
      await gate.query('COMMIT');
      const [revoked, accepted] = await Promise.all([revoke, accept]);
      expect([revoked.status, accepted.status]).toEqual([204, 404]);
    } finally {
      try {
        await gate.query('ROLLBACK');
      } finally {
        gate.release();
      }
    }
    expect(events).toEqual([]);
    expect((await http.harness.adminPool.query('SELECT id FROM doctors')).rows).toEqual([]);
    expect(await actions()).toEqual(['invitation.revoked']);
  });

  it('rejects out-of-branch, non-own and restricted field edits and permits valid scoped edits', async () => {
    const staff = await http.member([owner]);
    const clinician = await http.member([desk]);
    const other = await http.member([desk]);
    const branchManager = await http.member([manager]);
    await roles(clinician.id, staff.cookie, [desk, doctor]).expect(204);
    await roles(other.id, staff.cookie, [desk, otherDoctor]).expect(204);
    const one = await profile(clinician.id);
    const two = await profile(other.id);
    const patch = (id: string, cookie: string, changes: object) =>
      http.call('patch', `${org}/doctors/${id}`, cookie).send(changes);
    await patch(two.id, branchManager.cookie, { bio: 'Cross branch' }).expect(403);
    await patch(two.id, clinician.cookie, { bio: 'Not the owner' }).expect(403);
    await patch(one.id, clinician.cookie, { registrationNumber: 'REG-123' }).expect(403);
    await patch(one.id, clinician.cookie, {
      bio: 'Updated bio',
      specialty: 'Test Specialty',
      defaultSlotMinutes: 20,
    }).expect(200);
    await patch(one.id, branchManager.cookie, { registrationNumber: 'REG-456' }).expect(403);
    await patch(one.id, staff.cookie, { registrationNumber: 'REG-456' }).expect(200);
    await patch(one.id, staff.cookie, { bio: 'Owner bio' }).expect(403);
    await patch(one.id, staff.cookie, {
      registrationNumber: 'REG-999',
      bio: 'Mixed edit',
    }).expect(403);
    expect(await profile(clinician.id)).toMatchObject({
      bio: 'Updated bio',
      default_slot_minutes: 20,
      registration_number: 'REG-456',
    });
    const list = await http
      .call('get', `${org}/doctors`, branchManager.cookie)
      .query({ branchId: primaryBranch, active: true })
      .expect(200);
    expect(list.body.items.map(({ id }: { id: string }) => id)).toEqual([one.id]);
    await http.call('get', `${org}/doctors/${two.id}`, branchManager.cookie).expect(403);
    await http.call('post', `${org}/doctors`, staff.cookie).send({}).expect(404);
  });

  it('hides doctors and patients from a platform admin with membership and no staff role', async () => {
    const admin = await http.member([], organizationA, true);
    await http.harness.adminPool.query(
      'INSERT INTO organization_members (organization_id, user_id) VALUES ($1, $2)',
      [organizationA, admin.id],
    );
    const doctors = await http.call('get', `${org}/doctors`, admin.cookie).expect(404);
    const patients = await http
      .call('post', `${org}/patients/search`, admin.cookie)
      .send({})
      .expect(404);
    expect(doctors.body.code).toBe('NOT_FOUND');
    expect(patients.body.code).toBe('NOT_FOUND');
  });

  it('rolls back the HTTP mutation, doctor row and audits if a handler throws', async () => {
    const staff = await http.member([owner]);
    const target = await http.member([desk]);
    failForUser = target.id;
    await roles(target.id, staff.cookie, [desk, doctor]).expect(500);
    expect(await profile(target.id)).toBeUndefined();
    expect(await actions()).toEqual([]);
    const { rows } = await http.harness.adminPool.query(
      'SELECT role FROM staff_role_assignments WHERE user_id=$1',
      [target.id],
    );
    expect(rows).toEqual([{ role: 'receptionist' }]);
  });

  it('keeps one active profile when the doctor role moves to another branch', async () => {
    const staff = await http.member([owner]);
    const target = await http.member([desk]);
    await roles(target.id, staff.cookie, [desk, doctor]).expect(204);
    const created = await profile(target.id);
    expect(created.is_active).toBe(true);
    events.length = 0;
    await roles(target.id, staff.cookie, [desk, otherDoctor]).expect(204);
    const moved = await profile(target.id);
    expect(moved).toMatchObject({ id: created.id, is_active: true });
    expect(events).toHaveLength(1);
    expect(events[0].before.map(({ role }) => role).sort()).toEqual(['doctor', 'receptionist']);
    expect(events[0].after.map(({ role }) => role).sort()).toEqual(['doctor', 'receptionist']);
    const { rows } = await http.harness.adminPool.query(
      'SELECT id FROM doctors WHERE organization_id=$1 AND user_id=$2',
      [organizationA, target.id],
    );
    expect(rows).toEqual([{ id: created.id }]);
    expect((await actions()).filter((action) => action.startsWith('doctor.profile.'))).toEqual([
      'doctor.profile.created',
    ]);
  });

  it('denies profile and registration edits by admins and managers in a covered branch', async () => {
    const staff = await http.member([owner]);
    const admin = await http.member([{ role: 'org_admin', branchId: null }]);
    const managerA = await http.member([manager]);
    const managerB = await http.member([{ role: 'branch_manager', branchId: secondaryBranch }]);
    const target = await http.member([desk]);
    await roles(target.id, staff.cookie, [desk, doctor, otherDoctor]).expect(204);
    const one = await profile(target.id);
    await http
      .call('patch', `${org}/doctors/${one.id}`, managerA.cookie)
      .send({ bio: 'Branch A bio' })
      .expect(403);
    await http
      .call('patch', `${org}/doctors/${one.id}`, managerB.cookie)
      .send({ specialty: 'Branch B specialty' })
      .expect(403);
    await http
      .call('patch', `${org}/doctors/${one.id}`, admin.cookie)
      .send({ bio: 'Admin bio' })
      .expect(403);
    await http
      .call('patch', `${org}/doctors/${one.id}`, admin.cookie)
      .send({ registrationNumber: 'REG-789' })
      .expect(403);
    expect(await profile(target.id)).toMatchObject({
      bio: null,
      specialty: null,
      registration_number: null,
    });
  });

  it('reactivates the same doctor row when a removed member is re-invited', async () => {
    const staff = await http.member([owner]);
    const target = await http.member([desk]);
    await roles(target.id, staff.cookie, [desk, doctor]).expect(204);
    const created = await profile(target.id);
    expect(created.is_active).toBe(true);
    await http.call('delete', `${org}/members/${target.id}`, staff.cookie).expect(204);
    expect((await profile(target.id)).is_active).toBe(false);

    const token = http.app.get(TokenService).generate();
    await http.harness.adminPool.query(
      `INSERT INTO invitations (organization_id, email, role, branch_id, token_hash, invited_by, expires_at)
       VALUES ($1, $2, 'doctor', $3, $4, $5, now() + interval '1 day')`,
      [organizationA, target.email, primaryBranch, token.hash, staff.id],
    );
    const session = await http.app.get(SessionService).create(target.id, {
      ip: null,
      userAgent: null,
      requestId: 'm2a-reinvite',
    } as FixtureMeta);
    await http
      .call(
        'post',
        `${api}/auth/invitations/${organizationA}.${token.raw}/accept`,
        `__Host-session=${session.rawToken}`,
      )
      .send({})
      .expect(204);
    expect(await profile(target.id)).toMatchObject({ id: created.id, is_active: true });
    const { rows } = await http.harness.adminPool.query(
      'SELECT id FROM doctors WHERE organization_id=$1 AND user_id=$2',
      [organizationA, target.id],
    );
    expect(rows).toEqual([{ id: created.id }]);
  });
});

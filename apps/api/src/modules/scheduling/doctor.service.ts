import { and, desc, eq, exists, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { coversBranch, forbidden, notFound, ownsResource } from '../../core/access/access';
import { AuditWriter } from '../../core/audit';
import { branches, organizations, staffRoleAssignments, users } from '../../core/db/schema/m1a';
import { doctors } from '../../core/db/schema/m2a';
import { DomainEventBus, type DomainEvents, type EventContext } from '../../core/events';
import { cursorPage, cursorTimestamp, readCursor } from '../../core/pagination/cursor';
import type { TenantOperation } from '../../core/tenancy-context/request-transaction';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { hasScope, isStaffRole, rolePermissions } from '@clinik/shared';
import type { DoctorListInput, DoctorPatchInput } from './doctor.dto';

const doctorScope = 'doctor.profile.manage';
const registrationScope = 'doctor.registration.manage';
const readScope = 'schedule.read';
type RoleChanged = DomainEvents['staff.role_changed'];
type RequestAudit = Omit<EventContext, 'tx' | 'actorUserId'>;

@Injectable()
export class DoctorService implements OnModuleInit {
  constructor(
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(DomainEventBus) private readonly events: DomainEventBus,
  ) {}

  onModuleInit(): void {
    this.events.subscribe('staff.role_changed', (event, context) =>
      this.onRoleChanged(event, context),
    );
  }

  private async onRoleChanged(
    { orgId, userId, before, after }: RoleChanged,
    context: EventContext,
  ) {
    const hadDoctor = before.some(({ role }) => role === 'doctor');
    const hasDoctor = after.some(({ role }) => role === 'doctor');
    if (hadDoctor === hasDoctor) return;

    const { tx, ...meta } = context;
    const [updated] = await tx
      .update(doctors)
      .set({ isActive: hasDoctor })
      .where(
        and(
          eq(doctors.organizationId, orgId),
          eq(doctors.userId, userId),
          eq(doctors.isActive, !hasDoctor),
        ),
      )
      .returning({ id: doctors.id });
    let profile = updated;
    let action = hasDoctor ? 'doctor.profile.reactivated' : 'doctor.profile.deactivated';
    if (hasDoctor && !profile) {
      const created = await tx.execute<{ id: string }>(sql`
        INSERT INTO ${doctors} (organization_id, user_id, display_name)
        SELECT ${orgId}::uuid, ${users.id}, ${users.fullName}
          FROM ${users}
         WHERE ${users.id} = ${userId}
        ON CONFLICT (organization_id, user_id) DO NOTHING
        RETURNING id
      `);
      profile = created.rows[0];
      action = 'doctor.profile.created';
    }
    if (!profile) return;
    await this.audit.record(
      {
        ...meta,
        action,
        organizationId: orgId,
        resourceId: profile.id,
        resourceType: 'doctor',
        outcome: 'success',
      },
      tx,
    );
  }

  private assignedIn({ tx, orgId }: TenantOperation, branchIds: string[]) {
    return exists(
      tx
        .select({ id: staffRoleAssignments.id })
        .from(staffRoleAssignments)
        .where(
          and(
            eq(staffRoleAssignments.organizationId, orgId),
            eq(staffRoleAssignments.userId, doctors.userId),
            eq(staffRoleAssignments.role, 'doctor'),
            inArray(staffRoleAssignments.branchId, branchIds),
          ),
        ),
    );
  }

  private async assertBranch({ tx, orgId }: TenantOperation, branchId: string) {
    const [branch] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.organizationId, orgId), eq(branches.id, branchId)));
    if (!branch) notFound();
  }

  async list(actor: TenantOperation, { branchId, active, cursor, limit }: DoctorListInput) {
    const { tx, orgId } = actor;
    const since = readCursor(cursor, z.guid());
    if (branchId) {
      await this.assertBranch(actor, branchId);
      if (!coversBranch(actor, readScope, branchId)) forbidden();
    }
    const branchIds = branchId
      ? [branchId]
      : actor.roles.flatMap(({ branchId: id }) =>
          id && coversBranch(actor, readScope, id) ? [id] : [],
        );
    const rows = await tx
      .select({ profile: doctors, id: doctors.id, cursorAt: cursorTimestamp(doctors.createdAt) })
      .from(doctors)
      .where(
        and(
          eq(doctors.organizationId, orgId),
          active === undefined ? undefined : eq(doctors.isActive, active),
          branchId || !coversBranch(actor, readScope, null)
            ? this.assignedIn(actor, branchIds)
            : undefined,
          since
            ? sql`(${doctors.createdAt}, ${doctors.id}) < (${since.at}::timestamptz, ${since.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(doctors.createdAt), desc(doctors.id))
      .limit(limit + 1);
    const page = cursorPage(rows, limit);
    return { nextCursor: page.nextCursor, items: page.items.map(({ profile }) => profile) };
  }

  async get(actor: TenantOperation, doctorId: string) {
    const profile = await this.find(actor, doctorId);
    const assigned = await this.assignedBranches(actor, profile.userId);
    const branchIds = assigned.flatMap(({ branchId }) =>
      branchId && coversBranch(actor, readScope, branchId) ? [branchId] : [],
    );
    if (!branchIds.length && !coversBranch(actor, readScope, null)) forbidden();
    return { ...profile, branchIds };
  }

  private async find({ tx, orgId }: TenantOperation, doctorId: string) {
    const [profile] = await tx
      .select()
      .from(doctors)
      .where(and(eq(doctors.organizationId, orgId), eq(doctors.id, doctorId)));
    return profile ?? notFound();
  }

  private assignedBranches(actor: TenantOperation, targetUserId: string) {
    const { orgId, tx } = actor;
    return tx
      .select({ branchId: staffRoleAssignments.branchId })
      .from(staffRoleAssignments)
      .where(
        and(
          eq(staffRoleAssignments.organizationId, orgId),
          eq(staffRoleAssignments.userId, targetUserId),
          eq(staffRoleAssignments.role, 'doctor'),
        ),
      )
      .orderBy(staffRoleAssignments.branchId);
  }

  async patch(
    actor: TenantOperation,
    doctorId: string,
    changes: DoctorPatchInput,
    meta: RequestAudit,
  ) {
    const { tx, orgId, userId } = actor;
    // Use the tenancy mutation lock order and recheck roles after acquiring the lock.
    const [organization] = await tx
      .select({ status: organizations.status })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .for('no key update');
    if (organization?.status !== 'active') notFound();
    const assignments = await tx
      .select({ role: staffRoleAssignments.role, branchId: staffRoleAssignments.branchId })
      .from(staffRoleAssignments)
      .where(
        and(
          eq(staffRoleAssignments.organizationId, orgId),
          eq(staffRoleAssignments.userId, userId),
        ),
      );
    const current = {
      ...actor,
      roles: assignments.flatMap(({ role, branchId }) =>
        isStaffRole(role) ? [{ role, branchId }] : [],
      ),
    };
    const profile = await this.find(current, doctorId);
    const { registrationNumber, ...profileChanges } = changes;
    if (registrationNumber !== undefined && !coversBranch(current, registrationScope, null))
      forbidden();
    if (Object.keys(profileChanges).length) {
      const hasOwn = current.roles.some(({ role }) =>
        hasScope(rolePermissions[role][doctorScope], 'Own'),
      );
      const ownDoctorId = profile.isActive && profile.userId === userId ? profile.id : null;
      if (!hasOwn || !ownsResource({ userId, doctorId: ownDoctorId }, { doctorId })) forbidden();
    }
    const [updated] = await tx
      .update(doctors)
      .set(changes)
      .where(and(eq(doctors.organizationId, orgId), eq(doctors.id, doctorId)))
      .returning();
    if (!updated) notFound();
    await this.audit.record(
      {
        ...meta,
        action: 'doctor.profile.updated',
        actorUserId: userId,
        organizationId: orgId,
        resourceId: doctorId,
        resourceType: 'doctor',
        outcome: 'success',
        changedFields: Object.keys(changes),
      },
      tx,
    );
    return updated;
  }
}

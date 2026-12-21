import { isStaffRole } from '@clinik/shared';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { orderStaffRoles } from '../../core/access/staff-role-order';
import { DATABASE, DatabaseConnection } from '../../core/db/database.module';
import {
  branches,
  organizationMembers,
  organizations,
  staffRoleAssignments,
  users,
} from '../../core/db/schema/m1a';
import { patientAccounts } from '../../core/db/schema/m4';
import { withTenantTransaction } from '../../core/db/transaction-context';
import type { MeResponseDto } from './auth.dto';

@Injectable()
export class AuthProfileService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseConnection) {}

  // The token service commits verification first. Only a linked, pending user can
  // transition here. A disabled account can never be reactivated by a token.
  async activateVerifiedRegistration(userId: string) {
    await withTenantTransaction(this.database.db, { orgId: '', userId }, async (tx) => {
      await tx
        .update(users)
        .set({ status: 'active' })
        .where(
          and(
            eq(users.id, userId),
            eq(users.status, 'pending'),
            sql`${users.emailVerifiedAt} is not null and ${users.passwordHash} is not null`,
            sql`exists (select 1 from ${patientAccounts} where ${patientAccounts.userId} = ${userId})`,
          ),
        );
    });
  }

  async getActiveEmail(userId: string): Promise<string | undefined> {
    const [user] = await this.database.db
      .select({ email: users.email })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.status, 'active')));
    return user?.email;
  }

  async get(userId: string): Promise<MeResponseDto> {
    return withTenantTransaction(this.database.db, { orgId: '', userId }, async (tx) => {
      const [user] = await tx
        .select({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          isPlatformAdmin: users.isPlatformAdmin,
          emailVerifiedAt: users.emailVerifiedAt,
        })
        .from(users)
        .where(and(eq(users.id, userId), eq(users.status, 'active')));
      if (!user) throw new HttpException({ code: 'UNAUTHENTICATED' }, 401);

      const patientProfiles = await tx
        .select({ organizationId: patientAccounts.organizationId })
        .from(patientAccounts)
        .innerJoin(organizations, eq(organizations.id, patientAccounts.organizationId))
        .where(and(eq(patientAccounts.userId, userId), eq(organizations.status, 'active')))
        .orderBy(patientAccounts.organizationId);

      const rows = await tx
        .select({
          organizationId: organizationMembers.organizationId,
          organizationName: organizations.name,
          organizationSlug: organizations.slug,
          status: organizationMembers.status,
          organizationStatus: organizations.status,
          role: staffRoleAssignments.role,
          branchId: staffRoleAssignments.branchId,
        })
        .from(organizationMembers)
        .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
        .leftJoin(
          staffRoleAssignments,
          and(
            eq(staffRoleAssignments.organizationId, organizationMembers.organizationId),
            eq(staffRoleAssignments.userId, organizationMembers.userId),
          ),
        )
        .where(
          and(
            eq(organizationMembers.userId, userId),
            eq(organizationMembers.status, 'active'),
            eq(organizations.status, 'active'),
          ),
        )
        .orderBy(organizations.name, organizations.id);

      const memberships = new Map<string, MeResponseDto['memberships'][number]>();
      for (const { role, branchId, ...membershipFields } of rows) {
        const membership = memberships.get(membershipFields.organizationId) ?? {
          ...membershipFields,
          roles: [],
        };
        if (role !== null && isStaffRole(role)) membership.roles.push({ role, branchId });
        memberships.set(membership.organizationId, membership);
      }
      for (const membership of memberships.values()) {
        const branchIds = membership.roles.flatMap(({ branchId }) => (branchId ? [branchId] : []));
        if (!branchIds.length) {
          membership.roles = orderStaffRoles(membership.roles, new Map());
          continue;
        }
        // Membership was established by the user-scoped lookup above. Read its branch names
        // under ordinary tenant RLS, using the same connection and returning only assigned roles.
        const { organizationId } = membership;
        await tx.execute(sql`select set_config('app.current_org_id', ${organizationId}, true)`);
        const scopedBranches = await tx
          .select({ id: branches.id, name: branches.name })
          .from(branches)
          .where(and(eq(branches.organizationId, organizationId), inArray(branches.id, branchIds)));
        membership.roles = orderStaffRoles(
          membership.roles,
          new Map(scopedBranches.map(({ id, name }) => [id, name])),
        );
      }
      return { user, memberships: [...memberships.values()], patientProfiles };
    });
  }
}

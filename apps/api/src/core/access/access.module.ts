import { isPortalPermission, isStaffRole, rolePermissions, type Permission } from '@clinik/shared';
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Module,
} from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { and, eq, sql } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import { database } from '../../app.wiring';
import { AuditModule } from '../audit/audit.module';
import { DATABASE, DatabaseConnection } from '../db/database.module';
import { organizationMembers, organizations, staffRoleAssignments } from '../db/schema/m1a';
import { patientAccounts } from '../db/schema/m4';
import { withTenantTransaction } from '../db/transaction-context';
import {
  TenantTransactionInterceptor,
  TenantWork,
  type TenantRequest,
} from '../tenancy-context/request-transaction';
import {
  forbidden,
  HIDE_FROM_PLATFORM_ADMIN,
  notFound,
  PLATFORM_ADMIN,
  REQUIRED_PERMISSION,
} from './access';
import {
  CLINICAL_READ_RESOURCE,
  ClinicalReadAccess,
  type ClinicalReadRequest,
  type ClinicalReadResource,
} from './clinical-read-access';

const orgIdInput = z.guid().transform((id) => id.toLowerCase());

@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<boolean>(PLATFORM_ADMIN, [
      context.getHandler(),
      context.getClass(),
    ]);
    const req = context.switchToHttp().getRequest<TenantRequest>();
    if (required && !req.auth?.isPlatformAdmin) notFound();
    if (
      req.auth?.isPlatformAdmin &&
      this.reflector.getAllAndOverride<boolean>(HIDE_FROM_PLATFORM_ADMIN, [
        context.getHandler(),
        context.getClass(),
      ])
    )
      notFound();
    return true;
  }
}

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(@Inject(DATABASE) private readonly connection: DatabaseConnection) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<TenantRequest>();
    if (!Object.hasOwn(req.params ?? {}, 'orgId')) return true;
    const parsed = orgIdInput.safeParse(req.params.orgId);
    const userId = req.auth?.userId;
    if (!parsed.success || !userId) notFound();
    const orgId = parsed.data;
    const work = new TenantWork(http.getResponse<Response>(), (publish) =>
      withTenantTransaction(this.connection.db, { orgId: '', userId }, async (tx) => {
        // Read on every request and never cached, so a removed member or role loses access at once.
        // No row means no active membership or no active organization. A member without roles gets
        // one row with a null role.
        const rows = await tx
          .select({ role: staffRoleAssignments.role, branchId: staffRoleAssignments.branchId })
          .from(organizationMembers)
          .innerJoin(
            organizations,
            and(
              eq(organizations.id, organizationMembers.organizationId),
              eq(organizations.status, 'active'),
            ),
          )
          .leftJoin(
            staffRoleAssignments,
            and(
              eq(staffRoleAssignments.organizationId, organizationMembers.organizationId),
              eq(staffRoleAssignments.userId, organizationMembers.userId),
            ),
          )
          .where(
            and(
              eq(organizationMembers.organizationId, orgId),
              eq(organizationMembers.userId, userId),
              eq(organizationMembers.status, 'active'),
            ),
          );
        if (!rows.length) notFound();
        const roles = rows.flatMap(({ role, branchId }) =>
          role !== null && isStaffRole(role) ? [{ role, branchId }] : [],
        );
        await tx.execute(sql`select set_config('app.current_org_id', ${orgId}, true)`);
        return publish({ orgId, roles, userId, tx });
      }),
    );
    const operation = await work.operation;
    req.tenant = { orgId, roles: operation.roles };
    req.tenantOperation = operation;
    req.tenantWork = work;
    return true;
  }
}

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ClinicalReadAccess) private readonly clinicalReads: ClinicalReadAccess,
    @Inject(DATABASE) private readonly connection: DatabaseConnection,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const permission = this.reflector.getAllAndOverride<Permission | Permission[]>(
      REQUIRED_PERMISSION,
      [context.getHandler(), context.getClass()],
    );
    if (!permission) return true;
    const req = context.switchToHttp().getRequest<ClinicalReadRequest>();
    if (typeof permission === 'string' && isPortalPermission(permission) && !req.tenant) {
      const userId = req.auth?.userId;
      if (!userId || !rolePermissions.patient[permission]) notFound();
      const [link] = await withTenantTransaction(this.connection.db, { orgId: '', userId }, (tx) =>
        tx
          .select({ id: patientAccounts.id })
          .from(patientAccounts)
          .where(eq(patientAccounts.userId, userId))
          .limit(1),
      );
      if (!link) notFound();
      return true;
    }
    const permissions = typeof permission === 'string' ? [permission] : permission;
    const declaredGrant =
      req.tenant?.roles.some(({ role }) => permissions.some((p) => rolePermissions[role][p])) ??
      false;
    const clinicalResource = this.reflector.get<ClinicalReadResource>(
      CLINICAL_READ_RESOURCE,
      context.getHandler(),
    );
    if (permission === 'clinical.read' || clinicalResource) {
      return this.clinicalReads.authorize(req, clinicalResource, declaredGrant);
    }
    if (declaredGrant) return true;
    if (req.tenantWork) await req.tenantWork.finish(async () => forbidden());
    return forbidden();
  }
}

@Module({
  imports: [database, AuditModule.register(database)],
  providers: [
    { provide: APP_GUARD, useClass: PlatformAdminGuard },
    { provide: APP_GUARD, useClass: TenantGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_INTERCEPTOR, useClass: TenantTransactionInterceptor },
    ClinicalReadAccess,
  ],
  exports: [ClinicalReadAccess],
})
export class AccessModule {}

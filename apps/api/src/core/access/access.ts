import { hasScope, rolePermissions, type Permission } from '@clinik/shared';
import { HttpException, SetMetadata } from '@nestjs/common';
import { z } from 'zod';
import type { RequestTenant } from '../tenancy-context/request-transaction';

export const REQUIRED_PERMISSION = Symbol('REQUIRED_PERMISSION');
export const PLATFORM_ADMIN = Symbol('PLATFORM_ADMIN');
export const HIDE_FROM_PLATFORM_ADMIN = Symbol('HIDE_FROM_PLATFORM_ADMIN');
export const Require = (permission: Permission, ...alternatives: Permission[]) =>
  SetMetadata(
    REQUIRED_PERMISSION,
    alternatives.length ? [permission, ...alternatives] : permission,
  );
export const PlatformAdmin = () => SetMetadata(PLATFORM_ADMIN, true);
export const HideFromPlatformAdmin = () => SetMetadata(HIDE_FROM_PLATFORM_ADMIN, true);

export function forbidden(): never {
  throw new HttpException({ code: 'FORBIDDEN' }, 403);
}

export function notFound(): never {
  throw new HttpException({ code: 'NOT_FOUND' }, 404);
}

const uuid = z.guid().toLowerCase();

export function tenantResourceId(value: string): string {
  const result = uuid.safeParse(value);
  return result.success ? result.data : notFound();
}

export function canReadClinicalRecord(
  actor: RequestTenant,
  patient: { organizationId: string; id: string | null },
  statusBranchId?: string | null,
): boolean {
  return (
    actor.orgId === patient.organizationId &&
    (actor.roles.some(
      ({ role }) => role === 'doctor' && hasScope(rolePermissions[role]['clinical.read'], 'O'),
    ) ||
      (statusBranchId != null && coversBranch(actor, 'lab.order.read', statusBranchId)))
  );
}

export function coversBranch(
  tenant: RequestTenant,
  permission: Permission,
  branchId: string | null,
): boolean {
  return tenant.roles.some(({ role, branchId: assignedBranch }) => {
    const scope = rolePermissions[role][permission];
    return (
      hasScope(scope, 'O') ||
      (hasScope(scope, 'B') && branchId !== null && branchId === assignedBranch)
    );
  });
}

/** Apply after tenant, permission and role checks. Identifiers must come from trusted lookups. */
export function ownsResource(
  actor: { userId: string; doctorId?: string | null },
  resource: { doctorId?: string | null; patientAccountUserId?: string | null },
): boolean {
  return (
    (resource.doctorId != null && resource.doctorId === actor.doctorId) ||
    (resource.patientAccountUserId != null && resource.patientAccountUserId === actor.userId)
  );
}

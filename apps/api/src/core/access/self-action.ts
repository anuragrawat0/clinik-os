import { HttpException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { AuditWriter } from '../audit';
import { patientAccounts } from '../db/schema/m4';
import type { TenantOperation } from '../tenancy-context/request-transaction';

// Call after checking the actor's ordinary resource scope. A denial must survive rollback.
export async function preventSelfAction(
  actor: TenantOperation,
  patientId: string,
  audit: AuditWriter,
  operation: string,
) {
  const [link] = await actor.tx
    .select({ id: patientAccounts.id })
    .from(patientAccounts)
    .where(
      and(
        eq(patientAccounts.organizationId, actor.orgId),
        eq(patientAccounts.userId, actor.userId),
        eq(patientAccounts.patientId, patientId),
        eq(patientAccounts.relationship, 'self'),
      ),
    );
  if (!link) return;
  actor.afterRollback(() =>
    audit.record({
      organizationId: actor.orgId,
      actorUserId: actor.userId,
      actorRoles: actor.roles.map(({ role }) => role),
      action: 'staff.self_action.denied',
      outcome: 'denied',
      resourceType: 'patient',
      patientId,
      metadata: { operation },
    }),
  );
  throw new HttpException({ code: 'SELF_ACTION_FORBIDDEN' }, 403);
}

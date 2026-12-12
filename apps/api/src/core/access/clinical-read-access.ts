import { HttpException, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { AuditWriter } from '../audit/audit-writer';
import { patients } from '../db/schema/m2a';
import { appointments } from '../db/schema/m2c';
import { encounters } from '../db/schema/m3a';
import type { TenantOperation, TenantRequest } from '../tenancy-context/request-transaction';
import { canReadClinicalRecord, forbidden } from './access';

type Resource = 'chart' | 'encounter' | 'soap_note' | 'diagnosis' | 'prescription';
type Lookup = 'patient' | 'encounter' | 'appointment';
export type ClinicalReadResource = { resource: Resource; lookup: Lookup };
type ClinicalTarget = { resource: Resource; resourceId: string | null; patientId: string | null };

export const CLINICAL_READ_RESOURCE = Symbol('CLINICAL_READ_RESOURCE');

export const ClinicalResource = (resource: Resource, lookup: Lookup) =>
  SetMetadata(CLINICAL_READ_RESOURCE, { resource, lookup } satisfies ClinicalReadResource);

export type ClinicalReadRequest = TenantRequest & { id?: string; clinicalTarget?: ClinicalTarget };

const uuid = z.guid().toLowerCase();

export function clinicalActorRoles(actor: TenantOperation) {
  return [...new Set(actor.roles.map(({ role }) => role))].sort();
}

@Injectable()
export class ClinicalReadAccess {
  constructor(@Inject(AuditWriter) private readonly audit: AuditWriter) {}

  async authorize(request: ClinicalReadRequest, route: ClinicalReadResource | undefined) {
    const { tenantOperation: actor, tenantWork } = request;
    if (!actor || !tenantWork) forbidden();
    try {
      if (!route) throw new Error('Clinical read route requires resource metadata.');
      const target = await this.resolve(actor, route, request.params?.id);
      request.clinicalTarget = target;
      if (canReadClinicalRecord(actor, { organizationId: actor.orgId, id: target.patientId })) {
        return true;
      }
      this.registerDenial(request);
      forbidden();
    } catch (error) {
      await tenantWork.finish(async () => {
        throw error;
      });
      throw error;
    }
  }

  registerDenial({ tenantOperation: actor, clinicalTarget: target, id }: ClinicalReadRequest) {
    if (!actor || !target) throw new Error('Clinical denial requires request context.');
    const { patientId, resource, resourceId } = target;
    const actorRoles = clinicalActorRoles(actor);
    actor.afterRollback(async () => {
      try {
        await this.audit.record({
          action: 'clinical.read.denied',
          outcome: 'denied',
          organizationId: actor.orgId,
          actorUserId: actor.userId,
          actorRoles,
          requestId: id,
          patientId,
          resourceType: resource,
          resourceId,
          metadata: { resource, resourceId, actorRoles },
        });
      } catch (cause) {
        throw new HttpException({ code: 'SERVICE_UNAVAILABLE' }, 503, { cause });
      }
    });
  }

  private async resolve(
    { orgId, tx }: TenantOperation,
    { resource, lookup }: ClinicalReadResource,
    id: unknown,
  ): Promise<ClinicalTarget> {
    const parsed = uuid.safeParse(id);
    const resourceId = parsed.success ? parsed.data : null;
    if (!resourceId) return { resource, resourceId, patientId: null };

    const table =
      lookup === 'patient' ? patients : lookup === 'appointment' ? appointments : encounters;
    const [row] = await tx
      .select({
        patientId:
          lookup === 'patient'
            ? patients.id
            : lookup === 'appointment'
              ? appointments.patientId
              : encounters.patientId,
      })
      .from(table)
      .where(and(eq(table.organizationId, orgId), eq(table.id, resourceId)));
    return { resource, resourceId, patientId: row?.patientId ?? null };
  }
}

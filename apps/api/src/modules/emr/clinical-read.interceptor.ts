import {
  Inject,
  Injectable,
  HttpException,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { catchError, concatMap } from 'rxjs';
import {
  clinicalActorRoles,
  ClinicalReadAccess,
  type ClinicalReadRequest,
} from '../../core/access/clinical-read-access';
import { AuditWriter } from '../../core/audit';

class ClinicalRead<T> {
  constructor(
    readonly patientId: string,
    readonly resource: string,
    readonly resourceId: string,
    readonly body: T,
  ) {}
}

export function clinicalRead<T>(patientId: string, resource: string, resourceId: string, body: T) {
  return new ClinicalRead(patientId, resource, resourceId, body);
}

@Injectable()
export class ClinicalReadInterceptor implements NestInterceptor {
  constructor(
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(ClinicalReadAccess) private readonly access: ClinicalReadAccess,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<ClinicalReadRequest>();
    if (request.method !== 'GET' && request.method !== 'HEAD') return next.handle();

    return next.handle().pipe(
      catchError((error: unknown) => {
        if (error instanceof HttpException && error.getStatus() === 403)
          this.access.registerDenial(request);
        throw error;
      }),
      concatMap(async (result: unknown) => {
        const actor = request.tenantOperation;
        if (!actor || !(result instanceof ClinicalRead)) {
          throw new Error('Clinical read requires a patient and resource.');
        }
        const { patientId, resource, resourceId, body } = result;
        if (
          request.clinicalTarget?.patientId !== patientId ||
          request.clinicalTarget.resource !== resource
        )
          throw new Error('Clinical read response does not match its authorized resource.');
        const actorRoles = clinicalActorRoles(actor);
        await this.audit.record(
          {
            action: 'clinical.read',
            outcome: 'success',
            organizationId: actor.orgId,
            actorUserId: actor.userId,
            actorRoles,
            requestId: request.id,
            patientId,
            resourceType: resource,
            resourceId,
            metadata: { resource, resourceId, actorRoles },
          },
          actor.tx,
        );
        return body;
      }),
    );
  }
}

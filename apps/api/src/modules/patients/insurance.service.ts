import { HttpException, Inject, Injectable } from '@nestjs/common';
import { and, desc, DrizzleQueryError, eq, sql } from 'drizzle-orm';
import { notFound } from '../../core/access/access';
import { AuditWriter } from '../../core/audit';
import { insurancePolicies } from '../../core/db/schema/m2a';
import { cursorPage, cursorTimestamp, readCursor } from '../../core/pagination/cursor';
import type { TenantOperation } from '../../core/tenancy-context/request-transaction';
import type { RequestMeta } from '../identity/core';
import type { NewPolicy, PolicyPatch } from './patient.dto';
import { pageCursor, PatientService } from './patient.service';

type Policy = typeof insurancePolicies.$inferSelect;

function checkDates({ validFrom, validTo }: Pick<PolicyPatch, 'validFrom' | 'validTo'>) {
  if (validFrom && validTo && validTo < validFrom) {
    throw new HttpException({ code: 'INVALID_POLICY_DATES' }, 422);
  }
}

function policyWriteError(error: unknown): never {
  if (
    error instanceof DrizzleQueryError &&
    error.cause &&
    'code' in error.cause &&
    error.cause.code === '23505' &&
    'constraint' in error.cause &&
    error.cause.constraint === 'insurance_one_primary_uq'
  ) {
    throw new HttpException({ code: 'PRIMARY_POLICY_EXISTS' }, 409);
  }
  throw error;
}

@Injectable()
export class InsuranceService {
  constructor(
    @Inject(PatientService) private readonly patients: PatientService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {}

  async list(actor: TenantOperation, patientId: string, cursor: string | undefined, limit: number) {
    const { tx, orgId } = actor;
    await this.patients.find(actor, patientId);
    const since = readCursor(cursor, pageCursor);
    const rows = await tx
      .select({
        policy: insurancePolicies,
        id: insurancePolicies.id,
        cursorAt: cursorTimestamp(insurancePolicies.createdAt),
      })
      .from(insurancePolicies)
      .where(
        and(
          eq(insurancePolicies.organizationId, orgId),
          eq(insurancePolicies.patientId, patientId),
          since
            ? sql`(${insurancePolicies.createdAt}, ${insurancePolicies.id}) < (${since.at}::timestamptz, ${since.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(insurancePolicies.createdAt), desc(insurancePolicies.id))
      .limit(limit + 1);
    const page = cursorPage(rows, limit);
    return { nextCursor: page.nextCursor, items: page.items.map(({ policy }) => policy) };
  }

  async create(actor: TenantOperation, patientId: string, values: NewPolicy, meta: RequestMeta) {
    const { tx, orgId } = actor;
    await this.patients.find(actor, patientId);
    checkDates(values);
    const [policy] = await tx
      .insert(insurancePolicies)
      .values({ ...values, organizationId: orgId, patientId })
      .returning()
      .catch(policyWriteError);
    await this.record(actor, meta, policy, 'insurance_policy.created', Object.keys(values));
    return policy;
  }

  async patch(actor: TenantOperation, id: string, changes: PolicyPatch, meta: RequestMeta) {
    const { tx, orgId } = actor;
    const row = and(eq(insurancePolicies.organizationId, orgId), eq(insurancePolicies.id, id));
    const [current] = await tx.select().from(insurancePolicies).where(row).for('no key update');
    if (!current) notFound();
    checkDates({ ...current, ...changes });
    const [policy] = await tx
      .update(insurancePolicies)
      .set(changes)
      .where(row)
      .returning()
      .catch(policyWriteError);
    await this.record(actor, meta, policy, 'insurance_policy.updated', Object.keys(changes));
    return policy;
  }

  private record(
    { tx, orgId, userId }: TenantOperation,
    meta: RequestMeta,
    policy: Policy,
    action: string,
    changedFields: string[],
  ) {
    return this.audit.record(
      {
        ...meta,
        action,
        organizationId: orgId,
        actorUserId: userId,
        resourceId: policy.id,
        resourceType: 'insurance_policy',
        patientId: policy.patientId,
        outcome: 'success',
        changedFields,
      },
      tx,
    );
  }
}

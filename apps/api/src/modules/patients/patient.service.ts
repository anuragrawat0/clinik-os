import { preventSelfAction } from '../../core/access/self-action';
import {
  nonDuplicatePatientReasonCode,
  optionalPhoneInput,
  patientMrn,
  type DeactivatePatientInput,
  type MarkDuplicateInput,
} from '@clinik/shared';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { coversBranch, forbidden, notFound } from '../../core/access/access';
import { AuditWriter } from '../../core/audit';
import { CLOCK, type Clock } from '../../core/clock/clock';
import { auditLogs, branches, organizations } from '../../core/db/schema/m1a';
import { patients } from '../../core/db/schema/m2a';
import { parseInput } from '../../core/errors/http-validation';
import { AppointmentService } from '../scheduling';
import { lockOrganization } from '../tenancy';
import { encounters } from '../../core/db/schema/m3a';
import { invoices } from '../../core/db/schema/m5';
import { appointments } from '../../core/db/schema/m2c';
import { DomainEventBus } from '../../core/events';
import {
  cursorPage,
  cursorPageWithPosition,
  cursorTimestamp,
  readCursor,
  readCursorPosition,
} from '../../core/pagination/cursor';
import type { TenantOperation } from '../../core/tenancy-context/request-transaction';
import type { RequestMeta } from '../identity/core';
import {
  createPatientInput,
  duplicateMatchCap,
  patientSearchInput,
  updatePatientInput,
  type DuplicateReason,
  type NewPatient,
} from './patient.dto';

export const pageCursor = z.guid();
const duplicateCursor = z.tuple([z.number().int().min(1).max(3), pageCursor]);
type Patient = typeof patients.$inferSelect;
type DuplicateInput = Pick<
  NewPatient,
  'firstName' | 'lastName' | 'dateOfBirth' | 'email' | 'phone'
>;
const patientName = sql`lower(${patients.lastName} || ' ' || ${patients.firstName})`;

// Legacy rows can contain formatting. Mirror normalizePhone's Unicode spaces,
// dashes and paired digit groups without changing the stored contact details.
const phoneSeparators = '[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u2010-\u2015-]';
const phoneGroups = /\((\+?[0-9]+)\)|\[(\+?[0-9]+)\]/;
const storedPhone = sql<string>`regexp_replace(
  regexp_replace(btrim(${patients.phone}, ${' \t\r\n\v\f'}), ${phoneSeparators}, '', 'g'),
  ${phoneGroups.source}, ${'\\1\\2'}, 'g'
)`;

// Every audited change of a chart's status. The newest one says why the chart is inactive now.
const dispositions = ['patient.deactivated', 'patient.marked_duplicate', 'patient.reactivated'];

function stateChanged(): never {
  throw new HttpException({ code: 'PATIENT_STATE_CHANGED' }, 409);
}

function patientDto(patient: Patient) {
  return {
    id: patient.id,
    organizationId: patient.organizationId,
    mrn: patient.mrn,
    firstName: patient.firstName,
    lastName: patient.lastName,
    dateOfBirth: patient.dateOfBirth,
    sexAtBirth: patient.sexAtBirth,
    gender: patient.gender,
    email: patient.email,
    phone: patient.phone,
    addressLine1: patient.addressLine1,
    addressLine2: patient.addressLine2,
    city: patient.city,
    region: patient.region,
    postalCode: patient.postalCode,
    country: patient.country,
    preferredBranchId: patient.preferredBranchId,
    status: patient.status,
    deceasedAt: patient.deceasedAt,
    verificationStatus: patient.verificationStatus,
    verifiedAt: patient.verifiedAt,
    verifiedBy: patient.verifiedBy,
    sourceSystem: patient.sourceSystem,
    createdAt: patient.createdAt,
    updatedAt: patient.updatedAt,
  };
}

@Injectable()
export class PatientService {
  constructor(
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(DomainEventBus) private readonly events: DomainEventBus,
    @Inject(AppointmentService) private readonly scheduling: AppointmentService,
  ) {}

  private async today({ tx, orgId }: Pick<TenantOperation, 'tx' | 'orgId'>): Promise<string> {
    const [organization] = await tx
      .select({ timeZone: organizations.defaultTimezone })
      .from(organizations)
      .where(eq(organizations.id, orgId));
    if (!organization) notFound();
    const formatter = new Intl.DateTimeFormat('en', {
      timeZone: organization.timeZone,
      calendar: 'iso8601',
      numberingSystem: 'latn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const { year, month, day } = Object.fromEntries(
      formatter.formatToParts(this.clock.now()).map(({ type, value }) => [type, value]),
    );
    return `${year}-${month}-${day}`;
  }

  async search(actor: TenantOperation, input: unknown) {
    const { q, dob, verification, status, cursor, limit } = parseInput(
      patientSearchInput(await this.today(actor)),
      input,
    );
    const { tx, orgId } = actor;
    const since = readCursor(cursor, pageCursor);
    const mrn = q ? patientMrn.safeParse(q.toUpperCase()) : undefined;
    const rows = await tx
      .select({ patient: patients, id: patients.id, cursorAt: cursorTimestamp(patients.createdAt) })
      .from(patients)
      .where(
        and(
          eq(patients.organizationId, orgId),
          dob ? eq(patients.dateOfBirth, dob) : undefined,
          verification && eq(patients.verificationStatus, verification),
          status && eq(patients.status, status),
          mrn?.success
            ? eq(patients.mrn, mrn.data)
            : q
              ? or(sql`${patientName} % lower(${q})`, sql`lower(${q}) <% ${patientName}`)
              : undefined,
          since
            ? sql`(${patients.createdAt}, ${patients.id}) < (${since.at}::timestamptz, ${since.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(patients.createdAt), desc(patients.id))
      .limit(limit + 1);
    const page = cursorPage(rows, limit);
    return {
      nextCursor: page.nextCursor,
      items: page.items.map(({ patient }) => patientDto(patient)),
    };
  }

  private duplicateRows(
    { tx, orgId }: TenantOperation,
    input: DuplicateInput,
    excludedId?: string,
    cursor?: string,
  ) {
    const { firstName, lastName, dateOfBirth, email, phone } = input;
    const nameMatches = sql<boolean>`similarity(${patientName}, lower(${lastName + ' ' + firstName})) >= 0.6`;
    const emailMatches = email
      ? sql<boolean>`coalesce(${patients.email} = ${email}::citext, false)`
      : sql<boolean>`false`;
    // The staff duplicate list also passes a stored row as the source.
    const sourcePhone = optionalPhoneInput.safeParse(phone);
    const phoneMatches =
      sourcePhone.success && sourcePhone.data
        ? sql<boolean>`coalesce(${storedPhone} = ${sourcePhone.data}, false)`
        : sql<boolean>`false`;
    const strength = sql<number>`((${nameMatches})::int + (${emailMatches})::int + (${phoneMatches})::int)`;
    const since = readCursorPosition(cursor, duplicateCursor);
    return tx
      .select({
        id: patients.id,
        mrn: patients.mrn,
        firstName: patients.firstName,
        lastName: patients.lastName,
        dateOfBirth: patients.dateOfBirth,
        status: patients.status,
        strength,
        name: nameMatches,
        email: emailMatches,
        phone: phoneMatches,
      })
      .from(patients)
      .where(
        and(
          eq(patients.organizationId, orgId),
          eq(patients.dateOfBirth, dateOfBirth),
          or(nameMatches, emailMatches, phoneMatches),
          excludedId ? ne(patients.id, excludedId) : undefined,
          since
            ? sql`(${strength} < ${since[0]} OR (${strength} = ${since[0]} AND ${patients.id} > ${since[1]}::uuid))`
            : undefined,
        ),
      )
      .orderBy(desc(strength), asc(patients.id));
  }

  private matchDto({
    name,
    email,
    phone,
    id,
    mrn,
    firstName,
    lastName,
    dateOfBirth,
    status,
  }: Awaited<ReturnType<PatientService['duplicateRows']>>[number]) {
    const reasons: DuplicateReason[] = [];
    if (name) reasons.push('name');
    if (email) reasons.push('email');
    if (phone) reasons.push('phone');
    return { id, mrn, firstName, lastName, dateOfBirth, status, reasons };
  }

  private async checkPreferredBranch({ tx, orgId }: TenantOperation, branchId?: string | null) {
    if (!branchId) return;
    const [branch] = await tx
      .select({ status: branches.status })
      .from(branches)
      .where(and(eq(branches.organizationId, orgId), eq(branches.id, branchId)))
      .for('share');
    if (!branch) notFound();
    if (branch.status !== 'active') throw new HttpException({ code: 'BRANCH_INACTIVE' }, 422);
  }

  async validateRegistration(actor: Pick<TenantOperation, 'tx' | 'orgId'>, input: unknown) {
    return parseInput(createPatientInput(await this.today(actor)), input);
  }

  async createPending(actor: TenantOperation, input: NewPatient) {
    const { firstName, lastName, dateOfBirth, email, phone } = input;
    const values = { firstName, lastName, dateOfBirth, email, phone };
    // D64: run the same query, but only the staff queue can disclose candidates.
    await this.duplicateRows(actor, values).limit(1);
    const [patient] = await actor.tx
      .insert(patients)
      .values({
        ...values,
        organizationId: actor.orgId,
        sourceSystem: 'portal',
        verificationStatus: 'pending',
        createdBy: actor.userId,
        mrn: sql`'MRN-' || lpad(nextval('mrn_seq')::text, 6, '0')`,
      })
      .returning({ id: patients.id });
    return patient.id;
  }

  async create(actor: TenantOperation, input: unknown, meta: RequestMeta) {
    const { acknowledgeDuplicates, ...values } = parseInput(
      createPatientInput(await this.today(actor)),
      input,
    );
    await this.checkPreferredBranch(actor, values.preferredBranchId);
    const candidates = this.duplicateRows(actor, values);
    const matches = await (acknowledgeDuplicates
      ? candidates
      : candidates.limit(duplicateMatchCap + 1));
    if (matches.length && !acknowledgeDuplicates) {
      throw new HttpException(
        {
          code: 'POSSIBLE_DUPLICATE',
          matches: matches.slice(0, duplicateMatchCap).map((row) => this.matchDto(row)),
          truncated: matches.length > duplicateMatchCap,
        },
        409,
      );
    }
    const { tx, orgId, userId } = actor;
    const [patient] = await tx
      .insert(patients)
      .values({
        ...values,
        organizationId: orgId,
        sourceSystem: 'manual',
        mrn: sql`'MRN-' || lpad(nextval('mrn_seq')::text, 6, '0')`,
        verificationStatus: 'verified',
        verifiedAt: this.clock.now(),
        verifiedBy: userId,
        createdBy: userId,
      })
      .returning();
    await this.record(actor, meta, patient.id, 'patient.created', Object.keys(values));
    if (matches.length) {
      await this.record(actor, meta, patient.id, 'patient.duplicate_acknowledged', undefined, {
        patientIds: matches.map(({ id }) => id),
      });
    }
    return patientDto(patient);
  }

  async find({ tx, orgId }: TenantOperation, id: string, lock = false) {
    const query = tx
      .select()
      .from(patients)
      .where(and(eq(patients.organizationId, orgId), eq(patients.id, id)));
    const [patient] = await (lock ? query.for('no key update') : query);
    return patient ?? notFound();
  }

  async get(actor: TenantOperation, id: string, preview = false) {
    const chart = patientDto(await this.find(actor, id));
    if (!preview) return chart;
    if (
      !coversBranch(actor, 'patient.verify', null) &&
      !coversBranch(actor, 'patient.deactivate', null)
    )
      forbidden();
    return { ...chart, cancellationVisits: await this.scheduling.cancellationPreview(actor, id) };
  }

  async patch(actor: TenantOperation, id: string, input: unknown, meta: RequestMeta) {
    const changes = parseInput(updatePatientInput(await this.today(actor)), input);
    await this.find(actor, id);
    await this.checkPreferredBranch(actor, changes.preferredBranchId);
    const patient = await this.update(actor, id, changes);
    await this.record(actor, meta, id, 'patient.updated', Object.keys(changes));
    return patientDto(patient);
  }

  async possibleDuplicates(
    actor: TenantOperation,
    id: string,
    cursor: string | undefined,
    limit: number,
  ) {
    const patient = await this.find(actor, id);
    const pageSize = Math.min(limit, duplicateMatchCap);
    const page = cursorPageWithPosition(
      await this.duplicateRows(actor, patient, id, cursor).limit(pageSize + 1),
      pageSize,
      ({ strength, id: matchId }) => [strength, matchId],
    );
    return {
      nextCursor: page.nextCursor,
      items: page.items.map((row) => this.matchDto(row)),
      truncated: page.nextCursor !== null,
    };
  }

  async verify(actor: TenantOperation, id: string, meta: RequestMeta) {
    const patient = await this.find(actor, id, true);
    await preventSelfAction(actor, id, this.audit, 'patient.verify');
    if (patient.status !== 'active' || patient.verificationStatus !== 'pending') stateChanged();
    const updated = await this.update(actor, id, {
      verificationStatus: 'verified',
      verifiedAt: this.clock.now(),
      verifiedBy: actor.userId,
    });
    await this.record(actor, meta, id, 'patient.verified', [
      'verificationStatus',
      'verifiedAt',
      'verifiedBy',
    ]);
    return patientDto(updated);
  }

  private async lockDuplicateTarget(
    actor: TenantOperation,
    id: string,
    existingPatientId: string,
    pendingOnly: boolean,
  ) {
    if (id === existingPatientId) throw new HttpException({ code: 'SAME_PATIENT' }, 422);
    const { tx, orgId } = actor;
    const locked = await tx
      .select()
      .from(patients)
      .where(and(eq(patients.organizationId, orgId), inArray(patients.id, [id, existingPatientId])))
      .orderBy(patients.id)
      .for('no key update');
    const target = locked.find((row) => row.id === id);
    const existing = locked.find((row) => row.id === existingPatientId);
    if (!target || !existing) notFound();
    if (target.status !== 'active' || (pendingOnly && target.verificationStatus !== 'pending'))
      stateChanged();
    if (existing.status !== 'active')
      throw new HttpException({ code: 'EXISTING_PATIENT_INACTIVE' }, 422);
  }

  async markDuplicate(
    actor: TenantOperation,
    id: string,
    { existingPatientId }: MarkDuplicateInput,
    meta: RequestMeta,
  ) {
    await lockOrganization(actor.tx, actor.orgId);
    await this.lockDuplicateTarget(actor, id, existingPatientId, true);
    return this.inactivate(actor, id, meta, 'patient.marked_duplicate', {
      existingPatientId,
      reasonCode: 'duplicate_of_existing',
    });
  }

  async deactivate(
    actor: TenantOperation,
    id: string,
    input: DeactivatePatientInput,
    meta: RequestMeta,
  ) {
    await lockOrganization(actor.tx, actor.orgId);
    if (input.reasonCode === 'duplicate_of_existing') {
      await this.lockDuplicateTarget(actor, id, input.existingPatientId, false);
    } else {
      const patient = await this.find(actor, id, true);
      if (patient.status !== 'active') stateChanged();
    }
    return this.inactivate(actor, id, meta, 'patient.deactivated', input);
  }

  /**
   * D73: undoes an ordinary deactivation only. The reason is read from the append-only audit trail,
   * never from the request. A duplicate, a deceased patient, or a missing or unknown reason is
   * refused. Cancelled visits stay cancelled.
   */
  async reactivate(actor: TenantOperation, id: string, meta: RequestMeta) {
    await lockOrganization(actor.tx, actor.orgId);
    const patient = await this.find(actor, id, true);
    await preventSelfAction(actor, id, this.audit, 'patient.reactivated');
    if (patient.status === 'active') stateChanged();
    const { tx, orgId } = actor;
    // The chart is locked, so IDs follow the order of the changes. Transaction times might not.
    const [last] = await tx
      .select({ action: auditLogs.action, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, orgId),
          eq(auditLogs.patientId, id),
          eq(auditLogs.outcome, 'success'),
          inArray(auditLogs.action, dispositions),
        ),
      )
      .orderBy(desc(auditLogs.id))
      .limit(1);
    const reason = z
      .object({ reasonCode: nonDuplicatePatientReasonCode })
      .safeParse(last?.metadata);
    if (patient.status !== 'inactive' || last?.action !== 'patient.deactivated' || !reason.success)
      throw new HttpException({ code: 'PATIENT_NOT_REACTIVATABLE' }, 409);
    const updated = await this.update(actor, id, { status: 'active' });
    await this.record(actor, meta, id, 'patient.reactivated', ['status'], reason.data);
    return patientDto(updated);
  }

  private async inactivate(
    actor: TenantOperation,
    id: string,
    meta: RequestMeta,
    action: 'patient.marked_duplicate' | 'patient.deactivated',
    metadata: Record<string, unknown>,
  ) {
    await preventSelfAction(actor, id, this.audit, action);
    // Scheduling takes the organization lock first. Booking and issue also take a
    // share lock on this chart, so the following checks see any winning commit.
    const { tx, orgId } = actor;
    const [open] = await tx
      .select({ id: patients.id })
      .from(patients)
      .where(
        and(
          eq(patients.organizationId, orgId),
          eq(patients.id, id),
          or(
            sql`exists (select 1 from ${appointments} where ${appointments.organizationId}=${orgId} and ${appointments.patientId}=${id} and ${appointments.status} in ('checked_in','in_progress'))`,
            sql`exists (select 1 from ${encounters} where ${encounters.organizationId}=${orgId} and ${encounters.patientId}=${id} and ${encounters.status}='open')`,
            sql`exists (select 1 from ${invoices} where ${invoices.organizationId}=${orgId} and ${invoices.patientId}=${id} and ${invoices.status} in ('issued','partially_paid'))`,
          ),
        ),
      );
    if (open) throw new HttpException({ code: 'PATIENT_HAS_OPEN_ITEMS' }, 409);
    const updated = await this.update(actor, id, { status: 'inactive' });
    await this.record(actor, meta, id, action, ['status'], metadata);
    await this.events.emit(
      'patient.inactivated',
      { orgId: actor.orgId, patientId: id },
      { ...meta, tx: actor.tx, actorUserId: actor.userId },
    );
    await this.scheduling.cancelForInactiveChart(actor, id, meta);
    return patientDto(updated);
  }

  private async update({ tx, orgId }: TenantOperation, id: string, changes: Partial<Patient>) {
    const [updated] = await tx
      .update(patients)
      .set(changes)
      .where(and(eq(patients.organizationId, orgId), eq(patients.id, id)))
      .returning();
    return updated ?? notFound();
  }

  private record(
    { tx, orgId, userId }: TenantOperation,
    meta: RequestMeta,
    id: string,
    action: string,
    changedFields?: string[],
    metadata?: Record<string, unknown>,
  ) {
    return this.audit.record(
      {
        ...meta,
        action,
        organizationId: orgId,
        actorUserId: userId,
        resourceType: 'patient',
        resourceId: id,
        patientId: id,
        outcome: 'success',
        changedFields,
        metadata,
      },
      tx,
    );
  }
}

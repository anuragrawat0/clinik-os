import { hasScope, rolePermissions } from '@clinik/shared';
import { HttpException, Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  and,
  DrizzleQueryError,
  eq,
  exists,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { DateTime } from 'luxon';
import { coversBranch, forbidden, notFound, ownsResource } from '../../core/access/access';
import { AuditWriter } from '../../core/audit';
import { CLOCK, type Clock } from '../../core/clock/clock';
import { branches } from '../../core/db/schema/m1a';
import { doctors } from '../../core/db/schema/m2a';
import { availabilityExceptions, availabilityRules } from '../../core/db/schema/m2b';
import { videoSessions } from '../../core/db/schema/m4';
import { appointments } from '../../core/db/schema/m2c';
import { DomainEventBus, type DomainEvents, type EventContext } from '../../core/events';
import type { TenantOperation } from '../../core/tenancy-context/request-transaction';
import { OrganizationService } from '../tenancy';
import { appointmentTimesOverlap, blockedAppointmentTimes } from './appointment-intervals';
import type {
  ExceptionQuery,
  NewException,
  ReplaceRules,
  RuleQuery,
  SlotQuery,
} from './availability.dto';
import { expandSlots } from './slot-engine';

const read = 'schedule.read';
const manage = 'doctor.schedule.manage';
type Doctor = typeof doctors.$inferSelect;
type RequestMeta = Omit<EventContext, 'tx' | 'actorUserId'>;

const ruleFields = {
  id: availabilityRules.id,
  branchId: availabilityRules.branchId,
  isoWeekday: availabilityRules.isoWeekday,
  startMinute: availabilityRules.startMinute,
  endMinute: availabilityRules.endMinute,
  slotMinutes: availabilityRules.slotMinutes,
  visitMode: availabilityRules.visitMode,
  effectiveFrom: availabilityRules.effectiveFrom,
  effectiveTo: availabilityRules.effectiveTo,
};
const exceptionFields = {
  id: availabilityExceptions.id,
  branchId: availabilityExceptions.branchId,
  kind: availabilityExceptions.kind,
  startsAt: availabilityExceptions.startsAt,
  endsAt: availabilityExceptions.endsAt,
  reason: availabilityExceptions.reason,
};

function rulesThrough(date: string) {
  return or(isNull(availabilityRules.effectiveTo), gte(availabilityRules.effectiveTo, date));
}

function exceptionsInRange(from?: Date, to?: Date) {
  if (!from || !to) return undefined;
  return sql`tstzrange(${availabilityExceptions.startsAt}, ${availabilityExceptions.endsAt})
    && tstzrange(${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz)`;
}

function overlapConflict(error: unknown): never {
  const cause = error instanceof DrizzleQueryError ? error.cause : error;
  if (
    cause &&
    typeof cause === 'object' &&
    'code' in cause &&
    cause.code === '23P01' &&
    'constraint' in cause &&
    cause.constraint === 'availability_rules_no_overlap'
  )
    throw new HttpException({ code: 'AVAILABILITY_OVERLAP' }, 409);
  throw error;
}

export class DoctorHasScheduleError extends HttpException {
  constructor() {
    super({ code: 'DOCTOR_HAS_SCHEDULE' }, 409);
  }
}

@Injectable()
export class AvailabilityService implements OnModuleInit {
  constructor(
    @Inject(OrganizationService) private readonly organization: OrganizationService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(DomainEventBus) private readonly events: DomainEventBus,
  ) {}

  onModuleInit() {
    this.events.subscribe('staff.role_changed', (event, context) =>
      this.vetoRemoval(event, context),
    );
  }

  private async vetoRemoval(
    { orgId, userId, before, after }: DomainEvents['staff.role_changed'],
    { tx }: EventContext,
  ) {
    const kept = new Set(
      after.filter(({ role }) => role === 'doctor').map(({ branchId }) => branchId),
    );
    const removed = before.flatMap(({ role, branchId }) =>
      role === 'doctor' && branchId && !kept.has(branchId) ? [branchId] : [],
    );
    if (!removed.length) return;

    const now = this.clock.now().toISOString();
    const [conflict] = await tx
      .select({ id: doctors.id })
      .from(doctors)
      .innerJoin(branches, eq(branches.organizationId, doctors.organizationId))
      .where(
        and(
          eq(doctors.organizationId, orgId),
          eq(doctors.userId, userId),
          inArray(branches.id, removed),
          or(
            exists(
              tx
                .select({ id: appointments.id })
                .from(appointments)
                .where(
                  and(
                    eq(appointments.organizationId, orgId),
                    eq(appointments.doctorId, doctors.id),
                    eq(appointments.branchId, branches.id),
                    or(
                      inArray(appointments.status, ['checked_in', 'in_progress']),
                      and(
                        inArray(appointments.status, ['scheduled', 'confirmed']),
                        or(
                          sql`${appointments.endsAt} > ${now}::timestamptz`,
                          and(
                            eq(appointments.visitMode, 'video'),
                            exists(
                              tx
                                .select({ id: videoSessions.id })
                                .from(videoSessions)
                                .where(
                                  and(
                                    eq(videoSessions.organizationId, orgId),
                                    eq(videoSessions.appointmentId, appointments.id),
                                    ne(videoSessions.status, 'ended'),
                                    sql`${videoSessions.closesAt} > ${now}::timestamptz`,
                                  ),
                                ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
            ),
            exists(
              tx
                .select({ id: availabilityRules.id })
                .from(availabilityRules)
                .where(
                  and(
                    eq(availabilityRules.organizationId, orgId),
                    eq(availabilityRules.doctorId, doctors.id),
                    eq(availabilityRules.branchId, branches.id),
                    or(
                      isNull(availabilityRules.effectiveTo),
                      sql`${availabilityRules.effectiveTo} >= (${now}::timestamptz AT TIME ZONE ${branches.timezone})::date`,
                    ),
                  ),
                ),
            ),
            exists(
              tx
                .select({ id: availabilityExceptions.id })
                .from(availabilityExceptions)
                .where(
                  and(
                    eq(availabilityExceptions.organizationId, orgId),
                    eq(availabilityExceptions.doctorId, doctors.id),
                    or(
                      isNull(availabilityExceptions.branchId),
                      eq(availabilityExceptions.branchId, branches.id),
                    ),
                    sql`${availabilityExceptions.endsAt} > ${now}::timestamptz`,
                  ),
                ),
            ),
          ),
        ),
      )
      .limit(1);
    if (conflict) throw new DoctorHasScheduleError();
  }

  private async findDoctor({ tx, orgId }: TenantOperation, doctorId: string) {
    const [doctor] = await tx
      .select()
      .from(doctors)
      .where(and(eq(doctors.organizationId, orgId), eq(doctors.id, doctorId)));
    return doctor ?? notFound();
  }

  private async doctorBranches(actor: TenantOperation, doctor: Doctor) {
    const roles = await this.organization.findActiveMemberRoles(actor, doctor.userId);
    return (
      roles?.flatMap(({ role, branchId }) => (role === 'doctor' && branchId ? [branchId] : [])) ??
      []
    );
  }

  private canManage(actor: TenantOperation, doctor: Doctor, branchId: string | null) {
    return (
      coversBranch(actor, manage, branchId) ||
      (actor.roles.some(
        ({ role, branchId: assigned }) =>
          (branchId === null || assigned === branchId) &&
          hasScope(rolePermissions[role][manage], 'Own'),
      ) &&
        ownsResource(
          { userId: actor.userId, doctorId: doctor.userId === actor.userId ? doctor.id : null },
          { doctorId: doctor.id },
        ))
    );
  }

  private async checkedBranch(
    actor: TenantOperation,
    doctor: Doctor,
    branchId: string,
    permission: typeof read | typeof manage | 'slots.read',
  ) {
    const write = permission === manage;
    const branch = await this.organization.getBranch(actor, branchId, write);
    if (
      !(write ? this.canManage(actor, doctor, branchId) : coversBranch(actor, permission, branchId))
    )
      forbidden();
    if (branch.status !== 'active') throw new HttpException({ code: 'BRANCH_INACTIVE' }, 422);
    this.assertActive(doctor);
    if (!(await this.doctorBranches(actor, doctor)).includes(branchId))
      throw new HttpException({ code: 'DOCTOR_NOT_AT_BRANCH' }, 422);
    return branch;
  }

  private assertActive(doctor: Doctor) {
    if (!doctor.isActive) throw new HttpException({ code: 'DOCTOR_INACTIVE' }, 422);
  }

  async rules(actor: TenantOperation, doctorId: string, { branchId, on }: RuleQuery) {
    const doctor = await this.findDoctor(actor, doctorId);
    await this.checkedBranch(actor, doctor, branchId, read);
    return actor.tx
      .select(ruleFields)
      .from(availabilityRules)
      .where(
        and(
          eq(availabilityRules.organizationId, actor.orgId),
          eq(availabilityRules.doctorId, doctorId),
          eq(availabilityRules.branchId, branchId),
          lte(availabilityRules.effectiveFrom, on),
          rulesThrough(on),
        ),
      )
      .orderBy(availabilityRules.isoWeekday, availabilityRules.startMinute, availabilityRules.id);
  }

  async replaceRules(
    actor: TenantOperation,
    doctorId: string,
    { branchId, effectiveFrom, rules }: ReplaceRules,
    meta: RequestMeta,
  ) {
    const locked = await this.organization.lockForMember(actor, manage);
    const { tx, orgId, userId } = locked;
    const doctor = await this.findDoctor(locked, doctorId);
    const { timezone } = await this.checkedBranch(locked, doctor, branchId, manage);
    const today = DateTime.fromJSDate(this.clock.now(), { zone: timezone }).toISODate()!;
    if (effectiveFrom < today) throw new HttpException({ code: 'EFFECTIVE_DATE_IN_PAST' }, 422);
    const target = and(
      eq(availabilityRules.organizationId, orgId),
      eq(availabilityRules.doctorId, doctorId),
      eq(availabilityRules.branchId, branchId),
    );
    const closed = await tx
      .update(availabilityRules)
      .set({ effectiveTo: sql`${effectiveFrom}::date - 1` })
      .where(
        and(
          target,
          lt(availabilityRules.effectiveFrom, effectiveFrom),
          rulesThrough(effectiveFrom),
        ),
      );
    const deleted = await tx
      .delete(availabilityRules)
      .where(and(target, gte(availabilityRules.effectiveFrom, effectiveFrom)));
    if (rules.length) {
      await tx
        .insert(availabilityRules)
        .values(
          rules.map((rule) => ({
            ...rule,
            organizationId: orgId,
            doctorId,
            branchId,
            effectiveFrom,
          })),
        )
        .catch(overlapConflict);
    }
    await this.audit.record(
      {
        ...meta,
        action: 'availability.rules_replaced',
        organizationId: orgId,
        actorUserId: userId,
        outcome: 'success',
        resourceType: 'doctor',
        resourceId: doctorId,
        metadata: {
          branchId,
          closedCount: closed.rowCount,
          deletedCount: deleted.rowCount,
          insertedCount: rules.length,
        },
      },
      tx,
    );
  }

  async exceptions(actor: TenantOperation, doctorId: string, { from, to }: ExceptionQuery) {
    const doctor = await this.findDoctor(actor, doctorId);
    const orgWide = coversBranch(actor, read, null);
    const visibleBranches = orgWide
      ? []
      : (await this.doctorBranches(actor, doctor)).filter((id) => coversBranch(actor, read, id));
    if (!orgWide && !visibleBranches.length) forbidden();
    this.assertActive(doctor);
    return actor.tx
      .select(exceptionFields)
      .from(availabilityExceptions)
      .where(
        and(
          eq(availabilityExceptions.organizationId, actor.orgId),
          eq(availabilityExceptions.doctorId, doctorId),
          exceptionsInRange(from, to),
          orgWide
            ? undefined
            : or(
                isNull(availabilityExceptions.branchId),
                inArray(availabilityExceptions.branchId, visibleBranches),
              ),
        ),
      )
      .orderBy(availabilityExceptions.startsAt, availabilityExceptions.id);
  }

  private async authorizeException(
    actor: TenantOperation,
    doctor: Doctor,
    branchId: string | null,
  ) {
    if (branchId) {
      await this.checkedBranch(actor, doctor, branchId, manage);
    } else {
      if (!this.canManage(actor, doctor, null)) forbidden();
      this.assertActive(doctor);
      if (!(await this.doctorBranches(actor, doctor)).length)
        throw new HttpException({ code: 'DOCTOR_NOT_AT_BRANCH' }, 422);
    }
  }

  async createException(
    actor: TenantOperation,
    doctorId: string,
    input: NewException,
    meta: RequestMeta,
  ) {
    const locked = await this.organization.lockForMember(actor, manage);
    const { orgId, userId, tx } = locked;
    const doctor = await this.findDoctor(locked, doctorId);
    const branchId = input.branchId ?? null;
    await this.authorizeException(locked, doctor, branchId);
    const [created] = await tx
      .insert(availabilityExceptions)
      .values({ ...input, branchId, organizationId: orgId, doctorId, createdBy: userId })
      .returning(exceptionFields);
    await this.auditException(
      locked,
      meta,
      'availability.exception_created',
      doctorId,
      created.id,
      branchId,
    );
    return created;
  }

  async deleteException(actor: TenantOperation, doctorId: string, id: string, meta: RequestMeta) {
    const locked = await this.organization.lockForMember(actor, manage);
    const { orgId, tx } = locked;
    const doctor = await this.findDoctor(locked, doctorId);
    const target = and(
      eq(availabilityExceptions.organizationId, orgId),
      eq(availabilityExceptions.doctorId, doctorId),
      eq(availabilityExceptions.id, id),
    );
    const [exception] = await tx
      .select({ branchId: availabilityExceptions.branchId })
      .from(availabilityExceptions)
      .where(target);
    if (!exception) notFound();
    await this.authorizeException(locked, doctor, exception.branchId);
    await tx.delete(availabilityExceptions).where(target);
    await this.auditException(
      locked,
      meta,
      'availability.exception_deleted',
      doctorId,
      id,
      exception.branchId,
    );
  }

  private auditException(
    { orgId, userId, tx }: TenantOperation,
    meta: RequestMeta,
    action: 'availability.exception_created' | 'availability.exception_deleted',
    doctorId: string,
    id: string,
    branchId: string | null,
  ) {
    return this.audit.record(
      {
        ...meta,
        action,
        organizationId: orgId,
        actorUserId: userId,
        outcome: 'success',
        resourceType: 'availability_exception',
        resourceId: id,
        metadata: branchId ? { doctorId, branchId } : { doctorId },
      },
      tx,
    );
  }

  async slots(actor: TenantOperation, branchId: string, { doctorId, from, to, mode }: SlotQuery) {
    const doctor = await this.findDoctor(actor, doctorId);
    const { timezone } = await this.checkedBranch(actor, doctor, branchId, 'slots.read');
    return { items: await this.freeSlots(actor, doctor, branchId, timezone, { from, to, mode }) };
  }

  async freeSlots(
    { tx, orgId }: TenantOperation,
    doctor: Pick<Doctor, 'id' | 'defaultSlotMinutes'>,
    branchId: string,
    timezone: string,
    { from, to, mode }: Omit<SlotQuery, 'doctorId'>,
    { excludeId, ignoreBookings = false }: { excludeId?: string; ignoreBookings?: boolean } = {},
  ) {
    const doctorId = doctor.id;
    const firstDate = DateTime.fromJSDate(from, { zone: timezone }).toISODate()!;
    const lastDate = DateTime.fromJSDate(to, { zone: timezone }).toISODate()!;
    const rules = await tx
      .select(ruleFields)
      .from(availabilityRules)
      .where(
        and(
          eq(availabilityRules.organizationId, orgId),
          eq(availabilityRules.doctorId, doctorId),
          eq(availabilityRules.branchId, branchId),
          lte(availabilityRules.effectiveFrom, lastDate),
          rulesThrough(firstDate),
        ),
      );
    const exceptions = await tx
      .select({
        kind: availabilityExceptions.kind,
        startsAt: availabilityExceptions.startsAt,
        endsAt: availabilityExceptions.endsAt,
      })
      .from(availabilityExceptions)
      .where(
        and(
          eq(availabilityExceptions.organizationId, orgId),
          eq(availabilityExceptions.doctorId, doctorId),
          or(
            isNull(availabilityExceptions.branchId),
            eq(availabilityExceptions.branchId, branchId),
          ),
          exceptionsInRange(from, to),
        ),
      );
    const busyIntervals = ignoreBookings
      ? []
      : await tx
          .select({ startsAt: appointments.startsAt, endsAt: appointments.endsAt })
          .from(appointments)
          .where(
            and(
              eq(appointments.organizationId, orgId),
              eq(appointments.doctorId, doctorId),
              appointmentTimesOverlap(from, to),
              blockedAppointmentTimes(),
              excludeId ? ne(appointments.id, excludeId) : undefined,
            ),
          );
    return expandSlots({
      timezone,
      from,
      to,
      now: this.clock.now(),
      rules,
      exceptions,
      busyIntervals,
      defaultSlotMinutes: doctor.defaultSlotMinutes,
      mode,
    });
  }
}

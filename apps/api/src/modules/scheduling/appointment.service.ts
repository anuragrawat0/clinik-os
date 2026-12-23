import { preventSelfAction } from '../../core/access/self-action';
import { createHash } from 'node:crypto';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, lte, ne, or, sql } from 'drizzle-orm';
import { coversBranch, forbidden, notFound } from '../../core/access/access';
import { AuditWriter } from '../../core/audit';
import { CLOCK, type Clock } from '../../core/clock/clock';
import { branches } from '../../core/db/schema/m1a';
import { doctors, patients } from '../../core/db/schema/m2a';
import { appointments, appointmentSeries, idempotencyKeys } from '../../core/db/schema/m2c';
import { DomainEventBus, type DomainEvents, type EventContext } from '../../core/events';
import type { TenantOperation } from '../../core/tenancy-context/request-transaction';
import { OrganizationService } from '../tenancy';
import { startVideoSession } from '../telehealth/video-window';
import {
  type AppointmentQuery,
  type Booking,
  type BookingResultDto,
  type CancellationCode,
  type ConflictReason,
  type Reschedule,
  type SeriesBooking,
} from './appointment.dto';
import { appointmentTimesOverlap } from './appointment-intervals';
import {
  AppointmentRules,
  appointmentManage,
  appointmentOverride,
  appointmentRead,
  exclusionConflict,
  ownsAppointment,
  propagateBookingError,
  rejectBooking,
  requireAppointmentScope,
  seriesManage,
  seriesStarts,
} from './appointment-rules';

type Appointment = typeof appointments.$inferSelect;
type Status = Appointment['status'];
type RequestMeta = Omit<EventContext, 'tx' | 'actorUserId' | 'afterCommit'>;
const bookingRoute = 'POST /appointments';
const portalBookingRoute = 'POST /portal/profiles/:id/appointments';
const movableStatuses = ['scheduled', 'confirmed'] as const;
const dayMs = 86_400_000;
const transitionRules = {
  confirmed: { from: ['scheduled'], action: 'confirmed', permission: appointmentManage },
  checked_in: { from: movableStatuses, action: 'checked_in', permission: 'appointment.check_in' },
  in_progress: { from: ['checked_in'], action: 'started', permission: 'clinical.write' },
  no_show: { from: movableStatuses, action: 'no_show', permission: 'appointment.check_in' },
  completed: {
    from: ['checked_in', 'in_progress'],
    action: 'completed',
    permission: 'appointment.complete',
  },
  cancelled: { from: movableStatuses, action: 'cancelled', permission: appointmentManage },
} as const satisfies Record<
  string,
  { from: readonly Status[]; action: string; permission: string }
>;

export function canPatientCancel(item: Pick<Appointment, 'status' | 'startsAt'>, now: Date) {
  return (
    movableStatuses.some((status) => status === item.status) &&
    item.startsAt.getTime() - now.getTime() > dayMs
  );
}

function assertStatus(status: Status, allowed: readonly Status[]) {
  if (!allowed.includes(status)) throw new HttpException({ code: 'INVALID_TRANSITION' }, 409);
}

function assertFutureStart(startsAt: Date, now: Date) {
  if (startsAt <= now) throw new HttpException({ code: 'APPOINTMENT_IN_PAST' }, 422);
}

function result({ id, status, version }: Appointment): BookingResultDto {
  return { id, status, version };
}

@Injectable()
export class AppointmentService {
  constructor(
    @Inject(OrganizationService) private readonly organization: OrganizationService,
    @Inject(AppointmentRules) private readonly rules: AppointmentRules,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(DomainEventBus) private readonly events: DomainEventBus,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private selection({ tx, orgId }: TenantOperation) {
    return tx
      .select({
        appointment: appointments,
        doctorUserId: doctors.userId,
        doctorName: doctors.displayName,
        firstName: patients.firstName,
        patientStatus: patients.status,
        lastName: patients.lastName,
        branchName: branches.name,
        timezone: branches.timezone,
      })
      .from(appointments)
      .innerJoin(
        doctors,
        and(eq(doctors.organizationId, orgId), eq(doctors.id, appointments.doctorId)),
      )
      .innerJoin(
        patients,
        and(eq(patients.organizationId, orgId), eq(patients.id, appointments.patientId)),
      )
      .innerJoin(
        branches,
        and(eq(branches.organizationId, orgId), eq(branches.id, appointments.branchId)),
      );
  }

  private selectionTarget(row: Awaited<ReturnType<AppointmentService['load']>>) {
    return {
      doctorUserId: row.doctorUserId,
      doctorId: row.appointment.doctorId,
      branchId: row.appointment.branchId,
    };
  }

  private view(actor: TenantOperation, row: Awaited<ReturnType<AppointmentService['load']>>) {
    const { appointment, firstName, lastName, branchName, doctorName, timezone } = row;
    const {
      id,
      doctorId,
      branchId,
      patientId,
      seriesId,
      status,
      startsAt,
      endsAt,
      visitMode,
      reason,
      version,
    } = appointment;
    const full =
      ownsAppointment(actor, appointmentRead, this.selectionTarget(row)) ||
      coversBranch(
        { ...actor, roles: actor.roles.filter(({ role }) => role !== 'doctor') },
        appointmentRead,
        branchId,
      );
    return {
      id,
      doctorId,
      branchId,
      status,
      startsAt,
      endsAt,
      branchName,
      doctorName,
      timezone,
      patientName: [firstName, lastName].filter(Boolean).join(' '),
      patientId: full ? patientId : null,
      seriesId: full ? seriesId : null,
      visitMode: full ? visitMode : null,
      reason: full ? reason : null,
      version: full ? version : null,
    };
  }

  private async load(actor: TenantOperation, id: string) {
    const [entry] = await this.selection(actor).where(
      and(eq(appointments.organizationId, actor.orgId), eq(appointments.id, id)),
    );
    return entry ?? notFound();
  }

  async list(actor: TenantOperation, query: AppointmentQuery) {
    const orgWide = coversBranch(actor, appointmentRead, null);
    const actorBranches = actor.roles.flatMap(({ branchId }) =>
      branchId && coversBranch(actor, appointmentRead, branchId) ? [branchId] : [],
    );
    const explicitBranch = query.branchId;
    if (explicitBranch) {
      await this.organization.getBranch(actor, explicitBranch);
      if (!coversBranch(actor, appointmentRead, explicitBranch)) forbidden();
    }
    const scope = orgWide
      ? undefined
      : or(
          actorBranches.length ? inArray(appointments.branchId, actorBranches) : sql`false`,
          actor.roles.some(({ role }) => role === 'doctor')
            ? eq(doctors.userId, actor.userId)
            : undefined,
        );
    const results = await this.selection(actor)
      .where(
        and(
          eq(appointments.organizationId, actor.orgId),
          scope,
          appointmentTimesOverlap(query.from, query.to),
          explicitBranch ? eq(appointments.branchId, explicitBranch) : undefined,
          query.doctorId ? eq(appointments.doctorId, query.doctorId) : undefined,
          query.patientId ? eq(appointments.patientId, query.patientId) : undefined,
          query.status ? eq(appointments.status, query.status) : undefined,
        ),
      )
      .orderBy(asc(appointments.startsAt), asc(appointments.id));
    return results.map((row) => this.view(actor, row));
  }

  async get(actor: TenantOperation, id: string) {
    const row = await this.load(actor, id);
    requireAppointmentScope(actor, appointmentRead, this.selectionTarget(row));
    return this.view(actor, row);
  }

  async book(actor: TenantOperation, key: string, input: Booking, meta: RequestMeta) {
    const locked = await this.organization.lockForMember(actor, appointmentManage);
    return this.bookLocked(locked, key, input, meta, bookingRoute);
  }

  // The portal supplies the locked, linked patient. Never take a patient or override from the body.
  bookForPatient(
    actor: TenantOperation & { patientId: string },
    key: string,
    input: Omit<Booking, 'patientId' | 'override' | 'reason'>,
    meta: RequestMeta,
  ) {
    const { doctorId, branchId, visitMode, startsAt } = input;
    return this.bookLocked(
      actor,
      key,
      { patientId: actor.patientId, doctorId, branchId, visitMode, startsAt },
      meta,
      portalBookingRoute,
    );
  }

  private async bookLocked(
    locked: TenantOperation,
    key: string,
    input: Booking,
    meta: RequestMeta,
    route: typeof bookingRoute | typeof portalBookingRoute,
  ) {
    const portal = route === portalBookingRoute;
    const { tx, orgId, userId } = locked;
    const now = this.clock.now();
    const hash = createHash('sha256').update(JSON.stringify(input)).digest();
    const selector = and(
      eq(idempotencyKeys.organizationId, orgId),
      eq(idempotencyKeys.userId, userId),
      eq(idempotencyKeys.key, key),
    );
    const [previous] = await tx.select().from(idempotencyKeys).where(selector);
    if (previous && previous.expiresAt > now) {
      if (previous.route !== route || !previous.requestHash.equals(hash))
        throw new HttpException({ code: 'IDEMPOTENCY_KEY_REUSED' }, 422);
      const response = previous.responseBody as BookingResultDto;
      const entry = await this.load(locked, response.id);
      if (portal) {
        if (entry.appointment.patientId !== input.patientId) notFound();
      } else requireAppointmentScope(locked, appointmentManage, this.selectionTarget(entry));
      if (input.override)
        requireAppointmentScope(locked, appointmentOverride, this.selectionTarget(entry));
      return { status: previous.responseStatus, body: response };
    }
    const target = await this.rules.target(
      locked,
      input,
      portal ? 'portal.appointment.book' : appointmentManage,
      !!input.override,
    );
    assertFutureStart(input.startsAt, now);
    if (portal && target.verification === 'pending')
      await this.checkPendingLimit(locked, input.patientId, now);
    const slot = await this.rules.evaluate(locked, target, input.startsAt, input.visitMode, {
      overrideMinutes: input.override?.durationMinutes,
    });
    if (slot.conflict) rejectBooking(slot.conflict);
    const row = await this.insertBooking(
      locked,
      input,
      slot.endsAt,
      undefined,
      portal ? 'portal' : 'staff',
    ).catch(propagateBookingError);
    await this.recordBooking(locked, row, meta, now, {
      overrideMinutes: input.override?.durationMinutes,
    });
    const body = result(row);
    const stored = {
      route,
      requestHash: hash,
      responseBody: body,
      responseStatus: 201,
      createdAt: now,
      expiresAt: new Date(now.getTime() + dayMs),
    } as const;
    const [saved] = await tx
      .insert(idempotencyKeys)
      .values({ organizationId: orgId, userId, key, ...stored })
      .onConflictDoUpdate({
        target: [idempotencyKeys.organizationId, idempotencyKeys.userId, idempotencyKeys.key],
        set: stored,
        setWhere: lte(idempotencyKeys.expiresAt, now),
      })
      .returning({ id: idempotencyKeys.id });
    if (!saved) throw new HttpException({ code: 'IDEMPOTENCY_KEY_REUSED' }, 422);
    return { status: stored.responseStatus, body };
  }

  // Only a portal booking invokes this under the organization lock, after replay.
  // Staff bookings count towards the total but staff can still book or move visits.
  private async checkPendingLimit({ tx, orgId }: TenantOperation, patientId: string, now: Date) {
    const held = await tx
      .select({ id: appointments.id })
      .from(appointments)
      .where(
        and(
          eq(appointments.organizationId, orgId),
          eq(appointments.patientId, patientId),
          gt(appointments.endsAt, now),
          inArray(appointments.status, ['scheduled', 'confirmed', 'checked_in', 'in_progress']),
        ),
      )
      .limit(3);
    if (held.length >= 3) throw new HttpException({ code: 'PENDING_BOOKING_LIMIT' }, 422);
  }

  private async insertBooking(
    { tx, orgId, userId }: TenantOperation,
    { patientId, doctorId, branchId, reason, startsAt, visitMode }: Booking,
    endsAt: Date,
    seriesId?: string,
    bookingChannel: 'staff' | 'portal' = 'staff',
  ) {
    const [row] = await tx
      .insert(appointments)
      .values({
        patientId,
        doctorId,
        branchId,
        reason: reason || null,
        startsAt,
        endsAt,
        visitMode,
        seriesId,
        organizationId: orgId,
        bookingChannel,
        bookedBy: userId,
      })
      .returning();
    return row;
  }

  private async recordBooking(
    actor: TenantOperation,
    row: Appointment,
    meta: RequestMeta,
    now: Date,
    {
      overrideMinutes,
      series,
    }: {
      overrideMinutes?: number;
      series?: DomainEvents['appointment.booked']['series'];
    },
  ) {
    await this.record(actor, row, 'appointment.booked', meta, { toStatus: row.status });
    if (overrideMinutes !== undefined)
      await this.record(actor, row, 'appointment.override_used', meta, {
        durationMinutes: overrideMinutes,
      });
    await this.events.emit(
      'appointment.booked',
      { orgId: actor.orgId, appointmentId: row.id, version: row.version, now, series },
      { ...meta, tx: actor.tx, actorUserId: actor.userId },
    );
  }

  private record(
    actor: TenantOperation,
    item: Appointment,
    action: string,
    meta: RequestMeta,
    details: Record<string, unknown>,
  ) {
    return this.audit.record(
      {
        ...meta,
        actorUserId: actor.userId,
        organizationId: actor.orgId,
        action,
        resourceType: 'appointment',
        resourceId: item.id,
        patientId: item.patientId,
        outcome: 'success',
        ...('patientId' in actor
          ? { actorRoles: ['patient'], metadata: details }
          : {
              metadata: {
                patientId: item.patientId,
                doctorId: item.doctorId,
                branchId: item.branchId,
                ...details,
              },
            }),
      },
      actor.tx,
    );
  }

  private async changeStatus(
    actor: TenantOperation,
    item: Appointment,
    to: keyof typeof transitionRules,
    meta: RequestMeta,
    now: Date,
    reasonCode?: CancellationCode,
    seriesCancellation?: DomainEvents['appointment.cancelled']['seriesCancellation'],
  ) {
    const { tx, orgId, userId } = actor;
    const [row] = await tx
      .update(appointments)
      .set({
        status: to,
        ...(to === 'cancelled'
          ? { cancelledAt: now, cancelledBy: userId, cancellationReason: reasonCode }
          : {}),
      })
      .where(and(eq(appointments.organizationId, orgId), eq(appointments.id, item.id)))
      .returning();
    await this.record(actor, row, `appointment.${transitionRules[to].action}`, meta, {
      fromStatus: item.status,
      toStatus: to,
      ...(reasonCode ? { reasonCode } : {}),
    });
    if (to === 'cancelled')
      await this.events.emit(
        'appointment.cancelled',
        {
          orgId,
          appointmentId: row.id,
          version: row.version,
          now,
          visitMode: row.visitMode,
          seriesCancellation,
        },
        { ...meta, tx, actorUserId: userId, afterCommit: actor.afterCommit },
      );
    if (to === 'completed' || to === 'no_show')
      await this.events.emit(
        to === 'completed' ? 'appointment.completed' : 'appointment.no_show',
        { orgId, appointmentId: row.id, version: row.version, now, visitMode: row.visitMode },
        { ...meta, tx, actorUserId: userId, afterCommit: actor.afterCommit },
      );
    return result(row);
  }

  private futureVisits(actor: TenantOperation, patientId: string, now: Date) {
    return and(
      eq(appointments.organizationId, actor.orgId),
      eq(appointments.patientId, patientId),
      inArray(appointments.status, movableStatuses),
      gt(appointments.startsAt, now),
    );
  }

  async cancellationPreview(actor: TenantOperation, patientId: string) {
    return actor.tx
      .select({
        startsAt: appointments.startsAt,
        timezone: branches.timezone,
        visitMode: appointments.visitMode,
      })
      .from(appointments)
      .innerJoin(
        branches,
        and(eq(branches.organizationId, actor.orgId), eq(branches.id, appointments.branchId)),
      )
      .where(this.futureVisits(actor, patientId, this.clock.now()))
      .orderBy(asc(appointments.startsAt));
  }

  async cancelForInactiveChart(actor: TenantOperation, patientId: string, meta: RequestMeta) {
    const now = this.clock.now();
    const visits = await actor.tx
      .select()
      .from(appointments)
      .where(this.futureVisits(actor, patientId, now))
      .orderBy(asc(appointments.id))
      .for('update');
    for (const visit of visits)
      await this.changeStatus(actor, visit, 'cancelled', meta, now, 'clinic_request');
  }

  async cancelForPatient(
    actor: TenantOperation & { patientId: string },
    id: string,
    meta: RequestMeta,
  ) {
    const [item] = await actor.tx
      .select()
      .from(appointments)
      .where(
        and(
          eq(appointments.organizationId, actor.orgId),
          eq(appointments.patientId, actor.patientId),
          eq(appointments.id, id),
        ),
      )
      .for('update');
    if (!item) notFound();
    const now = this.clock.now();
    if (!canPatientCancel(item, now))
      throw new HttpException({ code: 'CANCELLATION_WINDOW_CLOSED' }, 422);
    return this.changeStatus(actor, item, 'cancelled', meta, now, 'patient_request');
  }

  async startVisit(actor: TenantOperation, id: string, meta: RequestMeta) {
    const locked = await this.organization.lockForMember(actor, 'clinical.write');
    const entry = await this.load(locked, id);
    requireAppointmentScope(locked, 'clinical.write', this.selectionTarget(entry));
    await preventSelfAction(locked, entry.appointment.patientId, this.audit, 'encounter.open');
    if (entry.patientStatus !== 'active')
      throw new HttpException({ code: 'PATIENT_INACTIVE' }, 422);
    if (entry.appointment.status === 'in_progress')
      throw new HttpException({ code: 'ENCOUNTER_ALREADY_EXISTS' }, 409);
    const now = this.clock.now();
    if (entry.appointment.visitMode === 'video') {
      assertStatus(entry.appointment.status, ['scheduled', 'confirmed', 'checked_in']);
      await startVideoSession(locked, id, now);
    } else {
      assertStatus(entry.appointment.status, transitionRules.in_progress.from);
    }
    await this.changeStatus(locked, entry.appointment, 'in_progress', meta, now);
    return { appointment: entry.appointment, now };
  }

  async transition(
    actor: TenantOperation,
    id: string,
    to: Exclude<keyof typeof transitionRules, 'in_progress'>,
    meta: RequestMeta,
    reasonCode?: CancellationCode,
  ) {
    const { permission, from } = transitionRules[to];
    const locked = await this.organization.lockForMember(actor, permission);
    const entry = await this.load(locked, id);
    requireAppointmentScope(locked, permission, this.selectionTarget(entry));
    if (to === 'checked_in' && entry.patientStatus !== 'active')
      throw new HttpException({ code: 'PATIENT_INACTIVE' }, 422);
    if (to === 'checked_in' && entry.appointment.visitMode === 'video')
      throw new HttpException({ code: 'INVALID_TRANSITION' }, 409);
    assertStatus(entry.appointment.status, from);
    const now = this.clock.now();
    if (to === 'no_show' && now <= entry.appointment.startsAt)
      throw new HttpException({ code: 'INVALID_TRANSITION' }, 409);
    return this.changeStatus(locked, entry.appointment, to, meta, now, reasonCode);
  }

  async reschedule(
    actor: TenantOperation,
    id: string,
    version: number,
    input: Reschedule,
    meta: RequestMeta,
  ) {
    const locked = await this.organization.lockForMember(actor, appointmentManage);
    const { tx, orgId, userId } = locked;
    const entry = await this.load(locked, id);
    const item = entry.appointment;
    requireAppointmentScope(locked, appointmentManage, this.selectionTarget(entry));
    if (item.version !== version) throw new HttpException({ code: 'VERSION_CONFLICT' }, 409);
    assertStatus(item.status, movableStatuses);
    const target = await this.rules.target(locked, item, appointmentManage, !!input.override);
    assertFutureStart(input.startsAt, this.clock.now());
    const visitMode = input.visitMode ?? item.visitMode;
    const slot = await this.rules.evaluate(locked, target, input.startsAt, visitMode, {
      excludeId: id,
      overrideMinutes: input.override?.durationMinutes,
    });
    if (slot.conflict) rejectBooking(slot.conflict);
    const [row] = await tx
      .update(appointments)
      .set({
        startsAt: input.startsAt,
        endsAt: slot.endsAt,
        visitMode,
        version: version + 1,
      })
      .where(
        and(
          eq(appointments.organizationId, orgId),
          eq(appointments.id, id),
          eq(appointments.version, version),
        ),
      )
      .returning()
      .catch(propagateBookingError);
    if (!row) throw new HttpException({ code: 'VERSION_CONFLICT' }, 409);
    await this.record(locked, row, 'appointment.rescheduled', meta, {
      version: row.version,
      fromStatus: item.status,
      toStatus: row.status,
    });
    if (input.override)
      await this.record(locked, row, 'appointment.override_used', meta, {
        durationMinutes: input.override.durationMinutes,
      });
    await this.events.emit(
      'appointment.rescheduled',
      {
        orgId,
        appointmentId: id,
        version: row.version,
        previousVersion: version,
        previousVisitMode: item.visitMode,
        now: this.clock.now(),
      },
      { ...meta, tx, actorUserId: userId, afterCommit: locked.afterCommit },
    );
    return result(row);
  }

  async createSeries(actor: TenantOperation, input: SeriesBooking, meta: RequestMeta) {
    const locked = await this.organization.lockForMember(actor, seriesManage);
    const { tx, orgId, userId } = locked;
    const target = await this.rules.target(locked, input, seriesManage);
    assertFutureStart(input.firstStartsAt, this.clock.now());
    const conflicts: { startsAt: Date; reason: ConflictReason }[] = [];
    const slots: { startsAt: Date; endsAt: Date }[] = [];
    let durationMinutes: number | undefined;
    for (const { startsAt, gap } of seriesStarts(
      input.firstStartsAt,
      target.timezone,
      input.occurrences,
      input.frequency === 'weekly' ? 1 : 2,
    )) {
      const evaluated = gap
        ? { conflict: 'outside_availability' as const }
        : await this.rules.evaluate(locked, target, startsAt, input.visitMode, { durationMinutes });
      if ('durationMinutes' in evaluated) durationMinutes ??= evaluated.durationMinutes;
      if (evaluated.conflict) conflicts.push({ startsAt, reason: evaluated.conflict });
      else slots.push({ startsAt, endsAt: evaluated.endsAt });
    }
    if (conflicts.length) throw new HttpException({ code: 'SERIES_CONFLICT', conflicts }, 409);
    if (durationMinutes === undefined) throw new Error('Series has no bookable occurrences');
    const [series] = await tx
      .insert(appointmentSeries)
      .values({
        organizationId: orgId,
        createdBy: userId,
        branchId: input.branchId,
        doctorId: input.doctorId,
        patientId: input.patientId,
        frequency: input.frequency,
        occurrences: input.occurrences,
        firstStartsAt: input.firstStartsAt,
        durationMinutes,
        visitMode: input.visitMode,
      })
      .returning({ id: appointmentSeries.id });
    const booked: BookingResultDto[] = [];
    const confirmationStarts = slots.map(({ startsAt }) => startsAt);
    const now = this.clock.now();
    for (const { startsAt, endsAt } of slots) {
      // Savepoints allow collecting every exclusion conflict before rolling back the whole series.
      let row: Appointment;
      try {
        row = await tx.transaction((savepoint) =>
          this.insertBooking(
            { ...locked, tx: savepoint },
            { ...input, startsAt },
            endsAt,
            series.id,
          ),
        );
      } catch (error) {
        const reason = exclusionConflict(error);
        if (!reason) throw error;
        conflicts.push({ startsAt, reason });
        continue;
      }
      await this.recordBooking(locked, row, meta, now, {
        series: {
          id: series.id,
          confirmationStarts: booked.length === 0 ? confirmationStarts : undefined,
        },
      });
      booked.push(result(row));
    }
    if (conflicts.length) throw new HttpException({ code: 'SERIES_CONFLICT', conflicts }, 409);
    await this.audit.record(
      {
        ...meta,
        actorUserId: userId,
        organizationId: orgId,
        action: 'appointment_series.created',
        resourceType: 'appointment_series',
        resourceId: series.id,
        patientId: input.patientId,
        outcome: 'success',
        metadata: { occurrences: booked.length },
      },
      tx,
    );
    return { id: series.id, appointments: booked };
  }

  async cancelSeries(
    actor: TenantOperation,
    id: string,
    reasonCode: CancellationCode,
    meta: RequestMeta,
  ) {
    const locked = await this.organization.lockForMember(actor, seriesManage);
    const { tx, orgId, userId } = locked;
    const [series] = await tx
      .select({ series: appointmentSeries, doctorUserId: doctors.userId })
      .from(appointmentSeries)
      .innerJoin(
        doctors,
        and(eq(doctors.organizationId, orgId), eq(doctors.id, appointmentSeries.doctorId)),
      )
      .where(and(eq(appointmentSeries.organizationId, orgId), eq(appointmentSeries.id, id)));
    if (!series) notFound();
    requireAppointmentScope(locked, seriesManage, {
      ...series.series,
      doctorUserId: series.doctorUserId,
    });
    if (series.series.status !== 'active')
      throw new HttpException({ code: 'INVALID_TRANSITION' }, 409);
    const now = this.clock.now();
    const future = await tx
      .select()
      .from(appointments)
      .where(
        and(
          eq(appointments.organizationId, orgId),
          eq(appointments.seriesId, id),
          gt(appointments.startsAt, now),
          inArray(appointments.status, movableStatuses),
        ),
      );
    const appointmentIds = future.map(({ id }) => id);
    for (const [index, item] of future.entries())
      await this.changeStatus(locked, item, 'cancelled', meta, now, reasonCode, {
        id,
        appointmentIds: index === 0 ? appointmentIds : undefined,
      });
    await tx
      .update(appointmentSeries)
      .set({ status: 'cancelled' })
      .where(
        and(
          eq(appointmentSeries.organizationId, orgId),
          eq(appointmentSeries.id, id),
          ne(appointmentSeries.status, 'cancelled'),
        ),
      );
    await this.audit.record(
      {
        ...meta,
        actorUserId: userId,
        organizationId: orgId,
        action: 'appointment_series.cancelled',
        resourceType: 'appointment_series',
        resourceId: id,
        patientId: series.series.patientId,
        outcome: 'success',
        metadata: {
          fromStatus: 'active',
          toStatus: 'cancelled',
          reasonCode,
          cancelledCount: future.length,
        },
      },
      tx,
    );
    return { id, cancelledCount: future.length };
  }
}

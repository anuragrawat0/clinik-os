import { hasScope, rolePermissions, type Permission } from '@clinik/shared';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { and, DrizzleQueryError, eq, ne, or } from 'drizzle-orm';
import { DateTime } from 'luxon';
import { coversBranch, forbidden, notFound, ownsResource } from '../../core/access/access';
import { doctors, patients } from '../../core/db/schema/m2a';
import { appointments } from '../../core/db/schema/m2c';
import type { TenantOperation } from '../../core/tenancy-context/request-transaction';
import { OrganizationService } from '../tenancy';
import type { Booking, ConflictReason } from './appointment.dto';
import { appointmentTimesOverlap, blockedAppointmentTimes } from './appointment-intervals';
import { AvailabilityService } from './availability.service';
import type { BookableMode } from './slot-engine';

export const appointmentRead = 'appointment.read';
export const appointmentManage = 'appointment.manage';
export const appointmentOverride = 'appointment.override_availability';
export const seriesManage = 'appointment.series.manage';
const minuteMs = 60_000;

type Target = { doctorId: string; doctorUserId: string; branchId: string };

export function ownsAppointment(actor: TenantOperation, permission: Permission, target: Target) {
  return (
    actor.roles.some(({ role }) => hasScope(rolePermissions[role][permission], 'Own')) &&
    ownsResource(
      {
        userId: actor.userId,
        doctorId: target.doctorUserId === actor.userId ? target.doctorId : null,
      },
      target,
    )
  );
}

export function requireAppointmentScope(
  actor: TenantOperation,
  permission: Permission,
  target: Target,
) {
  if (
    !coversBranch(actor, permission, target.branchId) &&
    !ownsAppointment(actor, permission, target)
  )
    forbidden();
}

export function exclusionConflict(error: unknown): ConflictReason | undefined {
  const pg = error instanceof DrizzleQueryError ? error.cause : error;
  if (
    !pg ||
    typeof pg !== 'object' ||
    !('code' in pg) ||
    pg.code !== '23P01' ||
    !('constraint' in pg)
  )
    return undefined;
  if (pg.constraint === 'appointments_no_doctor_overlap') return 'slot_taken';
  if (pg.constraint === 'appointments_no_patient_overlap') return 'patient_busy';
  return undefined;
}

const conflictCodes: Record<ConflictReason, string> = {
  slot_taken: 'SLOT_TAKEN',
  patient_busy: 'PATIENT_DOUBLE_BOOKED',
  outside_availability: 'OUTSIDE_AVAILABILITY',
};

export function rejectBooking(reason: ConflictReason): never {
  throw new HttpException({ code: conflictCodes[reason] }, 409);
}

export function propagateBookingError(error: unknown): never {
  const conflict = exclusionConflict(error);
  if (conflict) rejectBooking(conflict);
  throw error;
}

type BookingTarget = Pick<Booking, 'doctorId' | 'patientId' | 'branchId'>;

@Injectable()
export class AppointmentRules {
  constructor(
    @Inject(OrganizationService) private readonly organization: OrganizationService,
    @Inject(AvailabilityService) private readonly availability: AvailabilityService,
  ) {}

  async target(
    actor: TenantOperation,
    ids: BookingTarget,
    permission: Permission,
    override = false,
  ) {
    const { tx, orgId } = actor;
    const [doctor] = await tx
      .select()
      .from(doctors)
      .where(and(eq(doctors.organizationId, orgId), eq(doctors.id, ids.doctorId)));
    if (!doctor) notFound();
    const target = { ...ids, doctorUserId: doctor.userId };
    if (permission !== 'portal.appointment.book')
      requireAppointmentScope(actor, permission, target);
    if (override) requireAppointmentScope(actor, appointmentOverride, target);
    const [patient] = await tx
      .select({ status: patients.status, verification: patients.verificationStatus })
      .from(patients)
      .where(and(eq(patients.organizationId, orgId), eq(patients.id, ids.patientId)))
      .for('share');
    if (!patient) notFound();
    if (patient.status !== 'active') throw new HttpException({ code: 'PATIENT_INACTIVE' }, 422);
    const branch = await this.organization.getBranch(actor, ids.branchId, true);
    if (branch.status !== 'active') throw new HttpException({ code: 'BRANCH_INACTIVE' }, 422);
    if (!doctor.isActive) throw new HttpException({ code: 'DOCTOR_INACTIVE' }, 422);
    const assignments = await this.organization.findActiveMemberRoles(actor, doctor.userId);
    if (!assignments?.some(({ role, branchId }) => role === 'doctor' && branchId === ids.branchId))
      throw new HttpException({ code: 'DOCTOR_NOT_AT_BRANCH' }, 422);
    return { ...target, timezone: branch.timezone, doctor, verification: patient.verification };
  }

  async evaluate(
    actor: TenantOperation,
    target: Awaited<ReturnType<AppointmentRules['target']>>,
    startsAt: Date,
    mode: BookableMode,
    options: { overrideMinutes?: number; durationMinutes?: number; excludeId?: string } = {},
  ): Promise<
    | { endsAt: Date; durationMinutes: number; conflict?: 'slot_taken' | 'patient_busy' }
    | { conflict: 'outside_availability' }
  > {
    let durationMinutes = options.overrideMinutes;
    if (durationMinutes === undefined) {
      const to = new Date(startsAt.getTime() + 240 * minuteMs);
      const matchesStart = (slot: { startsAt: Date; endsAt: Date }) =>
        slot.startsAt.getTime() === startsAt.getTime() &&
        (options.durationMinutes === undefined ||
          slot.endsAt.getTime() - startsAt.getTime() === options.durationMinutes * minuteMs);
      const query = { from: startsAt, to, mode };
      const { excludeId } = options;
      const freeSlots = await this.availability.freeSlots(
        actor,
        target.doctor,
        target.branchId,
        target.timezone,
        query,
        { excludeId },
      );
      const slot =
        freeSlots.find(matchesStart) ??
        (
          await this.availability.freeSlots(
            actor,
            target.doctor,
            target.branchId,
            target.timezone,
            query,
            { ignoreBookings: true },
          )
        ).find(matchesStart);
      if (!slot) return { conflict: 'outside_availability' };
      durationMinutes = (slot.endsAt.getTime() - startsAt.getTime()) / minuteMs;
    }
    const endsAt = new Date(startsAt.getTime() + durationMinutes * minuteMs);
    const overlaps = await actor.tx
      .select({ doctorId: appointments.doctorId, patientId: appointments.patientId })
      .from(appointments)
      .where(
        and(
          eq(appointments.organizationId, actor.orgId),
          blockedAppointmentTimes(),
          appointmentTimesOverlap(startsAt, endsAt),
          or(
            eq(appointments.doctorId, target.doctorId),
            eq(appointments.patientId, target.patientId),
          ),
          options.excludeId ? ne(appointments.id, options.excludeId) : undefined,
        ),
      );
    const conflict = overlaps.some(({ doctorId }) => doctorId === target.doctorId)
      ? 'slot_taken'
      : overlaps.length
        ? 'patient_busy'
        : undefined;
    return { endsAt, durationMinutes, conflict };
  }
}

export function seriesStarts(first: Date, timezone: string, occurrences: number, weeks: number) {
  const wall = DateTime.fromJSDate(first, { zone: timezone }).setZone('utc', {
    keepLocalTime: true,
  });
  return Array.from({ length: occurrences }, (_, index) => {
    if (index === 0) return { startsAt: first, gap: false };
    const local = wall.plus({ weeks: index * weeks });
    const zoned = local.setZone(timezone, { keepLocalTime: true });
    return {
      startsAt: new Date(Math.min(...zoned.getPossibleOffsets().map((value) => value.toMillis()))),
      gap: zoned.setZone('utc', { keepLocalTime: true }).toMillis() !== local.toMillis(),
    };
  });
}

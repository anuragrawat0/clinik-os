import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';
import { appointmentModes, appointmentStatuses, seriesFrequencies } from '../../core/db/schema/m2c';
import { availabilityRangeMs } from './slot-engine';

const id = z.guid().toLowerCase();
const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const mode = z.enum(appointmentModes);
const duration = z.number().int().min(5).max(240);
const override = z.strictObject({ durationMinutes: duration });
const parties = {
  patientId: id,
  doctorId: id,
  branchId: id,
  visitMode: mode,
  reason: z.string().trim().max(500).optional(),
};
export const cancellationCodes = [
  'patient_request',
  'clinic_request',
  'doctor_unavailable',
  'other',
] as const;
export const conflictReasons = ['slot_taken', 'patient_busy', 'outside_availability'] as const;
export const bookingInput = z.strictObject({
  ...parties,
  startsAt: instant,
  override: override.optional(),
});
export const seriesInput = z.strictObject({
  ...parties,
  firstStartsAt: instant,
  frequency: z.enum(seriesFrequencies),
  occurrences: z.number().int().min(2).max(12),
});
export const rescheduleInput = z.strictObject({
  startsAt: instant,
  visitMode: mode.optional(),
  override: override.optional(),
});
export const cancellationInput = z.strictObject({ reasonCode: z.enum(cancellationCodes) });
export const futureScope = z.strictObject({ scope: z.literal('future') });
export const appointmentQuery = z
  .strictObject({
    branchId: id.optional(),
    doctorId: id.optional(),
    patientId: id.optional(),
    from: instant,
    to: instant,
    status: z.enum(appointmentStatuses).optional(),
  })
  .refine(
    ({ from, to }) =>
      from instanceof Date &&
      to instanceof Date &&
      from < to &&
      to.getTime() - from.getTime() <= availabilityRangeMs,
  );
export const keyInput = z.string().regex(/^[!-~]{8,128}$/);
export const versionInput = z
  .string()
  .regex(/^[1-9][0-9]{0,9}$/)
  .transform(Number)
  .refine((value) => value <= 2147483647);

export type Booking = z.output<typeof bookingInput>;
export type SeriesBooking = z.output<typeof seriesInput>;
export type Reschedule = z.output<typeof rescheduleInput>;
export type AppointmentQuery = z.output<typeof appointmentQuery>;
export type CancellationCode = (typeof cancellationCodes)[number];
export type ConflictReason = (typeof conflictReasons)[number];
type Mode = (typeof appointmentModes)[number];
type Status = (typeof appointmentStatuses)[number];

class BookingPartiesDto {
  @ApiProperty({ type: String, format: 'uuid' }) patientId!: string;
  @ApiProperty({ type: String, format: 'uuid' }) doctorId!: string;
  @ApiProperty({ type: String, format: 'uuid' }) branchId!: string;
  @ApiProperty({ enum: appointmentModes }) visitMode!: Mode;
  @ApiPropertyOptional({ type: String, maxLength: 500 }) reason?: string;
}

class OverrideDto {
  @ApiProperty({ type: 'integer', minimum: 5, maximum: 240 }) durationMinutes!: number;
}

export class BookingDto extends BookingPartiesDto {
  @ApiProperty({ type: String, format: 'date-time' }) startsAt!: Date;
  @ApiPropertyOptional({ type: OverrideDto }) override?: OverrideDto;
}

export class SeriesBookingDto extends BookingPartiesDto {
  @ApiProperty({ type: String, format: 'date-time' }) firstStartsAt!: Date;
  @ApiProperty({ enum: seriesFrequencies }) frequency!: SeriesBooking['frequency'];
  @ApiProperty({ type: 'integer', minimum: 2, maximum: 12 }) occurrences!: number;
}

export class RescheduleDto {
  @ApiProperty({ type: String, format: 'date-time' }) startsAt!: Date;
  @ApiPropertyOptional({ enum: appointmentModes }) visitMode?: Mode;
  @ApiPropertyOptional({ type: OverrideDto }) override?: OverrideDto;
}

export class CancellationDto {
  @ApiProperty({ enum: cancellationCodes }) reasonCode!: CancellationCode;
}

export class BookingResultDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ enum: appointmentStatuses }) status!: Status;
  @ApiProperty({ type: 'integer' }) version!: number;
}

export class AppointmentDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'uuid' }) doctorId!: string;
  @ApiProperty({ type: String, format: 'uuid' }) branchId!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) patientId!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) seriesId!: string | null;
  @ApiProperty({ type: String }) patientName!: string;
  @ApiProperty({ type: String }) doctorName!: string;
  @ApiProperty({ type: String }) branchName!: string;
  @ApiProperty({ type: String }) timezone!: string;
  @ApiProperty({ enum: appointmentModes, nullable: true }) visitMode!: Mode | null;
  @ApiProperty({ enum: appointmentStatuses }) status!: Status;
  @ApiProperty({ type: String, format: 'date-time' }) startsAt!: Date;
  @ApiProperty({ type: String, format: 'date-time' }) endsAt!: Date;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty({ type: 'integer', nullable: true }) version!: number | null;
}

export class SeriesResultDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: [BookingResultDto] }) appointments!: BookingResultDto[];
}

export class SeriesCancelledDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: 'integer' }) cancelledCount!: number;
}

class SeriesConflictDto {
  @ApiProperty({ type: String, format: 'date-time' }) startsAt!: Date;
  @ApiProperty({ enum: conflictReasons }) reason!: ConflictReason;
}

export class SeriesConflictProblemDto {
  @ApiProperty({ type: String, example: 'SERIES_CONFLICT' }) code!: string;
  @ApiProperty({ type: [SeriesConflictDto] }) conflicts!: SeriesConflictDto[];
}

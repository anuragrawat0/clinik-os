import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';
import { exceptionKinds, visitModes } from '../../core/db/schema/m2b';
import { availabilityRangeMs, bookableModes, type BookableMode } from './slot-engine';

const id = z.guid().toLowerCase();
const localDate = z.iso.date().refine((value) => !value.startsWith('0000'));
const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const validRange = (from: Date, to: Date) =>
  from instanceof Date &&
  to instanceof Date &&
  from < to &&
  to.getTime() - from.getTime() <= availabilityRangeMs;

export const ruleQueryInput = z.strictObject({ branchId: id, on: localDate });
const ruleBlock = z
  .strictObject({
    isoWeekday: z.number().int().min(1).max(7),
    startMinute: z.number().int().min(0).max(1439),
    endMinute: z.number().int().min(1).max(1440),
    slotMinutes: z.number().int().min(5).max(240),
    visitMode: z.enum(visitModes),
  })
  .refine(({ startMinute, endMinute }) => endMinute > startMinute);

export const replaceRulesInput = z.strictObject({
  branchId: id,
  effectiveFrom: localDate,
  rules: z.array(ruleBlock),
});

export const exceptionQueryInput = z.union([
  z.strictObject({ from: instant, to: instant }).refine(({ from, to }) => validRange(from, to)),
  z.strictObject({}),
]);

export const newExceptionInput = z
  .strictObject({
    branchId: id.nullable().optional(),
    kind: z.enum(exceptionKinds),
    startsAt: instant,
    endsAt: instant,
    reason: z.string().trim().max(500).optional(),
  })
  .refine(
    ({ kind, branchId, startsAt, endsAt }) =>
      (kind !== 'extra' || branchId != null) && validRange(startsAt, endsAt),
  );

export const slotQueryInput = z
  .strictObject({
    doctorId: id,
    from: instant,
    to: instant,
    mode: z.enum(bookableModes).optional(),
  })
  .refine(({ from, to }) => validRange(from, to));

export type RuleQuery = z.output<typeof ruleQueryInput>;
export type ReplaceRules = z.output<typeof replaceRulesInput>;
export type ExceptionQuery = { from?: Date; to?: Date };
export type NewException = z.output<typeof newExceptionInput>;
export type SlotQuery = z.output<typeof slotQueryInput>;

class RuleBlockDto {
  @ApiProperty({ type: 'integer', minimum: 1, maximum: 7 }) isoWeekday!: number;
  @ApiProperty({ type: 'integer', minimum: 0, maximum: 1439 }) startMinute!: number;
  @ApiProperty({ type: 'integer', minimum: 1, maximum: 1440 }) endMinute!: number;
  @ApiProperty({ type: 'integer', minimum: 5, maximum: 240 }) slotMinutes!: number;
  @ApiProperty({ enum: visitModes }) visitMode!: (typeof visitModes)[number];
}

export class ReplaceRulesDto {
  @ApiProperty({ type: String, format: 'uuid' }) branchId!: string;
  @ApiProperty({ type: String, format: 'date' }) effectiveFrom!: string;
  @ApiProperty({ type: [RuleBlockDto] }) rules!: RuleBlockDto[];
}

export class AvailabilityRuleDto extends RuleBlockDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'uuid' }) branchId!: string;
  @ApiProperty({ type: String, format: 'date' }) effectiveFrom!: string;
  @ApiProperty({ type: String, format: 'date', nullable: true }) effectiveTo!: string | null;
}

export class NewExceptionDto {
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Required for extra hours.',
  })
  branchId?: string | null;
  @ApiProperty({ enum: exceptionKinds }) kind!: (typeof exceptionKinds)[number];
  @ApiProperty({ type: String, format: 'date-time' }) startsAt!: Date;
  @ApiProperty({ type: String, format: 'date-time' }) endsAt!: Date;
  @ApiPropertyOptional({ type: String, maxLength: 500 }) reason?: string;
}

export class AvailabilityExceptionDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) branchId!: string | null;
  @ApiProperty({ enum: exceptionKinds }) kind!: (typeof exceptionKinds)[number];
  @ApiProperty({ type: String, format: 'date-time' }) startsAt!: Date;
  @ApiProperty({ type: String, format: 'date-time' }) endsAt!: Date;
  @ApiProperty({ type: String, nullable: true, maxLength: 500 }) reason!: string | null;
}

class SlotDto {
  @ApiProperty({ type: String, format: 'date-time' }) startsAt!: Date;
  @ApiProperty({ type: String, format: 'date-time' }) endsAt!: Date;
  @ApiProperty({ enum: bookableModes, isArray: true }) visitModes!: BookableMode[];
}

export class SlotsDto {
  @ApiProperty({ type: [SlotDto] }) items!: SlotDto[];
}

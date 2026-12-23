import {
  displayName,
  patientDateOfBirth,
  patientEmail,
  optionalPhoneInput,
  nonDuplicatePatientReasonCode,
  sexAtBirth,
  sexAtBirthValues,
} from '@clinik/shared';
import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
  PartialType,
  PickType,
} from '@nestjs/swagger';
import { z } from 'zod';

export const patientStatuses = ['active', 'inactive', 'deceased'] as const;
export const verificationStatuses = ['pending', 'verified'] as const;
export const policyStatuses = ['active', 'inactive'] as const;
const guid = z.guid().toLowerCase();
const name = displayName.refine((value) => value.length <= 100);
const shortText = z.string().trim().min(1).max(200);
const nullableText = shortText.nullable().optional();

function demographics(today: string) {
  return z.strictObject({
    firstName: name,
    lastName: name,
    dateOfBirth: patientDateOfBirth(today),
    sexAtBirth: sexAtBirth.nullable().optional(),
    gender: nullableText,
    email: patientEmail.nullable().optional(),
    phone: optionalPhoneInput.nullable().optional(),
    addressLine1: nullableText,
    addressLine2: nullableText,
    city: nullableText,
    region: nullableText,
    postalCode: nullableText,
    country: z
      .string()
      .regex(/^[A-Za-z]{2}$/)
      .toUpperCase()
      .nullable()
      .optional(),
    preferredBranchId: guid.nullable().optional(),
  });
}

export const createPatientInput = (today: string) =>
  demographics(today).extend({
    acknowledgeDuplicates: z.boolean().default(false),
  });
export const updatePatientInput = (today: string) =>
  demographics(today)
    .partial()
    .refine((data) => Object.keys(data).length > 0);
export const patientSearchInput = (today: string) =>
  z.strictObject({
    q: displayName.refine((value) => value.length <= 200).optional(),
    dob: patientDateOfBirth(today).optional(),
    verification: z.enum(verificationStatuses).optional(),
    status: z.enum(patientStatuses).optional(),
    cursor: z.string().optional(),
    limit: z.number().int().min(1).max(100).default(50),
  });

export type NewPatient = z.infer<ReturnType<typeof createPatientInput>>;

export const duplicateMatchCap = 10;

export const policyInput = z.strictObject({
  payerName: displayName.refine((value) => value.length <= 200),
  planName: nullableText,
  memberId: shortText,
  groupNumber: nullableText,
  validFrom: z.iso.date().nullable().optional(),
  validTo: z.iso.date().nullable().optional(),
  isPrimary: z.boolean().optional(),
  status: z.enum(policyStatuses).optional(),
});
export const policyPatchInput = policyInput
  .partial()
  .refine((data) => Object.keys(data).length > 0);
export type NewPolicy = z.infer<typeof policyInput>;
export type PolicyPatch = z.infer<typeof policyPatchInput>;

export class DemographicsDto {
  @ApiProperty({ type: String, maxLength: 100 }) declare firstName: string;
  @ApiProperty({ type: String, maxLength: 100 }) declare lastName: string;
  @ApiProperty({ type: String, format: 'date' }) declare dateOfBirth: string;
  @ApiPropertyOptional({ type: String, enum: sexAtBirthValues, nullable: true })
  declare sexAtBirth?: (typeof sexAtBirthValues)[number] | null;
  @ApiPropertyOptional({ type: String, nullable: true }) declare gender?: string | null;
  @ApiPropertyOptional({ type: String, format: 'email', nullable: true }) declare email?:
    string | null;
  @ApiPropertyOptional({ type: String, example: '+1 (202) 555-0101', nullable: true })
  declare phone?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) declare addressLine1?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) declare addressLine2?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) declare city?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) declare region?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) declare postalCode?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, minLength: 2, maxLength: 2 })
  declare country?: string | null;
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  declare preferredBranchId?: string | null;
}
export class PatientCreateDto extends DemographicsDto {
  @ApiPropertyOptional({ type: Boolean, default: false }) declare acknowledgeDuplicates?: boolean;
}
export class PatientPatchDto extends PartialType(DemographicsDto) {}
class CancellationVisitDto {
  @ApiProperty({ type: Date }) startsAt!: Date;
  @ApiProperty({ type: String }) timezone!: string;
  @ApiProperty({ enum: ['video', 'in_person'] }) visitMode!: 'video' | 'in_person';
}
export class PatientDto extends DemographicsDto {
  @ApiPropertyOptional({ type: [CancellationVisitDto] })
  cancellationVisits?: CancellationVisitDto[];
  @ApiPropertyOptional({
    type: String,
    example: '+12025550101',
    pattern: '^\\+[1-9]\\d{6,14}$',
    nullable: true,
  })
  declare phone?: string | null;
  @ApiProperty({ type: String, format: 'uuid' }) declare id: string;
  @ApiProperty({ type: String, format: 'uuid' }) declare organizationId: string;
  @ApiProperty({ type: String, pattern: '^MRN-\\d{6}$' }) declare mrn: string;
  @ApiProperty({ type: String, enum: patientStatuses })
  declare status: (typeof patientStatuses)[number];
  @ApiProperty({ type: String, enum: verificationStatuses })
  declare verificationStatus: (typeof verificationStatuses)[number];
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  declare verifiedAt: Date | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) declare verifiedBy: string | null;
  @ApiProperty({ type: String, enum: ['manual', 'portal', 'synthea'] })
  declare sourceSystem: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  declare deceasedAt: Date | null;
  @ApiProperty({ type: String, format: 'date-time' }) declare createdAt: Date;
  @ApiProperty({ type: String, format: 'date-time' }) declare updatedAt: Date;
}

export class PatientPageDto {
  @ApiProperty({ type: [PatientDto] }) declare items: PatientDto[];
  @ApiProperty({ type: String, nullable: true }) declare nextCursor: string | null;
}

export class PatientSearchDto {
  @ApiPropertyOptional({ type: String, maxLength: 200 }) declare q?: string;
  @ApiPropertyOptional({ type: String, format: 'date' }) declare dob?: string;
  @ApiPropertyOptional({ type: String, enum: verificationStatuses })
  declare verification?: (typeof verificationStatuses)[number];
  @ApiPropertyOptional({ type: String, enum: patientStatuses })
  declare status?: (typeof patientStatuses)[number];
  @ApiPropertyOptional({ type: String }) declare cursor?: string;
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 100, default: 50 })
  declare limit?: number;
}

export const duplicateReasons = ['name', 'email', 'phone'] as const;
export type DuplicateReason = (typeof duplicateReasons)[number];
export class DuplicateMatchDto extends PickType(PatientDto, [
  'id',
  'mrn',
  'firstName',
  'lastName',
  'dateOfBirth',
  'status',
]) {
  @ApiProperty({ type: String, enum: duplicateReasons, isArray: true })
  declare reasons: DuplicateReason[];
}
export class DuplicatePageDto {
  @ApiProperty({ type: [DuplicateMatchDto], maxItems: duplicateMatchCap })
  declare items: DuplicateMatchDto[];
  @ApiProperty({ type: String, nullable: true }) declare nextCursor: string | null;
  @ApiProperty({ type: Boolean }) declare truncated: boolean;
}
export class DuplicateProblemDto {
  @ApiProperty({ type: String, enum: ['POSSIBLE_DUPLICATE'] }) declare code: 'POSSIBLE_DUPLICATE';
  @ApiProperty({ type: 'integer', enum: [409] }) declare status: 409;
  @ApiProperty({ type: String }) declare type: string;
  @ApiProperty({ type: String }) declare title: string;
  @ApiProperty({ type: String }) declare detail: string;
  @ApiProperty({ type: String }) declare instance: string;
  @ApiPropertyOptional({ type: String }) declare requestId?: string;
  @ApiProperty({ type: [DuplicateMatchDto], maxItems: duplicateMatchCap })
  declare matches: DuplicateMatchDto[];
  @ApiProperty({ type: Boolean }) declare truncated: boolean;
}
export class MarkDuplicateDto {
  @ApiProperty({ type: String, format: 'uuid' }) declare existingPatientId: string;
}
export class DeactivateReasonDto {
  @ApiProperty({ type: String, enum: nonDuplicatePatientReasonCode.options })
  declare reasonCode: (typeof nonDuplicatePatientReasonCode.options)[number];
}
export class DeactivateDuplicateDto extends MarkDuplicateDto {
  @ApiProperty({ type: String, enum: ['duplicate_of_existing'] })
  declare reasonCode: 'duplicate_of_existing';
}

class PolicyFieldsDto {
  @ApiProperty({ type: String, maxLength: 200 }) declare payerName: string;
  @ApiProperty({ type: String, maxLength: 200 }) declare memberId: string;
  @ApiPropertyOptional({ type: String, nullable: true }) declare planName?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) declare groupNumber?: string | null;
  @ApiPropertyOptional({ type: String, format: 'date', nullable: true }) declare validFrom?:
    string | null;
  @ApiPropertyOptional({ type: String, format: 'date', nullable: true }) declare validTo?:
    string | null;
}
class PolicyStateDto {
  @ApiProperty({ type: Boolean, default: false }) declare isPrimary: boolean;
  @ApiProperty({ type: String, enum: policyStatuses, default: 'active' })
  declare status: (typeof policyStatuses)[number];
}
export class CreatePolicyDto extends IntersectionType(
  PolicyFieldsDto,
  PartialType(PolicyStateDto),
) {}
export class PatchPolicyDto extends PartialType(CreatePolicyDto) {}
export class PolicyDto extends IntersectionType(PolicyFieldsDto, PolicyStateDto) {
  @ApiProperty({ type: String, format: 'uuid' }) declare id: string;
  @ApiProperty({ type: String, format: 'uuid' }) declare organizationId: string;
  @ApiProperty({ type: String, format: 'uuid' }) declare patientId: string;
  @ApiProperty({ type: String, format: 'date-time' }) declare createdAt: Date;
  @ApiProperty({ type: String, format: 'date-time' }) declare updatedAt: Date;
}
export class PolicyPageDto {
  @ApiProperty({ type: [PolicyDto] }) declare items: PolicyDto[];
  @ApiProperty({ type: String, nullable: true }) declare nextCursor: string | null;
}

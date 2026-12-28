import { diagnosisCorrectionReasons } from '@clinik/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ChartObservationDto } from './lab.dto';
import {
  encounterTypes,
  encounterStatuses,
  soapStatuses,
  diagnosisSystems,
  diagnosisClinicalStatuses,
  diagnosisVerificationStatuses,
  allergySystems,
  allergyCategories,
  allergyCriticalities,
  allergyStatuses,
  medicationSystems,
  prescriptionStatuses,
} from '../../core/db/schema/m3a';

export class EncounterOpenedDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;
  @ApiProperty({ type: String, format: 'uuid' })
  patientId!: string;
}

export class EncounterDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;
  @ApiProperty({ type: String, format: 'uuid' })
  patientId!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  doctorId!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  branchId!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  appointmentId!: string | null;
  @ApiProperty({ enum: encounterTypes })
  encounterType!: (typeof encounterTypes)[number];
  @ApiProperty({ enum: encounterStatuses })
  status!: (typeof encounterStatuses)[number];
  @ApiProperty({ type: String, format: 'date-time' })
  startedAt!: Date;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  endedAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  closedAt!: Date | null;
  @ApiProperty({ type: String, nullable: true })
  timezone!: string | null;
}

export class SoapFieldsDto {
  @ApiProperty({ type: String, nullable: true })
  subjective!: string | null;
  @ApiProperty({ type: String, nullable: true })
  objective!: string | null;
  @ApiProperty({ type: String, nullable: true })
  assessment!: string | null;
  @ApiProperty({ type: String, nullable: true })
  plan!: string | null;
}

export class SoapNoteDto extends SoapFieldsDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;
  @ApiProperty({ type: 'integer' })
  version!: number;
  @ApiProperty({ enum: soapStatuses })
  status!: (typeof soapStatuses)[number];
  @ApiProperty({ type: String, nullable: true })
  amendmentReason!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  signedAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
  @ApiProperty({ type: String })
  etag!: string;
}

export class WorkspaceDto extends EncounterDto {
  @ApiProperty({ type: String })
  patientName!: string;
  @ApiProperty({ type: String })
  mrn!: string;
  @ApiProperty({ type: Boolean })
  canAuthor!: boolean;
  @ApiProperty({ type: SoapNoteDto, nullable: true })
  draft!: SoapNoteDto | null;
  @ApiProperty({ type: SoapNoteDto, nullable: true })
  currentNote!: SoapNoteDto | null;
}

export class AmendmentDto {
  @ApiProperty({ type: String })
  reason!: string;
}

export class DiagnosisInputDto {
  @ApiProperty({ enum: diagnosisSystems })
  codeSystem!: (typeof diagnosisSystems)[number];
  @ApiProperty({ type: String })
  code!: string;
  @ApiProperty({ type: String })
  display!: string;
}

export class DiagnosisDto extends DiagnosisInputDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  encounterId!: string | null;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  abatementDate!: string | null;
  @ApiProperty({ enum: diagnosisClinicalStatuses })
  clinicalStatus!: (typeof diagnosisClinicalStatuses)[number];
  @ApiProperty({ enum: diagnosisVerificationStatuses })
  verificationStatus!: (typeof diagnosisVerificationStatuses)[number];
}

export class ChartDiagnosisDto extends DiagnosisDto {
  @ApiProperty({ type: Boolean })
  canCorrect!: boolean;
}

export class DiagnosisUpdateDto {
  @ApiPropertyOptional({
    enum: diagnosisClinicalStatuses,
    description: 'Set to resolved to resolve a diagnosis',
  })
  clinicalStatus?: (typeof diagnosisClinicalStatuses)[number];
  @ApiPropertyOptional({
    enum: diagnosisVerificationStatuses,
    description: 'Set to entered_in_error to correct a diagnosis',
  })
  verificationStatus?: (typeof diagnosisVerificationStatuses)[number];
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    description: 'Optional when resolving a diagnosis',
  })
  abatementDate?: string;
  @ApiPropertyOptional({
    enum: diagnosisCorrectionReasons,
    description: 'Required when marking entered_in_error',
  })
  reasonCode?: (typeof diagnosisCorrectionReasons)[number];
}

export class AllergyInputDto {
  @ApiProperty({ type: String })
  substanceDisplay!: string;
  @ApiPropertyOptional({ type: String, nullable: true })
  substanceCode?: string | null;
  @ApiPropertyOptional({ enum: allergySystems, nullable: true })
  substanceCodeSystem?: (typeof allergySystems)[number] | null;
  @ApiPropertyOptional({ enum: allergyCategories, nullable: true })
  category?: (typeof allergyCategories)[number] | null;
  @ApiPropertyOptional({ enum: allergyCriticalities, nullable: true })
  criticality?: (typeof allergyCriticalities)[number] | null;
  @ApiPropertyOptional({ type: String, nullable: true })
  reaction?: string | null;
  @ApiPropertyOptional({ enum: allergyStatuses })
  status?: (typeof allergyStatuses)[number];
}

export class AllergyDto extends AllergyInputDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;
  @ApiProperty({ enum: allergyStatuses })
  override status: (typeof allergyStatuses)[number] = 'active';
}

export class MedicationInputDto {
  @ApiProperty({ type: String })
  medicationDisplay!: string;
  @ApiPropertyOptional({ enum: medicationSystems, nullable: true })
  medicationCodeSystem?: (typeof medicationSystems)[number] | null;
  @ApiPropertyOptional({ type: String, nullable: true })
  medicationCode?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true })
  dose?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true })
  route?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true })
  frequency?: string | null;
  @ApiPropertyOptional({ type: 'integer', nullable: true })
  durationDays?: number | null;
  @ApiPropertyOptional({ type: String, nullable: true })
  quantity?: string | null;
  @ApiPropertyOptional({ type: 'integer' })
  refills?: number;
  @ApiPropertyOptional({ type: String, nullable: true })
  instructions?: string | null;
}

export class MedicationDto extends MedicationInputDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;
  @ApiProperty({ type: 'integer' })
  override refills = 0;
}

export class PrescriptionInputDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  notes?: string | null;
  @ApiProperty({ type: [MedicationInputDto] })
  items!: MedicationInputDto[];
}

export class PrescriptionStateDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;
  @ApiProperty({ enum: prescriptionStatuses })
  status!: (typeof prescriptionStatuses)[number];
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  signedAt!: Date | null;
}

export class PrescriptionDto extends PrescriptionStateDto {
  @ApiProperty({ type: String, nullable: true })
  notes!: string | null;
  @ApiProperty({ type: [MedicationDto] })
  items!: MedicationDto[];
}

class ChartEncounterDto extends EncounterDto {
  @ApiProperty({ type: String, nullable: true }) externalProviderName!: string | null;
  @ApiProperty({ type: String, nullable: true }) externalFacilityName!: string | null;
}

export class ChartVisitPageDto {
  @ApiProperty({ type: [ChartEncounterDto] })
  items!: ChartEncounterDto[];
  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;
}

export class ChartLabPageDto {
  @ApiProperty({ type: [ChartObservationDto] })
  items!: ChartObservationDto[];
  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;
}

export class ChartDto {
  @ApiProperty({ type: String })
  patientName!: string;
  @ApiProperty({ type: String })
  mrn!: string;
  @ApiProperty({ type: String })
  timezone!: string;
  @ApiProperty({ type: [AllergyDto] })
  allergies!: AllergyDto[];
  @ApiProperty({ type: [ChartDiagnosisDto] })
  problems!: ChartDiagnosisDto[];
  @ApiProperty({ type: [PrescriptionDto] })
  medications!: PrescriptionDto[];
  @ApiProperty({ type: [ChartEncounterDto] })
  timeline!: ChartEncounterDto[];
  @ApiProperty({ type: String, nullable: true, description: 'Null when no older visits exist' })
  timelineNextCursor!: string | null;
  @ApiProperty({ type: [ChartObservationDto] })
  labs!: ChartObservationDto[];
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null when no older lab results exist',
  })
  labsNextCursor!: string | null;
  @ApiProperty({ type: [ChartObservationDto] })
  vitals!: ChartObservationDto[];
}

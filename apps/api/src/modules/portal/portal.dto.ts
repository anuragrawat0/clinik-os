import { ApiProperty as Field, ApiPropertyOptional as Optional } from '@nestjs/swagger';
import { appointmentModes, appointmentStatuses } from '../../core/db/schema/m2c';

export class RegisterDto {
  @Field({ type: String }) firstName!: string;
  @Field({ type: String }) lastName!: string;
  @Field({ type: String, format: 'date' }) dateOfBirth!: string;
  @Field({ type: String, format: 'email' }) email!: string;
  @Optional({ type: String, example: '+1 (202) 555-0101' }) phone?: string;
  @Optional({
    type: String,
    format: 'password',
    description: 'Required except when adding a clinic to the signed-in verified account.',
  })
  password?: string;
}
export class AcceptedDto {
  @Field({ type: Boolean }) accepted!: boolean;
}
class PublicDoctorDto {
  @Field({ type: String }) id!: string;
  @Field({ type: String }) name!: string;
  @Field({ type: String, nullable: true }) specialty!: string | null;
}
class PublicBranchDto {
  @Field({ type: String }) id!: string;
  @Field({ type: String }) name!: string;
  @Field({ type: String }) timezone!: string;
  @Field({ type: [PublicDoctorDto] }) doctors!: PublicDoctorDto[];
}
export class ClinicDirectoryDto {
  @Field({ type: String }) name!: string;
  @Field({ type: [PublicBranchDto] }) branches!: PublicBranchDto[];
}
export class LinkedProfileDto {
  @Field({ type: String, description: 'Opaque profile reference valid only in this session' })
  patientId!: string;
  @Field({ type: String }) patientName!: string;
  @Field({ type: String }) clinic!: string;
  @Field({ type: String }) timezone!: string;
  @Field({ type: String }) slug!: string;
  @Field({ type: Boolean }) verified!: boolean;
}
export class PortalBookingDto {
  @Field({ type: String }) doctorId!: string;
  @Field({ type: String }) branchId!: string;
  @Field({ enum: appointmentModes }) visitMode!: string;
  @Field({ type: Date }) startsAt!: Date;
}
export class PortalAppointmentDto {
  @Field({ type: String }) id!: string;
  @Field({ type: String }) branch!: string;
  @Field({ type: String }) doctor!: string;
  @Field({ type: String }) timezone!: string;
  @Field({ enum: appointmentModes }) visitMode!: string;
  @Field({ enum: appointmentStatuses }) status!: string;
  @Field({ type: Boolean }) canCancel!: boolean;
  @Field({ type: Date }) startsAt!: Date;
  @Field({ type: Date }) endsAt!: Date;
  @Field({ type: String, nullable: true }) sessionId!: string | null;
  @Field({ type: String }) clinicId!: string;
}
class PortalSlotDto {
  @Field({ type: Date }) startsAt!: Date;
  @Field({ type: Date }) endsAt!: Date;
  @Field({ enum: appointmentModes, isArray: true }) visitModes!: string[];
}
export class PortalSlotsDto {
  @Field({ type: [PortalSlotDto] }) items!: PortalSlotDto[];
}
export class PortalDiagnosisDto {
  @Field({ type: String }) display!: string;
  @Field({ type: String }) code!: string;
  @Field({ type: String }) codeSystem!: string;
  @Field({ type: String }) clinicalStatus!: string;
  @Field({ type: String, nullable: true }) onsetDate!: string | null;
}
class PortalMedicationDto {
  @Field({ type: String }) medication!: string;
  @Field({ type: String, nullable: true }) dose!: string | null;
  @Field({ type: String, nullable: true }) route!: string | null;
  @Field({ type: String, nullable: true }) frequency!: string | null;
  @Field({ type: Number, nullable: true }) durationDays!: number | null;
  @Field({ type: String, nullable: true }) instructions!: string | null;
  @Field({ type: String, nullable: true }) quantity!: string | null;
  @Field({ type: Number }) refills!: number;
}
export class PortalPrescriptionDto {
  @Field({ type: Date }) signedAt!: Date;
  @Field({ type: String }) status!: string;
  @Field({ type: [PortalMedicationDto] }) items!: PortalMedicationDto[];
}
export class PortalVisitDto {
  @Field({ type: Date }) startedAt!: Date;
  @Field({ type: [PortalDiagnosisDto] }) diagnoses!: PortalDiagnosisDto[];
  @Optional({ type: String, nullable: true }) facility?: string | null;
  @Optional({ type: String, nullable: true }) branch?: string | null;
  @Optional({ type: String, nullable: true }) timezone?: string | null;
  @Optional({ type: String, nullable: true }) doctor?: string | null;
  @Optional({ enum: appointmentModes }) visitType?: string;
  @Optional({ type: String }) patientSummary?: string;
  @Optional({ type: [PortalPrescriptionDto] }) prescriptions?: PortalPrescriptionDto[];
}
export class PortalLabDto {
  @Field({ type: String }) display!: string;
  @Field({ type: Date }) effectiveAt!: Date;
  @Field({ type: String, nullable: true }) valueNumeric!: string | null;
  @Field({ type: String, nullable: true }) valueText!: string | null;
  @Field({ type: String, nullable: true }) unit!: string | null;
  @Field({ type: String, nullable: true }) interpretation!: string | null;
  @Field({ type: String, nullable: true }) referenceLow!: string | null;
  @Field({ type: String, nullable: true }) referenceHigh!: string | null;
  @Field({ type: String, nullable: true }) reportId!: string | null;
}
export class PortalReportDto {
  @Field({ type: String }) url!: string;
}

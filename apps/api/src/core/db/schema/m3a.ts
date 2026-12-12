import {
  date,
  integer,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const identity = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
});
const instant = (name: string) => timestamp(name, { withTimezone: true });
const timestamps = () => ({
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});
const source = () => ({
  sourceSystem: text('source_system', { enum: ['native', 'synthea'] })
    .notNull()
    .default('native'),
  sourceRef: text('source_ref'),
});

export const encounterTypes = ['in_person', 'video', 'imported'] as const;
export const encounterStatuses = ['open', 'closed', 'entered_in_error'] as const;
export const soapStatuses = ['draft', 'signed'] as const;
export const diagnosisSystems = ['icd10', 'snomed'] as const;
export const diagnosisClinicalStatuses = [
  'active',
  'recurrence',
  'remission',
  'resolved',
  'inactive',
] as const;
export const diagnosisVerificationStatuses = [
  'provisional',
  'confirmed',
  'refuted',
  'entered_in_error',
] as const;
export const allergySystems = ['snomed', 'rxnorm', 'other'] as const;
export const allergyCategories = ['food', 'medication', 'environment', 'biologic'] as const;
export const allergyCriticalities = ['low', 'high', 'unable_to_assess'] as const;
export const allergyStatuses = ['active', 'inactive', 'resolved', 'entered_in_error'] as const;
export const prescriptionStatuses = [
  'draft',
  'active',
  'completed',
  'cancelled',
  'entered_in_error',
] as const;
export const medicationSystems = ['rxnorm', 'other'] as const;

export const encounters = pgTable('encounters', {
  ...identity(),
  branchId: uuid('branch_id'),
  patientId: uuid('patient_id').notNull(),
  doctorId: uuid('doctor_id'),
  appointmentId: uuid('appointment_id'),
  encounterType: text('encounter_type', { enum: encounterTypes }).notNull(),
  status: text('status', { enum: encounterStatuses }).notNull().default('open'),
  startedAt: instant('started_at').notNull(),
  endedAt: instant('ended_at'),
  reasonText: text('reason_text'),
  externalProviderName: text('external_provider_name'),
  externalFacilityName: text('external_facility_name'),
  patientSummary: text('patient_summary'),
  patientSummaryReleasedAt: instant('patient_summary_released_at'),
  closedAt: instant('closed_at'),
  ...source(),
  ...timestamps(),
});

export const soapNotes = pgTable('soap_notes', {
  ...identity(),
  encounterId: uuid('encounter_id').notNull(),
  authorDoctorId: uuid('author_doctor_id').notNull(),
  version: integer('version').notNull(),
  draftRevision: integer('draft_revision').notNull().default(1),
  status: text('status', { enum: soapStatuses }).notNull().default('draft'),
  subjective: text('subjective'),
  objective: text('objective'),
  assessment: text('assessment'),
  plan: text('plan'),
  amendmentReason: text('amendment_reason'),
  signedAt: instant('signed_at'),
  ...timestamps(),
});

export const diagnoses = pgTable('diagnoses', {
  ...identity(),
  patientId: uuid('patient_id').notNull(),
  encounterId: uuid('encounter_id'),
  codeSystem: text('code_system', { enum: diagnosisSystems }).notNull(),
  code: text('code').notNull(),
  display: text('display').notNull(),
  clinicalStatus: text('clinical_status', { enum: diagnosisClinicalStatuses })
    .notNull()
    .default('active'),
  verificationStatus: text('verification_status', { enum: diagnosisVerificationStatuses })
    .notNull()
    .default('confirmed'),
  onsetDate: date('onset_date'),
  abatementDate: date('abatement_date'),
  recordedByDoctorId: uuid('recorded_by_doctor_id'),
  ...source(),
  ...timestamps(),
});

export const allergies = pgTable('allergies', {
  ...identity(),
  patientId: uuid('patient_id').notNull(),
  substanceCodeSystem: text('substance_code_system', { enum: allergySystems }),
  substanceCode: text('substance_code'),
  substanceDisplay: text('substance_display').notNull(),
  category: text('category', { enum: allergyCategories }),
  criticality: text('criticality', { enum: allergyCriticalities }),
  reaction: text('reaction'),
  status: text('status', { enum: allergyStatuses }).notNull().default('active'),
  recordedByDoctorId: uuid('recorded_by_doctor_id'),
  ...source(),
  ...timestamps(),
});

export const prescriptions = pgTable('prescriptions', {
  ...identity(),
  patientId: uuid('patient_id').notNull(),
  encounterId: uuid('encounter_id'),
  prescriberDoctorId: uuid('prescriber_doctor_id'),
  status: text('status', { enum: prescriptionStatuses }).notNull().default('draft'),
  signedAt: instant('signed_at'),
  notes: text('notes'),
  externalPrescriberName: text('external_prescriber_name'),
  ...source(),
  ...timestamps(),
});

export const prescriptionItems = pgTable('prescription_items', {
  ...identity(),
  prescriptionId: uuid('prescription_id').notNull(),
  medicationCodeSystem: text('medication_code_system', { enum: medicationSystems }),
  medicationCode: text('medication_code'),
  medicationDisplay: text('medication_display').notNull(),
  dose: text('dose'),
  route: text('route'),
  frequency: text('frequency'),
  durationDays: smallint('duration_days'),
  quantity: numeric('quantity', { precision: 10, scale: 2 }),
  refills: smallint('refills').notNull().default(0),
  instructions: text('instructions'),
  sortOrder: smallint('sort_order').notNull().default(0),
});

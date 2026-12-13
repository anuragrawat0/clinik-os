import { bigint, customType, numeric, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const instant = (name: string) => timestamp(name, { withTimezone: true });
const bytes = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const tenantRow = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
});

export const labOrders = pgTable('lab_orders', {
  ...tenantRow(),
  patientId: uuid('patient_id').notNull(),
  encounterId: uuid('encounter_id').notNull(),
  orderingDoctorId: uuid('ordering_doctor_id').notNull(),
  status: text('status', { enum: ['ordered', 'specimen_collected', 'resulted', 'cancelled'] })
    .notNull()
    .default('ordered'),
  priority: text('priority', { enum: ['routine', 'urgent'] })
    .notNull()
    .default('routine'),
  clinicalNotes: text('clinical_notes'),
  orderedAt: instant('ordered_at').notNull().defaultNow(),
  resultedAt: instant('resulted_at'),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const labOrderTests = pgTable('lab_order_tests', {
  ...tenantRow(),
  labOrderId: uuid('lab_order_id').notNull(),
  loincCode: text('loinc_code'),
  testName: text('test_name').notNull(),
  status: text('status', { enum: ['pending', 'resulted', 'cancelled'] })
    .notNull()
    .default('pending'),
});

export const fileTypes = ['application/pdf', 'image/png', 'image/jpeg'] as const;
export const files = pgTable('files', {
  ...tenantRow(),
  patientId: uuid('patient_id').notNull(),
  uploadedBy: uuid('uploaded_by').notNull(),
  storageKey: text('storage_key').notNull(),
  originalName: text('original_name').notNull(),
  contentType: text('content_type', { enum: fileTypes }).notNull(),
  sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
  sha256: bytes('sha256'),
  purpose: text('purpose', { enum: ['lab_report', 'clinical_attachment'] }).notNull(),
  status: text('status', { enum: ['pending_upload', 'available', 'rejected', 'deleted'] })
    .notNull()
    .default('pending_upload'),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const interpretations = ['normal', 'low', 'high', 'critical', 'abnormal'] as const;
export const observations = pgTable('observations', {
  ...tenantRow(),
  patientId: uuid('patient_id').notNull(),
  encounterId: uuid('encounter_id'),
  labOrderTestId: uuid('lab_order_test_id'),
  category: text('category', {
    enum: ['vital_signs', 'laboratory', 'social_history', 'survey', 'other'],
  }).notNull(),
  codeSystem: text('code_system', { enum: ['loinc', 'snomed', 'local'] })
    .notNull()
    .default('loinc'),
  code: text('code').notNull(),
  display: text('display').notNull(),
  valueNumeric: numeric('value_numeric'),
  valueText: text('value_text'),
  unit: text('unit'),
  referenceLow: numeric('reference_low'),
  referenceHigh: numeric('reference_high'),
  interpretation: text('interpretation', { enum: interpretations }),
  status: text('status', { enum: ['preliminary', 'final', 'amended', 'entered_in_error'] })
    .notNull()
    .default('final'),
  errorReason: text('error_reason'),
  effectiveAt: instant('effective_at').notNull(),
  recordedBy: uuid('recorded_by'),
  fileId: uuid('file_id'),
  releasedToPatientAt: instant('released_to_patient_at'),
  sourceSystem: text('source_system', { enum: ['native', 'synthea'] })
    .notNull()
    .default('native'),
  sourceRef: text('source_ref'),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

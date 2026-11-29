import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  customType,
  date,
  foreignKey,
  index,
  pgSequence,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { branches, organizationMembers, organizations, users } from './m1a';

const citext = customType<{ data: string }>({ dataType: () => 'citext' });
const timestamps = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const mrnSequence = pgSequence('mrn_seq');

export const doctors = pgTable(
  'doctors',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull(),
    userId: uuid('user_id').notNull(),
    displayName: text('display_name').notNull(),
    specialty: text('specialty'),
    registrationNumber: text('registration_number'),
    defaultSlotMinutes: smallint('default_slot_minutes').notNull().default(15),
    bio: text('bio'),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.userId],
      foreignColumns: [organizationMembers.organizationId, organizationMembers.userId],
    }),
    unique().on(t.organizationId, t.userId),
    unique().on(t.organizationId, t.id),
    check('doctors_display_name_check', sql`length(${t.displayName}) BETWEEN 1 AND 200`),
    check('doctors_default_slot_minutes_check', sql`${t.defaultSlotMinutes} BETWEEN 5 AND 240`),
    check('doctors_bio_check', sql`length(${t.bio}) <= 2000`),
  ],
);

export const patients = pgTable(
  'patients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    mrn: text('mrn').notNull(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    dateOfBirth: date('date_of_birth').notNull(),
    sexAtBirth: text('sex_at_birth', { enum: ['female', 'male', 'intersex', 'unknown'] }),
    gender: text('gender'),
    email: citext('email'),
    phone: text('phone'),
    addressLine1: text('address_line1'),
    addressLine2: text('address_line2'),
    city: text('city'),
    region: text('region'),
    postalCode: text('postal_code'),
    country: char('country', { length: 2 }),
    preferredBranchId: uuid('preferred_branch_id'),
    status: text('status', { enum: ['active', 'inactive', 'deceased'] })
      .notNull()
      .default('active'),
    deceasedAt: timestamp('deceased_at', { withTimezone: true }),
    verificationStatus: text('verification_status', { enum: ['pending', 'verified'] })
      .notNull()
      .default('pending'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    verifiedBy: uuid('verified_by').references(() => users.id),
    sourceSystem: text('source_system', { enum: ['manual', 'portal', 'synthea'] })
      .notNull()
      .default('manual'),
    sourceRef: text('source_ref'),
    createdBy: uuid('created_by').references(() => users.id),
    ...timestamps(),
  },
  (t) => [
    unique().on(t.organizationId, t.id),
    unique().on(t.organizationId, t.mrn),
    foreignKey({
      columns: [t.organizationId, t.preferredBranchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    check('patients_first_name_check', sql`length(${t.firstName}) BETWEEN 1 AND 100`),
    check('patients_last_name_check', sql`length(${t.lastName}) BETWEEN 1 AND 100`),
    check(
      'patients_sex_at_birth_check',
      sql`${t.sexAtBirth} IN ('female','male','intersex','unknown')`,
    ),
    check('patients_status_check', sql`${t.status} IN ('active','inactive','deceased')`),
    check(
      'patients_verification_status_check',
      sql`${t.verificationStatus} IN ('pending','verified')`,
    ),
    check('patients_source_system_check', sql`${t.sourceSystem} IN ('manual','portal','synthea')`),
    check('patients_check', sql`(${t.status} = 'deceased') = (${t.deceasedAt} IS NOT NULL)`),
    check(
      'patients_check1',
      sql`(${t.verificationStatus} = 'verified') = (${t.verifiedAt} IS NOT NULL)`,
    ),
    uniqueIndex('patients_source_uq')
      .on(t.organizationId, t.sourceSystem, t.sourceRef)
      .where(sql`${t.sourceRef} IS NOT NULL`),
    index('patients_dob_idx').on(t.organizationId, t.dateOfBirth),
    index('patients_name_idx').on(
      t.organizationId,
      sql`lower(${t.lastName})`,
      sql`lower(${t.firstName})`,
    ),
    index('patients_name_trgm').using(
      'gin',
      sql`(lower(${t.lastName} || ' ' || ${t.firstName})) gin_trgm_ops`,
    ),
    index('patients_email_idx')
      .on(t.organizationId, t.email)
      .where(sql`${t.email} IS NOT NULL`),
    index('patients_phone_idx')
      .on(t.organizationId, t.phone)
      .where(sql`${t.phone} IS NOT NULL`),
    index('patients_pending_idx')
      .on(t.organizationId, t.createdAt)
      .where(sql`${t.verificationStatus} = 'pending'`),
  ],
);

export const insurancePolicies = pgTable(
  'insurance_policies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull(),
    patientId: uuid('patient_id').notNull(),
    payerName: text('payer_name').notNull(),
    planName: text('plan_name'),
    memberId: text('member_id').notNull(),
    groupNumber: text('group_number'),
    validFrom: date('valid_from'),
    validTo: date('valid_to'),
    isPrimary: boolean('is_primary').notNull().default(false),
    status: text('status', { enum: ['active', 'inactive'] })
      .notNull()
      .default('active'),
    ...timestamps(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.patientId],
      foreignColumns: [patients.organizationId, patients.id],
    }),
    unique().on(t.organizationId, t.id),
    unique().on(t.organizationId, t.id, t.patientId),
    check('insurance_policies_status_check', sql`${t.status} IN ('active','inactive')`),
    check(
      'insurance_policies_check',
      sql`${t.validTo} IS NULL OR ${t.validFrom} IS NULL OR ${t.validTo} >= ${t.validFrom}`,
    ),
    uniqueIndex('insurance_one_primary_uq')
      .on(t.organizationId, t.patientId)
      .where(sql`${t.isPrimary} AND ${t.status} = 'active'`),
  ],
);

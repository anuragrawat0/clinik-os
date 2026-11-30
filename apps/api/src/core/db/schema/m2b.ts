import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { branches, users } from './m1a';
import { doctors } from './m2a';

export const visitModes = ['in_person', 'video', 'both'] as const;
export const exceptionKinds = ['unavailable', 'extra'] as const;

export const availabilityRules = pgTable(
  'availability_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull(),
    doctorId: uuid('doctor_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    isoWeekday: smallint('iso_weekday').notNull(),
    startMinute: smallint('start_minute').notNull(),
    endMinute: smallint('end_minute').notNull(),
    slotMinutes: smallint('slot_minutes').notNull(),
    visitMode: text('visit_mode', { enum: visitModes }).notNull().default('both'),
    effectiveFrom: date('effective_from').notNull(),
    effectiveTo: date('effective_to'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.organizationId, t.id),
    foreignKey({
      columns: [t.organizationId, t.doctorId],
      foreignColumns: [doctors.organizationId, doctors.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    check('availability_rules_iso_weekday_check', sql`${t.isoWeekday} BETWEEN 1 AND 7`),
    check('availability_rules_start_minute_check', sql`${t.startMinute} BETWEEN 0 AND 1439`),
    check('availability_rules_end_minute_check', sql`${t.endMinute} BETWEEN 1 AND 1440`),
    check('availability_rules_slot_minutes_check', sql`${t.slotMinutes} BETWEEN 5 AND 240`),
    check(
      'availability_rules_visit_mode_check',
      sql`${t.visitMode} IN ('in_person','video','both')`,
    ),
    check('availability_rules_check', sql`${t.endMinute} > ${t.startMinute}`),
    check(
      'availability_rules_check1',
      sql`${t.effectiveTo} IS NULL OR ${t.effectiveTo} >= ${t.effectiveFrom}`,
    ),
    // The SQL migration defines the GiST exclusion constraint.
  ],
);

export const availabilityExceptions = pgTable(
  'availability_exceptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull(),
    doctorId: uuid('doctor_id').notNull(),
    branchId: uuid('branch_id'),
    kind: text('kind', { enum: exceptionKinds }).notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    reason: text('reason'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.organizationId, t.id),
    foreignKey({
      columns: [t.organizationId, t.doctorId],
      foreignColumns: [doctors.organizationId, doctors.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    check('availability_exceptions_kind_check', sql`${t.kind} IN ('unavailable','extra')`),
    check('availability_exceptions_reason_check', sql`length(${t.reason}) <= 500`),
    check('availability_exceptions_check', sql`${t.endsAt} > ${t.startsAt}`),
    check(
      'availability_exceptions_check1',
      sql`${t.kind} = 'unavailable' OR ${t.branchId} IS NOT NULL`,
    ),
    index('availability_exceptions_range_idx').using(
      'gist',
      t.doctorId,
      sql`tstzrange(${t.startsAt}, ${t.endsAt})`,
    ),
  ],
);

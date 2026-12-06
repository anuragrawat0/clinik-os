import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { branches, organizations, users } from './m1a';
import { doctors, patients } from './m2a';

const citext = customType<{ data: string }>({ dataType: () => 'citext' });
const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const instant = (name: string) => timestamp(name, { withTimezone: true });

export const appointmentModes = ['in_person', 'video'] as const;
export const appointmentStatuses = [
  'scheduled',
  'confirmed',
  'checked_in',
  'in_progress',
  'completed',
  'cancelled',
  'no_show',
] as const;
export const seriesFrequencies = ['weekly', 'biweekly'] as const;

export const appointmentSeries = pgTable(
  'appointment_series',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    doctorId: uuid('doctor_id').notNull(),
    patientId: uuid('patient_id').notNull(),
    frequency: text('frequency', { enum: seriesFrequencies }).notNull(),
    occurrences: smallint('occurrences').notNull(),
    firstStartsAt: instant('first_starts_at').notNull(),
    durationMinutes: smallint('duration_minutes').notNull(),
    visitMode: text('visit_mode', { enum: appointmentModes }).notNull(),
    status: text('status', { enum: ['active', 'cancelled'] })
      .notNull()
      .default('active'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: instant('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.organizationId, t.id),
    foreignKey({
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.doctorId],
      foreignColumns: [doctors.organizationId, doctors.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.patientId],
      foreignColumns: [patients.organizationId, patients.id],
    }),
    check('appointment_series_frequency_check', sql`${t.frequency} IN ('weekly', 'biweekly')`),
    check('appointment_series_occurrences_check', sql`${t.occurrences} BETWEEN 2 AND 12`),
    check('appointment_series_duration_minutes_check', sql`${t.durationMinutes} BETWEEN 5 AND 240`),
    check('appointment_series_visit_mode_check', sql`${t.visitMode} IN ('in_person', 'video')`),
    check('appointment_series_status_check', sql`${t.status} IN ('active', 'cancelled')`),
  ],
);

export const appointments = pgTable(
  'appointments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    doctorId: uuid('doctor_id').notNull(),
    patientId: uuid('patient_id').notNull(),
    seriesId: uuid('series_id'),
    serviceCodeId: uuid('service_code_id'),
    visitMode: text('visit_mode', { enum: appointmentModes }).notNull(),
    status: text('status', { enum: appointmentStatuses }).notNull().default('scheduled'),
    startsAt: instant('starts_at').notNull(),
    endsAt: instant('ends_at').notNull(),
    reason: text('reason'),
    bookingChannel: text('booking_channel', { enum: ['staff', 'portal'] }).notNull(),
    bookedBy: uuid('booked_by')
      .notNull()
      .references(() => users.id),
    cancelledAt: instant('cancelled_at'),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancellationReason: text('cancellation_reason'),
    version: integer('version').notNull().default(1),
    createdAt: instant('created_at').notNull().defaultNow(),
    updatedAt: instant('updated_at').notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.organizationId, t.id),
    unique().on(t.organizationId, t.id, t.patientId),
    foreignKey({
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.doctorId],
      foreignColumns: [doctors.organizationId, doctors.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.patientId],
      foreignColumns: [patients.organizationId, patients.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.seriesId],
      foreignColumns: [appointmentSeries.organizationId, appointmentSeries.id],
    }),
    index('appointments_branch_time_idx').on(t.organizationId, t.branchId, t.startsAt),
    index('appointments_doctor_time_idx').on(t.organizationId, t.doctorId, t.startsAt),
    index('appointments_patient_time_idx').on(t.organizationId, t.patientId, t.startsAt.desc()),
    index('appointments_series_idx')
      .on(t.seriesId)
      .where(sql`${t.seriesId} IS NOT NULL`),
    check('appointments_visit_mode_check', sql`${t.visitMode} IN ('in_person', 'video')`),
    check(
      'appointments_status_check',
      sql`${t.status} IN ('scheduled', 'confirmed', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show')`,
    ),
    check('appointments_reason_check', sql`length(${t.reason}) <= 500`),
    check('appointments_booking_channel_check', sql`${t.bookingChannel} IN ('staff', 'portal')`),
    check('appointments_cancellation_reason_check', sql`length(${t.cancellationReason}) <= 500`),
    check('appointments_check', sql`${t.endsAt} > ${t.startsAt}`),
    check('appointments_check1', sql`${t.endsAt} - ${t.startsAt} <= interval '8 hours'`),
    check('appointments_check2', sql`(${t.status} = 'cancelled') = (${t.cancelledAt} IS NOT NULL)`),
    // Both GiST exclusion constraints are defined in migration 0007.
  ],
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    recipientUserId: uuid('recipient_user_id').references(() => users.id),
    recipientEmail: citext('recipient_email').notNull(),
    channel: text('channel', { enum: ['email'] })
      .notNull()
      .default('email'),
    template: text('template').notNull(),
    payload: jsonb('payload')
      .$type<Record<string, string | string[] | { date: string; time: string }[]>>()
      .notNull()
      .default({}),
    relatedType: text('related_type'),
    relatedId: uuid('related_id'),
    dedupeKey: text('dedupe_key').notNull(),
    scheduledFor: instant('scheduled_for').notNull(),
    status: text('status', { enum: ['pending', 'sending', 'sent', 'failed', 'cancelled'] })
      .notNull()
      .default('pending'),
    attempts: smallint('attempts').notNull().default(0),
    lastError: text('last_error'),
    sentAt: instant('sent_at'),
    createdAt: instant('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.organizationId, t.id),
    unique().on(t.organizationId, t.dedupeKey),
    index('notifications_due_idx')
      .on(t.scheduledFor)
      .where(sql`${t.status} = 'pending'`),
    index('notifications_related_idx').on(t.organizationId, t.relatedType, t.relatedId),
    check('notifications_channel_check', sql`${t.channel} = 'email'`),
    check(
      'notifications_status_check',
      sql`${t.status} IN ('pending', 'sending', 'sent', 'failed', 'cancelled')`,
    ),
    check('notifications_attempts_check', sql`${t.attempts} BETWEEN 0 AND 10`),
  ],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').notNull().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    key: text('idempotency_key').notNull(),
    route: text('route', {
      enum: [
        'POST /appointments',
        'POST /portal/profiles/:id/appointments',
        'POST /portal/invoices/:id/checkout',
      ],
    }).notNull(),
    requestHash: bytea('request_hash').notNull(),
    responseStatus: smallint('response_status').notNull(),
    responseBody: jsonb('response_body').notNull(),
    createdAt: instant('created_at').notNull().defaultNow(),
    expiresAt: instant('expires_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.userId, t.key] }),
    unique().on(t.organizationId, t.id),
    check('idempotency_keys_idempotency_key_check', sql`length(${t.key}) BETWEEN 8 AND 128`),
    check(
      'idempotency_keys_route_check',
      sql`${t.route} IN ('POST /appointments', 'POST /portal/profiles/:id/appointments', 'POST /portal/invoices/:id/checkout')`,
    ),
    check('idempotency_keys_response_status_check', sql`${t.responseStatus} BETWEEN 200 AND 599`),
    check(
      'idempotency_keys_check',
      sql`${t.expiresAt} > ${t.createdAt} AND ${t.expiresAt} <= ${t.createdAt} + interval '48 hours'`,
    ),
  ],
);

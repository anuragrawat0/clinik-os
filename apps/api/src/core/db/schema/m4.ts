import { sql } from 'drizzle-orm';
import { boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './m1a';

const instant = (name: string) => timestamp(name, { withTimezone: true });

export const videoSessions = pgTable('video_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  appointmentId: uuid('appointment_id').notNull(),
  provider: text('provider', { enum: ['daily'] })
    .notNull()
    .default('daily'),
  providerRoomName: text('provider_room_name').notNull(),
  roomCreationClaimed: boolean('room_creation_claimed').notNull().default(false),
  pendingRoomDeletions: text('pending_room_deletions')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  status: text('status', { enum: ['scheduled', 'live', 'ended'] })
    .notNull()
    .default('scheduled'),
  opensAt: instant('opens_at').notNull(),
  closesAt: instant('closes_at').notNull(),
  startedAt: instant('started_at'),
  endedAt: instant('ended_at'),
  endedBy: uuid('ended_by').references(() => users.id),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const consultationMessages = pgTable('consultation_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  videoSessionId: uuid('video_session_id').notNull(),
  senderUserId: uuid('sender_user_id')
    .notNull()
    .references(() => users.id),
  body: text('body').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const patientAccounts = pgTable('patient_accounts', {
  id: uuid('id').notNull().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  patientId: uuid('patient_id').notNull(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  relationship: text('relationship', { enum: ['self'] })
    .notNull()
    .default('self'),
  linkedAt: instant('linked_at').notNull().defaultNow(),
});

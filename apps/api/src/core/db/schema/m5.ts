import {
  bigint,
  boolean,
  char,
  date,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const instant = (name: string) => timestamp(name, { withTimezone: true });
/** Integer minor units (paise). Limits keep every value inside Number.MAX_SAFE_INTEGER. */
const minor = (name: string) => bigint(name, { mode: 'number' });

export const serviceCodeCategories = ['consultation', 'procedure', 'lab', 'other'] as const;
export const invoiceStatuses = ['draft', 'issued', 'partially_paid', 'paid', 'void'] as const;
export const paymentMethods = [
  'stripe',
  'cash',
  'card_terminal',
  'bank_transfer',
  'insurance',
] as const;
export const paymentStatuses = ['pending', 'succeeded', 'failed', 'cancelled', 'refunded'] as const;
export const claimStatuses = [
  'draft',
  'submitted',
  'in_review',
  'approved',
  'partially_approved',
  'rejected',
  'paid',
] as const;

export const serviceCodes = pgTable('service_codes', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  category: text('category', { enum: serviceCodeCategories }),
  unitPriceMinor: minor('unit_price_minor').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const invoices = pgTable('invoices', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  patientId: uuid('patient_id').notNull(),
  appointmentId: uuid('appointment_id'),
  invoiceNumber: text('invoice_number'),
  status: text('status', { enum: invoiceStatuses }).notNull().default('draft'),
  currency: char('currency', { length: 3 }).notNull().default('INR'),
  subtotalMinor: minor('subtotal_minor').notNull().default(0),
  discountMinor: minor('discount_minor').notNull().default(0),
  totalMinor: minor('total_minor').notNull().default(0),
  amountPaidMinor: minor('amount_paid_minor').notNull().default(0),
  issuedAt: instant('issued_at'),
  dueDate: date('due_date'),
  voidedAt: instant('voided_at'),
  voidReason: text('void_reason'),
  notes: text('notes'),
  createdBy: uuid('created_by').notNull(),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const invoiceItems = pgTable('invoice_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  serviceCodeId: uuid('service_code_id'),
  description: text('description').notNull(),
  quantity: integer('quantity').notNull(),
  unitPriceMinor: minor('unit_price_minor').notNull(),
  lineSubtotalMinor: minor('line_subtotal_minor').notNull(),
  sortOrder: smallint('sort_order').notNull().default(0),
});

export const insuranceClaims = pgTable('insurance_claims', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  patientId: uuid('patient_id').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  insurancePolicyId: uuid('insurance_policy_id').notNull(),
  claimNumber: text('claim_number').notNull(),
  payerReference: text('payer_reference'),
  status: text('status', { enum: claimStatuses }).notNull().default('draft'),
  amountClaimedMinor: minor('amount_claimed_minor').notNull(),
  amountApprovedMinor: minor('amount_approved_minor'),
  submittedAt: instant('submitted_at'),
  decidedAt: instant('decided_at'),
  rejectionReason: text('rejection_reason'),
  notes: text('notes'),
  createdBy: uuid('created_by').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const payments = pgTable('payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  insuranceClaimId: uuid('insurance_claim_id'),
  amountMinor: minor('amount_minor').notNull(),
  currency: char('currency', { length: 3 }).notNull().default('INR'),
  method: text('method', { enum: paymentMethods }).notNull(),
  status: text('status', { enum: paymentStatuses }).notNull().default('pending'),
  stripeCheckoutSessionId: text('stripe_checkout_session_id'),
  stripePaymentIntentId: text('stripe_payment_intent_id'),
  recordedBy: uuid('recorded_by'),
  receivedAt: instant('received_at'),
  failureReason: text('failure_reason'),
  needsRefund: boolean('needs_refund').notNull().default(false),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const stripeWebhookEvents = pgTable('stripe_webhook_events', {
  eventId: text('event_id').primaryKey(),
  eventType: text('event_type').notNull(),
  livemode: boolean('livemode').notNull(),
  organizationId: uuid('organization_id'),
  payload: jsonb('payload').notNull(),
  receivedAt: instant('received_at').notNull().defaultNow(),
  processedAt: instant('processed_at'),
  processingAttempts: integer('processing_attempts').notNull().default(0),
  lastError: text('last_error'),
});

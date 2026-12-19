import { HttpException, Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { apiConfig } from '../../app.wiring';
import { AuditWriter, type AuditEvent } from '../../core/audit';
import { CLOCK, type Clock } from '../../core/clock/clock';
import { DATABASE, DatabaseConnection } from '../../core/db/database.module';
import { organizations } from '../../core/db/schema/m1a';
import { invoices, payments, stripeWebhookEvents } from '../../core/db/schema/m5';
import { withTenantTransaction, type TenantTransaction } from '../../core/db/transaction-context';
import { logger } from '../../core/logging/logger';
import { BillingService, databaseCode } from './billing.service';
import { verifyStripeEvent, type StripeEvent } from './stripe';

const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/;

type Outcome =
  | 'applied'
  | 'duplicate'
  | 'ignored'
  | 'not_paid'
  | 'org_mismatch'
  | 'reference_mismatch'
  | 'amount_mismatch'
  | 'currency_mismatch'
  | 'session_cancelled'
  | 'payment_not_pending'
  | 'refund_due';

class RetryLater extends Error {
  constructor(readonly reason: 'PAYMENT_NOT_FOUND') {
    super('Webhook must be retried');
  }
}

function badSignature(): never {
  throw new HttpException({ code: 'STRIPE_SIGNATURE_INVALID' }, 400);
}

interface SessionFields {
  id: string;
  amountTotal: number | null;
  currency: string | null;
  paymentStatus: string | null;
  paymentIntent: string | null;
  organizationId: string | null;
  invoiceId: string | null;
  paymentId: string | null;
}

function sessionFields(event: StripeEvent): SessionFields {
  const object = event.data.object as unknown as Record<string, unknown>;
  const metadata = (object.metadata ?? {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  const id = (value: unknown) => {
    const candidate = text(value)?.toLowerCase() ?? null;
    return candidate && uuidPattern.test(candidate) ? candidate : null;
  };
  const intent = object.payment_intent;
  return {
    id: text(object.id) ?? '',
    amountTotal: typeof object.amount_total === 'number' ? object.amount_total : null,
    currency: text(object.currency),
    paymentStatus: text(object.payment_status),
    paymentIntent:
      text(intent) ??
      (intent && typeof intent === 'object' ? text((intent as { id?: unknown }).id) : null),
    organizationId: id(metadata.organization_id),
    invoiceId: id(metadata.invoice_id),
    paymentId: id(metadata.payment_id),
  };
}

/**
 * The row kept for each event: identifiers, amount, currency and status only. Customer details and
 * the rest of the Stripe payload are never stored or logged.
 */
function storedPayload(event: StripeEvent, session?: SessionFields) {
  return {
    id: event.id,
    type: event.type,
    created: event.created,
    ...(session
      ? {
          session: {
            id: session.id,
            amountTotal: session.amountTotal,
            currency: session.currency,
            paymentStatus: session.paymentStatus,
            metadata: {
              organizationId: session.organizationId,
              invoiceId: session.invoiceId,
              paymentId: session.paymentId,
            },
          },
        }
      : {}),
  };
}

function unknownClinicRejection(
  event: StripeEvent,
  reason: string,
  requestId?: string,
): AuditEvent {
  return {
    action: 'payment.webhook.rejected',
    outcome: 'denied',
    actorType: 'webhook',
    resourceType: 'stripe_event',
    resourceId: event.id,
    requestId,
    metadata: { eventType: event.type, reason },
  };
}

/**
 * Stripe webhook handling (ARCHITECTURE §3.5 and §7). No session, no CSRF, no worker job (§3.6):
 * a failure answers 5xx and Stripe redelivers. Replays are absorbed by the event-id row.
 */
@Injectable()
export class StripeWebhookService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseConnection,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(BillingService) private readonly billing: BillingService,
  ) {}

  verify(rawBody: unknown, signature: unknown): StripeEvent {
    const secret = apiConfig.STRIPE_WEBHOOK_SECRET;
    if (!secret) throw new HttpException({ code: 'SERVICE_UNAVAILABLE' }, 503);
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) badSignature();
    if (typeof signature !== 'string' || signature.length === 0 || signature.length > 2048)
      badSignature();
    try {
      return verifyStripeEvent(rawBody, signature, secret, this.clock.now().getTime());
    } catch {
      badSignature();
    }
  }

  async handle(rawBody: unknown, signature: unknown, requestId?: string) {
    const event = this.verify(rawBody, signature);
    if (event.livemode !== false) {
      await this.rejectLivemode(event, requestId);
      throw new HttpException({ code: 'STRIPE_LIVEMODE_REJECTED' }, 400);
    }
    if (event.type !== 'checkout.session.completed') {
      await this.database.db
        .insert(stripeWebhookEvents)
        .values({
          eventId: event.id,
          eventType: event.type,
          livemode: false,
          payload: storedPayload(event),
          processedAt: this.clock.now(),
        })
        .onConflictDoNothing();
      return 'ignored' satisfies Outcome;
    }
    const session = sessionFields(event);
    const orgId = session.organizationId;
    const [organization] = orgId
      ? await this.database.db
          .select({ id: organizations.id })
          .from(organizations)
          .where(eq(organizations.id, orgId))
      : [];
    if (!orgId || !organization) {
      await this.reject(event, session, 'org_mismatch', requestId);
      return 'org_mismatch' satisfies Outcome;
    }
    try {
      return await withTenantTransaction(this.database.db, { orgId }, (tx) =>
        this.complete(tx, orgId, event, session, requestId),
      );
    } catch (error) {
      if (!(error instanceof RetryLater)) throw error;
      await this.recordAttempt(event, session, orgId, error.reason);
      // Out of order: the pending payment is not visible yet. Stripe retries the event.
      throw new HttpException({ code: 'WEBHOOK_RETRY' }, 503);
    }
  }

  private async complete(
    tx: TenantTransaction,
    orgId: string,
    event: StripeEvent,
    session: SessionFields,
    requestId?: string,
  ): Promise<Outcome> {
    await tx
      .insert(stripeWebhookEvents)
      .values({
        eventId: event.id,
        eventType: event.type,
        livemode: false,
        organizationId: orgId,
        payload: storedPayload(event, session),
      })
      .onConflictDoNothing();
    const [stored] = await tx
      .select()
      .from(stripeWebhookEvents)
      .where(eq(stripeWebhookEvents.eventId, event.id))
      .for('update');
    if (stored.processedAt) return 'duplicate';
    const finish = async (outcome: Outcome) => {
      await tx
        .update(stripeWebhookEvents)
        .set({
          processedAt: this.clock.now(),
          processingAttempts: sql`${stripeWebhookEvents.processingAttempts} + 1`,
          lastError: outcome === 'applied' || outcome === 'duplicate' ? null : outcome,
          organizationId: orgId,
        })
        .where(eq(stripeWebhookEvents.eventId, event.id));
      return outcome;
    };
    if (session.paymentStatus !== 'paid') return finish('not_paid');

    const [payment] = await tx
      .select()
      .from(payments)
      .where(
        and(eq(payments.organizationId, orgId), eq(payments.stripeCheckoutSessionId, session.id)),
      )
      .for('update');
    if (!payment) {
      const [invoice] = session.invoiceId
        ? await tx
            .select({ id: invoices.id })
            .from(invoices)
            .where(and(eq(invoices.organizationId, orgId), eq(invoices.id, session.invoiceId)))
        : [];
      // The metadata names an invoice of this clinic, so the payment row is still being written.
      if (invoice) throw new RetryLater('PAYMENT_NOT_FOUND');
      await this.rejectAudit(tx, orgId, event, session, null, 'org_mismatch', requestId);
      return finish('org_mismatch');
    }
    if (payment.status === 'succeeded') return finish('duplicate');
    if (payment.status === 'failed' || payment.status === 'refunded') {
      // Terminal: a failed payment is already flagged for a refund and never becomes succeeded.
      await this.rejectAudit(tx, orgId, event, session, payment, 'payment_not_pending', requestId);
      return finish('payment_not_pending');
    }

    // Verify the session against our own row before any money is recorded.
    const mismatch: Outcome | null =
      payment.method !== 'stripe' ||
      payment.invoiceId !== session.invoiceId ||
      payment.id !== session.paymentId
        ? 'reference_mismatch'
        : session.amountTotal !== payment.amountMinor
          ? 'amount_mismatch'
          : session.currency?.toUpperCase() !== payment.currency
            ? 'currency_mismatch'
            : payment.status === 'cancelled'
              ? 'session_cancelled'
              : null;
    if (mismatch) {
      // Stripe has taken this money, but it is not what we asked for: staff refund it by hand.
      await tx
        .update(payments)
        .set({ status: 'failed', failureReason: mismatch, needsRefund: true })
        .where(and(eq(payments.organizationId, orgId), eq(payments.id, payment.id)));
      await this.rejectAudit(tx, orgId, event, session, payment, mismatch, requestId);
      const [owed] = await tx
        .select({ patientId: invoices.patientId })
        .from(invoices)
        .where(and(eq(invoices.organizationId, orgId), eq(invoices.id, payment.invoiceId)));
      await this.webhookAudit(tx, orgId, {
        action: 'payment.refund_due',
        resourceType: 'payment',
        resourceId: payment.id,
        patientId: owed.patientId,
        requestId,
        metadata: {
          eventId: event.id,
          invoiceId: payment.invoiceId,
          amountMinor: session.amountTotal,
          currency: session.currency,
          reason: mismatch,
        },
      });
      return finish(mismatch);
    }

    const [invoice] = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.organizationId, orgId), eq(invoices.id, payment.invoiceId)))
      .for('update');
    const receivedAt = this.clock.now();
    const succeeded = {
      status: 'succeeded' as const,
      receivedAt,
      stripePaymentIntentId: session.paymentIntent,
    };
    if (invoice.status === 'void' || invoice.status === 'draft') {
      // The money moved but the invoice is frozen (R4): keep the payment and flag a refund.
      await tx
        .update(payments)
        .set({ ...succeeded, failureReason: 'refund_due', needsRefund: true })
        .where(and(eq(payments.organizationId, orgId), eq(payments.id, payment.id)));
      await this.webhookAudit(tx, orgId, {
        action: 'payment.refund_due',
        resourceType: 'payment',
        resourceId: payment.id,
        patientId: invoice.patientId,
        requestId,
        metadata: { eventId: event.id, invoiceId: invoice.id, amountMinor: payment.amountMinor },
      });
      return finish('refund_due');
    }
    const applied = await this.billing.applyPayment(tx, invoice, payment.amountMinor, true);
    await tx
      .update(payments)
      .set(succeeded)
      .where(and(eq(payments.organizationId, orgId), eq(payments.id, payment.id)));
    await this.webhookAudit(tx, orgId, {
      action: 'payment.succeeded',
      resourceType: 'payment',
      resourceId: payment.id,
      patientId: invoice.patientId,
      requestId,
      metadata: {
        eventId: event.id,
        invoiceId: invoice.id,
        method: 'stripe',
        amountMinor: payment.amountMinor,
        from: invoice.status,
        status: applied.status,
      },
    });
    if (applied.overpaidMinor > 0)
      await this.webhookAudit(tx, orgId, {
        action: 'payment.overpayment',
        resourceType: 'invoice',
        resourceId: invoice.id,
        patientId: invoice.patientId,
        requestId,
        metadata: { paymentId: payment.id, overpaidMinor: applied.overpaidMinor },
      });
    return finish('applied');
  }

  private webhookAudit(
    tx: TenantTransaction,
    orgId: string,
    event: Omit<AuditEvent, 'organizationId' | 'outcome' | 'actorType'> & {
      outcome?: AuditEvent['outcome'];
    },
  ) {
    return this.audit.record(
      { outcome: 'success', ...event, organizationId: orgId, actorType: 'webhook' },
      tx,
    );
  }

  private rejectAudit(
    tx: TenantTransaction,
    orgId: string,
    event: StripeEvent,
    session: SessionFields,
    payment: typeof payments.$inferSelect | null,
    reason: Outcome,
    requestId?: string,
  ) {
    return this.webhookAudit(tx, orgId, {
      action: 'payment.webhook.rejected',
      outcome: 'denied',
      resourceType: payment ? 'payment' : 'stripe_event',
      resourceId: payment?.id ?? event.id,
      requestId,
      metadata: {
        eventId: event.id,
        reason,
        ...(payment
          ? {
              invoiceId: payment.invoiceId,
              expectedAmountMinor: payment.amountMinor,
              receivedAmountMinor: session.amountTotal,
            }
          : {}),
      },
    });
  }

  /**
   * Live events are never stored (the table CHECK refuses them), and Stripe repeats the delivery for
   * days. The unique index `audit_webhook_rejection_once_uq` keeps one audit row per event.
   */
  private async rejectLivemode(event: StripeEvent, requestId?: string) {
    try {
      await this.audit.record(unknownClinicRejection(event, 'livemode', requestId));
    } catch (error) {
      const { code, constraint } = databaseCode(error);
      if (code !== '23505' || constraint !== 'audit_webhook_rejection_once_uq') throw error;
    }
  }

  /**
   * A metadata organization that does not exist: recorded without any tenant context, and audited
   * only by the delivery that stored the event.
   */
  private async reject(
    event: StripeEvent,
    session: SessionFields,
    reason: Outcome,
    requestId?: string,
  ) {
    await this.database.db.transaction(async (tx) => {
      const [stored] = await tx
        .insert(stripeWebhookEvents)
        .values({
          eventId: event.id,
          eventType: event.type,
          livemode: false,
          organizationId: null,
          payload: storedPayload(event, session),
          processedAt: this.clock.now(),
          processingAttempts: 1,
          lastError: reason,
        })
        .onConflictDoNothing()
        .returning({ eventId: stripeWebhookEvents.eventId });
      if (stored) await this.audit.record(unknownClinicRejection(event, reason, requestId), tx);
    });
  }

  private async recordAttempt(
    event: StripeEvent,
    session: SessionFields,
    orgId: string,
    reason: string,
  ) {
    try {
      await this.database.db
        .insert(stripeWebhookEvents)
        .values({
          eventId: event.id,
          eventType: event.type,
          livemode: false,
          organizationId: orgId,
          payload: storedPayload(event, session),
          processingAttempts: 1,
          lastError: reason,
        })
        .onConflictDoUpdate({
          target: stripeWebhookEvents.eventId,
          set: {
            processingAttempts: sql`${stripeWebhookEvents.processingAttempts} + 1`,
            lastError: reason,
          },
        });
    } catch (error) {
      logger.warn({ operation: 'stripe.webhook.attempt', reason }, 'Webhook attempt not recorded');
      void error;
    }
  }
}

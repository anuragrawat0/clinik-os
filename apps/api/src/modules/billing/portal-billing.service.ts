import { createHash } from 'node:crypto';
import { balanceMinor } from '@clinik/shared';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, lte } from 'drizzle-orm';
import { apiConfig } from '../../app.wiring';
import { notFound } from '../../core/access/access';
import { AuditWriter } from '../../core/audit';
import { CLOCK, type Clock } from '../../core/clock/clock';
import { DATABASE, DatabaseConnection } from '../../core/db/database.module';
import { organizations } from '../../core/db/schema/m1a';
import { patients } from '../../core/db/schema/m2a';
import { idempotencyKeys } from '../../core/db/schema/m2c';
import { patientAccounts } from '../../core/db/schema/m4';
import { insuranceClaims, invoiceItems, invoices, payments } from '../../core/db/schema/m5';
import { withTenantTransaction, type TenantTransaction } from '../../core/db/transaction-context';
import { conflict } from './billing-rules';
import type { CheckoutDto, PortalInvoiceDto } from './billing.dto';
import {
  PAYMENTS,
  PaymentsUnavailable,
  STRIPE_MAX_CHARGE_MINOR,
  STRIPE_MIN_CHARGE_MINOR,
  type PaymentsProvider,
} from './stripe';

const checkoutRoute = 'POST /portal/invoices/:id/checkout';
const dayMs = 86_400_000;
const visibleStatuses = ['issued', 'partially_paid', 'paid', 'void'] as const;
const payableStatuses = ['issued', 'partially_paid'] as const;

type Invoice = typeof invoices.$inferSelect;
type CheckoutResult = { status: number; body: CheckoutDto };
/** The Checkout session an attempt hands to the patient: newly created, or still open from before. */
type Offer = { paymentId: string; sessionId: string; url: string };
type CheckoutRequest = {
  orgId: string;
  userId: string;
  invoiceId: string;
  key: string;
  amountMinor: number;
  requestId: string | undefined;
};
type Located = {
  orgId: string;
  clinic: string;
  timezone: string;
  invoice: typeof invoices.$inferSelect;
};

export function invoiceRevision(view: PortalInvoiceDto) {
  return createHash('sha256').update(JSON.stringify(view)).digest('hex');
}

function isPayable(invoice: Invoice): boolean {
  return payableStatuses.some((status) => status === invoice.status) && balanceMinor(invoice) > 0;
}

function uuidFromDigest(digest: Buffer): string {
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Patient-facing billing (D60). Every query runs in the invoice's organization with the patient's
 * user id, joined through the patient's own portal link: another patient's invoice is a 404.
 */
@Injectable()
export class PortalBillingService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseConnection,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(PAYMENTS) private readonly provider: PaymentsProvider,
  ) {}

  private inTenant<T>(orgId: string, userId: string, work: (tx: TenantTransaction) => Promise<T>) {
    return withTenantTransaction(this.database.db, { orgId, userId }, work);
  }

  private async linkedOrganizations(userId: string): Promise<string[]> {
    const rows = await this.inTenant('', userId, (tx) =>
      tx
        .select({ orgId: patientAccounts.organizationId })
        .from(patientAccounts)
        .where(eq(patientAccounts.userId, userId)),
    );
    return [...new Set(rows.map(({ orgId }) => orgId))].sort();
  }

  /** Invoices of the patient linked to this user in `orgId`, active verified profiles only. */
  private ownInvoices(tx: TenantTransaction, orgId: string, userId: string) {
    return tx
      .select({
        invoice: invoices,
        clinic: organizations.name,
        timezone: organizations.defaultTimezone,
      })
      .from(invoices)
      .innerJoin(
        patientAccounts,
        and(
          eq(patientAccounts.organizationId, orgId),
          eq(patientAccounts.patientId, invoices.patientId),
          eq(patientAccounts.userId, userId),
        ),
      )
      .innerJoin(
        patients,
        and(
          eq(patients.organizationId, orgId),
          eq(patients.id, invoices.patientId),
          eq(patients.status, 'active'),
          eq(patients.verificationStatus, 'verified'),
        ),
      )
      .innerJoin(
        organizations,
        and(eq(organizations.id, orgId), eq(organizations.status, 'active')),
      );
  }

  private async view(tx: TenantTransaction, { orgId, clinic, timezone, invoice }: Located) {
    // One transaction is one connection: queries run one after another.
    const items = await tx
      .select()
      .from(invoiceItems)
      .where(and(eq(invoiceItems.organizationId, orgId), eq(invoiceItems.invoiceId, invoice.id)))
      .orderBy(asc(invoiceItems.sortOrder), asc(invoiceItems.id));
    const claims = await tx
      .select({ claimNumber: insuranceClaims.claimNumber, status: insuranceClaims.status })
      .from(insuranceClaims)
      .where(
        and(eq(insuranceClaims.organizationId, orgId), eq(insuranceClaims.invoiceId, invoice.id)),
      )
      .orderBy(asc(insuranceClaims.createdAt));
    const history = await tx
      .select({
        method: payments.method,
        status: payments.status,
        amountMinor: payments.amountMinor,
        received: payments.receivedAt,
        created: payments.createdAt,
      })
      .from(payments)
      .where(and(eq(payments.organizationId, orgId), eq(payments.invoiceId, invoice.id)))
      .orderBy(desc(payments.createdAt), payments.id);
    const status = invoice.status as PortalInvoiceDto['status'];
    return {
      id: invoice.id,
      organizationId: orgId,
      clinic,
      timezone,
      invoiceNumber: invoice.invoiceNumber ?? '',
      status,
      issuedAt: invoice.issuedAt ?? invoice.createdAt,
      dueDate: invoice.dueDate,
      subtotalMinor: invoice.subtotalMinor,
      discountMinor: invoice.discountMinor,
      totalMinor: invoice.totalMinor,
      amountPaidMinor: invoice.amountPaidMinor,
      balanceMinor: balanceMinor(invoice),
      payable: isPayable(invoice),
      payments: history.map(({ method, status, amountMinor, received, created }) => ({
        method,
        status,
        amountMinor,
        date: received ?? created,
      })),
      items: items.map((item) => ({
        description: item.description,
        quantity: item.quantity,
        unitPriceMinor: item.unitPriceMinor,
        lineSubtotalMinor: item.lineSubtotalMinor,
      })),
      claims,
    } satisfies PortalInvoiceDto;
  }

  async history(tx: TenantTransaction, orgId: string, userId: string, patientId: string) {
    const rows = await this.ownInvoices(tx, orgId, userId)
      .where(
        and(
          eq(invoices.organizationId, orgId),
          eq(invoices.patientId, patientId),
          inArray(invoices.status, visibleStatuses),
        ),
      )
      .orderBy(desc(invoices.issuedAt), desc(invoices.id));
    const views: PortalInvoiceDto[] = [];
    for (const row of rows) views.push(await this.view(tx, { orgId, ...row }));
    return views;
  }

  private auditRead(
    tx: TenantTransaction,
    orgId: string,
    userId: string,
    invoice: Invoice,
    requestId?: string,
  ) {
    return this.audit.record(
      {
        organizationId: orgId,
        actorUserId: userId,
        actorRoles: ['patient'],
        patientId: invoice.patientId,
        resourceType: 'invoice',
        resourceId: invoice.id,
        action: 'portal.record.read',
        outcome: 'success',
        requestId,
      },
      tx,
    );
  }
  /** My invoices: issued or partially paid invoices of every linked profile. */
  async list(userId: string, requestId?: string): Promise<PortalInvoiceDto[]> {
    const result: PortalInvoiceDto[] = [];
    for (const orgId of await this.linkedOrganizations(userId)) {
      const rows = await this.inTenant(orgId, userId, async (tx) => {
        const located = await this.ownInvoices(tx, orgId, userId)
          .where(and(eq(invoices.organizationId, orgId), inArray(invoices.status, payableStatuses)))
          .orderBy(desc(invoices.issuedAt), desc(invoices.id));
        const views: PortalInvoiceDto[] = [];
        for (const row of located) {
          views.push(await this.view(tx, { orgId, ...row }));
          await this.auditRead(tx, orgId, userId, row.invoice, requestId);
        }
        return views;
      });
      result.push(...rows);
    }
    return result.sort((first, second) => second.issuedAt.getTime() - first.issuedAt.getTime());
  }

  private async locate(userId: string, invoiceId: string): Promise<string> {
    for (const orgId of await this.linkedOrganizations(userId)) {
      const [row] = await this.inTenant(orgId, userId, (tx) =>
        this.ownInvoices(tx, orgId, userId)
          .where(
            and(
              eq(invoices.organizationId, orgId),
              eq(invoices.id, invoiceId),
              inArray(invoices.status, visibleStatuses),
            ),
          )
          .limit(1),
      );
      if (row) return orgId;
    }
    notFound();
  }

  /** The success page polls this. It only reads; the webhook alone marks payment. */
  async get(
    userId: string,
    invoiceId: string,
    requestId?: string,
    previous?: string,
  ): Promise<PortalInvoiceDto> {
    const orgId = await this.locate(userId, invoiceId);
    return this.inTenant(orgId, userId, async (tx) => {
      const [row] = await this.ownInvoices(tx, orgId, userId).where(
        and(
          eq(invoices.organizationId, orgId),
          eq(invoices.id, invoiceId),
          inArray(invoices.status, visibleStatuses),
        ),
      );
      if (!row) notFound();
      const view = await this.view(tx, { orgId, ...row });
      if (previous !== invoiceRevision(view))
        await this.auditRead(tx, orgId, userId, row.invoice, requestId);
      return view;
    });
  }

  /** Runs one provider call. Never inside a transaction (ARCHITECTURE §3.3 rule 4). */
  private async stripe<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof PaymentsUnavailable)
        throw new HttpException({ code: 'PAYMENT_PROVIDER_UNAVAILABLE' }, 503);
      throw error;
    }
  }

  private stripePayments(tx: TenantTransaction, orgId: string, invoiceId: string) {
    return tx
      .select({
        id: payments.id,
        status: payments.status,
        amountMinor: payments.amountMinor,
        sessionId: payments.stripeCheckoutSessionId,
      })
      .from(payments)
      .where(
        and(
          eq(payments.organizationId, orgId),
          eq(payments.invoiceId, invoiceId),
          eq(payments.method, 'stripe'),
        ),
      )
      .orderBy(desc(payments.createdAt), desc(payments.id));
  }

  /**
   * Opens Stripe Checkout for the full balance (D60). An invoice has at most one open session: a
   * second Pay for the same balance returns it, and a session for another balance is expired first.
   * The Idempotency-Key is stored with the response (D23) and is part of the key sent to Stripe.
   */
  async checkout(
    userId: string,
    invoiceId: string,
    key: string,
    amountMinor: number,
    requestId: string | undefined,
  ): Promise<CheckoutResult> {
    const orgId = await this.locate(userId, invoiceId);
    const request = { orgId, userId, invoiceId, key, amountMinor, requestId };
    // Another checkout or payment can win between the transactions: start again from its result.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const result = await this.tryCheckout(request);
      if (result) return result;
    }
    conflict('CONCURRENT_UPDATE');
  }

  private async tryCheckout(request: CheckoutRequest): Promise<CheckoutResult | undefined> {
    const { orgId, userId, invoiceId, key, amountMinor } = request;
    const now = this.clock.now();
    const hash = createHash('sha256').update(JSON.stringify({ invoiceId, amountMinor })).digest();
    const selector = and(
      eq(idempotencyKeys.organizationId, orgId),
      eq(idempotencyKeys.userId, userId),
      eq(idempotencyKeys.key, key),
    );
    const prepared = await this.inTenant(orgId, userId, async (tx) => {
      const [previous] = await tx.select().from(idempotencyKeys).where(selector);
      if (previous && previous.expiresAt > now) {
        if (previous.route !== checkoutRoute || !previous.requestHash.equals(hash))
          throw new HttpException({ code: 'IDEMPOTENCY_KEY_REUSED' }, 422);
        // D60: even a matching key must recheck ownership, balance and live session state.
        // settleEarlierSessions runs outside the transaction and reuses an open URL.
      }
      const [row] = await this.ownInvoices(tx, orgId, userId).where(
        and(eq(invoices.organizationId, orgId), eq(invoices.id, invoiceId)),
      );
      if (!row) notFound();
      if (!isPayable(row.invoice)) conflict('INVOICE_NOT_PAYABLE');
      if (balanceMinor(row.invoice) !== amountMinor) conflict('BALANCE_CHANGED');
      if (amountMinor < STRIPE_MIN_CHARGE_MINOR || amountMinor > STRIPE_MAX_CHARGE_MINOR)
        conflict('INVOICE_NOT_PAYABLE_ONLINE');
      return { invoice: row.invoice, earlier: await this.stripePayments(tx, orgId, invoiceId) };
    });
    const { invoice, earlier } = prepared;

    const open = await this.settleEarlierSessions(request, invoice, earlier);
    // The number of earlier Stripe payments makes a key reused after its 24-hour expiry a new
    // payment and a new Stripe request, while concurrent retries still agree on one session.
    const scope = createHash('sha256')
      .update(`${orgId}\0${userId}\0${key}\0${hash.toString('hex')}\0${earlier.length}`)
      .digest();
    const offer = open ?? (await this.createSession(orgId, invoice, amountMinor, scope));

    const saved = await this.inTenant(orgId, userId, async (tx) => {
      const [row] = await this.ownInvoices(tx, orgId, userId)
        .where(and(eq(invoices.organizationId, orgId), eq(invoices.id, invoiceId)))
        .for('update', { of: invoices });
      const current = await this.stripePayments(tx, orgId, invoiceId);
      const own = current.find(({ id }) => id === offer.paymentId);
      // Under the invoice lock: the balance, the offered payment and "one open session" still hold.
      if (
        !row ||
        !isPayable(row.invoice) ||
        balanceMinor(row.invoice) !== amountMinor ||
        (own && own.status !== 'pending') ||
        current.some(({ id, status }) => id !== offer.paymentId && status === 'pending')
      )
        return { unused: !own };
      return { result: await this.saveCheckout(tx, request, invoice, offer, hash, now) };
    });
    if (saved.result) return saved.result;
    // Nobody received this session's URL and no payment row points at it. If Stripe cannot expire it
    // now (the provider logs that), it expires by itself, so the attempt continues.
    if (saved.unused)
      await this.provider.expireCheckoutSession(offer.sessionId).catch((error: unknown) => {
        if (!(error instanceof PaymentsUnavailable)) throw error;
      });
    return undefined;
  }

  /**
   * Finds the pending session to reuse for this balance and retires every other one. A session the
   * patient has already completed stops a second payment until the webhook settles it.
   */
  private async settleEarlierSessions(
    request: CheckoutRequest,
    invoice: Invoice,
    earlier: Awaited<ReturnType<PortalBillingService['stripePayments']>>,
  ): Promise<Offer | undefined> {
    let reusable: Offer | undefined;
    for (const { id, status, amountMinor, sessionId } of earlier) {
      if (status !== 'pending' || !sessionId) continue;
      let state = await this.stripe(() => this.provider.checkoutSession(sessionId));
      let reason = 'checkout_expired';
      if (state.status === 'open') {
        if (!reusable && amountMinor === request.amountMinor) {
          reusable = { paymentId: id, sessionId, url: state.url };
          continue;
        }
        reason = 'balance_changed';
        state = await this.stripe(() => this.provider.expireCheckoutSession(sessionId));
      }
      if (state.status === 'complete') conflict('PAYMENT_CONFIRMING');
      await this.cancelPayment(request, invoice, id, amountMinor, reason);
    }
    return reusable;
  }

  /** Stripe has confirmed that this payment's session can no longer be paid. */
  private async cancelPayment(
    { orgId, userId, requestId }: CheckoutRequest,
    invoice: Invoice,
    paymentId: string,
    amountMinor: number,
    reason: string,
  ) {
    await this.inTenant(orgId, userId, async (tx) => {
      const [cancelled] = await tx
        .update(payments)
        .set({ status: 'cancelled', failureReason: reason })
        .where(
          and(
            eq(payments.organizationId, orgId),
            eq(payments.id, paymentId),
            eq(payments.status, 'pending'),
          ),
        )
        .returning({ id: payments.id });
      if (cancelled)
        await this.audit.record(
          {
            organizationId: orgId,
            actorUserId: userId,
            actorRoles: ['patient'],
            action: 'payment.checkout_cancelled',
            outcome: 'success',
            resourceType: 'payment',
            resourceId: paymentId,
            patientId: invoice.patientId,
            requestId,
            metadata: { invoiceId: invoice.id, amountMinor, reason, status: 'cancelled' },
          },
          tx,
        );
    });
  }

  private async createSession(
    orgId: string,
    invoice: Invoice,
    amountMinor: number,
    scope: Buffer,
  ): Promise<Offer> {
    const paymentId = uuidFromDigest(scope);
    // Return URLs carry the invoice id only. A configured template may use {INVOICE_ID}.
    const returnUrl = (template: string | undefined, path: string) =>
      template
        ? template.replaceAll('{INVOICE_ID}', invoice.id)
        : new URL(path, apiConfig.APP_BASE_URL).href;
    const session = await this.stripe(() =>
      this.provider.createCheckoutSession({
        organizationId: orgId,
        invoiceId: invoice.id,
        paymentId,
        invoiceNumber: invoice.invoiceNumber ?? '',
        amountMinor,
        successUrl: returnUrl(apiConfig.STRIPE_SUCCESS_URL, `/portal/invoices/${invoice.id}/paid`),
        cancelUrl: returnUrl(apiConfig.STRIPE_CANCEL_URL, '/portal/invoices'),
        idempotencyKey: `clinik-checkout-${scope.toString('hex')}`,
      }),
    );
    return { paymentId, sessionId: session.id, url: session.url };
  }

  /** Records the payment (once) and the idempotent response. The caller holds the invoice lock. */
  private async saveCheckout(
    tx: TenantTransaction,
    { orgId, userId, key, amountMinor, requestId }: CheckoutRequest,
    invoice: Invoice,
    offer: Offer,
    hash: Buffer,
    now: Date,
  ): Promise<CheckoutResult> {
    const [created] = await tx
      .insert(payments)
      .values({
        id: offer.paymentId,
        organizationId: orgId,
        invoiceId: invoice.id,
        amountMinor,
        method: 'stripe',
        status: 'pending',
        stripeCheckoutSessionId: offer.sessionId,
      })
      .onConflictDoNothing()
      .returning({ id: payments.id });
    const body: CheckoutDto = { checkoutUrl: offer.url };
    const stored = {
      route: checkoutRoute,
      requestHash: hash,
      responseBody: body,
      responseStatus: 201,
      createdAt: now,
      expiresAt: new Date(now.getTime() + dayMs),
    } as const;
    const [saved] = await tx
      .insert(idempotencyKeys)
      .values({ organizationId: orgId, userId, key, ...stored })
      .onConflictDoUpdate({
        target: [idempotencyKeys.organizationId, idempotencyKeys.userId, idempotencyKeys.key],
        set: stored,
        setWhere: lte(idempotencyKeys.expiresAt, now),
      })
      .returning({ id: idempotencyKeys.id });
    if (created)
      await this.audit.record(
        {
          organizationId: orgId,
          actorUserId: userId,
          actorRoles: ['patient'],
          action: 'payment.checkout_created',
          outcome: 'success',
          resourceType: 'payment',
          resourceId: offer.paymentId,
          patientId: invoice.patientId,
          requestId,
          metadata: { invoiceId: invoice.id, amountMinor, status: 'pending' },
        },
        tx,
      );
    if (!saved) {
      const [winner] = await tx
        .select()
        .from(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.organizationId, orgId),
            eq(idempotencyKeys.userId, userId),
            eq(idempotencyKeys.key, key),
          ),
        );
      if (!winner || winner.route !== checkoutRoute || !winner.requestHash.equals(hash))
        throw new HttpException({ code: 'IDEMPOTENCY_KEY_REUSED' }, 422);
      // A matching key may still hold the URL of an expired session. Return only the live offer.
      return { status: winner.responseStatus, body };
    }
    return { status: stored.responseStatus, body };
  }
}

import { createHash, randomBytes } from 'node:crypto';
import Stripe from 'stripe';
import { logger } from '../../core/logging/logger';

export const PAYMENTS = Symbol('PAYMENTS');

/**
 * Stripe's INR limits (https://docs.stripe.com/currencies): at least ₹0.50, and at most nine digits
 * (₹99,99,999.99) outside the larger card-network limits, which do not cover every method.
 */
export const STRIPE_MIN_CHARGE_MINOR = 50;
export const STRIPE_MAX_CHARGE_MINOR = 999_999_999;

/** Everything Stripe sees. Identifiers and the amount only: no names, emails or clinical data. */
export interface CheckoutInput {
  organizationId: string;
  invoiceId: string;
  paymentId: string;
  invoiceNumber: string;
  amountMinor: number;
  successUrl: string;
  cancelUrl: string;
  idempotencyKey: string;
}

export interface CheckoutSession {
  id: string;
  url: string;
}

/** `complete` means the customer finished paying, even if the webhook has not arrived yet. */
export type SessionState = { status: 'open'; url: string } | { status: 'complete' | 'expired' };

export interface PaymentsProvider {
  readonly mode: 'stripe' | 'fake';
  createCheckoutSession(input: CheckoutInput): Promise<CheckoutSession>;
  /** The session's current state. A session Stripe does not know can no longer be paid. */
  checkoutSession(sessionId: string): Promise<SessionState>;
  /** Expires an open session and returns its final state: `complete` if the customer paid first. */
  expireCheckoutSession(sessionId: string): Promise<SessionState>;
}

export class PaymentsUnavailable extends Error {
  constructor() {
    super('Payment provider unavailable');
    this.name = 'PaymentsUnavailable';
  }
}

export function checkoutMetadata(input: CheckoutInput) {
  return {
    organization_id: input.organizationId,
    invoice_id: input.invoiceId,
    payment_id: input.paymentId,
  };
}

const stripeErrorTypes = new Set([
  'StripeCardError',
  'StripeInvalidRequestError',
  'StripeAPIError',
  'StripeAuthenticationError',
  'StripePermissionError',
  'StripeRateLimitError',
  'StripeConnectionError',
  'StripeIdempotencyError',
]);

function stripeErrorField(error: unknown, field: 'type' | 'code'): string | undefined {
  const value =
    error instanceof Error ? (error as { type?: unknown; code?: unknown })[field] : null;
  return typeof value === 'string' ? value : undefined;
}

function providerFailure(operation: string, error: unknown) {
  const type = stripeErrorField(error, 'type');
  const status =
    error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number'
      ? error.statusCode
      : undefined;
  return {
    operation,
    errorType: type && stripeErrorTypes.has(type) ? type : 'unknown',
    ...(status !== undefined && status >= 400 && status <= 599 ? { status } : {}),
  };
}

/** Real Stripe client (test mode only; the startup guard refuses other keys). */
export class StripePaymentsProvider implements PaymentsProvider {
  readonly mode = 'stripe' as const;
  private readonly client: Stripe;

  constructor(secretKey: string, client?: Stripe) {
    this.client = client ?? new Stripe(secretKey, { maxNetworkRetries: 1, timeout: 10_000 });
  }

  async createCheckoutSession(input: CheckoutInput): Promise<CheckoutSession> {
    const metadata = checkoutMetadata(input);
    try {
      const session = await this.client.checkout.sessions.create(
        {
          mode: 'payment',
          allowed_payment_method_types: ['card'],
          client_reference_id: input.paymentId,
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: 'inr',
                unit_amount: input.amountMinor,
                product_data: { name: `Invoice ${input.invoiceNumber}` },
              },
            },
          ],
          metadata,
          payment_intent_data: { metadata },
          success_url: input.successUrl,
          cancel_url: input.cancelUrl,
        },
        { idempotencyKey: input.idempotencyKey },
      );
      if (!session.url || session.amount_total !== input.amountMinor || session.currency !== 'inr')
        throw new Error('Unexpected Checkout Session');
      return { id: session.id, url: session.url };
    } catch (error) {
      logger.warn(providerFailure('checkout.create', error), 'Payment provider request failed');
      throw new PaymentsUnavailable();
    }
  }

  async checkoutSession(sessionId: string): Promise<SessionState> {
    try {
      const { status, url } = await this.client.checkout.sessions.retrieve(sessionId);
      if (status === 'open' && url) return { status: 'open', url };
      if (status === 'complete') return { status: 'complete' };
      if (status === 'expired') return { status: 'expired' };
      throw new Error('Unexpected Checkout Session');
    } catch (error) {
      if (stripeErrorField(error, 'code') === 'resource_missing') return { status: 'expired' };
      logger.warn(providerFailure('checkout.retrieve', error), 'Payment provider request failed');
      throw new PaymentsUnavailable();
    }
  }

  async expireCheckoutSession(sessionId: string): Promise<SessionState> {
    try {
      await this.client.checkout.sessions.expire(sessionId);
      return { status: 'expired' };
    } catch (error) {
      // Stripe refuses to expire a session that is no longer open: it was paid or expired meanwhile.
      if (stripeErrorField(error, 'type') === 'StripeInvalidRequestError') {
        const state = await this.checkoutSession(sessionId);
        if (state.status !== 'open') return state;
      }
      logger.warn(providerFailure('checkout.expire', error), 'Payment provider request failed');
      throw new PaymentsUnavailable();
    }
  }
}

/**
 * Development and test stand-in. It never calls Stripe. Like Stripe it replays a session for the
 * same idempotency key and parameters and refuses the key with different parameters. The session
 * URL is the success URL, so a browser lands on the polling page; a locally signed webhook then
 * completes the payment.
 */
export class FakePaymentsProvider implements PaymentsProvider {
  readonly mode = 'fake' as const;
  readonly calls: CheckoutInput[] = [];
  readonly expired: string[] = [];
  private readonly sessions = new Map<
    string,
    { fingerprint: string; session: CheckoutSession; status: SessionState['status'] }
  >();
  /** Test hook that runs at the moment a provider call would leave the process. */
  onCreate?: (input: CheckoutInput) => void;
  /** Test hook for the calls that read or expire a session. */
  onSession?: (operation: 'retrieve' | 'expire', sessionId: string) => void;
  failNext = false;

  async createCheckoutSession(input: CheckoutInput): Promise<CheckoutSession> {
    this.onCreate?.(input);
    this.calls.push(input);
    if (this.failNext) {
      this.failNext = false;
      throw new PaymentsUnavailable();
    }
    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ ...input, idempotencyKey: undefined }))
      .digest('hex');
    const prior = this.sessions.get(input.idempotencyKey);
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new PaymentsUnavailable();
      return prior.session;
    }
    const session = {
      id: `cs_test_fake_${randomBytes(12).toString('hex')}`,
      url: input.successUrl,
    };
    this.sessions.set(input.idempotencyKey, { fingerprint, session, status: 'open' });
    return session;
  }

  private find(sessionId: string) {
    return [...this.sessions.values()].find(({ session }) => session.id === sessionId);
  }

  private state(sessionId: string): SessionState {
    const found = this.find(sessionId);
    if (!found) return { status: 'expired' };
    return found.status === 'open'
      ? { status: 'open', url: found.session.url }
      : { status: found.status };
  }

  async checkoutSession(sessionId: string): Promise<SessionState> {
    this.onSession?.('retrieve', sessionId);
    return this.state(sessionId);
  }

  async expireCheckoutSession(sessionId: string): Promise<SessionState> {
    this.onSession?.('expire', sessionId);
    const found = this.find(sessionId);
    if (found?.status === 'open') {
      found.status = 'expired';
      this.expired.push(sessionId);
    }
    return this.state(sessionId);
  }

  /** Test hook: the customer paid, or Stripe's own 24-hour expiry passed. */
  setStatus(sessionId: string, status: SessionState['status']) {
    const found = this.find(sessionId);
    if (found) found.status = status;
  }

  /** The session created for a payment, for tests that sign the matching webhook. */
  sessionFor(paymentId: string): CheckoutSession | undefined {
    const call = [...this.calls].reverse().find((candidate) => candidate.paymentId === paymentId);
    return call ? this.sessions.get(call.idempotencyKey)?.session : undefined;
  }
}

export type StripeEvent = Stripe.Event;

/**
 * Verifies the `Stripe-Signature` header over the exact raw bytes with the default five-minute
 * tolerance. Throws on a missing, malformed, tampered or expired signature.
 */
export function verifyStripeEvent(
  rawBody: Buffer,
  signature: string,
  secret: string,
  receivedAtMs: number,
): StripeEvent {
  return Stripe.webhooks.constructEvent(
    rawBody,
    signature,
    secret,
    undefined,
    undefined,
    receivedAtMs,
  );
}

/** Signs a payload the way Stripe does. Tests and the local smoke use it with a test secret. */
export function signStripePayload(payload: string, secret: string, timestampSeconds: number) {
  return Stripe.webhooks.generateTestHeaderString({ payload, secret, timestamp: timestampSeconds });
}

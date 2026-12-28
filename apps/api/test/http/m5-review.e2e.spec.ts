// Opus M5 review probes. Synthetic data only. Each `R5-…` id matches the review report
// (as-built/audits/2026-12-15-m5-review.md). Probes named "current behaviour" document a CONFIRMED
// finding and must be converted to the acceptance assertion in the report when the fix lands.
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadApiConfig } from '../../src/core/config/config';
import { logger } from '../../src/core/logging/logger';
import { logApiStartupFailure } from '../../src/core/logging/startup-failure';
import { stripeWebhookRawBody } from '../../src/http-app';
import { BillingService } from '../../src/modules/billing/billing.service';
import {
  PAYMENTS,
  signStripePayload,
  type FakePaymentsProvider,
} from '../../src/modules/billing/stripe';
import { SessionService } from '../../src/modules/identity/core';
import { organizationA, organizationB } from '../db/harness';
import { collectControllerRoutes } from '../helpers/express-routes';
import { FakeClock, HOUR } from '../helpers/fake-clock';
import {
  api,
  foreignBranch,
  orgPath,
  primaryBranch,
  startM2aHttp,
  type M2aHttp,
} from '../helpers/m2a-http';
import {
  issuedInvoice,
  policy,
  portalUser,
  postWebhook,
  sessionEvent,
  useFakeStripe,
  verifiedPatient,
  webhookSecret,
} from '../helpers/m5-billing';
import type { FixtureMeta } from '../helpers/request-meta';

const start = new Date('2031-07-01T09:00:00.000Z');
const clock = new FakeClock(start);
const org = orgPath();
type Member = Awaited<ReturnType<M2aHttp['member']>>;
let http: M2aHttp;
let provider: FakePaymentsProvider;
let owner: Member;
let patientId: string;
let patient: Awaited<ReturnType<typeof portalUser>>;

const portal = (id: string) => `${api}/portal/invoices/${id}`;

function checkout(
  invoiceId: string,
  amountMinor: number,
  key: string = randomUUID(),
  cookie = patient.cookie,
) {
  return http
    .call('post', `${portal(invoiceId)}/checkout`, cookie)
    .set('Idempotency-Key', key)
    .send({ amountMinor });
}

async function query<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
  return (await http.harness.adminPool.query(text, params)).rows as T[];
}

async function invoiceState(id: string) {
  return (
    await query<{ status: string; paid: number }>(
      'SELECT status, amount_paid_minor::int AS paid FROM invoices WHERE id = $1',
      [id],
    )
  )[0];
}

async function stripePayments(invoiceId: string) {
  return query<{ id: string; status: string; amount: number; session: string; reason: string }>(
    `SELECT id, status, amount_minor::int AS amount, stripe_checkout_session_id AS session,
            failure_reason AS reason
       FROM payments WHERE invoice_id = $1 AND method = 'stripe' ORDER BY created_at, id`,
    [invoiceId],
  );
}

async function auditCount(action: string) {
  return (
    await query<{ n: number }>('SELECT count(*)::int AS n FROM audit_logs WHERE action = $1', [
      action,
    ])
  )[0]!.n;
}

/** An issued invoice with one completed checkout; returns the matching webhook input. */
async function checkedOut(totalMinor = 100_000) {
  const invoice = await issuedInvoice(http, owner.cookie, patientId, [
    { description: 'Synthetic visit', unitPriceMinor: totalMinor, quantity: 1 },
  ]);
  await checkout(invoice.id, totalMinor).expect(201);
  const [payment] = await stripePayments(invoice.id);
  return {
    invoice,
    payment: payment!,
    event: {
      sessionId: payment!.session,
      organizationId: organizationA,
      invoiceId: invoice.id,
      paymentId: payment!.id,
      amountTotal: totalMinor,
    },
  };
}

const now = () => clock.now().getTime();

describe('Opus M5 review probes', () => {
  beforeAll(async () => {
    useFakeStripe();
    http = await startM2aHttp(clock);
    provider = http.app.get(PAYMENTS);
  }, 180_000);
  afterAll(async () => http?.close());
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    clock.set(start);
    provider.calls.length = 0;
    provider.onCreate = undefined;
    await http.harness.adminPool.query('TRUNCATE stripe_webhook_events');
    await http.seed();
    owner = await http.member([{ role: 'org_owner', branchId: null }]);
    patientId = await verifiedPatient(http);
    patient = await portalUser(http, patientId);
  });

  // ---------- webhook ----------

  it('R5-W1 twelve parallel deliveries of one event settle the invoice exactly once', async () => {
    const { invoice, event } = await checkedOut();
    const payload = sessionEvent({ ...event, eventId: 'evt_test_parallel' });
    const responses = await Promise.all(
      Array.from({ length: 12 }, () => postWebhook(http, payload, now())),
    );
    expect(responses.map(({ status }) => status)).toEqual(Array(12).fill(200));
    expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 100_000 });
    expect(await auditCount('payment.succeeded')).toBe(1);
    expect(await auditCount('payment.overpayment')).toBe(0);
    expect(
      await query('SELECT processing_attempts, last_error FROM stripe_webhook_events'),
    ).toEqual([{ processing_attempts: 1, last_error: null }]);
  });

  it('R5-W2 one session delivered under two event ids, six times each in parallel, settles once', async () => {
    const { invoice, event } = await checkedOut();
    const first = sessionEvent({ ...event, eventId: 'evt_test_same_session_1' });
    const second = sessionEvent({ ...event, eventId: 'evt_test_same_session_2' });
    const responses = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        postWebhook(http, index % 2 ? first : second, now()),
      ),
    );
    expect(responses.every(({ status }) => status === 200)).toBe(true);
    expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 100_000 });
    expect(await auditCount('payment.succeeded')).toBe(1);
    expect((await stripePayments(invoice.id)).map(({ status }) => status)).toEqual(['succeeded']);
  });

  it('R5-W3 a payment failed on a mismatch stays failed when another event id arrives', async () => {
    const { invoice, payment, event } = await checkedOut();
    await postWebhook(
      http,
      sessionEvent({ ...event, eventId: 'evt_test_mismatch', amountTotal: 1 }),
      now(),
    ).expect(200);
    expect(await stripePayments(invoice.id)).toEqual([
      expect.objectContaining({ id: payment.id, status: 'failed', reason: 'amount_mismatch' }),
    ]);
    // A different event id for the same session: the failed row is terminal.
    await postWebhook(
      http,
      sessionEvent({ ...event, eventId: 'evt_test_after_fail' }),
      now(),
    ).expect(200);
    // R5-03 fixed: the payment stays failed, the invoice unpaid, and the event is audited.
    expect(await stripePayments(invoice.id)).toEqual([
      expect.objectContaining({ id: payment.id, status: 'failed', reason: 'amount_mismatch' }),
    ]);
    expect(await invoiceState(invoice.id)).toEqual({ status: 'issued', paid: 0 });
    expect(await auditCount('payment.webhook.rejected')).toBe(2);
  });

  it('R5-W4 metadata naming another tenant cannot touch either tenant, even with a real invoice id there', async () => {
    const { invoice, event } = await checkedOut();
    const patientB = await verifiedPatient(http, organizationB);
    const ownerB = await http.member([{ role: 'org_owner', branchId: null }], organizationB);
    const invoiceB = await issuedInvoice(
      http,
      ownerB.cookie,
      patientB,
      undefined,
      0,
      organizationB,
      foreignBranch,
    );
    // Org B and an org B invoice id, but org A's session and payment: B cannot see A's payment.
    const crossed = sessionEvent({
      ...event,
      eventId: 'evt_test_cross_tenant',
      organizationId: organizationB,
      invoiceId: invoiceB.id,
    });
    await postWebhook(http, crossed, now())
      .expect(503)
      .expect(({ body }) => {
        expect(body.code).toBe('WEBHOOK_RETRY');
        expect(JSON.stringify(body)).not.toMatch(/cs_test|evt_test|10000000-|synthetic/i);
      });
    expect(await invoiceState(invoice.id)).toEqual({ status: 'issued', paid: 0 });
    expect(await invoiceState(invoiceB.id)).toEqual({ status: 'issued', paid: 0 });
    expect((await stripePayments(invoice.id)).map(({ status }) => status)).toEqual(['pending']);
    // The genuine event still settles in org A.
    await postWebhook(http, sessionEvent(event), now()).expect(200);
    expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 100_000 });
    expect(await invoiceState(invoiceB.id)).toEqual({ status: 'issued', paid: 0 });
  });

  it('R5-W5 replays of livemode and unknown-clinic events write one audit row per event id', async () => {
    const { event } = await checkedOut();
    const live = sessionEvent({ ...event, eventId: 'evt_test_live_replay', livemode: true });
    const unknown = sessionEvent({
      ...event,
      eventId: 'evt_test_unknown_org_replay',
      organizationId: randomUUID(),
    });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await postWebhook(http, live, now()).expect(400);
      await postWebhook(http, unknown, now()).expect(200);
    }
    // R5-06 fixed: two distinct events, six deliveries, exactly one rejection row per event id.
    expect(
      await query(
        `SELECT resource_id AS event, count(*)::int AS n FROM audit_logs
          WHERE action = 'payment.webhook.rejected' GROUP BY resource_id ORDER BY resource_id`,
      ),
    ).toEqual([
      { event: 'evt_test_live_replay', n: 1 },
      { event: 'evt_test_unknown_org_replay', n: 1 },
    ]);
  });

  it('R5-W6 a database failure during settlement answers 500, commits nothing and the redelivery settles', async () => {
    const { invoice, payment, event } = await checkedOut();
    const billing = http.app.get(BillingService);
    vi.spyOn(billing, 'applyPayment').mockRejectedValueOnce(new Error('synthetic failure'));
    const logged: unknown[] = [];
    for (const level of ['error', 'warn', 'info'] as const)
      vi.spyOn(logger, level).mockImplementation(((...args: unknown[]) => {
        // pino-http hands raw req/res objects to its own serializers (id, method, status and
        // headers only); the emitted lines are covered by the PHI log scan. Keep app-level calls.
        const [first] = args;
        if (!(first && typeof first === 'object' && 'res' in first)) logged.push(args);
      }) as never);
    const payload = sessionEvent({ ...event, eventId: 'evt_test_db_failure' });
    const failed = await postWebhook(http, payload, now());
    expect(failed.status).toBe(500);
    expect(JSON.stringify(failed.body)).not.toMatch(/cs_test|evt_test|synthetic|whsec|v1=/i);
    expect(await invoiceState(invoice.id)).toEqual({ status: 'issued', paid: 0 });
    expect(await stripePayments(invoice.id)).toEqual([
      expect.objectContaining({ id: payment.id, status: 'pending' }),
    ]);
    // The event row rolled back with the settlement: nothing marks it processed.
    expect(await query('SELECT processed_at FROM stripe_webhook_events')).toEqual([]);
    const seen = new WeakSet<object>();
    const logText = JSON.stringify(logged, (_key, value: unknown) => {
      if (typeof value !== 'object' || value === null) return value;
      if (seen.has(value)) return undefined;
      seen.add(value);
      return value;
    });
    expect(logText).not.toMatch(/synthetic-customer|cs_test|whsec_|v1=|customer_details/);
    vi.restoreAllMocks();
    await postWebhook(http, payload, now()).expect(200);
    expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 100_000 });
  });

  it('R5-W7 the signature covers the exact raw bytes and the raw parser serves only the webhook path', async () => {
    const { invoice, event } = await checkedOut();
    // Pretty-printed JSON: a re-serialised body would not match this signature.
    const pretty = JSON.stringify(JSON.parse(sessionEvent(event)), null, 3);
    await postWebhook(http, pretty, now()).expect(200);
    expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 100_000 });
    // Same bytes signed, sent with a trailing newline appended: refused.
    const { invoice: second, event: secondEvent } = await checkedOut();
    const body = sessionEvent(secondEvent);
    const signature = signStripePayload(body, webhookSecret, Math.floor(now() / 1000));
    await postWebhook(http, `${body}\n`, now(), { signature }).expect(400);
    expect(await invoiceState(second.id)).toEqual({ status: 'issued', paid: 0 });
    // The middleware leaves every other path and method to the normal parsers.
    for (const [method, path] of [
      ['POST', '/api/v1/webhooks/stripe-other'],
      ['POST', '/api/v1/webhooks'],
      ['GET', '/api/v1/webhooks/stripe'],
      ['POST', `/api/v1/orgs/${organizationA}/invoices`],
    ]) {
      const next = vi.fn();
      const on = vi.fn();
      stripeWebhookRawBody(
        { method, path, on, once: on } as unknown as Request,
        {} as Response,
        next,
      );
      expect(next, `${method} ${path}`).toHaveBeenCalledTimes(1);
      expect(on, `${method} ${path}`).not.toHaveBeenCalled();
    }
    // A staff session with the CSRF header gains nothing on the webhook route.
    await http
      .call('post', `${api}/webhooks/stripe`, owner.cookie)
      .set('Content-Type', 'application/json')
      .send(sessionEvent(secondEvent))
      .expect(400);
    expect(await invoiceState(second.id)).toEqual({ status: 'issued', paid: 0 });
  });

  // ---------- money integrity ----------

  it('R5-M1 a manual payment racing webhook settlement loses nothing and flags the overpayment once', async () => {
    for (let round = 0; round < 3; round += 1) {
      const { invoice, event } = await checkedOut();
      const [cash, hook] = await Promise.all([
        http
          .call('post', `${org}/invoices/${invoice.id}/payments`, owner.cookie)
          .send({ amountMinor: 30_000, method: 'cash' }),
        postWebhook(http, sessionEvent(event), now()),
      ]);
      expect(hook.status).toBe(200);
      const flags = await query<{ metadata: { overpaidMinor: number } }>(
        "SELECT metadata FROM audit_logs WHERE action = 'payment.overpayment' AND resource_id = $1",
        [invoice.id],
      );
      if (cash.status === 201) {
        // Cash first: the webhook lands on a partially paid invoice and flags the excess.
        expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 130_000 });
        expect(flags.map(({ metadata }) => metadata.overpaidMinor)).toEqual([30_000]);
      } else {
        // Webhook first: the invoice is paid and the desk is refused, nothing lost.
        expect(cash.status).toBe(409);
        expect(cash.body.code).toBe('INVOICE_NOT_PAYABLE');
        expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 100_000 });
        expect(flags).toEqual([]);
      }
    }
  });

  it('R5-M2 void racing a payment: exactly one wins and the state stays consistent', async () => {
    for (let round = 0; round < 5; round += 1) {
      const invoice = await issuedInvoice(http, owner.cookie, patientId);
      const [voided, paid] = await Promise.all([
        http
          .call('post', `${org}/invoices/${invoice.id}/void`, owner.cookie)
          .send({ reason: 'Synthetic race' }),
        http
          .call('post', `${org}/invoices/${invoice.id}/payments`, owner.cookie)
          .send({ amountMinor: 10_000, method: 'cash' }),
      ]);
      const state = await invoiceState(invoice.id);
      if (voided.status === 200) {
        expect(paid.status).toBe(409);
        expect(state).toEqual({ status: 'void', paid: 0 });
      } else {
        expect(voided.status).toBe(409);
        expect(paid.status).toBe(201);
        expect(state).toEqual({ status: 'partially_paid', paid: 10_000 });
      }
    }
  });

  it('R5-M3 draft delete racing issue: exactly one wins and no orphan rows remain', async () => {
    for (let round = 0; round < 5; round += 1) {
      const draft = await http
        .call('post', `${org}/invoices`, owner.cookie)
        .send({
          branchId: primaryBranch,
          patientId,
          items: [{ description: 'Synthetic', unitPriceMinor: 100, quantity: 1 }],
        })
        .expect(201);
      const [removed, issued] = await Promise.all([
        http.call('delete', `${org}/invoices/${draft.body.id}`, owner.cookie),
        http.call('post', `${org}/invoices/${draft.body.id}/issue`, owner.cookie),
      ]);
      const rows = await query<{ status: string; number: string | null }>(
        'SELECT status, invoice_number AS number FROM invoices WHERE id = $1',
        [draft.body.id],
      );
      const items = await query('SELECT 1 FROM invoice_items WHERE invoice_id = $1', [
        draft.body.id,
      ]);
      if (removed.status === 204) {
        expect(issued.status).toBe(404);
        expect(rows).toEqual([]);
        expect(items).toEqual([]);
      } else {
        expect(removed.status).toBe(409);
        expect(issued.status).toBe(200);
        expect(rows).toEqual([{ status: 'issued', number: expect.stringMatching(/^INV-\d{6}$/) }]);
        expect(items).toHaveLength(1);
      }
    }
  });

  it('R5-M4 two pending sessions both paid: the second lands on a paid invoice and is flagged', async () => {
    const invoice = await issuedInvoice(http, owner.cookie, patientId);
    const firstPay = await checkout(invoice.id, 100_000).expect(201);
    const secondPay = await checkout(invoice.id, 100_000).expect(201);
    // R5-05 fixed: a second Pay while the first is pending reuses its session (one Stripe call).
    expect(secondPay.body).toEqual(firstPay.body);
    expect(provider.calls).toHaveLength(1);
    expect(await stripePayments(invoice.id)).toHaveLength(1);
    // Two paid sessions can still happen, so the second pending payment is inserted directly.
    await query(
      `INSERT INTO payments (organization_id, invoice_id, amount_minor, method, status, stripe_checkout_session_id)
       VALUES ($1, $2, 100000, 'stripe', 'pending', 'cs_test_r5_m4_second')`,
      [organizationA, invoice.id],
    );
    const [first, second] = await stripePayments(invoice.id);
    expect([first!.status, second!.status]).toEqual(['pending', 'pending']);
    for (const payment of [first!, second!])
      await postWebhook(
        http,
        sessionEvent({
          sessionId: payment.session,
          organizationId: organizationA,
          invoiceId: invoice.id,
          paymentId: payment.id,
          amountTotal: 100_000,
        }),
        now(),
      ).expect(200);
    expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 200_000 });
    expect(
      await query(
        "SELECT actor_type, metadata->>'overpaidMinor' AS over FROM audit_logs WHERE action = 'payment.overpayment'",
      ),
    ).toEqual([{ actor_type: 'webhook', over: '100000' }]);
    // The staff view reports the overpayment for a manual refund.
    const view = await http.call('get', `${org}/invoices/${invoice.id}`, owner.cookie).expect(200);
    expect(view.body).toMatchObject({
      totalMinor: 100_000,
      balanceMinor: 0,
      overpaidMinor: 100_000,
    });
  });

  it('R5-M5 invoice numbers past six digits are neither truncated nor colliding', async () => {
    await http.harness.adminPool.query("SELECT setval('invoice_number_seq', 999999)");
    const millionth = await issuedInvoice(http, owner.cookie, patientId);
    // R5-01 fixed: nextval = 1000000 keeps all seven digits.
    expect(millionth.invoiceNumber).toBe('INV-1000000');
    await http.harness.adminPool.query("SELECT setval('invoice_number_seq', 1000009)");
    const draft = await http
      .call('post', `${org}/invoices`, owner.cookie)
      .send({
        branchId: primaryBranch,
        patientId,
        items: [{ description: 'Synthetic', unitPriceMinor: 100, quantity: 1 }],
      })
      .expect(201);
    await http.call('post', `${org}/invoices/${draft.body.id}/issue`, owner.cookie).expect(200);
    await http.harness.adminPool.query("SELECT setval('invoice_number_seq', 1000004)");
    const clash = await http
      .call('post', `${org}/invoices`, owner.cookie)
      .send({
        branchId: primaryBranch,
        patientId,
        items: [{ description: 'Synthetic', unitPriceMinor: 100, quantity: 1 }],
      })
      .expect(201);
    const issued = await http.call('post', `${org}/invoices/${clash.body.id}/issue`, owner.cookie);
    // nextval = 1000005 no longer collides with 1000000.
    expect(issued.status).toBe(200);
    expect(issued.body.invoiceNumber).toBe('INV-1000005');
    expect((await invoiceState(clash.body.id)).status).toBe('issued');
    // Restore the shared sequence so later probes do not inherit the collision.
    await http.harness.adminPool.query("SELECT setval('invoice_number_seq', 1, false)");
  });

  it('R5-M6 current behaviour: an insurance payment may exceed the approved amount and lands as overpayment', async () => {
    const invoice = await issuedInvoice(http, owner.cookie, patientId);
    const claim = await http
      .call('post', `${org}/insurance-claims`, owner.cookie)
      .send({
        invoiceId: invoice.id,
        insurancePolicyId: await policy(http, patientId),
        amountClaimedMinor: 40_000,
      })
      .expect(201);
    const path = `${org}/insurance-claims/${claim.body.id}`;
    await http.call('post', `${path}/submit`, owner.cookie).expect(200);
    await http
      .call('post', `${path}/record-decision`, owner.cookie)
      .send({ status: 'partially_approved', amountApprovedMinor: 30_000 })
      .expect(200);
    await http
      .call('post', `${path}/record-payment`, owner.cookie)
      .send({ amountMinor: 500_000 })
      .expect(200);
    // CONFIRMED (R5-07): ₹5,000 recorded against a ₹300 approval.
    expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 500_000 });
    expect(
      await query(
        'SELECT method, amount_minor::int AS amount FROM payments WHERE insurance_claim_id = $1',
        [claim.body.id],
      ),
    ).toEqual([{ method: 'insurance', amount: 500_000 }]);
  });

  // ---------- checkout ----------

  it('R5-C1 twelve concurrent checkouts with one key give one session, one payment and one audit', async () => {
    const invoice = await issuedInvoice(http, owner.cookie, patientId);
    const key = randomUUID();
    const responses = await Promise.all(
      Array.from({ length: 12 }, () => checkout(invoice.id, 100_000, key)),
    );
    const statuses = responses.map(({ status }) => status);
    // Every request either created or replayed the same session.
    expect(statuses.every((status) => status === 201)).toBe(true);
    expect(new Set(responses.map(({ body }) => body.checkoutUrl)).size).toBe(1);
    const rows = await stripePayments(invoice.id);
    expect(rows).toHaveLength(1);
    expect(new Set(provider.calls.map(({ paymentId }) => paymentId))).toEqual(
      new Set([rows[0]!.id]),
    );
    expect(await auditCount('payment.checkout_created')).toBe(1);
    expect(
      await query<{ n: number }>(
        'SELECT count(*)::int AS n FROM idempotency_keys WHERE idempotency_key = $1',
        [key],
      ),
    ).toEqual([{ n: 1 }]);
    expect(await invoiceState(invoice.id)).toEqual({ status: 'issued', paid: 0 });
  });

  it('R5-C2 a key reused after its 24 h expiry gets a new payment row that its webhook settles', async () => {
    const invoice = await issuedInvoice(http, owner.cookie, patientId);
    const key = randomUUID();
    const first = await checkout(invoice.id, 100_000, key).expect(201);
    const [original] = await stripePayments(invoice.id);
    clock.advance(25 * HOUR);
    // The portal session idles out after 60 minutes: sign the same user in again.
    const token = await http.app
      .get(SessionService)
      .create(patient.id, { ip: null, userAgent: null, requestId: 'r5-c2' } as FixtureMeta);
    patient = { ...patient, cookie: `__Host-session=${token.rawToken}` };
    // Stripe keeps idempotency keys for about 24 hours: model that expiry in the fake.
    (provider as unknown as { sessions: Map<string, unknown> }).sessions.clear();
    const again = await checkout(invoice.id, 100_000, key).expect(201);
    expect(again.body).toEqual(first.body);
    expect(provider.calls).toHaveLength(2);
    const second = provider.calls[1]!;
    // R5-02 fixed: a new payment id, so the new session has its own row.
    expect(second.paymentId).not.toBe(original!.id);
    const rows = await stripePayments(invoice.id);
    expect(rows).toHaveLength(2);
    const newSession = provider.sessionFor(second.paymentId);
    expect(newSession?.id).toBeDefined();
    expect(newSession!.id).not.toBe(original!.session);
    expect(rows.find(({ id }) => id === second.paymentId)!.session).toBe(newSession!.id);
    expect(await auditCount('payment.checkout_created')).toBe(2);
    // The patient pays the new session and its webhook settles the invoice.
    await postWebhook(
      http,
      sessionEvent({
        sessionId: newSession!.id,
        organizationId: organizationA,
        invoiceId: invoice.id,
        paymentId: second.paymentId,
        amountTotal: 100_000,
      }),
      now(),
    ).expect(200);
    expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 100_000 });
  });

  it('R5-C3 portal isolation across tenants: a patient linked elsewhere, or in both clinics, sees only their own', async () => {
    const invoiceA = await issuedInvoice(http, owner.cookie, patientId);
    // A user linked only in org B.
    const patientB = await verifiedPatient(http, organizationB);
    const onlyB = await portalUser(http, patientB, organizationB);
    await http.call('get', portal(invoiceA.id), onlyB.cookie).expect(404);
    await checkout(invoiceA.id, 100_000, randomUUID(), onlyB.cookie).expect(404);
    expect(
      (await http.call('get', `${api}/portal/invoices`, onlyB.cookie).expect(200)).body,
    ).toEqual([]);
    // The org A patient also linked to an org B profile: own invoices from both clinics only.
    const ownerB = await http.member([{ role: 'org_owner', branchId: null }], organizationB);
    const ownB = await verifiedPatient(http, organizationB);
    await http.harness.adminPool.query(
      'INSERT INTO patient_accounts (organization_id, patient_id, user_id) VALUES ($1, $2, $3)',
      [organizationB, ownB, patient.id],
    );
    const invoiceOwnB = await issuedInvoice(
      http,
      ownerB.cookie,
      ownB,
      undefined,
      0,
      organizationB,
      foreignBranch,
    );
    const invoiceOtherB = await issuedInvoice(
      http,
      ownerB.cookie,
      patientB,
      undefined,
      0,
      organizationB,
      foreignBranch,
    );
    const list = await http.call('get', `${api}/portal/invoices`, patient.cookie).expect(200);
    expect(list.body.map(({ id }: { id: string }) => id).sort()).toEqual(
      [invoiceA.id, invoiceOwnB.id].sort(),
    );
    await http.call('get', portal(invoiceOtherB.id), patient.cookie).expect(404);
    await checkout(invoiceOtherB.id, 100_000).expect(404);
    await checkout(invoiceOwnB.id, 100_000).expect(201);
    expect(provider.calls.map(({ organizationId }) => organizationId)).toEqual([organizationB]);
    // De-verified or inactive profiles lose access at once.
    await http.harness.adminPool.query("UPDATE patients SET status = 'inactive' WHERE id = $1", [
      patientId,
    ]);
    await http.call('get', portal(invoiceA.id), patient.cookie).expect(404);
    await checkout(invoiceA.id, 100_000).expect(404);
  });

  it('R5-C4 the portal return path and problem bodies never mark payment or leak identifiers', async () => {
    const { invoice } = await checkedOut();
    for (let poll = 0; poll < 3; poll += 1)
      await http
        .call('get', portal(invoice.id), patient.cookie)
        .expect(200)
        .expect(({ body }) => expect(body).toMatchObject({ status: 'issued', amountPaidMinor: 0 }));
    const missing = await http.call('get', portal(randomUUID()), patient.cookie).expect(404);
    expect(missing.body.instance).toBe('/api/v1/portal/invoices');
    const reused = await checkout(invoice.id, 1, 'synthetic-key-0001');
    const again = await checkout(invoice.id, 2, 'synthetic-key-0001');
    for (const { body } of [reused, again])
      expect(JSON.stringify(body)).not.toMatch(
        new RegExp(`${invoice.id}|${patientId}|synthetic-key|cs_test`),
      );
    expect(await invoiceState(invoice.id)).toEqual({ status: 'issued', paid: 0 });
  });

  // ---------- claims ----------

  it('R5-K1 claims: another org policy 404, another patient policy 422, unclaimable invoices 409, insurance payment row', async () => {
    const invoice = await issuedInvoice(http, owner.cookie, patientId);
    const other = await verifiedPatient(http);
    const patientB = await verifiedPatient(http, organizationB);
    const policyB = await policy(http, patientB, organizationB);
    const claim = (insurancePolicyId: string, invoiceId = invoice.id) =>
      http
        .call('post', `${org}/insurance-claims`, owner.cookie)
        .send({ invoiceId, insurancePolicyId, amountClaimedMinor: 1_000 });
    await claim(policyB).expect(404);
    await claim(await policy(http, other))
      .expect(422)
      .expect(({ body }) => expect(body.code).toBe('POLICY_NOT_FOR_PATIENT'));
    const draft = await http
      .call('post', `${org}/invoices`, owner.cookie)
      .send({ branchId: primaryBranch, patientId })
      .expect(201);
    const own = await policy(http, patientId);
    await claim(own, draft.body.id).expect(409);
    const created = await claim(own).expect(201);
    const path = `${org}/insurance-claims/${created.body.id}`;
    await http.call('post', `${path}/record-payment`, owner.cookie).send({}).expect(409);
    await http.call('post', `${path}/submit`, owner.cookie).expect(200);
    await http
      .call('post', `${path}/record-decision`, owner.cookie)
      .send({ status: 'rejected', rejectionReason: 'Synthetic' })
      .expect(200);
    await http.call('post', `${path}/record-payment`, owner.cookie).send({}).expect(409);
    expect(
      await query('SELECT 1 FROM insurance_claims WHERE insurance_policy_id = $1', [policyB]),
    ).toEqual([]);
  });

  // ---------- RBAC and tenancy ----------

  it('R5-R1 every billing route: foreign member, platform admin and portal patient 404; matrix grants per role', async () => {
    const routes = collectControllerRoutes(http.app).filter(
      ({ path }) =>
        /\/orgs\/:orgId\/(service-codes|invoices|insurance-claims)/.test(path) ||
        path.startsWith(`${api}/portal/invoices`),
    );
    const staff = routes.filter(({ path }) => path.includes('/orgs/'));
    expect(staff).toHaveLength(18);
    const invoice = await issuedInvoice(http, owner.cookie, patientId);
    const foreign = await http.member([{ role: 'org_owner', branchId: null }], organizationB);
    const platform = await http.member([], organizationA, true);
    const fill = (path: string) => path.replace(':orgId', organizationA).replace(':id', invoice.id);
    for (const { method, path } of staff) {
      for (const cookie of [foreign.cookie, platform.cookie, patient.cookie]) {
        const verb = method.toLowerCase() as 'get' | 'post' | 'patch' | 'delete';
        const response = await http.call(verb, fill(path), cookie).set('If-Match', '"1"').send({});
        expect(response.status, `${method} ${path}`).toBe(404);
      }
    }
    for (const { method, path } of routes.filter(({ path }) => path.startsWith(`${api}/portal`))) {
      const verb = method.toLowerCase() as 'get' | 'post';
      const response = await http
        .call(verb, path.replace(':id', invoice.id), platform.cookie)
        .set('Idempotency-Key', randomUUID())
        .send({ amountMinor: 100_000 });
      expect(response.status, `platform ${method} ${path}`).toBe(404);
    }
    // RBAC_MATRIX §3.5: doctors read the catalogue (Services nav) but never manage it or see invoices.
    const doctor = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
    const manager = await http.member([{ role: 'branch_manager', branchId: primaryBranch }]);
    const desk = await http.member([{ role: 'receptionist', branchId: primaryBranch }]);
    await http.call('get', `${org}/service-codes`, doctor.cookie).expect(200);
    for (const member of [doctor, manager, desk])
      await http
        .call('post', `${org}/service-codes`, member.cookie)
        .send({ code: 'R5X', name: 'Synthetic', unitPriceMinor: 1 })
        .expect(403);
    await http.call('get', `${org}/invoices`, doctor.cookie).expect(403);
    await http.call('get', `${org}/invoices/${invoice.id}`, doctor.cookie).expect(403);
    await http
      .call('post', `${org}/invoices/${invoice.id}/void`, desk.cookie)
      .send({ reason: 'Synthetic' })
      .expect(403);
    await http
      .call('post', `${org}/invoices/${invoice.id}/void`, manager.cookie)
      .send({ reason: 'Synthetic' })
      .expect(200);
    // Staff cannot pay online and never reach the portal routes.
    await checkout(invoice.id, 100_000, randomUUID(), owner.cookie).expect(404);
    expect(provider.calls).toEqual([]);
  });

  // ---------- startup guard ----------

  it('R5-F1 the Stripe guard refuses live keys, a missing secret and the fake in production, blanks included', () => {
    const base = { DATABASE_URL: 'postgresql://clinic_app:local@127.0.0.1/clinik_test' };
    const prod = {
      ...base,
      NODE_ENV: 'production',
      DAILY_API_KEY: 'k',
      DAILY_DOMAIN: 'r5.daily.co',
    };
    const refused: Array<[Record<string, string | undefined>, string]> = [
      [
        { STRIPE_SECRET_KEY: 'sk_live_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_x' },
        'STRIPE_SECRET_KEY',
      ],
      [
        { STRIPE_SECRET_KEY: 'rk_live_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_x' },
        'STRIPE_SECRET_KEY',
      ],
      [
        { STRIPE_SECRET_KEY: ' sk_live_fixture ', STRIPE_WEBHOOK_SECRET: 'whsec_x' },
        'STRIPE_SECRET_KEY',
      ],
      [{ STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: 'whsec_x' }, 'STRIPE_SECRET_KEY'],
      [
        { STRIPE_SECRET_KEY: 'sk_test_fixture', STRIPE_WEBHOOK_SECRET: '' },
        'STRIPE_WEBHOOK_SECRET',
      ],
      [
        { STRIPE_SECRET_KEY: 'sk_test_fixture', STRIPE_WEBHOOK_SECRET: '   ' },
        'STRIPE_WEBHOOK_SECRET',
      ],
      [
        { STRIPE_SECRET_KEY: 'sk_test_fixture', STRIPE_WEBHOOK_SECRET: 'sk_test_x' },
        'STRIPE_WEBHOOK_SECRET',
      ],
      [{ STRIPE_MODE: 'fake', STRIPE_WEBHOOK_SECRET: 'whsec_x' }, 'STRIPE_MODE'],
      [{ STRIPE_MODE: ' fake ', STRIPE_WEBHOOK_SECRET: 'whsec_x' }, 'STRIPE_MODE'],
      [{ STRIPE_MODE: '', STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '' }, 'STRIPE_SECRET_KEY'],
      [
        {
          STRIPE_SECRET_KEY: 'sk_test_fixture',
          STRIPE_WEBHOOK_SECRET: 'whsec_x',
          STRIPE_PUBLISHABLE_KEY: 'pk_live_x',
        },
        'STRIPE_PUBLISHABLE_KEY',
      ],
    ];
    for (const [stripe, field] of refused)
      expect(() => loadApiConfig({ ...prod, ...stripe }), JSON.stringify(stripe)).toThrow(field);
    // Development with STRIPE_MODE=real is held to the same rule.
    expect(() =>
      loadApiConfig({
        ...base,
        STRIPE_MODE: 'real',
        STRIPE_SECRET_KEY: 'sk_live_fixture',
        STRIPE_WEBHOOK_SECRET: 'whsec_x',
      }),
    ).toThrow('STRIPE_SECRET_KEY');
    // A configured key in development selects the real client and is checked too.
    expect(() =>
      loadApiConfig({
        ...base,
        STRIPE_SECRET_KEY: 'sk_live_fixture',
        STRIPE_WEBHOOK_SECRET: 'whsec_x',
      }),
    ).toThrow('STRIPE_SECRET_KEY');
    // Empty Compose values for the return URLs are unset, not a bypass of the URL rule.
    const ok = loadApiConfig({
      ...prod,
      STRIPE_SECRET_KEY: 'sk_test_fixture',
      STRIPE_WEBHOOK_SECRET: 'whsec_x',
      STRIPE_SUCCESS_URL: '',
      STRIPE_CANCEL_URL: '',
    });
    expect([ok.STRIPE_SUCCESS_URL, ok.STRIPE_CANCEL_URL]).toEqual([undefined, undefined]);
    for (const STRIPE_SUCCESS_URL of ['javascript:alert(1)', 'https://u:p@pay.test/x'])
      expect(() =>
        loadApiConfig({
          ...prod,
          STRIPE_SECRET_KEY: 'sk_test_fixture',
          STRIPE_WEBHOOK_SECRET: 'whsec_x',
          STRIPE_SUCCESS_URL,
        }),
      ).toThrow('STRIPE_SUCCESS_URL');
    // R5-08 fixed: a value that is not a URL at all still stops startup, and the log names the
    // field only, never the value.
    for (const field of ['STRIPE_SUCCESS_URL', 'STRIPE_CANCEL_URL'])
      for (const value of [' ', 'not a url']) {
        const fatal = vi.fn();
        const load = () =>
          loadApiConfig({
            ...prod,
            STRIPE_SECRET_KEY: 'sk_test_fixture',
            STRIPE_WEBHOOK_SECRET: 'whsec_x',
            [field]: value,
          });
        expect(load).toThrow(field);
        try {
          load();
        } catch (error) {
          logApiStartupFailure({ fatal }, 'config.load', error);
        }
        expect(fatal.mock.calls).toEqual([
          [
            {
              step: 'config.load',
              errorClass: 'ZodError',
              code: null,
              systemCode: null,
              configFields: [field],
            },
            'API startup failed',
          ],
        ]);
      }
  });
});

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATABASE, type DatabaseConnection } from '../../src/core/db/database.module';
import { PAYMENTS, type FakePaymentsProvider } from '../../src/modules/billing/stripe';
import { organizationA, organizationB } from '../db/harness';
import { collectControllerRoutes } from '../helpers/express-routes';
import { SessionService } from '../../src/modules/identity/core';
import { FakeClock, HOUR, MINUTE } from '../helpers/fake-clock';
import { api, orgPath, primaryBranch, startM2aHttp, type M2aHttp } from '../helpers/m2a-http';
import {
  issuedInvoice,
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
let http: M2aHttp;
let provider: FakePaymentsProvider;
let owner: Awaited<ReturnType<M2aHttp['member']>>;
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

async function pendingPayment(invoiceId: string) {
  const { rows } = await http.harness.adminPool.query(
    `SELECT id, status, amount_minor::int AS amount, stripe_checkout_session_id AS session
     FROM payments WHERE invoice_id = $1 AND method = 'stripe' ORDER BY created_at`,
    [invoiceId],
  );
  return rows as Array<{ id: string; status: string; amount: number; session: string }>;
}

async function invoiceState(id: string) {
  return (
    await http.harness.adminPool.query(
      'SELECT status, amount_paid_minor::int AS paid FROM invoices WHERE id = $1',
      [id],
    )
  ).rows[0];
}

/** An issued invoice with a completed checkout: returns the matching webhook input. */
async function checkedOut(totalMinor = 100_000) {
  const invoice = await issuedInvoice(http, owner.cookie, patientId, [
    { description: 'Synthetic visit', unitPriceMinor: totalMinor, quantity: 1 },
  ]);
  await checkout(invoice.id, totalMinor).expect(201);
  const [payment] = await pendingPayment(invoice.id);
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

const auditRows = async (action: string) =>
  (
    await http.harness.adminPool.query(
      'SELECT resource_id, metadata FROM audit_logs WHERE action = $1 ORDER BY occurred_at, id',
      [action],
    )
  ).rows as Array<{ resource_id: string; metadata: Record<string, unknown> }>;

const rejections = async () =>
  (
    await http.harness.adminPool.query(
      "SELECT organization_id, outcome, metadata FROM audit_logs WHERE action = 'payment.webhook.rejected' ORDER BY occurred_at",
    )
  ).rows;

describe('M5 Stripe Checkout and webhooks', () => {
  beforeAll(async () => {
    useFakeStripe();
    http = await startM2aHttp(clock);
    provider = http.app.get(PAYMENTS);
  }, 180_000);
  afterAll(async () => http?.close());
  beforeEach(async () => {
    clock.set(start);
    provider.calls.length = 0;
    provider.expired.length = 0;
    provider.onCreate = undefined;
    provider.onSession = undefined;
    // seed() truncates organizations with CASCADE, which clears the tenant billing tables. The
    // system event table has no organization FK: clear it here (TRUNCATE skips the R6 row trigger).
    await http.harness.adminPool.query('TRUNCATE stripe_webhook_events');
    await http.seed();
    owner = await http.member([{ role: 'org_owner', branchId: null }]);
    patientId = await verifiedPatient(http);
    patient = await portalUser(http, patientId);
  });

  describe('portal checkout (D60)', () => {
    it('enumerates the D60 portal routes with their permissions and 404s another patient', async () => {
      const routes = collectControllerRoutes(http.app)
        .filter(({ path }) => path.startsWith(`${api}/portal/invoices`))
        .map(({ method, path, permission }) => [`${method} ${path}`, permission]);
      expect(routes.sort()).toEqual(
        [
          [`GET ${api}/portal/invoices`, 'portal.billing.read'],
          [`GET ${api}/portal/invoices/:id`, 'portal.billing.read'],
          [`POST ${api}/portal/invoices/:id/checkout`, 'billing.pay_online'],
        ].sort(),
      );
      const someoneElse = await verifiedPatient(http);
      const other = await portalUser(http, someoneElse);
      const theirs = await issuedInvoice(http, owner.cookie, someoneElse);
      const mine = await issuedInvoice(http, owner.cookie, patientId);
      await http.call('get', portal(theirs.id), patient.cookie).expect(404);
      await http.call('get', portal(mine.id), other.cookie).expect(404);
      await checkout(theirs.id, 100_000).expect(404);
      await checkout(mine.id, 100_000, randomUUID(), other.cookie).expect(404);
      // A staff member without a portal link sees no portal at all.
      await http.call('get', `${api}/portal/invoices`, owner.cookie).expect(404);
      // Unlinking removes access at once.
      await http.harness.adminPool.query('DELETE FROM patient_accounts WHERE user_id = $1', [
        patient.id,
      ]);
      await http.call('get', portal(mine.id), patient.cookie).expect(404);
      expect(provider.calls).toEqual([]);
    });

    it('lists only the patient own issued or partially paid invoices and their status', async () => {
      const mine = await issuedInvoice(http, owner.cookie, patientId);
      await http
        .call('post', `${org}/invoices`, owner.cookie)
        .send({ branchId: primaryBranch, patientId })
        .expect(201);
      const someoneElse = await verifiedPatient(http);
      const theirs = await issuedInvoice(http, owner.cookie, someoneElse);
      const list = await http.call('get', `${api}/portal/invoices`, patient.cookie).expect(200);
      expect(list.body).toEqual([
        expect.objectContaining({
          id: mine.id,
          status: 'issued',
          totalMinor: 100_000,
          balanceMinor: 100_000,
          payable: true,
        }),
      ]);
      expect(JSON.stringify(list.body)).not.toMatch(/mrn|patientId|Billing/);
      // IDOR: another patient's invoice, a staff member, an unlinked user and no session.
      await http.call('get', portal(theirs.id), patient.cookie).expect(404);
      await checkout(theirs.id, 100_000).expect(404);
      await http.call('get', portal(mine.id), owner.cookie).expect(404);
      await http.call('get', `${api}/portal/invoices`).expect(401);
      await http.call('get', portal('not-a-uuid'), patient.cookie).expect(404);
      expect(provider.calls).toEqual([]);
    });

    it('creates one session and one pending payment per key, never inside a transaction', async () => {
      const invoice = await issuedInvoice(http, owner.cookie, patientId);
      const pool = http.app.get<DatabaseConnection>(DATABASE).pool;
      const checkedOutDuringCall: number[] = [];
      provider.onCreate = () => checkedOutDuringCall.push(pool.totalCount - pool.idleCount);
      const key = randomUUID();
      const first = await checkout(invoice.id, 100_000, key).expect(201);
      expect(first.body).toEqual({
        checkoutUrl: `http://127.0.0.1:3000/portal/invoices/${invoice.id}/paid`,
      });
      const replay = await checkout(invoice.id, 100_000, key).expect(201);
      expect(replay.body).toEqual(first.body);
      expect(provider.calls).toHaveLength(1);
      expect(checkedOutDuringCall).toEqual([0]);
      const rows = await pendingPayment(invoice.id);
      expect(rows).toEqual([expect.objectContaining({ status: 'pending', amount: 100_000 })]);
      expect(provider.calls[0]).toMatchObject({
        organizationId: organizationA,
        invoiceId: invoice.id,
        paymentId: rows[0]!.id,
        amountMinor: 100_000,
        invoiceNumber: invoice.invoiceNumber,
      });
      // Same key, different body: refused without calling Stripe.
      await checkout(invoice.id, 99_999, key)
        .expect(422)
        .expect(({ body }) => expect(body.code).toBe('IDEMPOTENCY_KEY_REUSED'));
      // Missing or malformed key.
      await http
        .call('post', `${portal(invoice.id)}/checkout`, patient.cookie)
        .send({ amountMinor: 100_000 })
        .expect(400)
        .expect(({ body }) => expect(body.code).toBe('IDEMPOTENCY_KEY_REQUIRED'));
      await checkout(invoice.id, 100_000, 'short').expect(400);
      expect(provider.calls).toHaveLength(1);
      // Checkout alone never marks payment.
      expect(await invoiceState(invoice.id)).toEqual({ status: 'issued', paid: 0 });
      const audit = await http.harness.adminPool.query(
        "SELECT metadata FROM audit_logs WHERE action = 'payment.checkout_created'",
      );
      expect(audit.rows).toEqual([
        { metadata: { invoiceId: invoice.id, amountMinor: 100_000, status: 'pending' } },
      ]);
    });

    it('charges the full balance only and refuses unpayable invoices', async () => {
      const invoice = await issuedInvoice(http, owner.cookie, patientId);
      await http
        .call('post', `${org}/invoices/${invoice.id}/payments`, owner.cookie)
        .send({ amountMinor: 30_000, method: 'cash' })
        .expect(201);
      await checkout(invoice.id, 100_000)
        .expect(409)
        .expect(({ body }) => expect(body.code).toBe('BALANCE_CHANGED'));
      await checkout(invoice.id, 70_000).expect(201);
      await http
        .call('post', `${org}/invoices/${invoice.id}/payments`, owner.cookie)
        .send({ amountMinor: 70_000, method: 'cash' })
        .expect(201);
      // Paid invoices are still visible for the success page, but not payable.
      await http
        .call('get', portal(invoice.id), patient.cookie)
        .expect(200)
        .expect(({ body }) => expect(body).toMatchObject({ status: 'paid', payable: false }));
      await checkout(invoice.id, 1)
        .expect(409)
        .expect(({ body }) => expect(body.code).toBe('INVOICE_NOT_PAYABLE'));
      const draft = await http
        .call('post', `${org}/invoices`, owner.cookie)
        .send({ branchId: primaryBranch, patientId })
        .expect(201);
      await checkout(draft.body.id, 1).expect(404);
      provider.failNext = true;
      const other = await issuedInvoice(http, owner.cookie, patientId);
      await checkout(other.id, 100_000)
        .expect(503)
        .expect(({ body }) => expect(body.code).toBe('PAYMENT_PROVIDER_UNAVAILABLE'));
      expect(await pendingPayment(other.id)).toEqual([]);
    });

    it('answers concurrent checkouts with one key without errors: one session, payment and audit', async () => {
      const invoice = await issuedInvoice(http, owner.cookie, patientId);
      const key = randomUUID();
      const responses = await Promise.all(
        Array.from({ length: 12 }, () => checkout(invoice.id, 100_000, key)),
      );
      expect(responses.map(({ status }) => status)).toEqual(Array(12).fill(201));
      expect(new Set(responses.map(({ body }) => body.checkoutUrl)).size).toBe(1);
      expect(await pendingPayment(invoice.id)).toHaveLength(1);
      expect(await auditRows('payment.checkout_created')).toHaveLength(1);
    });

    it('leaves one open session when several keys race, and expires the unused ones', async () => {
      for (let round = 0; round < 3; round += 1) {
        provider.calls.length = 0;
        provider.expired.length = 0;
        const invoice = await issuedInvoice(http, owner.cookie, patientId);
        const responses = await Promise.all(
          Array.from({ length: 4 }, () => checkout(invoice.id, 100_000)),
        );
        expect(responses.map(({ status }) => status)).toEqual(Array(4).fill(201));
        const rows = await pendingPayment(invoice.id);
        expect(rows).toEqual([expect.objectContaining({ status: 'pending' })]);
        const created = provider.calls.map(({ paymentId }) => provider.sessionFor(paymentId)!.id);
        expect([...provider.expired].sort()).toEqual(
          created.filter((session) => session !== rows[0]!.session).sort(),
        );
      }
    });

    it('reuses a still-open session for the same balance on a second Pay', async () => {
      const invoice = await issuedInvoice(http, owner.cookie, patientId);
      const first = await checkout(invoice.id, 100_000).expect(201);
      const pool = http.app.get<DatabaseConnection>(DATABASE).pool;
      const held: number[] = [];
      provider.onSession = () => held.push(pool.totalCount - pool.idleCount);
      const second = await checkout(invoice.id, 100_000).expect(201);
      expect(second.body).toEqual(first.body);
      expect(provider.calls).toHaveLength(1);
      expect(held).toEqual([0]);
      expect(await pendingPayment(invoice.id)).toHaveLength(1);
      expect(await auditRows('payment.checkout_created')).toHaveLength(1);
    });

    it('expires the open session outside a transaction when the balance changed', async () => {
      const { invoice, payment, event } = await checkedOut();
      await http
        .call('post', `${org}/invoices/${invoice.id}/payments`, owner.cookie)
        .send({ amountMinor: 30_000, method: 'cash' })
        .expect(201);
      const pool = http.app.get<DatabaseConnection>(DATABASE).pool;
      const seen: Array<[string, number]> = [];
      provider.onSession = (operation) => seen.push([operation, pool.totalCount - pool.idleCount]);
      await checkout(invoice.id, 70_000).expect(201);
      expect(seen).toEqual([
        ['retrieve', 0],
        ['expire', 0],
      ]);
      expect(provider.expired).toEqual([payment.session]);
      const [old, fresh] = await pendingPayment(invoice.id);
      expect(old).toMatchObject({ id: payment.id, status: 'cancelled' });
      expect(fresh).toMatchObject({ status: 'pending', amount: 70_000 });
      expect(await auditRows('payment.checkout_cancelled')).toEqual([
        {
          resource_id: payment.id,
          metadata: {
            invoiceId: invoice.id,
            amountMinor: 100_000,
            reason: 'balance_changed',
            status: 'cancelled',
          },
        },
      ]);
      // If Stripe still reported the cancelled session paid, the money is flagged, never applied.
      await postWebhook(http, sessionEvent(event), clock.now().getTime()).expect(200);
      expect(await invoiceState(invoice.id)).toEqual({ status: 'partially_paid', paid: 30_000 });
      const flagged = await http.harness.adminPool.query(
        'SELECT status, failure_reason, needs_refund FROM payments WHERE id = $1',
        [payment.id],
      );
      expect(flagged.rows).toEqual([
        { status: 'failed', failure_reason: 'session_cancelled', needs_refund: true },
      ]);
    });

    it('refuses a second payment while a completed session waits for its webhook', async () => {
      const { invoice, payment, event } = await checkedOut();
      provider.setStatus(payment.session, 'complete');
      await checkout(invoice.id, 100_000)
        .expect(409)
        .expect(({ body }) => expect(body.code).toBe('PAYMENT_CONFIRMING'));
      expect(provider.calls).toHaveLength(1);
      await postWebhook(http, sessionEvent(event), clock.now().getTime()).expect(200);
      expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 100_000 });
    });

    it('checks same-key replay outside the transaction, replaces expiry once and blocks completion', async () => {
      const invoice = await issuedInvoice(http, owner.cookie, patientId);
      const pool = http.app.get<DatabaseConnection>(DATABASE).pool;
      const key = randomUUID();
      const pay = () => checkout(invoice.id, 100_000, key);
      const first = await pay().expect(201);
      const [old] = await pendingPayment(invoice.id);
      const reads: number[] = [];
      provider.onSession = () => reads.push(pool.totalCount - pool.idleCount);
      expect((await pay().expect(201)).body).toEqual(first.body);
      expect(reads).toEqual([0]);
      provider.setStatus(old!.session, 'expired');
      await pay().expect(201);
      const [expired, fresh] = await pendingPayment(invoice.id);
      expect(expired!.status).toBe('cancelled');
      expect(fresh!.session).not.toBe(old!.session);
      expect(fresh!.status).toBe('pending');
      await pay().expect(201);
      provider.setStatus(fresh!.session, 'complete');
      expect((await pay().expect(409)).body.code).toBe('PAYMENT_CONFIRMING');
      expect(provider.calls).toHaveLength(2);
      expect(reads.every((n) => n === 0)).toBe(true);
    });

    it('replaces an expired session once when same-key retries race, ten times', async () => {
      const invoice = await issuedInvoice(http, owner.cookie, patientId);
      const key = randomUUID();
      const pay = () => checkout(invoice.id, 100_000, key);
      await pay().expect(201);
      for (let round = 1; round <= 10; round += 1) {
        const [live] = (await pendingPayment(invoice.id)).filter((row) => row.status === 'pending');
        provider.setStatus(live!.session, 'expired');
        const responses = await Promise.all(Array.from({ length: 4 }, pay));
        expect(responses.map(({ status }) => status)).toEqual(Array(4).fill(201));
        expect(new Set(responses.map(({ body }) => body.checkoutUrl)).size).toBe(1);
        const rows = await pendingPayment(invoice.id);
        expect(rows).toHaveLength(round + 1);
        const open = rows.filter(({ status }) => status === 'pending');
        expect(open).toHaveLength(1);
        expect(open[0]!.session).not.toBe(live!.session);
        expect((await provider.checkoutSession(open[0]!.session)).status).toBe('open');
        expect(rows.find(({ id }) => id === live!.id)!.status).toBe('cancelled');
      }
    });

    it('replaces an expired session, and a key reused after 24 hours settles through its webhook', async () => {
      const invoice = await issuedInvoice(http, owner.cookie, patientId);
      const key = randomUUID();
      await checkout(invoice.id, 100_000, key).expect(201);
      const [original] = await pendingPayment(invoice.id);
      provider.setStatus(original!.session, 'expired');
      clock.advance(25 * HOUR);
      const token = await http.app.get(SessionService).create(patient.id, {
        ip: null,
        userAgent: null,
        requestId: 'm5-key-expiry',
      } as FixtureMeta);
      patient = { ...patient, cookie: `__Host-session=${token.rawToken}` };
      await checkout(invoice.id, 100_000, key).expect(201);
      const [old, fresh] = await pendingPayment(invoice.id);
      expect(old).toMatchObject({ id: original!.id, status: 'cancelled' });
      expect(fresh).toMatchObject({ status: 'pending' });
      expect(fresh!.session).not.toBe(original!.session);
      await postWebhook(
        http,
        sessionEvent({
          sessionId: fresh!.session,
          organizationId: organizationA,
          invoiceId: invoice.id,
          paymentId: fresh!.id,
          amountTotal: 100_000,
        }),
        clock.now().getTime(),
      ).expect(200);
      expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 100_000 });
    });

    it('refuses a balance outside the Stripe INR limits without calling Stripe', async () => {
      const issuedFor = (unitPriceMinor: number) =>
        issuedInvoice(http, owner.cookie, patientId, [
          { description: 'Synthetic', unitPriceMinor, quantity: 1 },
        ]);
      for (const total of [49, 1_000_000_000]) {
        const invoice = await issuedFor(total);
        await checkout(invoice.id, total)
          .expect(409)
          .expect(({ body }) => expect(body.code).toBe('INVOICE_NOT_PAYABLE_ONLINE'));
        expect(await pendingPayment(invoice.id)).toEqual([]);
      }
      expect(provider.calls).toEqual([]);
      for (const total of [50, 999_999_999])
        await checkout((await issuedFor(total)).id, total).expect(201);
      expect(provider.calls).toHaveLength(2);
    });
  });

  describe('webhook', () => {
    it('marks the invoice paid on a valid signed event, with the webhook as actor', async () => {
      const { invoice, payment, event } = await checkedOut();
      const response = await postWebhook(http, sessionEvent(event), clock.now().getTime());
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ received: true });
      expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 100_000 });
      expect(await pendingPayment(invoice.id)).toEqual([
        expect.objectContaining({ id: payment.id, status: 'succeeded' }),
      ]);
      const audit = await http.harness.adminPool.query(
        "SELECT actor_type, actor_user_id, metadata FROM audit_logs WHERE action = 'payment.succeeded'",
      );
      expect(audit.rows).toEqual([
        {
          actor_type: 'webhook',
          actor_user_id: null,
          metadata: expect.objectContaining({ invoiceId: invoice.id, amountMinor: 100_000 }),
        },
      ]);
      const stored = await http.harness.adminPool.query(
        'SELECT payload::text AS payload, processed_at FROM stripe_webhook_events',
      );
      expect(stored.rows).toHaveLength(1);
      expect(stored.rows[0].processed_at).not.toBeNull();
      expect(stored.rows[0].payload).not.toMatch(/synthetic-customer|customer_details|pi_test/);
      await http
        .call('get', portal(invoice.id), patient.cookie)
        .expect(200)
        .expect(({ body }) => expect(body).toMatchObject({ status: 'paid', balanceMinor: 0 }));
    });

    it('rejects a missing, tampered, wrong-secret or expired signature with 400', async () => {
      const { invoice, event } = await checkedOut();
      const payload = sessionEvent(event);
      const now = clock.now().getTime();
      await postWebhook(http, payload, now, { signature: null }).expect(400);
      await postWebhook(http, payload, now, { signature: 't=1,v1=deadbeef' }).expect(400);
      await postWebhook(http, payload, now, { secret: 'whsec_wrong_fixture' }).expect(400);
      const tampered = payload.replace('"amount_total":100000', '"amount_total":1');
      const signedOriginal = (await import('../../src/modules/billing/stripe')).signStripePayload(
        payload,
        webhookSecret,
        Math.floor(now / 1000),
      );
      await postWebhook(http, tampered, now, { signature: signedOriginal })
        .expect(400)
        .expect(({ body }) => expect(body.code).toBe('STRIPE_SIGNATURE_INVALID'));
      // Signed six minutes ago: outside the default five-minute tolerance.
      await postWebhook(http, payload, now - 6 * MINUTE).expect(400);
      expect(await invoiceState(invoice.id)).toEqual({ status: 'issued', paid: 0 });
      expect(
        (await http.harness.adminPool.query('SELECT 1 FROM stripe_webhook_events')).rowCount,
      ).toBe(0);
      // Within tolerance is accepted.
      clock.advance(4 * MINUTE);
      await postWebhook(http, payload, now).expect(200);
    });

    it('absorbs replays: the same event id has no further effect', async () => {
      const { invoice, event } = await checkedOut();
      const payload = sessionEvent({ ...event, eventId: 'evt_test_replay' });
      await postWebhook(http, payload, clock.now().getTime()).expect(200);
      await postWebhook(http, payload, clock.now().getTime()).expect(200);
      // A second, distinct event for the same session is a duplicate too.
      await postWebhook(http, sessionEvent(event), clock.now().getTime()).expect(200);
      expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 100_000 });
      expect(
        (
          await http.harness.adminPool.query(
            "SELECT count(*)::int AS n FROM audit_logs WHERE action = 'payment.succeeded'",
          )
        ).rows,
      ).toEqual([{ n: 1 }]);

      // Event-id dedupe alone absorbs a replayed rejection: the payment is failed, not succeeded.
      const mismatched = await checkedOut();
      const rejected = sessionEvent({
        ...mismatched.event,
        eventId: 'evt_test_replay_mismatch',
        amountTotal: 1,
      });
      await postWebhook(http, rejected, clock.now().getTime()).expect(200);
      await postWebhook(http, rejected, clock.now().getTime()).expect(200);
      expect((await rejections()).map(({ metadata }) => metadata.reason)).toEqual([
        'amount_mismatch',
      ]);
      expect(await invoiceState(mismatched.invoice.id)).toEqual({ status: 'issued', paid: 0 });
    });

    it('settles one session once when two event ids are processed at the same time', async () => {
      const { invoice, event } = await checkedOut();
      // Hold the invoice so that both deliveries are inside their transactions before either settles.
      const blocker = await http.harness.adminPool.connect();
      let deliveries: Promise<Array<{ status: number }>>;
      try {
        await blocker.query('BEGIN');
        await blocker.query('SELECT 1 FROM invoices WHERE id = $1 FOR UPDATE', [invoice.id]);
        deliveries = Promise.all(
          ['evt_test_twin_1', 'evt_test_twin_2'].map((eventId) =>
            postWebhook(http, sessionEvent({ ...event, eventId }), clock.now().getTime()),
          ),
        );
        await vi.waitFor(
          async () => {
            const waiting = await http.harness.adminPool.query(
              "SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND usename = 'clinic_app'",
            );
            expect(waiting.rowCount).toBe(2);
          },
          { timeout: 5_000, interval: 25 },
        );
      } finally {
        await blocker.query('COMMIT');
        blocker.release();
      }
      expect((await deliveries).map(({ status }) => status)).toEqual([200, 200]);
      expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 100_000 });
      expect(await auditRows('payment.succeeded')).toHaveLength(1);
      expect(await auditRows('payment.overpayment')).toEqual([]);
    });

    it('keeps a failed payment terminal: a later matching event never settles it', async () => {
      const { invoice, payment, event } = await checkedOut();
      const now = clock.now().getTime();
      await postWebhook(http, sessionEvent({ ...event, amountTotal: 1 }), now).expect(200);
      const later = sessionEvent({ ...event, eventId: 'evt_test_after_failure' });
      await postWebhook(http, later, now).expect(200);
      await postWebhook(http, later, now).expect(200);
      const row = await http.harness.adminPool.query(
        'SELECT status, failure_reason, needs_refund, received_at FROM payments WHERE id = $1',
        [payment.id],
      );
      expect(row.rows).toEqual([
        {
          status: 'failed',
          failure_reason: 'amount_mismatch',
          needs_refund: true,
          received_at: null,
        },
      ]);
      expect(await invoiceState(invoice.id)).toEqual({ status: 'issued', paid: 0 });
      expect((await rejections()).map(({ metadata }) => metadata.reason)).toEqual([
        'amount_mismatch',
        'payment_not_pending',
      ]);
      expect(await auditRows('payment.refund_due')).toHaveLength(1);
    });

    it('audits a rejected event once however often Stripe redelivers it, also in parallel', async () => {
      const { event } = await checkedOut();
      const live = sessionEvent({ ...event, eventId: 'evt_test_live_once', livemode: true });
      const unknown = sessionEvent({
        ...event,
        eventId: 'evt_test_unknown_once',
        organizationId: randomUUID(),
      });
      const now = clock.now().getTime();
      const send = async (payload: string) =>
        (await Promise.all(Array.from({ length: 4 }, () => postWebhook(http, payload, now)))).map(
          ({ status }) => status,
        );
      expect(await send(live)).toEqual(Array(4).fill(400));
      expect(await send(unknown)).toEqual(Array(4).fill(200));
      await postWebhook(http, live, now).expect(400);
      await postWebhook(http, unknown, now).expect(200);
      expect((await rejections()).map(({ metadata }) => metadata.reason)).toEqual([
        'livemode',
        'org_mismatch',
      ]);
    });

    it('answers 5xx for an unknown session, then succeeds once the payment exists (out of order)', async () => {
      const invoice = await issuedInvoice(http, owner.cookie, patientId);
      const paymentId = randomUUID();
      const sessionId = 'cs_test_out_of_order';
      const payload = sessionEvent({
        eventId: 'evt_test_out_of_order',
        sessionId,
        organizationId: organizationA,
        invoiceId: invoice.id,
        paymentId,
        amountTotal: 100_000,
      });
      await postWebhook(http, payload, clock.now().getTime())
        .expect(503)
        .expect(({ body }) => expect(body.code).toBe('WEBHOOK_RETRY'));
      expect(await invoiceState(invoice.id)).toEqual({ status: 'issued', paid: 0 });
      const event = await http.harness.adminPool.query(
        'SELECT processed_at, processing_attempts, last_error FROM stripe_webhook_events',
      );
      expect(event.rows).toEqual([
        { processed_at: null, processing_attempts: 1, last_error: 'PAYMENT_NOT_FOUND' },
      ]);
      await http.harness.adminPool.query(
        `INSERT INTO payments (id, organization_id, invoice_id, amount_minor, method, status, stripe_checkout_session_id)
         VALUES ($1, $2, $3, 100000, 'stripe', 'pending', $4)`,
        [paymentId, organizationA, invoice.id, sessionId],
      );
      await postWebhook(http, payload, clock.now().getTime()).expect(200);
      expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 100_000 });
    });

    it('records amount, currency and reference mismatches as failures without paying', async () => {
      const cases = [
        { change: { amountTotal: 99_999 }, reason: 'amount_mismatch' },
        { change: { currency: 'usd' }, reason: 'currency_mismatch' },
        { change: { paymentId: randomUUID() }, reason: 'reference_mismatch' },
      ];
      for (const { change, reason } of cases) {
        const { invoice, payment, event } = await checkedOut();
        await postWebhook(
          http,
          sessionEvent({ ...event, ...change }),
          clock.now().getTime(),
        ).expect(200);
        expect(await invoiceState(invoice.id)).toEqual({ status: 'issued', paid: 0 });
        const [row] = await pendingPayment(invoice.id);
        expect(row).toMatchObject({ id: payment.id, status: 'failed' });
        const failure = await http.harness.adminPool.query(
          'SELECT failure_reason, needs_refund FROM payments WHERE id = $1',
          [payment.id],
        );
        expect(failure.rows).toEqual([{ failure_reason: reason, needs_refund: true }]);
      }
      expect(
        (await auditRows('payment.refund_due')).map(({ metadata }) => metadata.reason),
      ).toEqual(cases.map(({ reason }) => reason));
      const audits = await rejections();
      expect(audits.map(({ metadata }) => metadata.reason)).toEqual(
        cases.map(({ reason }) => reason),
      );
      for (const { metadata } of audits)
        expect(Object.keys(metadata).sort()).toEqual([
          'eventId',
          'expectedAmountMinor',
          'invoiceId',
          'reason',
          'receivedAmountMinor',
        ]);
    });

    it('rejects livemode events with 400 and an audit row, storing nothing', async () => {
      const { invoice, event } = await checkedOut();
      await postWebhook(http, sessionEvent({ ...event, livemode: true }), clock.now().getTime())
        .expect(400)
        .expect(({ body }) => expect(body.code).toBe('STRIPE_LIVEMODE_REJECTED'));
      expect(await invoiceState(invoice.id)).toEqual({ status: 'issued', paid: 0 });
      expect(
        (await http.harness.adminPool.query('SELECT 1 FROM stripe_webhook_events')).rowCount,
      ).toBe(0);
      expect(await rejections()).toEqual([
        {
          organization_id: null,
          outcome: 'denied',
          metadata: { eventType: 'checkout.session.completed', reason: 'livemode' },
        },
      ]);
    });

    it('rejects an organization mismatch and acknowledges other event types', async () => {
      const { invoice, event } = await checkedOut();
      // The session belongs to clinic A; metadata naming clinic B cannot find it under B's RLS.
      await postWebhook(
        http,
        sessionEvent({ ...event, organizationId: organizationB }),
        clock.now().getTime(),
      ).expect(200);
      // A clinic that does not exist.
      await postWebhook(
        http,
        sessionEvent({ ...event, organizationId: randomUUID() }),
        clock.now().getTime(),
      ).expect(200);
      expect(await invoiceState(invoice.id)).toEqual({ status: 'issued', paid: 0 });
      expect((await rejections()).map(({ metadata }) => metadata.reason)).toEqual([
        'org_mismatch',
        'org_mismatch',
      ]);
      await postWebhook(
        http,
        sessionEvent({ ...event, type: 'payment_intent.created' }),
        clock.now().getTime(),
      ).expect(200);
      expect(await invoiceState(invoice.id)).toEqual({ status: 'issued', paid: 0 });
      // The genuine event still completes afterwards.
      await postWebhook(http, sessionEvent(event), clock.now().getTime()).expect(200);
      expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', paid: 100_000 });
    });

    it('flags a refund when the invoice was voided before the payment landed', async () => {
      const { invoice, payment, event } = await checkedOut();
      await http
        .call('post', `${org}/invoices/${invoice.id}/void`, owner.cookie)
        .send({ reason: 'Synthetic' })
        .expect(200);
      await postWebhook(http, sessionEvent(event), clock.now().getTime()).expect(200);
      expect(await invoiceState(invoice.id)).toEqual({ status: 'void', paid: 0 });
      const row = await http.harness.adminPool.query(
        'SELECT status, failure_reason, needs_refund FROM payments WHERE id = $1',
        [payment.id],
      );
      expect(row.rows).toEqual([
        { status: 'succeeded', failure_reason: 'refund_due', needs_refund: true },
      ]);
    });
  });
});

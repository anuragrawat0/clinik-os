import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { SessionService } from '../../src/modules/identity/core';
import { signStripePayload } from '../../src/modules/billing/stripe';
import { organizationA } from '../db/harness';
import { orgPath, pendingPatient, primaryBranch, type M2aHttp } from './m2a-http';
import type { FixtureMeta } from './request-meta';

/** Test-only signing secret. Never a real Stripe secret. */
export const webhookSecret = 'whsec_m5_synthetic_fixture_secret';

/** Must run before startM2aHttp: apiConfig is read when the app module is first imported. */
export function useFakeStripe(): void {
  process.env.STRIPE_MODE = 'fake';
  process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;
  delete process.env.STRIPE_SECRET_KEY;
}

export async function verifiedPatient(http: M2aHttp, orgId = organizationA) {
  const id = await pendingPatient(http.harness, orgId, 'Synthetic', 'Billing');
  await http.harness.adminPool.query(
    "UPDATE patients SET verification_status = 'verified', verified_at = now() WHERE id = $1",
    [id],
  );
  return id;
}

export async function policy(http: M2aHttp, patientId: string, orgId = organizationA) {
  const { rows } = await http.harness.adminPool.query<{ id: string }>(
    `INSERT INTO insurance_policies (organization_id, patient_id, payer_name, member_id)
     VALUES ($1, $2, 'Synthetic Payer', $3) RETURNING id`,
    [orgId, patientId, `SYN-${randomUUID().slice(0, 8)}`],
  );
  return rows[0]!.id;
}

/** A portal account linked to a patient, the state the invitation accept flow leaves behind. */
export async function portalUser(http: M2aHttp, patientId: string, orgId = organizationA) {
  const {
    rows: [{ id }],
  } = await http.harness.adminPool.query<{ id: string }>(
    `INSERT INTO users (email, full_name, password_hash, status)
     VALUES ($1, 'Synthetic Portal Patient', 'unused', 'active') RETURNING id`,
    [`m5-portal-${randomUUID()}@example.test`],
  );
  await http.harness.adminPool.query(
    'INSERT INTO patient_accounts (organization_id, patient_id, user_id) VALUES ($1, $2, $3)',
    [orgId, patientId, id],
  );
  const token = await http.app
    .get(SessionService)
    .create(id, { ip: null, userAgent: null, requestId: 'm5-fixture' } as FixtureMeta);
  return { id, cookie: `__Host-session=${token.rawToken}` };
}

export async function issuedInvoice(
  http: M2aHttp,
  cookie: string,
  patientId: string,
  items: Array<{ description: string; unitPriceMinor: number; quantity: number }> = [
    { description: 'Synthetic consultation', unitPriceMinor: 50_000, quantity: 2 },
  ],
  discountMinor = 0,
  orgId = organizationA,
  branchId = primaryBranch,
) {
  const created = await http
    .call('post', `${orgPath(orgId)}/invoices`, cookie)
    .send({ branchId, patientId, items, discountMinor })
    .expect(201);
  const issued = await http
    .call('post', `${orgPath(orgId)}/invoices/${created.body.id}/issue`, cookie)
    .expect(200);
  return issued.body as {
    id: string;
    invoiceNumber: string;
    totalMinor: number;
    amountPaidMinor: number;
    status: string;
    version: number;
  };
}

export interface SessionEventInput {
  eventId?: string;
  sessionId: string;
  organizationId: string;
  invoiceId: string;
  paymentId: string;
  amountTotal: number;
  currency?: string;
  paymentStatus?: string;
  livemode?: boolean;
  type?: string;
}

export function sessionEvent(input: SessionEventInput) {
  return JSON.stringify({
    id: input.eventId ?? `evt_test_${randomUUID().replaceAll('-', '')}`,
    object: 'event',
    type: input.type ?? 'checkout.session.completed',
    livemode: input.livemode ?? false,
    created: 1_900_000_000,
    data: {
      object: {
        id: input.sessionId,
        object: 'checkout.session',
        amount_total: input.amountTotal,
        currency: input.currency ?? 'inr',
        payment_status: input.paymentStatus ?? 'paid',
        payment_intent: `pi_test_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
        customer_details: { email: 'synthetic-customer@example.test' },
        metadata: {
          organization_id: input.organizationId,
          invoice_id: input.invoiceId,
          payment_id: input.paymentId,
        },
      },
    },
  });
}

export function postWebhook(
  http: M2aHttp,
  payload: string,
  nowMs: number,
  options: { signature?: string | null; secret?: string } = {},
) {
  // Like Stripe: no session cookie and no CSRF header.
  const call = request(http.app.getHttpServer())
    .post('/api/v1/webhooks/stripe')
    .set('Content-Type', 'application/json');
  const signature =
    options.signature === undefined
      ? signStripePayload(payload, options.secret ?? webhookSecret, Math.floor(nowMs / 1000))
      : options.signature;
  return (signature === null ? call : call.set('Stripe-Signature', signature)).send(payload);
}

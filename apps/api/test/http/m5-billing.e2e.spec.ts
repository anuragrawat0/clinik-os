import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BillingService } from '../../src/modules/billing/billing.service';
import { withTenantTransaction } from '../../src/core/db/transaction-context';
import { DATABASE, type DatabaseConnection } from '../../src/core/db/database.module';
import { organizationA, organizationB } from '../db/harness';
import { FakeClock } from '../helpers/fake-clock';
import {
  foreignBranch,
  orgPath,
  primaryBranch,
  secondaryBranch,
  startM2aHttp,
  type M2aHttp,
} from '../helpers/m2a-http';
import { issuedInvoice, policy, useFakeStripe, verifiedPatient } from '../helpers/m5-billing';

const clock = new FakeClock(new Date('2031-07-01T09:00:00.000Z'));
const org = orgPath();
let http: M2aHttp;
type Member = Awaited<ReturnType<M2aHttp['member']>>;
let owner: Member;
let admin: Member;
let manager: Member;
let receptionist: Member;
let doctor: Member;
let otherBranchDesk: Member;
let foreignOwner: Member;
let patientId: string;

async function audits(action: string) {
  return (
    await http.harness.adminPool.query(
      'SELECT actor_type, outcome, metadata FROM audit_logs WHERE action = $1 ORDER BY occurred_at',
      [action],
    )
  ).rows;
}

async function invoiceRow(id: string) {
  return (
    await http.harness.adminPool.query(
      'SELECT status, amount_paid_minor::int AS paid, version FROM invoices WHERE id = $1',
      [id],
    )
  ).rows[0];
}

describe('M5 billing: catalogue, invoices, payments and claims', () => {
  beforeAll(async () => {
    useFakeStripe();
    http = await startM2aHttp(clock);
  }, 180_000);
  afterAll(async () => http?.close());
  beforeEach(async () => {
    clock.set(new Date('2031-07-01T09:00:00.000Z'));
    await http.seed();
    owner = await http.member([{ role: 'org_owner', branchId: null }]);
    admin = await http.member([{ role: 'org_admin', branchId: null }]);
    manager = await http.member([{ role: 'branch_manager', branchId: primaryBranch }]);
    receptionist = await http.member([{ role: 'receptionist', branchId: primaryBranch }]);
    doctor = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
    otherBranchDesk = await http.member([{ role: 'receptionist', branchId: secondaryBranch }]);
    foreignOwner = await http.member([{ role: 'org_owner', branchId: null }], organizationB);
    patientId = await verifiedPatient(http);
  });

  it('manages the service catalogue: owner/admin write, others read, deactivate not delete', async () => {
    const created = await http
      .call('post', `${org}/service-codes`, admin.cookie)
      .send({
        code: 'CONS-01',
        name: 'Consultation',
        category: 'consultation',
        unitPriceMinor: 50_000,
      })
      .expect(201);
    expect(created.body).toMatchObject({ code: 'CONS-01', unitPriceMinor: 50_000, isActive: true });
    await http
      .call('post', `${org}/service-codes`, owner.cookie)
      .send({ code: 'CONS-01', name: 'Duplicate', unitPriceMinor: 1 })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('SERVICE_CODE_TAKEN'));
    await http
      .call('post', `${org}/service-codes`, owner.cookie)
      .send({ code: 'BAD CODE', name: '', unitPriceMinor: 1.5 })
      .expect(400)
      .expect(({ body }) =>
        expect(body.fieldErrors).toMatchObject({
          code: 'INVALID_SERVICE_CODE',
          unitPriceMinor: 'INVALID_AMOUNT',
        }),
      );
    for (const reader of [manager, receptionist, doctor])
      await http.call('get', `${org}/service-codes`, reader.cookie).expect(200);
    for (const writer of [manager, receptionist, doctor])
      await http
        .call('patch', `${org}/service-codes/${created.body.id}`, writer.cookie)
        .send({ isActive: false })
        .expect(403);
    await http
      .call('patch', `${org}/service-codes/${created.body.id}`, owner.cookie)
      .send({ isActive: false })
      .expect(200)
      .expect(({ body }) => expect(body.isActive).toBe(false));
    expect((await http.call('get', `${org}/service-codes`, owner.cookie).expect(200)).body).toEqual(
      [],
    );
    expect(
      (
        await http
          .call('get', `${org}/service-codes?includeInactive=true`, owner.cookie)
          .expect(200)
      ).body,
    ).toHaveLength(1);
    await http.call('delete', `${org}/service-codes/${created.body.id}`, owner.cookie).expect(404);
    // An inactive code cannot be billed.
    await http
      .call('post', `${org}/invoices`, owner.cookie)
      .send({
        branchId: primaryBranch,
        patientId,
        items: [{ serviceCodeId: created.body.id, quantity: 1 }],
      })
      .expect(422)
      .expect(({ body }) => expect(body.code).toBe('SERVICE_CODE_INACTIVE'));
  });

  it('builds a draft with catalogue snapshots and server totals, then issues it', async () => {
    const code = await http
      .call('post', `${org}/service-codes`, owner.cookie)
      .send({ code: 'LAB-1', name: 'Synthetic panel', unitPriceMinor: 12_345 })
      .expect(201);
    const draft = await http
      .call('post', `${org}/invoices`, receptionist.cookie)
      .send({
        branchId: primaryBranch,
        patientId,
        discountMinor: 345,
        items: [
          { serviceCodeId: code.body.id, quantity: 2 },
          { description: 'Synthetic dressing', unitPriceMinor: 5_000, quantity: 1 },
        ],
      })
      .expect(201);
    expect(draft.body).toMatchObject({
      status: 'draft',
      invoiceNumber: null,
      subtotalMinor: 29_690,
      discountMinor: 345,
      totalMinor: 29_345,
      balanceMinor: 29_345,
      items: [
        {
          description: 'Synthetic panel',
          quantity: 2,
          unitPriceMinor: 12_345,
          lineSubtotalMinor: 24_690,
        },
        {
          description: 'Synthetic dressing',
          quantity: 1,
          unitPriceMinor: 5_000,
          lineSubtotalMinor: 5_000,
        },
      ],
    });
    // A later price change does not touch the snapshot.
    await http
      .call('patch', `${org}/service-codes/${code.body.id}`, owner.cookie)
      .send({ unitPriceMinor: 99_999 })
      .expect(200);
    const path = `${org}/invoices/${draft.body.id}`;
    await http.call('patch', path, receptionist.cookie).send({ discountMinor: 30_000 }).expect(428);
    await http
      .call('patch', path, receptionist.cookie)
      .set('If-Match', '"99"')
      .send({ discountMinor: 1 })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('VERSION_CONFLICT'));
    await http
      .call('patch', path, receptionist.cookie)
      .set('If-Match', `"${draft.body.version}"`)
      .send({ discountMinor: 30_000 })
      .expect(422)
      .expect(({ body }) => expect(body.code).toBe('DISCOUNT_EXCEEDS_SUBTOTAL'));
    const edited = await http
      .call('patch', path, receptionist.cookie)
      .set('If-Match', `"${draft.body.version}"`)
      .send({ notes: 'Synthetic note', discountMinor: 0 })
      .expect(200);
    expect(edited.body).toMatchObject({ totalMinor: 29_690, version: draft.body.version + 1 });
    const issued = await http.call('post', `${path}/issue`, receptionist.cookie).expect(200);
    expect(issued.body).toMatchObject({ status: 'issued', totalMinor: 29_690 });
    expect(issued.body.invoiceNumber).toMatch(/^INV-\d{6}$/);
    expect(issued.body.issuedAt).toBeTruthy();
    // Issued invoices are frozen.
    await http
      .call('patch', path, owner.cookie)
      .set('If-Match', `"${issued.body.version}"`)
      .send({ notes: 'changed' })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('INVOICE_NOT_EDITABLE'));
    await http.call('delete', path, owner.cookie).expect(409);
    await http
      .call('post', `${path}/issue`, owner.cookie)
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('INVALID_TRANSITION'));
  });

  it('refuses discounts above the subtotal, empty or zero invoices and unverified patients', async () => {
    await http
      .call('post', `${org}/invoices`, owner.cookie)
      .send({
        branchId: primaryBranch,
        patientId,
        discountMinor: 101,
        items: [{ description: 'Synthetic', unitPriceMinor: 100, quantity: 1 }],
      })
      .expect(422)
      .expect(({ body }) => expect(body.code).toBe('DISCOUNT_EXCEEDS_SUBTOTAL'));
    const empty = await http
      .call('post', `${org}/invoices`, owner.cookie)
      .send({ branchId: primaryBranch, patientId })
      .expect(201);
    await http
      .call('post', `${org}/invoices/${empty.body.id}/issue`, owner.cookie)
      .expect(422)
      .expect(({ body }) => expect(body.code).toBe('INVOICE_EMPTY'));
    const zero = await http
      .call('post', `${org}/invoices`, owner.cookie)
      .send({
        branchId: primaryBranch,
        patientId,
        discountMinor: 100,
        items: [{ description: 'Synthetic', unitPriceMinor: 100, quantity: 1 }],
      })
      .expect(201);
    await http
      .call('post', `${org}/invoices/${zero.body.id}/issue`, owner.cookie)
      .expect(422)
      .expect(({ body }) => expect(body.code).toBe('INVOICE_TOTAL_ZERO'));
    // Drafts can be deleted.
    await http.call('delete', `${org}/invoices/${zero.body.id}`, owner.cookie).expect(204);
    await http.call('get', `${org}/invoices/${zero.body.id}`, owner.cookie).expect(404);
    const pending = await http.harness.adminPool.query<{ id: string }>(
      "UPDATE patients SET verification_status = 'pending', verified_at = NULL WHERE id = $1 RETURNING id",
      [patientId],
    );
    await http
      .call('post', `${org}/invoices`, owner.cookie)
      .send({ branchId: primaryBranch, patientId: pending.rows[0]!.id })
      .expect(422)
      .expect(({ body }) => expect(body.code).toBe('PATIENT_NOT_VERIFIED'));
  });

  it('records partial then remaining payments, flags overpayment and audits amounts only', async () => {
    const invoice = await issuedInvoice(http, receptionist.cookie, patientId);
    const pay = (amountMinor: number, by = receptionist.cookie) =>
      http
        .call('post', `${org}/invoices/${invoice.id}/payments`, by)
        .send({ amountMinor, method: 'cash' });
    const partial = await pay(40_000).expect(201);
    expect(partial.body).toMatchObject({
      overpayment: false,
      payment: { amountMinor: 40_000, method: 'cash', status: 'succeeded' },
      invoice: { status: 'partially_paid', amountPaidMinor: 40_000, balanceMinor: 60_000 },
    });
    const rest = await pay(60_000).expect(201);
    expect(rest.body.invoice).toMatchObject({ status: 'paid', balanceMinor: 0, overpaidMinor: 0 });
    await pay(1)
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('INVOICE_NOT_PAYABLE'));

    const second = await issuedInvoice(http, receptionist.cookie, patientId);
    const over = await http
      .call('post', `${org}/invoices/${second.id}/payments`, receptionist.cookie)
      .send({ amountMinor: 150_000, method: 'bank_transfer' })
      .expect(201);
    expect(over.body).toMatchObject({
      overpayment: true,
      invoice: { status: 'paid', amountPaidMinor: 150_000, overpaidMinor: 50_000 },
    });
    expect(await audits('payment.overpayment')).toEqual([
      {
        actor_type: 'user',
        outcome: 'success',
        metadata: { paymentId: over.body.payment.id, overpaidMinor: 50_000 },
      },
    ]);
    const recorded = await audits('payment.recorded');
    expect(recorded).toHaveLength(3);
    for (const row of recorded)
      expect(Object.keys(row.metadata).sort()).toEqual([
        'amountMinor',
        'from',
        'invoiceId',
        'method',
        'status',
      ]);
    for (const bad of [0, -1, 1.5, '100'])
      await pay(bad as number)
        .expect(400)
        .expect(({ body }) => expect(body.fieldErrors).toEqual({ amountMinor: 'INVALID_AMOUNT' }));
    await http
      .call('post', `${org}/invoices/${second.id}/payments`, receptionist.cookie)
      .send({ amountMinor: 1, method: 'stripe' })
      .expect(400);
  });

  it('serializes concurrent payments so none is lost and paid never decreases', async () => {
    const invoice = await issuedInvoice(http, receptionist.cookie, patientId);
    const results = await Promise.all(
      [10_000, 20_000, 30_000, 15_000].map((amountMinor) =>
        http
          .call('post', `${org}/invoices/${invoice.id}/payments`, receptionist.cookie)
          .send({ amountMinor, method: 'cash' }),
      ),
    );
    expect(results.map(({ status }) => status)).toEqual([201, 201, 201, 201]);
    expect(await invoiceRow(invoice.id)).toMatchObject({ status: 'partially_paid', paid: 75_000 });
    const paidSeries = results
      .map(({ body }) => body.invoice.amountPaidMinor as number)
      .sort((a, b) => a - b);
    expect(paidSeries.at(-1)).toBe(75_000);

    // Direct: a stale snapshot that would lower amount_paid is refused by the service guard.
    const billing = http.app.get(BillingService);
    const connection = http.app.get<DatabaseConnection>(DATABASE);
    const stale = await withTenantTransaction(
      connection.db,
      { orgId: organizationA },
      async (tx) => {
        const { invoices } = await import('../../src/core/db/schema/m5');
        const { eq } = await import('drizzle-orm');
        const [row] = await tx.select().from(invoices).where(eq(invoices.id, invoice.id));
        return { ...row!, amountPaidMinor: 0, status: 'issued' as const };
      },
    );
    await expect(
      withTenantTransaction(connection.db, { orgId: organizationA }, (tx) =>
        billing.applyPayment(tx, stale, 5_000),
      ),
    ).rejects.toMatchObject({ response: { code: 'CONCURRENT_UPDATE' } });
    expect(await invoiceRow(invoice.id)).toMatchObject({ paid: 75_000 });
  });

  it('voids only with nothing paid, with a reason, and only for financial managers', async () => {
    const invoice = await issuedInvoice(http, receptionist.cookie, patientId);
    const path = `${org}/invoices/${invoice.id}/void`;
    await http.call('post', path, receptionist.cookie).send({ reason: 'Synthetic' }).expect(403);
    await http
      .call('post', path, manager.cookie)
      .send({ reason: '' })
      .expect(400)
      .expect(({ body }) => expect(body.fieldErrors).toEqual({ reason: 'REASON_REQUIRED' }));
    const voided = await http
      .call('post', path, manager.cookie)
      .send({ reason: 'Synthetic duplicate' })
      .expect(200);
    expect(voided.body).toMatchObject({ status: 'void', voidReason: 'Synthetic duplicate' });
    await http
      .call('post', path, owner.cookie)
      .send({ reason: 'again' })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('INVALID_TRANSITION'));
    await http
      .call('post', `${org}/invoices/${invoice.id}/payments`, owner.cookie)
      .send({ amountMinor: 1, method: 'cash' })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('INVOICE_NOT_PAYABLE'));

    const paid = await issuedInvoice(http, receptionist.cookie, patientId);
    await http
      .call('post', `${org}/invoices/${paid.id}/payments`, receptionist.cookie)
      .send({ amountMinor: 1, method: 'cash' })
      .expect(201);
    await http
      .call('post', `${org}/invoices/${paid.id}/void`, owner.cookie)
      .send({ reason: 'Synthetic' })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('INVOICE_HAS_PAYMENTS'));
    const draft = await http
      .call('post', `${org}/invoices`, owner.cookie)
      .send({ branchId: primaryBranch, patientId })
      .expect(201);
    await http
      .call('post', `${org}/invoices/${draft.body.id}/void`, owner.cookie)
      .send({ reason: 'Synthetic' })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('INVALID_TRANSITION'));
  });

  it('void racing a payment never leaves a void invoice that holds money', async () => {
    for (let round = 0; round < 8; round += 1) {
      const invoice = await issuedInvoice(http, owner.cookie, patientId);
      const path = `${org}/invoices/${invoice.id}`;
      const [voided, paid] = await Promise.all([
        http.call('post', `${path}/void`, owner.cookie).send({ reason: 'Synthetic race' }),
        http
          .call('post', `${path}/payments`, owner.cookie)
          .send({ amountMinor: 10_000, method: 'cash' }),
      ]);
      const recorded = await http.harness.adminPool.query(
        'SELECT 1 FROM payments WHERE invoice_id = $1',
        [invoice.id],
      );
      const won = voided.status === 200;
      expect([voided.status, paid.status]).toEqual(won ? [200, 409] : [409, 201]);
      expect(recorded.rowCount).toBe(won ? 0 : 1);
      expect(await invoiceRow(invoice.id)).toMatchObject(
        won ? { status: 'void', paid: 0 } : { status: 'partially_paid', paid: 10_000 },
      );
    }
  });

  it('numbers invoices and claims past six digits without truncating or colliding', async () => {
    const setSequence = (name: string, value: number) =>
      http.harness.adminPool.query('SELECT setval($1::regclass, $2)', [name, value]);
    const insurancePolicyId = await policy(http, patientId);
    try {
      for (const [value, suffix] of [
        [999_999, '1000000'],
        [1_000_004, '1000005'],
        [9_999_999_998, '9999999999'],
      ] as const) {
        await setSequence('invoice_number_seq', value);
        await setSequence('claim_number_seq', value);
        const invoice = await issuedInvoice(http, owner.cookie, patientId);
        expect(invoice.invoiceNumber).toBe(`INV-${suffix}`);
        const claim = await http
          .call('post', `${org}/insurance-claims`, owner.cookie)
          .send({ invoiceId: invoice.id, insurancePolicyId, amountClaimedMinor: 1_000 })
          .expect(201);
        expect(claim.body.claimNumber).toBe(`CLM-${suffix}`);
      }
    } finally {
      for (const name of ['invoice_number_seq', 'claim_number_seq'])
        await http.harness.adminPool.query('SELECT setval($1::regclass, 1, false)', [name]);
    }
    expect((await issuedInvoice(http, owner.cookie, patientId)).invoiceNumber).toBe('INV-000001');
  });

  it('records an insurer payment above the approval, flags it and audits it', async () => {
    const invoice = await issuedInvoice(http, owner.cookie, patientId);
    const created = await http
      .call('post', `${org}/insurance-claims`, owner.cookie)
      .send({
        invoiceId: invoice.id,
        insurancePolicyId: await policy(http, patientId),
        amountClaimedMinor: 40_000,
      })
      .expect(201);
    expect(created.body.overpaidMinor).toBe(0);
    const path = `${org}/insurance-claims/${created.body.id}`;
    await http.call('post', `${path}/submit`, owner.cookie).expect(200);
    await http
      .call('post', `${path}/record-decision`, owner.cookie)
      .send({ status: 'partially_approved', amountApprovedMinor: 30_000 })
      .expect(200);
    // Above the approval but below the invoice total: only the claim is overpaid.
    const paid = await http
      .call('post', `${path}/record-payment`, owner.cookie)
      .send({ amountMinor: 35_000 })
      .expect(200);
    expect(paid.body).toMatchObject({ status: 'paid', overpaidMinor: 5_000 });
    const read = await http.call('get', path, owner.cookie).expect(200);
    expect(read.body.overpaidMinor).toBe(5_000);
    expect(await invoiceRow(invoice.id)).toMatchObject({ status: 'partially_paid', paid: 35_000 });
    expect(await audits('claim.overpayment')).toEqual([
      {
        actor_type: 'user',
        outcome: 'success',
        metadata: {
          paymentId: expect.any(String),
          invoiceId: invoice.id,
          amountApprovedMinor: 30_000,
          amountMinor: 35_000,
          overpaidMinor: 5_000,
        },
      },
    ]);
    expect(await audits('payment.overpayment')).toEqual([]);
  });

  it('runs claims against the patient own policy with a status timeline', async () => {
    const invoice = await issuedInvoice(http, receptionist.cookie, patientId);
    const own = await policy(http, patientId);
    const otherPatient = await verifiedPatient(http);
    const foreign = await policy(http, otherPatient);
    await http
      .call('post', `${org}/insurance-claims`, receptionist.cookie)
      .send({ invoiceId: invoice.id, insurancePolicyId: foreign, amountClaimedMinor: 10_000 })
      .expect(422)
      .expect(({ body }) => expect(body.code).toBe('POLICY_NOT_FOR_PATIENT'));
    await http
      .call('post', `${org}/insurance-claims`, receptionist.cookie)
      .send({ invoiceId: invoice.id, insurancePolicyId: own, amountClaimedMinor: 100_001 })
      .expect(422)
      .expect(({ body }) => expect(body.code).toBe('CLAIM_EXCEEDS_INVOICE'));
    const claim = await http
      .call('post', `${org}/insurance-claims`, receptionist.cookie)
      .send({ invoiceId: invoice.id, insurancePolicyId: own, amountClaimedMinor: 60_000 })
      .expect(201);
    expect(claim.body).toMatchObject({ status: 'draft', amountClaimedMinor: 60_000 });
    expect(claim.body.claimNumber).toMatch(/^CLM-\d{6}$/);
    const path = `${org}/insurance-claims/${claim.body.id}`;
    await http
      .call('post', `${path}/record-decision`, receptionist.cookie)
      .send({ status: 'approved' })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('INVALID_TRANSITION'));
    await http.call('post', `${path}/record-payment`, receptionist.cookie).send({}).expect(409);
    await http.call('post', `${path}/submit`, receptionist.cookie).expect(200);
    await http.call('post', `${path}/submit`, receptionist.cookie).expect(409);
    await http
      .call('patch', path, receptionist.cookie)
      .send({ amountClaimedMinor: 1_000 })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('CLAIM_NOT_EDITABLE'));
    await http
      .call('post', `${path}/record-decision`, receptionist.cookie)
      .send({ status: 'in_review' })
      .expect(200);
    await http
      .call('post', `${path}/record-decision`, receptionist.cookie)
      .send({ status: 'partially_approved', amountApprovedMinor: 60_000 })
      .expect(400);
    await http
      .call('post', `${path}/record-decision`, receptionist.cookie)
      .send({ status: 'partially_approved', amountApprovedMinor: 45_000 })
      .expect(200);
    const paid = await http
      .call('post', `${path}/record-payment`, receptionist.cookie)
      .send({})
      .expect(200);
    expect(paid.body).toMatchObject({ status: 'paid', amountApprovedMinor: 45_000 });
    expect(paid.body.timeline.map(({ status }: { status: string }) => status)).toEqual([
      'draft',
      'submitted',
      'in_review',
      'partially_approved',
      'paid',
    ]);
    expect(await invoiceRow(invoice.id)).toMatchObject({ status: 'partially_paid', paid: 45_000 });
    const detail = await http
      .call('get', `${org}/invoices/${invoice.id}`, owner.cookie)
      .expect(200);
    expect(detail.body.payments).toEqual([
      expect.objectContaining({
        method: 'insurance',
        amountMinor: 45_000,
        insuranceClaimId: claim.body.id,
      }),
    ]);
    expect(detail.body.claims).toEqual([
      expect.objectContaining({ id: claim.body.id, status: 'paid' }),
    ]);

    const rejected = await http
      .call('post', `${org}/insurance-claims`, receptionist.cookie)
      .send({ invoiceId: invoice.id, insurancePolicyId: own, amountClaimedMinor: 1_000 })
      .expect(201);
    const rejectPath = `${org}/insurance-claims/${rejected.body.id}`;
    await http.call('post', `${rejectPath}/submit`, receptionist.cookie).expect(200);
    await http
      .call('post', `${rejectPath}/record-decision`, receptionist.cookie)
      .send({ status: 'rejected' })
      .expect(400)
      .expect(({ body }) =>
        expect(body.fieldErrors).toEqual({ rejectionReason: 'REASON_REQUIRED' }),
      );
    await http
      .call('post', `${rejectPath}/record-decision`, receptionist.cookie)
      .send({ status: 'rejected', rejectionReason: 'Synthetic exclusion' })
      .expect(200);
    await http
      .call('post', `${rejectPath}/record-payment`, receptionist.cookie)
      .send({})
      .expect(409);
  });

  it('enforces RBAC: doctor 403 on invoices and claims, branch scope for front desk', async () => {
    const invoice = await issuedInvoice(http, receptionist.cookie, patientId);
    for (const path of [
      `${org}/invoices`,
      `${org}/invoices/${invoice.id}`,
      `${org}/insurance-claims`,
    ])
      await http.call('get', path, doctor.cookie).expect(403);
    await http
      .call('post', `${org}/invoices`, doctor.cookie)
      .send({ branchId: primaryBranch, patientId })
      .expect(403);
    await http
      .call('post', `${org}/invoices/${invoice.id}/payments`, doctor.cookie)
      .send({ amountMinor: 1, method: 'cash' })
      .expect(403);
    // Front desk of another branch: the invoice is outside its scope (403, like appointments).
    await http.call('get', `${org}/invoices/${invoice.id}`, otherBranchDesk.cookie).expect(403);
    await http
      .call('post', `${org}/invoices`, otherBranchDesk.cookie)
      .send({ branchId: primaryBranch, patientId })
      .expect(403);
    await http
      .call('post', `${org}/invoices/${invoice.id}/payments`, otherBranchDesk.cookie)
      .send({ amountMinor: 1, method: 'cash' })
      .expect(403);
    expect(
      (await http.call('get', `${org}/invoices`, otherBranchDesk.cookie).expect(200)).body.items,
    ).toEqual([]);
    const unpaid = await http
      .call('get', `${org}/invoices?unpaid=true`, manager.cookie)
      .expect(200);
    expect(unpaid.body.items.map(({ id }: { id: string }) => id)).toEqual([invoice.id]);
  });

  it('returns 404 across tenants for every billing route', async () => {
    const invoice = await issuedInvoice(http, receptionist.cookie, patientId);
    const own = await policy(http, patientId);
    const claim = await http
      .call('post', `${org}/insurance-claims`, owner.cookie)
      .send({ invoiceId: invoice.id, insurancePolicyId: own, amountClaimedMinor: 1_000 })
      .expect(201);
    const code = await http
      .call('post', `${org}/service-codes`, owner.cookie)
      .send({ code: 'X1', name: 'Synthetic', unitPriceMinor: 1 })
      .expect(201);
    const b = orgPath(organizationB);
    const cases: Array<['get' | 'post' | 'patch' | 'delete', string, object?]> = [
      ['patch', `${b}/service-codes/${code.body.id}`, { isActive: false }],
      ['get', `${b}/invoices/${invoice.id}`],
      ['patch', `${b}/invoices/${invoice.id}`, { notes: 'x' }],
      ['delete', `${b}/invoices/${invoice.id}`],
      ['post', `${b}/invoices/${invoice.id}/issue`],
      ['post', `${b}/invoices/${invoice.id}/void`, { reason: 'x' }],
      ['post', `${b}/invoices/${invoice.id}/payments`, { amountMinor: 1, method: 'cash' }],
      ['get', `${b}/insurance-claims/${claim.body.id}`],
      ['patch', `${b}/insurance-claims/${claim.body.id}`, { notes: 'x' }],
      ['post', `${b}/insurance-claims/${claim.body.id}/submit`],
      ['post', `${b}/insurance-claims/${claim.body.id}/record-decision`, { status: 'in_review' }],
      ['post', `${b}/insurance-claims/${claim.body.id}/record-payment`, {}],
    ];
    for (const [method, path, body] of cases) {
      const call = http.call(method, path, foreignOwner.cookie).set('If-Match', '"1"');
      await (body ? call.send(body) : call).expect(404);
    }
    await http
      .call('post', `${b}/invoices`, foreignOwner.cookie)
      .send({ branchId: primaryBranch, patientId })
      .expect(404);
    await http
      .call('post', `${b}/invoices`, foreignOwner.cookie)
      .send({ branchId: foreignBranch, patientId })
      .expect(404);
    await http
      .call('post', `${b}/insurance-claims`, foreignOwner.cookie)
      .send({ invoiceId: invoice.id, insurancePolicyId: own, amountClaimedMinor: 1 })
      .expect(404);
    // Org A staff on org B paths: not a member.
    await http.call('get', `${b}/invoices`, owner.cookie).expect(404);
    expect(await invoiceRow(invoice.id)).toMatchObject({ status: 'issued', paid: 0 });
  });
});

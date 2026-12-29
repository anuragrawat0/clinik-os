import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, orgPath, primaryBranch, startM2aHttp, type M2aHttp } from '../helpers/m2a-http';
import { issuedInvoice, portalUser, useFakeStripe, verifiedPatient } from '../helpers/m5-billing';

const org = orgPath();
// ₹2,500.00 + 2 × ₹1,700.00 = ₹5,900.00
const items = [
  { description: 'Synthetic consultation', unitPriceMinor: 250_000, quantity: 1 },
  { description: 'Synthetic test', unitPriceMinor: 170_000, quantity: 2 },
];
interface Bill {
  id: string;
  subtotalMinor: number;
  discountMinor: number;
  totalMinor: number;
  amountPaidMinor: number;
  balanceMinor: number;
  payable: boolean;
  status: string;
  items: { lineSubtotalMinor: number }[];
  payments: object[];
}
let http: M2aHttp;
let owner: Awaited<ReturnType<M2aHttp['member']>>;
let patientId: string;
let cookie: string;

/** The bill from each read behind Overview and Bills, My invoices, and Payment status. */
async function bills(id: string, { listed = true } = {}): Promise<Bill[]> {
  const read = async (path: string) =>
    (await http.call('get', `${api}/portal${path}`, cookie).expect(200)).body;
  const [profile] = await read('/profiles');
  const lists: Bill[][] = [
    await read(`/profiles/${profile.patientId}/invoices`),
    await read('/invoices'),
  ];
  const found = lists.flatMap((rows) => rows.filter((row) => row.id === id));
  expect(found).toHaveLength(listed ? 2 : 1);
  return [...found, await read(`/invoices/${id}`)];
}
const stored = async (id: string) =>
  (
    await http.harness.adminPool.query(
      `SELECT subtotal_minor::float8 AS "subtotalMinor", discount_minor::float8 AS "discountMinor",
              total_minor::float8 AS "totalMinor", amount_paid_minor::float8 AS "amountPaidMinor"
       FROM invoices WHERE id = $1`,
      [id],
    )
  ).rows[0];
const addsUp = (bill: Bill) =>
  expect(
    bill.items.reduce((sum, item) => sum + item.lineSubtotalMinor, 0) - bill.discountMinor,
  ).toBe(bill.totalMinor);

describe('discounts on portal bills', () => {
  beforeAll(async () => {
    useFakeStripe();
    http = await startM2aHttp();
  }, 180_000);
  beforeEach(async () => {
    await http.seed();
    owner = await http.member([{ role: 'org_owner', branchId: null }]);
    patientId = await verifiedPatient(http);
    ({ cookie } = await portalUser(http, patientId));
  });
  afterAll(() => http?.close());

  it.each([
    ['no discount', 0, 590_000],
    ['part of the bill', 300_000, 290_000],
    ['all but one paisa', 589_999, 1],
  ])('returns the stored subtotal and discount: %s', async (_name, discount, total) => {
    const { id } = await issuedInvoice(http, owner.cookie, patientId, items, discount);
    const row = await stored(id);
    expect(row).toEqual({
      subtotalMinor: 590_000,
      discountMinor: discount,
      totalMinor: total,
      amountPaidMinor: 0,
    });
    for (const bill of await bills(id)) {
      expect(bill).toMatchObject({ ...row, balanceMinor: total, status: 'issued' });
      addsUp(bill);
    }
  });

  it('keeps both amounts on a partly paid and a paid bill, and changes no other amount', async () => {
    const { id } = await issuedInvoice(http, owner.cookie, patientId, items, 300_000);
    const pay = (amountMinor: number) =>
      http
        .call('post', `${org}/invoices/${id}/payments`, owner.cookie)
        .send({ amountMinor, method: 'cash' })
        .expect(201);
    await pay(100_000);
    for (const bill of await bills(id)) {
      expect(bill).toMatchObject({
        subtotalMinor: 590_000,
        discountMinor: 300_000,
        totalMinor: 290_000,
        amountPaidMinor: 100_000,
        balanceMinor: 190_000,
        payable: true,
      });
      addsUp(bill);
    }
    await pay(190_000);
    for (const bill of await bills(id, { listed: false }))
      expect(bill).toMatchObject({ status: 'paid', discountMinor: 300_000, balanceMinor: 0 });
  });

  it('cannot issue a bill with a full discount, so the patient never sees one', async () => {
    const draft = await http
      .call('post', `${org}/invoices`, owner.cookie)
      .send({ branchId: primaryBranch, patientId, items, discountMinor: 590_000 })
      .expect(201);
    const refused = await http
      .call('post', `${org}/invoices/${draft.body.id}/issue`, owner.cookie)
      .expect(422);
    expect(refused.body.code).toBe('INVOICE_TOTAL_ZERO');
    await http.call('get', `${api}/portal/invoices/${draft.body.id}`, cookie).expect(404);
    expect((await http.call('get', `${api}/portal/invoices`, cookie).expect(200)).body).toEqual([]);
  });

  it('sends no staff name, note or other new field', async () => {
    // An issued bill is frozen, so the note goes on the draft.
    const { body: draft } = await http
      .call('post', `${org}/invoices`, owner.cookie)
      .send({
        branchId: primaryBranch,
        patientId,
        items,
        discountMinor: 300_000,
        notes: 'Sentinel staff note',
      })
      .expect(201);
    const { id } = draft;
    await http.call('post', `${org}/invoices/${id}/issue`, owner.cookie).expect(200);
    await http
      .call('post', `${org}/invoices/${id}/payments`, owner.cookie)
      .send({ amountMinor: 100_000, method: 'cash' })
      .expect(201);
    const { rows } = await http.harness.adminPool.query(
      'SELECT notes FROM invoices WHERE id = $1',
      [id],
    );
    expect(rows).toEqual([{ notes: 'Sentinel staff note' }]);
    for (const bill of await bills(id)) {
      expect(Object.keys(bill).sort()).toEqual([
        'amountPaidMinor',
        'balanceMinor',
        'claims',
        'clinic',
        'discountMinor',
        'dueDate',
        'id',
        'invoiceNumber',
        'issuedAt',
        'items',
        'organizationId',
        'payable',
        'payments',
        'status',
        'subtotalMinor',
        'timezone',
        'totalMinor',
      ]);
      expect(bill.payments.map((payment) => Object.keys(payment).sort())).toEqual([
        ['amountMinor', 'date', 'method', 'status'],
      ]);
      expect(JSON.stringify(bill)).not.toMatch(/Sentinel|Synthetic Profile Name/);
    }
  });
});

// Opus M5 review probes at the database level, as the runtime roles. Synthetic data only. Each
// `R5-…` id matches as-built/audits/2026-12-15-m5-review.md. Probes named "current behaviour"
// document what the database deliberately leaves to service checks (DATABASE_DESIGN §8, §10).
import type { PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  organizationA,
  organizationB,
  startDatabaseHarness,
  type DatabaseHarness,
} from './harness';

const branch = '60000000-0000-0000-0000-000000000001';
const staff = '60000000-0000-0000-0000-000000000002';
const patient = '60000000-0000-0000-0000-000000000003';
const otherPatient = '60000000-0000-0000-0000-000000000004';
const pendingPatient = '60000000-0000-0000-0000-000000000005';
const policy = '60000000-0000-0000-0000-000000000006';
const branchB = '60000000-0000-0000-0000-000000000007';
const patientB = '60000000-0000-0000-0000-000000000008';
const policyB = '60000000-0000-0000-0000-000000000009';
const otherBranch = '60000000-0000-0000-0000-00000000000a';

let db: DatabaseHarness;

async function asRole<T>(
  pool: 'app' | 'worker',
  orgId: string,
  work: (client: PoolClient) => Promise<T>,
  commit = false,
): Promise<T> {
  const client = await (pool === 'app' ? db.appPool : db.workerPool).connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.current_org_id',$1,true)", [orgId]);
    await client.query("SELECT set_config('app.current_user_id',$1,true)", [staff]);
    const result = await work(client);
    await client.query(commit ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

const asApp = <T>(
  work: (client: PoolClient) => Promise<T>,
  commit = false,
  orgId = organizationA,
) => asRole('app', orgId, work, commit);

async function invoice(
  client: PoolClient,
  { issued = true, patientId = patient, orgId = organizationA, branchId = branch } = {},
): Promise<string> {
  const {
    rows: [{ id }],
  } = await client.query<{ id: string }>(
    `INSERT INTO invoices (organization_id,branch_id,patient_id,created_by)
     VALUES ($1,$2,$3,$4) RETURNING id`,
    [orgId, branchId, patientId, staff],
  );
  await client.query(
    `INSERT INTO invoice_items (organization_id,invoice_id,description,quantity,unit_price_minor,line_subtotal_minor)
     VALUES ($1,$2,'Synthetic consultation',2,50000,100000)`,
    [orgId, id],
  );
  await client.query(
    'UPDATE invoices SET subtotal_minor = 100000, total_minor = 100000 WHERE id = $1',
    [id],
  );
  if (issued)
    await client.query(
      `UPDATE invoices SET status = 'issued', issued_at = now(),
         invoice_number = 'INV-' || lpad(nextval('invoice_number_seq')::text, 6, '0') WHERE id = $1`,
      [id],
    );
  return id;
}

describe('Opus M5 review: database probes', () => {
  beforeAll(async () => {
    db = await startDatabaseHarness();
    const admin = db.adminPool;
    await admin.query(
      `INSERT INTO organizations (id, name, slug) VALUES ($1,'R5 A','r5-a'), ($2,'R5 B','r5-b')`,
      [organizationA, organizationB],
    );
    await admin.query(
      `INSERT INTO users (id,email,full_name,password_hash,status)
       VALUES ($1,'r5-staff@example.test','Synthetic Staff','test','active')`,
      [staff],
    );
    await admin.query(
      `INSERT INTO branches (id,organization_id,name,code,timezone)
       VALUES ($1,$2,'R5 Branch','R5','UTC'), ($3,$2,'R5 Other','R5O','UTC'), ($4,$5,'R5 B','R5B','UTC')`,
      [branch, organizationA, otherBranch, branchB, organizationB],
    );
    await admin.query(
      `INSERT INTO patients (id,organization_id,mrn,first_name,last_name,date_of_birth,verification_status,verified_at)
       VALUES ($1,$4,'R5-1','Synthetic','One','2000-01-01','verified',now()),
              ($2,$4,'R5-2','Synthetic','Two','2000-01-01','verified',now()),
              ($3,$4,'R5-3','Synthetic','Pending','2000-01-01','pending',NULL),
              ($5,$6,'R5-B','Synthetic','Other','2000-01-01','verified',now())`,
      [patient, otherPatient, pendingPatient, organizationA, patientB, organizationB],
    );
    await admin.query(
      `INSERT INTO insurance_policies (id,organization_id,patient_id,payer_name,member_id)
       VALUES ($1,$2,$3,'Synthetic Payer','R5-1'), ($4,$5,$6,'Synthetic Payer','R5-B')`,
      [policy, organizationA, patient, policyB, organizationB, patientB],
    );
  }, 180_000);
  afterAll(async () => db?.stop());

  it('R5-D1 R4 freezes every non-payment column of an issued invoice, and items cannot move across the freeze', async () => {
    const [issued, draft] = await asApp(
      async (client) => [await invoice(client), await invoice(client, { issued: false })],
      true,
    );
    const frozen: Array<[string, unknown[]]> = [
      ['UPDATE invoices SET patient_id = $2 WHERE id = $1', [issued, otherPatient]],
      ['UPDATE invoices SET branch_id = $2 WHERE id = $1', [issued, otherBranch]],
      ["UPDATE invoices SET due_date = '2031-01-01' WHERE id = $1", [issued]],
      ['UPDATE invoices SET issued_at = issued_at - interval $$1 day$$ WHERE id = $1', [issued]],
      [
        'UPDATE invoices SET created_by = created_by, subtotal_minor = 0, total_minor = 0 WHERE id = $1',
        [issued],
      ],
      // Back to draft would need the number cleared, which R4 refuses.
      [
        "UPDATE invoices SET status = 'draft', invoice_number = NULL, issued_at = NULL WHERE id = $1",
        [issued],
      ],
      // Moving an item out of, or into, an issued invoice.
      ['UPDATE invoice_items SET invoice_id = $2 WHERE invoice_id = $1', [issued, draft]],
      ['UPDATE invoice_items SET invoice_id = $2 WHERE invoice_id = $1', [draft, issued]],
    ];
    for (const [sql, params] of frozen)
      await expect(
        asApp((client) => client.query(sql, params)),
        sql,
      ).rejects.toMatchObject({
        code: '23514',
      });
  });

  it('R5-D2 current behaviour: the database lets clinic_app lower amount_paid (DATABASE_DESIGN §8 service check)', async () => {
    const id = await asApp(async (client) => invoice(client), true);
    await asApp(
      (client) =>
        client.query(
          "UPDATE invoices SET amount_paid_minor = 100000, status = 'paid' WHERE id = $1",
          [id],
        ),
      true,
    );
    // R4 deliberately leaves status and amount_paid writable; "paid never decreases" is a service
    // check (BillingService.applyPayment's `amount_paid <= next` guard). Raw SQL can still do this:
    const lowered = await asApp(
      (client) =>
        client.query(
          "UPDATE invoices SET amount_paid_minor = 0, status = 'issued' WHERE id = $1 RETURNING status",
          [id],
        ),
      true,
    );
    expect(lowered.rows).toEqual([{ status: 'issued' }]);
  });

  it('R5-D3 R6 cannot be bypassed by the runtime roles: no TRUNCATE, no trigger changes, no worker access', async () => {
    const attempts = [
      'TRUNCATE payments',
      'TRUNCATE stripe_webhook_events',
      'ALTER TABLE payments DISABLE TRIGGER USER',
      'DROP TRIGGER payments_no_delete ON payments',
      'ALTER TABLE invoices DISABLE TRIGGER invoices_guard',
      'ALTER TABLE invoices NO FORCE ROW LEVEL SECURITY',
    ];
    for (const sql of attempts)
      await expect(
        asApp((client) => client.query(sql)),
        sql,
      ).rejects.toMatchObject({
        code: '42501',
      });
    for (const sql of [
      'SELECT 1 FROM invoices',
      'SELECT 1 FROM payments',
      'SELECT 1 FROM stripe_webhook_events',
      "SELECT nextval('invoice_number_seq')",
    ])
      await expect(
        asRole('worker', organizationA, (client) => client.query(sql)),
        sql,
      ).rejects.toMatchObject({
        code: '42501',
      });
    // Webhook events: livemode stays false even by UPDATE.
    await db.appPool.query(
      `INSERT INTO stripe_webhook_events (event_id,event_type,livemode,payload) VALUES ('evt_r5_d3','x',false,'{}')`,
    );
    await expect(
      db.appPool.query(
        "UPDATE stripe_webhook_events SET livemode = true WHERE event_id = 'evt_r5_d3'",
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('R5-D4 claims: another org policy or patient fails the composite FKs; insurance payment CHECKs hold', async () => {
    const id = await asApp(async (client) => invoice(client), true);
    const claim = (patientId: string, policyId: string) =>
      asApp((client) =>
        client.query(
          `INSERT INTO insurance_claims (organization_id,patient_id,invoice_id,insurance_policy_id,claim_number,amount_claimed_minor,created_by)
           VALUES ($1,$2,$3,$4,'CLM-R5',1000,$5)`,
          [organizationA, patientId, id, policyId, staff],
        ),
      );
    // Another clinic's policy, with the invoice patient or with that policy's patient.
    await expect(claim(patient, policyB)).rejects.toMatchObject({
      code: '23503',
      constraint: 'insurance_claims_policy_patient_fkey',
    });
    await expect(claim(patientB, policyB)).rejects.toMatchObject({ code: '23503' });
    // The invoice patient's own policy succeeds.
    const claimId = await asApp(
      async (client) =>
        (
          await client.query<{ id: string }>(
            `INSERT INTO insurance_claims (organization_id,patient_id,invoice_id,insurance_policy_id,claim_number,amount_claimed_minor,created_by)
             VALUES ($1,$2,$3,$4,'CLM-R5-OK',1000,$5) RETURNING id`,
            [organizationA, patient, id, policy, staff],
          )
        ).rows[0]!.id,
      true,
    );
    const payment = (method: string, claimRef: string | null) =>
      asApp((client) =>
        client.query(
          `INSERT INTO payments (organization_id,invoice_id,insurance_claim_id,amount_minor,method,recorded_by)
           VALUES ($1,$2,$3,100,$4,$5)`,
          [organizationA, id, claimRef, method, staff],
        ),
      );
    await expect(payment('insurance', null)).rejects.toMatchObject({ code: '23514' });
    await expect(payment('cash', claimId)).rejects.toMatchObject({ code: '23514' });
    await expect(payment('insurance', claimId)).resolves.toBeDefined();
  });

  it('R5-D5 the database rejects an insurance payment that references a claim of a different invoice', async () => {
    const [first, second] = await asApp(
      async (client) => [await invoice(client), await invoice(client)],
      true,
    );
    const claimId = await asApp(
      async (client) =>
        (
          await client.query<{ id: string }>(
            `INSERT INTO insurance_claims (organization_id,patient_id,invoice_id,insurance_policy_id,claim_number,amount_claimed_minor,created_by)
             VALUES ($1,$2,$3,$4,'CLM-R5-D5',1000,$5) RETURNING id`,
            [organizationA, patient, first, policy, staff],
          )
        ).rows[0]!.id,
      true,
    );
    // payments → insurance_claims carries invoice_id, so raw SQL gets a foreign-key error.
    await expect(
      asApp((client) =>
        client.query(
          `INSERT INTO payments (organization_id,invoice_id,insurance_claim_id,amount_minor,method,recorded_by)
           VALUES ($1,$2,$3,100,'insurance',$4) RETURNING id`,
          [organizationA, second, claimId, staff],
        ),
      ),
    ).rejects.toMatchObject({ code: '23503', constraint: 'payments_claim_invoice_fkey' });
  });

  it('R5-D6 current behaviour: R5 runs on INSERT only, so a draft can be re-pointed to a pending patient', async () => {
    await expect(
      asApp((client) => invoice(client, { issued: false, patientId: pendingPatient })),
    ).rejects.toMatchObject({ code: '23514' });
    const updated = await asApp(async (client) => {
      const id = await invoice(client, { issued: false });
      return client.query('UPDATE invoices SET patient_id = $2 WHERE id = $1 RETURNING id', [
        id,
        pendingPatient,
      ]);
    });
    expect(updated.rowCount).toBe(1);
  });

  it('R5-D7 RLS: tenant A context sees and writes nothing of tenant B, including items and payments', async () => {
    const idB = await asApp(
      (client) => invoice(client, { orgId: organizationB, branchId: branchB, patientId: patientB }),
      true,
      organizationB,
    );
    await asApp(async (client) => {
      for (const table of ['invoices', 'invoice_items', 'payments', 'insurance_claims'])
        expect(
          (await client.query(`SELECT 1 FROM ${table} WHERE organization_id = $1`, [organizationB]))
            .rows,
        ).toEqual([]);
      expect(
        (await client.query('UPDATE invoices SET notes = $$x$$ WHERE id = $1', [idB])).rowCount,
      ).toBe(0);
    });
    await expect(
      asApp((client) =>
        client.query(
          `INSERT INTO payments (organization_id,invoice_id,amount_minor,method,recorded_by)
           VALUES ($1,$2,100,'cash',$3)`,
          [organizationB, idB, staff],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    // No tenant context at all: zero rows.
    const none = await db.appPool.query('SELECT count(*)::int AS n FROM invoices');
    expect(none.rows).toEqual([{ n: 0 }]);
  });
});

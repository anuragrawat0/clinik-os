import type { PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/core/db/migrate';
import {
  createM4ProvisioningMigrationFixture,
  migrationsDirectory,
  organizationA,
  organizationB,
  startDatabaseHarness,
  type DatabaseHarness,
} from './harness';

// Synthetic fixture ids only.
const branch = '50000000-0000-0000-0000-000000000001';
const staff = '50000000-0000-0000-0000-000000000002';
const patient = '50000000-0000-0000-0000-000000000003';
const otherPatient = '50000000-0000-0000-0000-000000000004';
const pendingPatient = '50000000-0000-0000-0000-000000000005';
const policy = '50000000-0000-0000-0000-000000000006';
const otherPolicy = '50000000-0000-0000-0000-000000000007';
const doctor = '50000000-0000-0000-0000-000000000008';
const appointment = '50000000-0000-0000-0000-000000000009';
const branchB = '50000000-0000-0000-0000-00000000000a';
const patientB = '50000000-0000-0000-0000-00000000000b';

const m5Tables = [
  'insurance_claims',
  'invoice_items',
  'invoices',
  'payments',
  'service_codes',
  'stripe_webhook_events',
];

let db: DatabaseHarness;
let baseline: Awaited<ReturnType<typeof createM4ProvisioningMigrationFixture>>;

async function asApp<T>(
  orgId: string,
  work: (client: PoolClient) => Promise<T>,
  commit = false,
): Promise<T> {
  const client = await db.appPool.connect();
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

async function draftInvoice(client: PoolClient, patientId = patient): Promise<string> {
  const row = await client.query<{ id: string }>(
    `INSERT INTO invoices (organization_id,branch_id,patient_id,created_by)
     VALUES ($1,$2,$3,$4) RETURNING id`,
    [organizationA, branch, patientId, staff],
  );
  const id = row.rows[0]!.id;
  await client.query(
    `INSERT INTO invoice_items (organization_id,invoice_id,description,quantity,unit_price_minor,line_subtotal_minor)
     VALUES ($1,$2,'Synthetic consultation',2,50000,100000)`,
    [organizationA, id],
  );
  await client.query(
    'UPDATE invoices SET subtotal_minor = 100000, total_minor = 100000 WHERE id = $1',
    [id],
  );
  return id;
}

async function issue(client: PoolClient, id: string): Promise<void> {
  await client.query(
    `UPDATE invoices SET status = 'issued', issued_at = now(),
       invoice_number = (SELECT 'INV-' || lpad(n::text, greatest(6, length(n::text)), '0')
                           FROM nextval('invoice_number_seq') AS n)
     WHERE id = $1`,
    [id],
  );
}

describe('0013 billing migration', () => {
  beforeAll(async () => {
    baseline = await createM4ProvisioningMigrationFixture();
    db = await startDatabaseHarness(baseline.directory);
    await db.adminPool.query(
      `INSERT INTO organizations (id, name, slug)
       VALUES ($1,'M5 fixture','m5-fixture'), ($2,'M5 other','m5-other')`,
      [organizationA, organizationB],
    );
    await db.adminPool.query(
      `INSERT INTO users (id,email,full_name,password_hash,status)
       VALUES ($1,'m5-staff@example.test','Synthetic Staff','test','active')`,
      [staff],
    );
    await db.adminPool.query(
      `INSERT INTO branches (id,organization_id,name,code,timezone)
       VALUES ($1,$2,'M5 Branch','M5','UTC'), ($3,$4,'M5 Other','M5B','UTC')`,
      [branch, organizationA, branchB, organizationB],
    );
    await db.adminPool.query(
      'INSERT INTO organization_members (organization_id,user_id) VALUES ($1,$2)',
      [organizationA, staff],
    );
    await db.adminPool.query(
      "INSERT INTO doctors (id,organization_id,user_id,display_name) VALUES ($1,$2,$3,'Synthetic Doctor')",
      [doctor, organizationA, staff],
    );
    await db.adminPool.query(
      `INSERT INTO patients (id,organization_id,mrn,first_name,last_name,date_of_birth,verification_status,verified_at)
       VALUES ($1,$4,'M5-1','Synthetic','One','2000-01-01','verified',now()),
              ($2,$4,'M5-2','Synthetic','Two','2000-01-01','verified',now()),
              ($3,$4,'M5-3','Synthetic','Pending','2000-01-01','pending',NULL),
              ($5,$6,'M5-B','Synthetic','Other','2000-01-01','verified',now())`,
      [patient, otherPatient, pendingPatient, organizationA, patientB, organizationB],
    );
    await db.adminPool.query(
      `INSERT INTO insurance_policies (id,organization_id,patient_id,payer_name,member_id)
       VALUES ($1,$3,$4,'Synthetic Payer','SYN-1'), ($2,$3,$5,'Synthetic Payer','SYN-2')`,
      [policy, otherPolicy, organizationA, patient, otherPatient],
    );
    await db.adminPool.query(
      `INSERT INTO appointments (id,organization_id,doctor_id,patient_id,branch_id,booked_by,booking_channel,visit_mode,starts_at,ends_at)
       VALUES ($1,$2,$3,$4,$5,$6,'staff','in_person','2031-06-01T08:00Z','2031-06-01T08:30Z')`,
      [appointment, organizationA, doctor, patient, branch, staff],
    );
    await runMigrations(db.connectionString('clinic_migrator'), 'up', migrationsDirectory);
  }, 180_000);

  afterAll(async () => {
    try {
      await db?.stop();
    } finally {
      await baseline?.dispose();
    }
  });

  beforeEach(async () => {
    // Test-only cleanup as the superuser: R6 forbids deletes for every runtime role.
    await db.adminPool.query(`
      ALTER TABLE payments DISABLE TRIGGER USER;
      ALTER TABLE insurance_claims DISABLE TRIGGER USER;
      ALTER TABLE stripe_webhook_events DISABLE TRIGGER USER;
      ALTER TABLE invoices DISABLE TRIGGER USER;
      ALTER TABLE invoice_items DISABLE TRIGGER USER;
      DELETE FROM payments; DELETE FROM insurance_claims; DELETE FROM stripe_webhook_events;
      DELETE FROM invoice_items; DELETE FROM invoices;
      UPDATE appointments SET service_code_id = NULL; DELETE FROM service_codes;
      ALTER TABLE payments ENABLE TRIGGER USER;
      ALTER TABLE insurance_claims ENABLE TRIGGER USER;
      ALTER TABLE stripe_webhook_events ENABLE TRIGGER USER;
      ALTER TABLE invoices ENABLE TRIGGER USER;
      ALTER TABLE invoice_items ENABLE TRIGGER USER;
    `);
  });

  it('applies FORCE RLS, worker has no financial access and clinic_app owns nothing', async () => {
    const rows = (
      await db.adminPool.query(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
        pg_get_userbyid(c.relowner) AS owner,
        has_table_privilege('clinic_worker', c.oid, 'SELECT,INSERT,UPDATE,DELETE') AS worker,
        has_table_privilege('clinic_app', c.oid, 'SELECT,INSERT,UPDATE') AS app
        FROM pg_class c WHERE c.relname = ANY($1) ORDER BY c.relname`,
        [m5Tables],
      )
    ).rows;
    expect(rows).toEqual(
      m5Tables.map((relname) => ({
        relname,
        relrowsecurity: relname !== 'stripe_webhook_events',
        relforcerowsecurity: relname !== 'stripe_webhook_events',
        owner: 'clinic_migrator',
        worker: false,
        app: true,
      })),
    );
    const sequences = (
      await db.adminPool.query(`SELECT relname,
        has_sequence_privilege('clinic_worker', oid, 'USAGE') AS worker,
        has_sequence_privilege('clinic_app', oid, 'USAGE') AS app
        FROM pg_class WHERE relkind = 'S' AND relname IN ('invoice_number_seq','claim_number_seq')
        ORDER BY relname`)
    ).rows;
    expect(sequences).toEqual([
      { relname: 'claim_number_seq', worker: false, app: true },
      { relname: 'invoice_number_seq', worker: false, app: true },
    ]);
    await expect(db.workerPool.query('SELECT 1 FROM invoices LIMIT 1')).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('isolates tenants through RLS', async () => {
    const id = await asApp(organizationA, (client) => draftInvoice(client), true);
    expect(
      await asApp(
        organizationB,
        async (client) => (await client.query('SELECT id FROM invoices')).rows,
      ),
    ).toEqual([]);
    expect(
      await asApp(
        organizationA,
        async (client) => (await client.query('SELECT id FROM invoices')).rows,
      ),
    ).toEqual([{ id }]);
    await expect(
      asApp(organizationB, (client) =>
        client.query(
          `INSERT INTO invoices (organization_id,branch_id,patient_id,created_by) VALUES ($1,$2,$3,$4)`,
          [organizationA, branch, patient, staff],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('R4: issued invoices and their items are frozen even for raw SQL as clinic_app', async () => {
    const id = await asApp(
      organizationA,
      async (client) => {
        const invoiceId = await draftInvoice(client);
        await issue(client, invoiceId);
        return invoiceId;
      },
      true,
    );
    const frozen = [
      'UPDATE invoices SET discount_minor = 1, total_minor = 99999 WHERE id = $1',
      'UPDATE invoices SET notes = $$changed$$ WHERE id = $1',
      'UPDATE invoices SET invoice_number = $$INV-X$$ WHERE id = $1',
      'DELETE FROM invoices WHERE id = $1',
      'UPDATE invoice_items SET quantity = 3, line_subtotal_minor = 150000 WHERE invoice_id = $1',
      'DELETE FROM invoice_items WHERE invoice_id = $1',
      `INSERT INTO invoice_items (organization_id,invoice_id,description,quantity,unit_price_minor,line_subtotal_minor)
       VALUES ('${organizationA}',$1,'Synthetic extra',1,1,1)`,
    ];
    for (const sql of frozen) {
      await expect(asApp(organizationA, (client) => client.query(sql, [id]))).rejects.toMatchObject(
        { code: '23514' },
      );
    }
    // Payment and void fields stay writable.
    await asApp(organizationA, (client) =>
      client.query(
        "UPDATE invoices SET amount_paid_minor = 100, status = 'partially_paid', version = version + 1 WHERE id = $1",
        [id],
      ),
    );
    await asApp(
      organizationA,
      (client) =>
        client.query(
          "UPDATE invoices SET status = 'void', voided_at = now(), void_reason = 'Synthetic' WHERE id = $1",
          [id],
        ),
      true,
    );
    // A void invoice is fully frozen.
    await expect(
      asApp(organizationA, (client) =>
        client.query("UPDATE invoices SET status = 'issued', voided_at = NULL WHERE id = $1", [id]),
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('R4: drafts and their items stay editable and deletable', async () => {
    await asApp(organizationA, async (client) => {
      const id = await draftInvoice(client);
      await client.query("UPDATE invoices SET notes = 'Synthetic' WHERE id = $1", [id]);
      await client.query('UPDATE invoice_items SET sort_order = 1 WHERE invoice_id = $1', [id]);
      await client.query('DELETE FROM invoices WHERE id = $1', [id]);
      expect(
        (await client.query('SELECT 1 FROM invoice_items WHERE invoice_id = $1', [id])).rows,
      ).toEqual([]);
    });
  });

  it('R5: invoices require a verified patient', async () => {
    await expect(
      asApp(organizationA, (client) => draftInvoice(client, pendingPatient)),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('enforces totals, currency, status and line CHECKs', async () => {
    const cases: Array<[string, unknown[]]> = [
      [
        `INSERT INTO invoices (organization_id,branch_id,patient_id,created_by,subtotal_minor,discount_minor,total_minor)
         VALUES ($1,$2,$3,$4,100,200,-100)`,
        [organizationA, branch, patient, staff],
      ],
      [
        `INSERT INTO invoices (organization_id,branch_id,patient_id,created_by,subtotal_minor,total_minor)
         VALUES ($1,$2,$3,$4,100,90)`,
        [organizationA, branch, patient, staff],
      ],
      [
        `INSERT INTO invoices (organization_id,branch_id,patient_id,created_by,currency)
         VALUES ($1,$2,$3,$4,'USD')`,
        [organizationA, branch, patient, staff],
      ],
      [
        `INSERT INTO invoices (organization_id,branch_id,patient_id,created_by,invoice_number)
         VALUES ($1,$2,$3,$4,'INV-1')`,
        [organizationA, branch, patient, staff],
      ],
    ];
    for (const [sql, params] of cases) {
      await expect(
        asApp(organizationA, (client) => client.query(sql, params)),
      ).rejects.toMatchObject({ code: '23514' });
    }
    await expect(
      asApp(organizationA, async (client) => {
        const id = await draftInvoice(client);
        await client.query(
          `INSERT INTO invoice_items (organization_id,invoice_id,description,quantity,unit_price_minor,line_subtotal_minor)
           VALUES ($1,$2,'Synthetic',2,100,201)`,
          [organizationA, id],
        );
      }),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('claims must reference the invoice patient own policy (composite FK)', async () => {
    const invoiceId = await asApp(
      organizationA,
      async (client) => {
        const id = await draftInvoice(client);
        await issue(client, id);
        return id;
      },
      true,
    );
    const insertClaim = (policyId: string, patientId: string) =>
      asApp(organizationA, (client) =>
        client.query(
          `INSERT INTO insurance_claims (organization_id,patient_id,invoice_id,insurance_policy_id,claim_number,amount_claimed_minor,created_by)
           VALUES ($1,$2,$3,$4,'CLM-' || nextval('claim_number_seq'),1000,$5)`,
          [organizationA, patientId, invoiceId, policyId, staff],
        ),
      );
    await expect(insertClaim(otherPolicy, patient)).rejects.toMatchObject({
      code: '23503',
      constraint: 'insurance_claims_policy_patient_fkey',
    });
    await expect(insertClaim(otherPolicy, otherPatient)).rejects.toMatchObject({
      code: '23503',
      constraint: 'insurance_claims_invoice_patient_fkey',
    });
    await expect(insertClaim(policy, patient)).resolves.toBeDefined();
  });

  it('an insurance payment must pay the invoice of its claim (composite FK)', async () => {
    await asApp(organizationA, async (client) => {
      const claimed = await draftInvoice(client);
      const other = await draftInvoice(client);
      await issue(client, claimed);
      await issue(client, other);
      const claim = (
        await client.query<{ id: string }>(
          `INSERT INTO insurance_claims (organization_id,patient_id,invoice_id,insurance_policy_id,claim_number,amount_claimed_minor,created_by)
           VALUES ($1,$2,$3,$4,'CLM-FK',1000,$5) RETURNING id`,
          [organizationA, patient, claimed, policy, staff],
        )
      ).rows[0]!.id;
      const pay = (invoiceId: string) =>
        client.query(
          `INSERT INTO payments (organization_id,invoice_id,insurance_claim_id,amount_minor,method,recorded_by)
           VALUES ($1,$2,$3,100,'insurance',$4)`,
          [organizationA, invoiceId, claim, staff],
        );
      await client.query('SAVEPOINT wrong_invoice');
      await expect(pay(other)).rejects.toMatchObject({
        code: '23503',
        constraint: 'payments_claim_invoice_fkey',
      });
      await client.query('ROLLBACK TO SAVEPOINT wrong_invoice');
      await expect(pay(claimed)).resolves.toMatchObject({ rowCount: 1 });
    });
  });

  it('keeps one webhook rejection audit row per event outside any clinic', async () => {
    const insert = (action: string) =>
      db.appPool.query(
        `INSERT INTO audit_logs (actor_type,action,resource_type,resource_id,outcome)
         VALUES ('webhook',$1,'stripe_event','evt_once','denied')`,
        [action],
      );
    await insert('payment.webhook.rejected');
    await expect(insert('payment.webhook.rejected')).rejects.toMatchObject({
      code: '23505',
      constraint: 'audit_webhook_rejection_once_uq',
    });
    // Other actions are unaffected.
    await insert('auth.login.failure');
    await insert('auth.login.failure');
  });

  it('R6: payments, claims and webhook events cannot be deleted', async () => {
    const ids = await asApp(
      organizationA,
      async (client) => {
        const invoiceId = await draftInvoice(client);
        await issue(client, invoiceId);
        const payment = await client.query<{ id: string }>(
          `INSERT INTO payments (organization_id,invoice_id,amount_minor,method,recorded_by,status,received_at)
           VALUES ($1,$2,100,'cash',$3,'succeeded',now()) RETURNING id`,
          [organizationA, invoiceId, staff],
        );
        const claim = await client.query<{ id: string }>(
          `INSERT INTO insurance_claims (organization_id,patient_id,invoice_id,insurance_policy_id,claim_number,amount_claimed_minor,created_by)
           VALUES ($1,$2,$3,$4,'CLM-R6',1000,$5) RETURNING id`,
          [organizationA, patient, invoiceId, policy, staff],
        );
        await client.query(
          `INSERT INTO stripe_webhook_events (event_id,event_type,livemode,payload) VALUES ('evt_r6','checkout.session.completed',false,'{}')`,
        );
        return { payment: payment.rows[0]!.id, claim: claim.rows[0]!.id };
      },
      true,
    );
    const deletes: Array<[string, unknown[]]> = [
      ['DELETE FROM payments WHERE id = $1', [ids.payment]],
      ['DELETE FROM insurance_claims WHERE id = $1', [ids.claim]],
      ["DELETE FROM stripe_webhook_events WHERE event_id = 'evt_r6'", []],
    ];
    for (const [sql, params] of deletes) {
      await expect(
        asApp(organizationA, (client) => client.query(sql, params)),
      ).rejects.toMatchObject({ code: '23514' });
    }
  });

  it('stripe_webhook_events rejects livemode rows and dedupes event ids', async () => {
    await expect(
      db.appPool.query(
        `INSERT INTO stripe_webhook_events (event_id,event_type,livemode,payload) VALUES ('evt_live','x',true,'{}')`,
      ),
    ).rejects.toMatchObject({ code: '23514' });
    const insert = () =>
      db.appPool.query(
        `INSERT INTO stripe_webhook_events (event_id,event_type,livemode,payload)
         VALUES ('evt_dup','x',false,'{}') ON CONFLICT (event_id) DO NOTHING`,
      );
    expect((await insert()).rowCount).toBe(1);
    expect((await insert()).rowCount).toBe(0);
  });

  it('stripe payments need a session id and appointments reference tenant service codes', async () => {
    await expect(
      asApp(organizationA, async (client) => {
        const invoiceId = await draftInvoice(client);
        await issue(client, invoiceId);
        await client.query(
          `INSERT INTO payments (organization_id,invoice_id,amount_minor,method) VALUES ($1,$2,100,'stripe')`,
          [organizationA, invoiceId],
        );
      }),
    ).rejects.toMatchObject({ code: '23514' });
    const codeB = (
      await db.adminPool.query<{ id: string }>(
        `INSERT INTO service_codes (organization_id,code,name,unit_price_minor) VALUES ($1,'CONS','Synthetic',100) RETURNING id`,
        [organizationB],
      )
    ).rows[0]!.id;
    await expect(
      db.adminPool.query('UPDATE appointments SET service_code_id = $1 WHERE id = $2', [
        codeB,
        appointment,
      ]),
    ).rejects.toMatchObject({ code: '23503', constraint: 'appointments_service_code_fkey' });
  });

  it('D66 validates a populated link with both tables visible, with identical catalogue on up/down/up', async () => {
    const url = db.connectionString('clinic_migrator');
    const q = (sql: string, params: unknown[] = []) =>
      db.adminPool.query(sql, params).then((r) => r.rows);
    await runMigrations(url, 'down', migrationsDirectory);
    const [{ id }] = await q(
      "insert into service_codes(organization_id,code,name,unit_price_minor) values ($1,'M7','Synthetic',100) returning id",
      [organizationA],
    );
    await q('update appointments set service_code_id=$1 where id=$2', [id, appointment]);
    const catalog = () =>
      q(`select c.relname,c.relforcerowsecurity,k.conname,k.convalidated,pg_get_constraintdef(k.oid) as def
      from pg_class c join pg_constraint k on k.conrelid=c.oid where c.relname in ('appointments','service_codes') order by 1,3`);
    const before = await catalog();
    expect(before.some((row) => row.conname === 'appointments_service_code_fkey')).toBe(true);
    expect(
      new Set(before.filter((row) => row.relforcerowsecurity).map((row) => row.relname)),
    ).toEqual(new Set(['appointments', 'service_codes']));
    for (const dir of ['up', 'down', 'up'] as const) {
      await runMigrations(url, dir, migrationsDirectory);
      expect(await catalog()).toEqual(before);
      expect(
        await q('select service_code_id from appointments where id=$1', [appointment]),
      ).toEqual([{ service_code_id: id }]);
    }
    await q('update appointments set service_code_id=null where id=$1', [appointment]);
  });

  it('rolls 0013 up/down/up from populated 0012 and keeps billing data across a re-up', async () => {
    const url = db.connectionString('clinic_migrator');
    const tables = async () =>
      (
        await db.adminPool.query(
          'SELECT relname FROM pg_class WHERE relname = ANY($1) ORDER BY relname',
          [m5Tables],
        )
      ).rows.map((row: { relname: string }) => row.relname);
    const expected = [
      'audit_webhook_rejection_once_uq',
      'insurance_claims_organization_id_id_invoice_id_key',
      'payments_claim_invoice_fkey',
    ];
    const added = async () =>
      (
        await db.adminPool.query(
          `SELECT conname::text AS name FROM pg_constraint WHERE conname = ANY($1)
           UNION SELECT relname::text FROM pg_class WHERE relname = ANY($1) ORDER BY name`,
          [expected],
        )
      ).rows.map((row: { name: string }) => row.name);
    expect(await tables()).toEqual(m5Tables);
    expect(await added()).toEqual(expected);
    await runMigrations(url, 'down', migrationsDirectory); // 0014
    await runMigrations(url, 'down', migrationsDirectory);
    expect(await tables()).toEqual([]);
    expect(await added()).toEqual([]);
    expect(
      (await db.adminPool.query('SELECT id FROM appointments WHERE id = $1', [appointment])).rows,
    ).toEqual([{ id: appointment }]);
    expect(
      (
        await db.adminPool.query(
          "SELECT count(*)::int AS n FROM pg_trigger WHERE tgname IN ('invoices_verified_patient','invoices_guard')",
        )
      ).rows,
    ).toEqual([{ n: 0 }]);
    await runMigrations(url, 'up', migrationsDirectory);
    expect(await tables()).toEqual(m5Tables);
    expect(await added()).toEqual(expected);
    expect(
      (
        await db.adminPool.query(
          `SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgrelid = ANY(
             ARRAY['invoices','invoice_items','payments','insurance_claims','stripe_webhook_events']::regclass[])
           ORDER BY tgname`,
        )
      ).rows.map((row: { tgname: string }) => row.tgname),
    ).toEqual([
      'insurance_claims_no_delete',
      'insurance_claims_set_updated_at',
      'invoice_items_guard',
      'invoices_guard',
      'invoices_set_updated_at',
      'invoices_verified_patient',
      'payments_no_delete',
      'payments_set_updated_at',
      'stripe_webhook_events_no_delete',
    ]);
  });
});

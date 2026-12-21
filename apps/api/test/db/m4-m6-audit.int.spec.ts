// M4–M6 full-audit database probes (as-built/audits/2026-12-22-m4-m6-audit.md, section B).
// Synthetic fixture ids only. Ids `A46-B…` match the report.
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/core/db/migrate';
import {
  createM3bMigrationFixture,
  migrationsDirectory,
  organizationA,
  organizationB,
  startDatabaseHarness,
  type DatabaseHarness,
} from './harness';

const branch = '46000000-0000-0000-0000-000000000001';
const staff = '46000000-0000-0000-0000-000000000002';
const doctor = '46000000-0000-0000-0000-000000000003';
const patient = '46000000-0000-0000-0000-000000000004';
const otherPatient = '46000000-0000-0000-0000-000000000005';
const video = '46000000-0000-0000-0000-000000000006';
const inPerson = '46000000-0000-0000-0000-000000000007';
const portalUser = '46000000-0000-0000-0000-000000000008';
const policy = '46000000-0000-0000-0000-000000000009';
const otherPolicy = '46000000-0000-0000-0000-00000000000a';

const m4m6Tenant = [
  'consultation_messages',
  'insurance_claims',
  'invoice_items',
  'invoices',
  'patient_accounts',
  'payments',
  'service_codes',
  'video_sessions',
];
const m4m6All = [...m4m6Tenant, 'stripe_webhook_events'].sort();

let db: DatabaseHarness;
let baseline: Awaited<ReturnType<typeof createM3bMigrationFixture>>;
const sql = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await db.adminPool.query(text, values)).rows as T[];
const url = () => db.connectionString('clinic_migrator');

/** Everything a migration decides about the M4–M6 tables, for an exact before/after comparison. */
async function catalog() {
  return {
    tables: await sql(
      `SELECT c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS force,
              pg_get_userbyid(c.relowner) AS owner,
              has_table_privilege('clinic_worker', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS worker,
              has_table_privilege('clinic_app', c.oid, 'SELECT') AS app_select,
              has_table_privilege('clinic_app', c.oid, 'INSERT') AS app_insert,
              has_table_privilege('clinic_app', c.oid, 'UPDATE') AS app_update,
              has_table_privilege('clinic_app', c.oid, 'DELETE') AS app_delete,
              has_table_privilege('clinic_app', c.oid, 'TRUNCATE') AS app_truncate
         FROM pg_class c WHERE c.relname = ANY($1) AND c.relkind = 'r' ORDER BY c.relname`,
      [m4m6All],
    ),
    policies: await sql(
      `SELECT tablename, policyname, cmd, roles::text, qual, with_check FROM pg_policies
        WHERE tablename = ANY($1) ORDER BY tablename, policyname`,
      [m4m6All],
    ),
    triggers: await sql(
      `SELECT c.relname, t.tgname, p.proname FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_proc p ON p.oid = t.tgfoid
        WHERE NOT t.tgisinternal AND c.relname = ANY($1) ORDER BY c.relname, t.tgname`,
      [m4m6All],
    ),
    constraints: await sql(
      `SELECT c.relname, k.conname, k.contype, pg_get_constraintdef(k.oid) AS def FROM pg_constraint k
         JOIN pg_class c ON c.oid = k.conrelid
        WHERE c.relname = ANY($1) OR k.conname IN ('invitations_patient_fkey','appointments_service_code_fkey')
        ORDER BY c.relname, k.conname`,
      [m4m6All],
    ),
    indexes: await sql(
      `SELECT tablename, indexname, indexdef FROM pg_indexes
        WHERE tablename = ANY($1) OR indexname = 'audit_webhook_rejection_once_uq'
        ORDER BY tablename, indexname`,
      [m4m6All],
    ),
    sequences: await sql(
      `SELECT c.relname,
              has_sequence_privilege('clinic_worker', c.oid, 'USAGE,SELECT,UPDATE') AS worker,
              has_sequence_privilege('clinic_app', c.oid, 'USAGE') AS app
         FROM pg_class c WHERE c.relkind = 'S' AND c.relname IN ('invoice_number_seq','claim_number_seq')
        ORDER BY c.relname`,
    ),
  };
}

async function asApp<T>(orgId: string, work: (q: typeof sql) => Promise<T>): Promise<T> {
  const client = await db.appPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.current_org_id',$1,true)", [orgId]);
    await client.query("SELECT set_config('app.current_user_id',$1,true)", [staff]);
    return await work(
      async (text, values = []) => (await client.query(text, values)).rows as never,
    );
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

describe('A46 · M4–M6 database audit', () => {
  beforeAll(async () => {
    baseline = await createM3bMigrationFixture();
    db = await startDatabaseHarness(baseline.directory);
    await sql(
      "INSERT INTO organizations (id,name,slug) VALUES ($1,'A46 A','a46-a'), ($2,'A46 B','a46-b')",
      [organizationA, organizationB],
    );
    await sql(
      `INSERT INTO users (id,email,full_name,password_hash,status) VALUES
        ($1,'a46-staff@example.test','Synthetic Staff','x','active'),
        ($2,'a46-patient@example.test','Synthetic Patient','x','active')`,
      [staff, portalUser],
    );
    await sql(
      "INSERT INTO branches (id,organization_id,name,code,timezone) VALUES ($1,$2,'A46','A46','UTC')",
      [branch, organizationA],
    );
    await sql('INSERT INTO organization_members (organization_id,user_id) VALUES ($1,$2)', [
      organizationA,
      staff,
    ]);
    await sql(
      "INSERT INTO doctors (id,organization_id,user_id,display_name) VALUES ($1,$2,$3,'Synthetic Doctor')",
      [doctor, organizationA, staff],
    );
    await sql(
      `INSERT INTO patients (id,organization_id,mrn,first_name,last_name,date_of_birth,verification_status,verified_at)
       VALUES ($1,$3,'A46-1','Synthetic','One','2000-01-01','verified',now()),
              ($2,$3,'A46-2','Synthetic','Two','2000-01-02','verified',now())`,
      [patient, otherPatient, organizationA],
    );
    await sql(
      `INSERT INTO insurance_policies (id,organization_id,patient_id,payer_name,member_id)
       VALUES ($1,$3,$4,'Synthetic Payer','A46-M1'), ($2,$3,$5,'Synthetic Payer','A46-M2')`,
      [policy, otherPolicy, organizationA, patient, otherPatient],
    );
    await sql(
      `INSERT INTO appointments (id,organization_id,doctor_id,patient_id,branch_id,booked_by,booking_channel,visit_mode,starts_at,ends_at)
       VALUES ($1,$3,$4,$5,$6,$7,'staff','video','2031-06-01T08:00Z','2031-06-01T08:30Z'),
              ($2,$3,$4,$5,$6,$7,'staff','in_person','2031-06-02T08:00Z','2031-06-02T08:30Z')`,
      [video, inPerson, organizationA, doctor, patient, branch, staff],
    );
  }, 180_000);

  afterAll(async () => {
    try {
      await db?.stop();
    } finally {
      await baseline?.dispose();
    }
  });

  it('A46-B1 0011–0013 roll up/down/up from a populated 0010, keep 0010 rows and restore an identical catalogue', async () => {
    await runMigrations(url(), 'up', migrationsDirectory);
    const applied = await catalog();
    // Populate every M4–M6 table so the downs run against real rows.
    const [{ id: session }] = await sql<{ id: string }>(
      'SELECT id FROM video_sessions WHERE appointment_id=$1',
      [video],
    );
    await sql(
      "INSERT INTO consultation_messages (organization_id,video_session_id,sender_user_id,body) VALUES ($1,$2,$3,'Synthetic')",
      [organizationA, session, staff],
    );
    await sql(
      'INSERT INTO patient_accounts (organization_id,patient_id,user_id) VALUES ($1,$2,$3)',
      [organizationA, patient, portalUser],
    );
    const [{ id: code }] = await sql<{ id: string }>(
      "INSERT INTO service_codes (organization_id,code,name,unit_price_minor) VALUES ($1,'A46','Synthetic',5000) RETURNING id",
      [organizationA],
    );
    const [{ id: invoice }] = await sql<{ id: string }>(
      `INSERT INTO invoices (organization_id,branch_id,patient_id,appointment_id,created_by,subtotal_minor,total_minor)
       VALUES ($1,$2,$3,$4,$5,5000,5000) RETURNING id`,
      [organizationA, branch, patient, video, staff],
    );
    await sql(
      `INSERT INTO invoice_items (organization_id,invoice_id,service_code_id,description,quantity,unit_price_minor,line_subtotal_minor)
       VALUES ($1,$2,$3,'Synthetic',1,5000,5000)`,
      [organizationA, invoice, code],
    );
    await sql(
      "UPDATE invoices SET status='issued', invoice_number='INV-A46', issued_at=now() WHERE id=$1",
      [invoice],
    );
    const [{ id: claim }] = await sql<{ id: string }>(
      `INSERT INTO insurance_claims (organization_id,patient_id,invoice_id,insurance_policy_id,claim_number,amount_claimed_minor,created_by)
       VALUES ($1,$2,$3,$4,'CLM-A46',4000,$5) RETURNING id`,
      [organizationA, patient, invoice, policy, staff],
    );
    await sql(
      `INSERT INTO payments (organization_id,invoice_id,insurance_claim_id,amount_minor,method,status,recorded_by,received_at)
       VALUES ($1,$2,$3,4000,'insurance','succeeded',$4,now())`,
      [organizationA, invoice, claim, staff],
    );
    await sql(
      "INSERT INTO stripe_webhook_events (event_id,event_type,livemode,payload) VALUES ('evt_a46','checkout.session.completed',false,'{}')",
    );
    for (let step = 0; step < 4; step += 1) await runMigrations(url(), 'down', migrationsDirectory);
    expect(
      (await sql('SELECT name FROM clinik_meta.schema_migrations ORDER BY name DESC LIMIT 1'))[0],
    ).toEqual({ name: '0010_m3b_labs_files' });
    expect((await catalog()).tables).toEqual([]);
    expect(await sql('SELECT id FROM appointments ORDER BY id')).toEqual([
      { id: video },
      { id: inPerson },
    ]);
    expect(await sql('SELECT id FROM insurance_policies ORDER BY id')).toHaveLength(2);
    await runMigrations(url(), 'up', migrationsDirectory);
    expect(await catalog()).toEqual(applied);
    // The re-up backfills a fresh session for the active video visit only.
    expect(await sql('SELECT appointment_id FROM video_sessions')).toEqual([
      { appointment_id: video },
    ]);
  });

  it('A46-B2 FORCE RLS, tenant policies, owners and least-privilege grants on every M4–M6 table', async () => {
    const { tables, policies, sequences } = await catalog();
    for (const table of tables as Array<Record<string, unknown>>) {
      const tenant = m4m6Tenant.includes(table.relname as string);
      expect(table, String(table.relname)).toMatchObject({
        rls: tenant,
        force: tenant,
        owner: 'clinic_migrator',
        worker: false,
        app_select: true,
        app_insert: true,
        app_truncate: false,
      });
      const appendOnly = table.relname === 'consultation_messages';
      expect(table.app_update, `${String(table.relname)} UPDATE`).toBe(!appendOnly);
      expect(table.app_delete, `${String(table.relname)} DELETE`).toBe(!appendOnly);
    }
    const byTable = new Map<string, string[]>();
    for (const row of policies as Array<{ tablename: string; policyname: string }>)
      byTable.set(row.tablename, [...(byTable.get(row.tablename) ?? []), row.policyname]);
    for (const table of m4m6Tenant) {
      const expected =
        table === 'patient_accounts'
          ? ['own_patient_accounts', 'tenant_isolation']
          : ['tenant_isolation'];
      expect(byTable.get(table), table).toEqual(expected);
    }
    expect(byTable.has('stripe_webhook_events')).toBe(false);
    for (const row of policies as Array<{
      policyname: string;
      qual: string;
      with_check: string | null;
    }>)
      if (row.policyname === 'tenant_isolation') {
        expect(row.qual).toBe('(organization_id = app_current_org())');
        expect(row.with_check).toBe('(organization_id = app_current_org())');
      }
    expect(sequences).toEqual([
      { relname: 'claim_number_seq', worker: false, app: true },
      { relname: 'invoice_number_seq', worker: false, app: true },
    ]);
    const roles = await sql(
      "SELECT rolname, rolbypassrls, rolsuper FROM pg_roles WHERE rolname IN ('clinic_app','clinic_worker') ORDER BY rolname",
    );
    expect(roles).toEqual([
      { rolname: 'clinic_app', rolbypassrls: false, rolsuper: false },
      { rolname: 'clinic_worker', rolbypassrls: false, rolsuper: false },
    ]);
    // W1: the worker reaches none of the portal-sensitive tables either.
    const sensitive = await sql(
      `SELECT relname FROM pg_class WHERE relkind='r' AND relname IN ('patients','users','sessions','soap_notes','patient_accounts')
         AND has_table_privilege('clinic_worker', oid, 'SELECT')`,
    );
    expect(sensitive).toEqual([]);
  });

  it('A46-B3 only R1–R6 and set_updated_at triggers exist in the schema (D21)', async () => {
    const triggers = await sql<{ relname: string; tgname: string }>(
      `SELECT c.relname, t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
         JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE NOT t.tgisinternal AND n.nspname='public' AND c.relname <> 'test_tenant_rows'`,
    );
    const allowed = new Set([
      'audit_logs_append_only',
      'soap_notes_immutable',
      'prescriptions_guard',
      'prescription_items_guard',
      'invoices_guard',
      'invoice_items_guard',
      'encounters_verified_patient',
      'invoices_verified_patient',
    ]);
    const unexpected = triggers.filter(
      ({ relname, tgname }) =>
        !allowed.has(tgname) &&
        tgname !== `${relname}_set_updated_at` &&
        tgname !== `${relname}_no_delete`,
    );
    expect(unexpected).toEqual([]);
    const m4m6 = triggers
      .filter(({ relname }) => m4m6All.includes(relname))
      .map(({ relname, tgname }) => `${relname}.${tgname}`)
      .sort();
    expect(m4m6).toEqual(
      [
        'insurance_claims.insurance_claims_no_delete',
        'insurance_claims.insurance_claims_set_updated_at',
        'invoice_items.invoice_items_guard',
        'invoices.invoices_guard',
        'invoices.invoices_set_updated_at',
        'invoices.invoices_verified_patient',
        'payments.payments_no_delete',
        'payments.payments_set_updated_at',
        'service_codes.service_codes_set_updated_at',
        'stripe_webhook_events.stripe_webhook_events_no_delete',
        'video_sessions.video_sessions_set_updated_at',
      ].sort(),
    );
  });

  it('A46-B4 every M4–M6 tenant FK leads with organization_id, and the claim and insurance-payment keys reject a crossed patient or invoice', async () => {
    const { constraints } = await catalog();
    const foreign = (
      constraints as Array<{ relname: string; conname: string; contype: string; def: string }>
    )
      .filter(({ contype }) => contype === 'f')
      .filter(({ def }) => !/REFERENCES (users|organizations)\(id\)/.test(def));
    for (const { conname, def } of foreign)
      expect(def, conname).toMatch(/^FOREIGN KEY \(organization_id, /);
    const defs = Object.fromEntries(foreign.map(({ conname, def }) => [conname, def]));
    expect(defs.insurance_claims_invoice_patient_fkey).toBe(
      'FOREIGN KEY (organization_id, invoice_id, patient_id) REFERENCES invoices(organization_id, id, patient_id)',
    );
    expect(defs.insurance_claims_policy_patient_fkey).toBe(
      'FOREIGN KEY (organization_id, insurance_policy_id, patient_id) REFERENCES insurance_policies(organization_id, id, patient_id)',
    );
    expect(defs.payments_claim_invoice_fkey).toBe(
      'FOREIGN KEY (organization_id, insurance_claim_id, invoice_id) REFERENCES insurance_claims(organization_id, id, invoice_id)',
    );
    await asApp(organizationA, async (q) => {
      const [{ id: first }] = await q<{ id: string }>(
        `INSERT INTO invoices (organization_id,branch_id,patient_id,created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
        [organizationA, branch, patient, staff],
      );
      const [{ id: second }] = await q<{ id: string }>(
        `INSERT INTO invoices (organization_id,branch_id,patient_id,created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
        [organizationA, branch, patient, staff],
      );
      await q(
        "UPDATE invoices SET status='issued', invoice_number=id::text, issued_at=now(), subtotal_minor=0 WHERE id = ANY($1)",
        [[first, second]],
      );
      await q('SAVEPOINT s');
      // Another patient's policy on this patient's invoice.
      await expect(
        q(
          `INSERT INTO insurance_claims (organization_id,patient_id,invoice_id,insurance_policy_id,claim_number,amount_claimed_minor,created_by)
           VALUES ($1,$2,$3,$4,'CLM-X',1,$5)`,
          [organizationA, patient, first, otherPolicy, staff],
        ),
      ).rejects.toMatchObject({
        code: '23503',
        constraint: 'insurance_claims_policy_patient_fkey',
      });
      await q('ROLLBACK TO SAVEPOINT s');
      const [{ id: claim }] = await q<{ id: string }>(
        `INSERT INTO insurance_claims (organization_id,patient_id,invoice_id,insurance_policy_id,claim_number,amount_claimed_minor,created_by)
         VALUES ($1,$2,$3,$4,'CLM-Y',1,$5) RETURNING id`,
        [organizationA, patient, first, policy, staff],
      );
      await q('SAVEPOINT t');
      // An insurance payment for the claim's invoice posted to a different invoice.
      await expect(
        q(
          `INSERT INTO payments (organization_id,invoice_id,insurance_claim_id,amount_minor,method,recorded_by)
           VALUES ($1,$2,$3,1,'insurance',$4)`,
          [organizationA, second, claim, staff],
        ),
      ).rejects.toMatchObject({ code: '23503', constraint: 'payments_claim_invoice_fkey' });
      await q('ROLLBACK TO SAVEPOINT t');
      // Cross-tenant: org B context cannot see or reference the org A claim.
      expect(await q('SELECT id FROM insurance_claims WHERE id=$1', [claim])).toHaveLength(1);
    });
    await asApp(organizationB, async (q) => {
      expect(await q('SELECT id FROM insurance_claims')).toEqual([]);
      expect(await q('SELECT id FROM video_sessions')).toEqual([]);
      expect(await q('SELECT id FROM patient_accounts')).toEqual([]);
    });
  });

  it('A46-B5 0014 rejects a dangling service code after a populated 0013 rollback', async () => {
    const [{ id: code }] = await sql<{ id: string }>(
      "INSERT INTO service_codes (organization_id,code,name,unit_price_minor) VALUES ($1,'A46-B5','Synthetic',1) RETURNING id",
      [organizationA],
    );
    await sql('UPDATE appointments SET service_code_id=$2 WHERE id=$1', [inPerson, code]);
    await runMigrations(url(), 'down', migrationsDirectory); // 0014
    await runMigrations(url(), 'down', migrationsDirectory);
    // 0013's down drops service_codes but keeps appointments.service_code_id and its values.
    expect(await sql('SELECT service_code_id FROM appointments WHERE id=$1', [inPerson])).toEqual([
      { service_code_id: code },
    ]);
    await expect(runMigrations(url(), 'up', migrationsDirectory)).rejects.toMatchObject({
      migration: '0014_m7_validate_service_code.up.sql',
      cause: { code: '23503', constraint: 'appointments_service_code_fkey' },
    });
    const dangling = await sql(
      `SELECT a.id, a.service_code_id, s.id AS code FROM appointments a
         LEFT JOIN service_codes s ON s.organization_id=a.organization_id AND s.id=a.service_code_id
        WHERE a.service_code_id IS NOT NULL`,
    );
    const fk = await sql(
      "SELECT convalidated FROM pg_constraint WHERE conname='appointments_service_code_fkey'",
    );
    expect({ dangling: dangling.length, fk }).toEqual({
      dangling: 1,
      fk: [{ convalidated: true }],
    });
    expect(
      await sql(
        "select relforcerowsecurity from pg_class where relname in ('appointments','service_codes')",
      ),
    ).toEqual([{ relforcerowsecurity: true }, { relforcerowsecurity: true }]);
    expect(
      await sql('select name from clinik_meta.schema_migrations order by name desc limit 1'),
    ).toEqual([{ name: '0013_m5_billing' }]);
    // Cause: clinic_migrator owns the table and FORCE RLS hides every row from the validation
    // query when no tenant context is set. A superuser (no RLS) rejects the same constraint.
    const add = `ALTER TABLE appointments ADD CONSTRAINT appointments_service_code_fkey
      FOREIGN KEY (organization_id, service_code_id) REFERENCES service_codes (organization_id, id)`;
    const drop = 'ALTER TABLE appointments DROP CONSTRAINT appointments_service_code_fkey';
    await db.migratorPool.query(drop);
    await expect(db.adminPool.query(add)).rejects.toMatchObject({ code: '23503' });
    await db.migratorPool.query(add);
    await sql('UPDATE appointments SET service_code_id=NULL');
    await runMigrations(url(), 'up', migrationsDirectory);
  });

  it('A46-B6 every migration file uses LF line endings and has a down', async () => {
    const files = (await readdir(migrationsDirectory)).filter((name) => name.endsWith('.sql'));
    const ups = files.filter((name) => name.endsWith('.up.sql'));
    for (const up of ups) expect(files, up).toContain(up.replace('.up.sql', '.down.sql'));
    for (const name of files) {
      const text = await readFile(resolve(migrationsDirectory, name), 'utf8');
      expect(text.includes('\r'), name).toBe(false);
    }
  });
});

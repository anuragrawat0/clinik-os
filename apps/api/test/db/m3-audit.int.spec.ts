// M3 audit probes (2026-12-14): catalog checks for migrations 0009 and 0010 against
// DATABASE_DESIGN §7, §10 and §11 and the AGENTS.md database rules. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { organizationA, startDatabaseHarness, type DatabaseHarness } from './harness';

const clinical = [
  'allergies',
  'diagnoses',
  'encounters',
  'files',
  'lab_order_tests',
  'lab_orders',
  'observations',
  'prescription_items',
  'prescriptions',
  'soap_notes',
];
// §10 R2, R3, R5, R6 plus the mechanical set_updated_at; D21 forbids any other trigger.
const expectedTriggers = [
  'allergies.allergies_no_delete',
  'allergies.allergies_set_updated_at',
  'diagnoses.diagnoses_no_delete',
  'diagnoses.diagnoses_set_updated_at',
  'encounters.encounters_no_delete',
  'encounters.encounters_set_updated_at',
  'encounters.encounters_verified_patient',
  'files.files_no_delete',
  'lab_order_tests.lab_order_tests_no_delete',
  'lab_orders.lab_orders_no_delete',
  'lab_orders.lab_orders_set_updated_at',
  'observations.observations_no_delete',
  'observations.observations_set_updated_at',
  'prescription_items.prescription_items_guard',
  'prescriptions.prescriptions_guard',
  'prescriptions.prescriptions_set_updated_at',
  'soap_notes.soap_notes_immutable',
  'soap_notes.soap_notes_set_updated_at',
];

let db: DatabaseHarness;

describe('M3 audit: clinical catalog', () => {
  beforeAll(async () => {
    db = await startDatabaseHarness();
  }, 180_000);
  afterAll(async () => {
    await db?.stop();
  });

  it('B: every clinical table has ENABLE + FORCE RLS and exactly the tenant_isolation policy', async () => {
    const { rows } = await db.adminPool.query(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
              array_agg(p.polname::text ORDER BY p.polname) FILTER (WHERE p.polname IS NOT NULL) AS policies,
              array_agg(pg_get_expr(p.polqual, p.polrelid)) FILTER (WHERE p.polname IS NOT NULL) AS quals,
              array_agg(pg_get_expr(p.polwithcheck, p.polrelid)) FILTER (WHERE p.polname IS NOT NULL) AS checks,
              bool_and(p.polroles = '{0}'::oid[]) AS public_role,
              bool_and(p.polpermissive) AS permissive, array_agg(p.polcmd::text) AS cmds
         FROM pg_class c LEFT JOIN pg_policy p ON p.polrelid = c.oid
        WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY($1)
        GROUP BY c.relname, c.relrowsecurity, c.relforcerowsecurity ORDER BY c.relname`,
      [clinical],
    );
    expect(rows.map(({ relname }) => relname)).toEqual(clinical);
    for (const row of rows) {
      expect(row, row.relname).toMatchObject({
        relrowsecurity: true,
        relforcerowsecurity: true,
        policies: ['tenant_isolation'],
        quals: ['(organization_id = app_current_org())'],
        checks: ['(organization_id = app_current_org())'],
        public_role: true,
        permissive: true,
        cmds: ['*'],
      });
    }
  });

  it('B: grants follow §11.3 — clinic_app DML only, clinic_worker nothing (table or column), runtime roles own nothing and cannot bypass RLS', async () => {
    const privileges = [
      'SELECT',
      'INSERT',
      'UPDATE',
      'DELETE',
      'TRUNCATE',
      'REFERENCES',
      'TRIGGER',
    ];
    const { rows } = await db.adminPool.query(
      `SELECT c.relname, pg_get_userbyid(c.relowner) AS owner,
              array(SELECT p FROM unnest($2::text[]) p WHERE has_table_privilege('clinic_app', c.oid, p)) AS app,
              array(SELECT p FROM unnest($2::text[]) p WHERE has_table_privilege('clinic_worker', c.oid, p)) AS worker,
              EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
                        AND has_any_column_privilege('clinic_worker', c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')) AS worker_columns
         FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY($1) ORDER BY c.relname`,
      [clinical, privileges],
    );
    for (const row of rows) {
      expect(row, row.relname).toMatchObject({
        owner: 'clinic_migrator',
        app: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
        worker: [],
        worker_columns: false,
      });
    }
    const roles = await db.adminPool.query(
      `SELECT rolname, rolbypassrls, rolsuper FROM pg_roles
        WHERE rolname IN ('clinic_app','clinic_worker') ORDER BY rolname`,
    );
    expect(roles.rows).toEqual([
      { rolname: 'clinic_app', rolbypassrls: false, rolsuper: false },
      { rolname: 'clinic_worker', rolbypassrls: false, rolsuper: false },
    ]);
    for (const table of clinical) {
      await expect(
        db.workerPool.query(`SELECT 1 FROM ${table} LIMIT 1`),
        table,
      ).rejects.toMatchObject({
        code: '42501',
      });
      expect(
        (await db.appPool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n,
        table,
      ).toBe(0);
    }
  });

  it('B: clinical triggers are exactly R2, R3, R5, R6 and set_updated_at (D21)', async () => {
    const { rows } = await db.adminPool.query(
      `SELECT c.relname || '.' || t.tgname AS name FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE NOT t.tgisinternal AND c.relname = ANY($1) ORDER BY 1`,
      [clinical],
    );
    expect(rows.map(({ name }) => name)).toEqual(expectedTriggers);
  });

  it('B: authorship and tenant composite foreign keys exist as designed', async () => {
    const { rows } = await db.adminPool.query(
      `SELECT conrelid::regclass::text AS tbl, pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE contype = 'f' AND conrelid::regclass::text = ANY($1)`,
      [clinical],
    );
    const defs = rows.map(({ tbl, def }) => `${tbl}: ${def}`);
    for (const expected of [
      'soap_notes: FOREIGN KEY (organization_id, encounter_id, author_doctor_id) REFERENCES encounters(organization_id, id, doctor_id)',
      'prescriptions: FOREIGN KEY (organization_id, encounter_id, prescriber_doctor_id) REFERENCES encounters(organization_id, id, doctor_id)',
      'lab_orders: FOREIGN KEY (organization_id, encounter_id, ordering_doctor_id) REFERENCES encounters(organization_id, id, doctor_id)',
      'encounters: FOREIGN KEY (organization_id, appointment_id, patient_id) REFERENCES appointments(organization_id, id, patient_id)',
      'observations: FOREIGN KEY (organization_id, file_id) REFERENCES files(organization_id, id)',
      'observations: FOREIGN KEY (organization_id, lab_order_test_id) REFERENCES lab_order_tests(organization_id, id)',
      'lab_order_tests: FOREIGN KEY (organization_id, lab_order_id) REFERENCES lab_orders(organization_id, id)',
      'files: FOREIGN KEY (organization_id, patient_id) REFERENCES patients(organization_id, id)',
    ])
      expect(defs).toContain(expected);
    // Accepted residual (BACKLOG F6, OD-3): diagnoses carry no encounter-authorship FK.
    expect(
      defs.filter(
        (def) =>
          def.startsWith('diagnoses:') &&
          def.includes('REFERENCES encounters(organization_id, id, doctor_id)'),
      ),
    ).toEqual([]);
    // Every clinical FK to a tenant table leads with organization_id.
    for (const def of defs.filter((d) => !/REFERENCES (users|organizations)\(/.test(d)))
      expect(def, def).toMatch(/FOREIGN KEY \(organization_id,/);
    const uniques = await db.adminPool.query(
      `SELECT conrelid::regclass::text AS tbl FROM pg_constraint
        WHERE contype = 'u' AND conrelid::regclass::text = ANY($1)
          AND pg_get_constraintdef(oid) = 'UNIQUE (organization_id, id)' ORDER BY 1`,
      [clinical],
    );
    expect(uniques.rows.map(({ tbl }) => tbl)).toEqual(clinical);
  });

  it('B: fail-closed — clinic_app without tenant context cannot insert a clinical row', async () => {
    await expect(
      db.appPool.query(
        `INSERT INTO files (organization_id, patient_id, uploaded_by, storage_key, original_name, content_type, size_bytes, purpose)
         VALUES ($1, gen_random_uuid(), gen_random_uuid(), 'k', 'n', 'application/pdf', 1, 'lab_report')`,
        [organizationA],
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});

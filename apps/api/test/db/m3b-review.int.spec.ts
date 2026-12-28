// M3b review probes (Opus, 2026-12-13). Bundle contents are read programmatically and never printed.
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseConnection } from '../../src/core/db/database.module';
import { seedDirectory } from '../../src/modules/fhir-import/seed';
import { organizationA, startDatabaseHarness, type DatabaseHarness } from './harness';

type Resource = Record<string, unknown> & { resourceType: string; id: string };
type Entry = { resource: Resource };
type Bundle = { entry: Entry[] };

const source = resolve(process.cwd(), '../../database/seed/synthea');
let db: DatabaseHarness;
let directory: string;
let bundles: Bundle[];
let names: string[];

const resources = (bundle: Bundle, type: string) =>
  bundle.entry.map(({ resource }) => resource).filter((r) => r.resourceType === type);

describe('M3b review: Synthea seed isolation and rollback', () => {
  beforeAll(async () => {
    db = await startDatabaseHarness();
    await db.adminPool.query(
      "INSERT INTO organizations(id, name, slug) VALUES ($1, 'Synthetic review', 'm3b-review')",
      [organizationA],
    );
    const files = (await readdir(source)).filter((name) => name.endsWith('.json')).sort();
    bundles = await Promise.all(
      files.map(
        async (name) => JSON.parse(await readFile(resolve(source, name), 'utf8')) as Bundle,
      ),
    );
    names = bundles.flatMap((bundle) =>
      (resources(bundle, 'Patient')[0].name as { given: string[]; family: string }[]).flatMap(
        ({ given, family }) => [...given, family],
      ),
    );
    directory = await mkdtemp(resolve(tmpdir(), 'clinik-m3b-review-'));
  }, 180_000);
  afterAll(async () => {
    try {
      await db?.stop();
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true });
    }
  });

  it('R3b-D1 rolls back a bundle that fails inside the database, never merges with a native twin, and recovers on rerun', async () => {
    // Native twin of bundle 1: same first name, last name and date of birth.
    const twin = resources(bundles[0], 'Patient')[0] as Resource & {
      name: { given: string[]; family: string }[];
      birthDate: string;
    };
    const native = await db.adminPool.query<{ id: string }>(
      `INSERT INTO patients(organization_id, mrn, first_name, last_name, date_of_birth)
       VALUES ($1, 'REVIEW-NATIVE', $2, $3, $4) RETURNING id`,
      [organizationA, twin.name[0].given[0], twin.name[0].family, twin.birthDate],
    );
    const nativeBefore = (
      await db.adminPool.query('SELECT * FROM patients WHERE id = $1', [native.rows[0].id])
    ).rows;

    // Bundle 3 parses, but its first Observation code exceeds the 32-character column CHECK,
    // so the failure happens on the last INSERT of the bundle transaction.
    const broken = structuredClone(bundles[2]);
    const observation = resources(broken, 'Observation')[0] as Resource & {
      code: { coding: { code: string }[] };
    };
    observation.code.coding[0].code = 'X'.repeat(40);
    const brokenPatient = resources(broken, 'Patient')[0].id;
    const brokenEncounters = resources(broken, 'Encounter').map(({ id }) => id);
    for (const [index, bundle] of bundles.entries())
      await writeFile(
        resolve(directory, `${index + 1}.json`),
        JSON.stringify(index === 2 ? broken : bundle),
      );

    const connection = new DatabaseConnection(
      db.connectionString('clinic_app'),
      'clinic_app',
      'clinik-review-synthea',
    );
    try {
      const first = await seedDirectory(connection, 'm3b-review', directory);
      expect(first.failedBundles).toEqual([3]);
      expect(first.resources.Patient.inserted).toBe(5);
      const leftovers = await db.adminPool.query(
        `SELECT (SELECT count(*) FROM patients WHERE source_ref = $1)::int AS patients,
                (SELECT count(*) FROM encounters WHERE source_ref = ANY($2))::int AS encounters`,
        [brokenPatient, brokenEncounters],
      );
      expect(leftovers.rows).toEqual([{ patients: 0, encounters: 0 }]);

      // Output and audit metadata carry no names.
      const auditRows = (
        await db.adminPool.query(
          "SELECT actor_type, metadata FROM audit_logs WHERE action = 'synthea.bundle_imported'",
        )
      ).rows;
      expect(auditRows).toHaveLength(5);
      const printed = JSON.stringify(first) + JSON.stringify(auditRows);
      for (const name of names) expect(printed.includes(name), 'name in output').toBe(false);
      expect(new Set(auditRows.map(({ actor_type }) => actor_type))).toEqual(new Set(['system']));

      // The native twin is untouched and nothing was merged.
      expect(
        (await db.adminPool.query('SELECT * FROM patients WHERE id = $1', [native.rows[0].id]))
          .rows,
      ).toEqual(nativeBefore);
      const twins = await db.adminPool.query(
        `SELECT source_system FROM patients
         WHERE organization_id = $1 AND first_name = $2 AND last_name = $3 AND date_of_birth = $4
         ORDER BY source_system`,
        [organizationA, twin.name[0].given[0], twin.name[0].family, twin.birthDate],
      );
      expect(twins.rows.map(({ source_system }) => source_system)).toEqual(['manual', 'synthea']);

      // Imported shape: verified patients, closed imported encounters without a doctor,
      // signed prescriptions whose items were inserted past R3.
      const shape = await db.adminPool.query(`SELECT
        (SELECT count(*) FROM patients WHERE source_system = 'synthea' AND verification_status <> 'verified')::int AS unverified,
        (SELECT count(*) FROM encounters WHERE source_system = 'synthea'
           AND (status <> 'closed' OR encounter_type <> 'imported' OR doctor_id IS NOT NULL))::int AS bad_encounters,
        (SELECT count(*) FROM prescriptions WHERE source_system = 'synthea' AND signed_at IS NOT NULL AND status <> 'draft')::int AS signed,
        (SELECT count(*) FROM prescriptions p WHERE source_system = 'synthea'
           AND NOT EXISTS (SELECT 1 FROM prescription_items i WHERE i.prescription_id = p.id))::int AS without_items`);
      expect(shape.rows[0]).toMatchObject({ unverified: 0, bad_encounters: 0, without_items: 0 });
      expect(shape.rows[0].signed).toBeGreaterThan(0);

      // Fix the bundle: the rerun imports only bundle 3 and nothing else.
      await writeFile(resolve(directory, '3.json'), JSON.stringify(bundles[2]));
      const second = await seedDirectory(connection, 'm3b-review', directory);
      expect(second.failedBundles).toEqual([]);
      expect(second.resources.Patient).toEqual({ inserted: 1, alreadyPresent: 5 });
      const third = await seedDirectory(connection, 'm3b-review', directory);
      expect(Object.values(third.resources).every(({ inserted }) => inserted === 0)).toBe(true);
    } finally {
      await connection.onModuleDestroy();
    }
  }, 180_000);
});

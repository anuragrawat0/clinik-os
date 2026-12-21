// Opus M6 review probes at the database level, as the runtime roles. Synthetic data only. Each
// `R6-…` id matches as-built/audits/2026-12-21-m6-review.md. M6 adds no migration, so these check
// that the facade's assumptions about RLS, links and idempotency rows hold in the schema itself.
import type { PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  organizationA,
  organizationB,
  startDatabaseHarness,
  type DatabaseHarness,
} from './harness';

const id = (value: number) => `66000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const [alice, bob, chartA, chartB, pendingChart, branchA, otherChart] = Array.from(
  { length: 7 },
  (_, index) => id(index + 1),
);
let db: DatabaseHarness;

async function asRole<T>(
  role: 'app' | 'worker',
  context: { org?: string; user?: string },
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await (role === 'app' ? db.appPool : db.workerPool).connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.current_org_id',$1,true)", [context.org ?? '']);
    await client.query("SELECT set_config('app.current_user_id',$1,true)", [context.user ?? '']);
    return await work(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}
const links = 'SELECT patient_id FROM patient_accounts ORDER BY patient_id';

describe('Opus M6 review: database', () => {
  beforeAll(async () => {
    db = await startDatabaseHarness();
    const run = (text: string, values: unknown[] = []) => db.adminPool.query(text, values);
    await run(
      "INSERT INTO organizations (id,name,slug) VALUES ($1,'A','r6-db-a'),($2,'B','r6-db-b') ON CONFLICT DO NOTHING",
      [organizationA, organizationB],
    );
    await run(
      `INSERT INTO users (id,email,full_name,password_hash,status) VALUES
       ($1,'r6-alice@example.test','Synthetic Alice','unused','active'),
       ($2,'r6-bob@example.test','Synthetic Bob','unused','active')`,
      [alice, bob],
    );
    await run(
      "INSERT INTO branches (id,organization_id,name,code,timezone) VALUES ($1,$2,'Branch','R6A','UTC')",
      [branchA, organizationA],
    );
    for (const [chart, org, verified] of [
      [chartA, organizationA, true],
      [chartB, organizationB, true],
      [pendingChart, organizationA, false],
      [otherChart, organizationA, true],
    ] as const)
      await run(
        `INSERT INTO patients (id,organization_id,mrn,first_name,last_name,date_of_birth,source_system,verification_status,verified_at)
         VALUES ($1,$2,'MRN-'||lpad(nextval('mrn_seq')::text,6,'0'),'Synthetic','Fixture','1992-02-21','portal',$3,$4)`,
        [chart, org, verified ? 'verified' : 'pending', verified ? new Date() : null],
      );
    await run(
      'INSERT INTO patient_accounts (organization_id,patient_id,user_id) VALUES ($1,$2,$3),($4,$5,$3),($1,$6,$7)',
      [organizationA, chartA, alice, organizationB, chartB, otherChart, bob],
    );
  }, 180_000);
  afterAll(async () => db?.stop());

  it('R6-DB1 without a clinic context a login sees exactly its own links, and nobody else’s', async () => {
    const seen = (user?: string) =>
      asRole('app', { user }, async (client) =>
        (await client.query<{ patient_id: string }>(links)).rows.map((row) => row.patient_id),
      );
    expect(await seen(alice)).toEqual([chartA, chartB]);
    expect(await seen(bob)).toEqual([otherChart]);
    expect(await seen()).toEqual([]);
    expect(
      await asRole('app', { user: alice }, (client) => client.query('SELECT id FROM patients')),
    ).toMatchObject({ rowCount: 0 });
    // Inside clinic B, clinic A's links are invisible even to their owner.
    expect(
      await asRole('app', { org: organizationB, user: alice }, async (client) =>
        (await client.query<{ patient_id: string }>(links)).rows.map((row) => row.patient_id),
      ),
    ).toEqual([chartB]);
  });

  it('R6-DB2 links cannot be written without, or across, a clinic context, and stay one to one', async () => {
    const insert = (context: { org?: string; user?: string }, values: string[]) =>
      asRole('app', context, (client) =>
        client.query(
          'INSERT INTO patient_accounts (organization_id,patient_id,user_id) VALUES ($1,$2,$3)',
          values,
        ),
      );
    const link = [organizationA, pendingChart, bob];
    await expect(insert({ user: bob }, link)).rejects.toMatchObject({ code: '42501' });
    await expect(insert({ org: organizationB, user: bob }, link)).rejects.toMatchObject({
      code: '42501',
    });
    // A chart of another clinic, a second chart for one login, and a second login for one chart.
    await expect(
      insert({ org: organizationB }, [organizationB, pendingChart, bob]),
    ).rejects.toMatchObject({ code: '23503' });
    await expect(insert({ org: organizationA }, link)).rejects.toMatchObject({ code: '23505' });
    await expect(
      insert({ org: organizationA }, [organizationA, chartA, bob]),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('R6-DB3 R5 holds under the runtime role: a pending chart cannot open a visit', async () => {
    const open = (chart: string) =>
      asRole('app', { org: organizationA }, async (client) => {
        await client.query(
          'INSERT INTO organization_members (organization_id,user_id) VALUES ($1,$2)',
          [organizationA, bob],
        );
        const {
          rows: [doctor],
        } = await client.query<{ id: string }>(
          "INSERT INTO doctors (organization_id,user_id,display_name) VALUES ($1,$2,'Synthetic') RETURNING id",
          [organizationA, bob],
        );
        return client.query(
          `INSERT INTO encounters (organization_id,patient_id,branch_id,doctor_id,encounter_type,started_at)
           VALUES ($1,$2,$3,$4,'in_person',now())`,
          [organizationA, chart, branchA, doctor!.id],
        );
      });
    // The verified chart is the control: only verification differs between the two.
    expect(await open(chartA!)).toMatchObject({ rowCount: 1 });
    await expect(open(pendingChart!)).rejects.toMatchObject({ code: '23514' });
  });

  it('R6-DB4 the worker reads no portal link, login, token or bill, and both roles lack BYPASSRLS', async () => {
    for (const table of ['patient_accounts', 'auth_tokens', 'invoices', 'soap_notes'])
      await expect(
        asRole('worker', { org: organizationA }, (client) =>
          client.query(`SELECT 1 FROM ${table}`),
        ),
        table,
      ).rejects.toMatchObject({ code: '42501' });
    const { rows } = await db.adminPool.query(
      "SELECT rolname FROM pg_roles WHERE rolname IN ('clinic_app','clinic_worker') AND (rolbypassrls OR rolsuper)",
    );
    expect(rows).toEqual([]);
  });
});

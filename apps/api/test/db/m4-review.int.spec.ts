// Opus M4 · Slice 4 review: migration 0011 against DATABASE_DESIGN §9 / §11. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/core/db/migrate';
import {
  createM3bMigrationFixture,
  createM4MigrationFixture,
  organizationA,
  organizationB,
  startDatabaseHarness,
  type DatabaseHarness,
} from './harness';

let db: DatabaseHarness;
let baseline: Awaited<ReturnType<typeof createM3bMigrationFixture>>;
let m4: Awaited<ReturnType<typeof createM4MigrationFixture>>;

const id = (n: number) => `30000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const staff = id(1);
const portalUser = id(2);
const branchA = id(3);
const branchB = id(4);
const doctorA = id(5);
const doctorB = id(6);
const patientA = id(7);
const patientB = id(8);
const appointments = {
  scheduled: id(11),
  live: id(12),
  cancelled: id(13),
  inPerson: id(14),
  completed: id(15),
  checkedIn: id(16),
  foreign: id(17),
};
const tables = ['consultation_messages', 'patient_accounts', 'video_sessions'];

async function catalog() {
  const query = async (sql: string) => (await db.adminPool.query(sql)).rows;
  return {
    constraints:
      await query(`SELECT conrelid::regclass::text AS rel, conname, pg_get_constraintdef(oid) AS def
      FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2`),
    policies: await query(`SELECT tablename, policyname, cmd, roles::text, qual, with_check
      FROM pg_policies WHERE schemaname = 'public' ORDER BY 1, 2`),
    triggers: await query(`SELECT tgrelid::regclass::text AS rel, tgname FROM pg_trigger
      WHERE NOT tgisinternal ORDER BY 1, 2`),
    grants:
      await query(`SELECT table_name, grantee, privilege_type FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND grantee IN ('clinic_app','clinic_worker','clinic_migrator') ORDER BY 1, 2, 3`),
    tables: await query(`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY 1`),
  };
}

describe('Opus M4 review: migration 0011', () => {
  beforeAll(async () => {
    baseline = await createM3bMigrationFixture();
    m4 = await createM4MigrationFixture();
    db = await startDatabaseHarness(baseline.directory);
    const q = (sql: string, params: unknown[]) => db.adminPool.query(sql, params);
    await q(
      "INSERT INTO organizations (id,name,slug) VALUES ($1,'R4 A','r4-a'),($2,'R4 B','r4-b')",
      [organizationA, organizationB],
    );
    await q(
      `INSERT INTO users (id,email,full_name,password_hash,status) VALUES
        ($1,'r4-migration-staff@example.test','Synthetic Staff','x','active'),
        ($2,'r4-migration-portal@example.test','Synthetic Portal','x','active')`,
      [staff, portalUser],
    );
    await q(
      `INSERT INTO branches (id,organization_id,name,code,timezone) VALUES
        ($1,$3,'R4 A','R4A','UTC'),($2,$4,'R4 B','R4B','UTC')`,
      [branchA, branchB, organizationA, organizationB],
    );
    await q('INSERT INTO organization_members (organization_id,user_id) VALUES ($1,$3),($2,$3)', [
      organizationA,
      organizationB,
      staff,
    ]);
    await q(
      `INSERT INTO doctors (id,organization_id,user_id,display_name) VALUES
        ($1,$3,$5,'Synthetic A'),($2,$4,$5,'Synthetic B')`,
      [doctorA, doctorB, organizationA, organizationB, staff],
    );
    await q(
      `INSERT INTO patients (id,organization_id,mrn,first_name,last_name,date_of_birth,verification_status,verified_at)
        VALUES ($1,$3,'R4-A','Synthetic','Rfour','2000-01-01','verified',now()),
               ($2,$4,'R4-B','Synthetic','Rfour','2000-01-01','verified',now())`,
      [patientA, patientB, organizationA, organizationB],
    );
    const book = (
      appointment: string,
      hour: number,
      status: string,
      mode = 'video',
      org = organizationA,
    ) =>
      q(
        `INSERT INTO appointments (id,organization_id,doctor_id,patient_id,branch_id,booked_by,booking_channel,
           visit_mode,status,starts_at,ends_at,cancelled_at)
         VALUES ($1,$2,$3,$4,$5,$6,'staff',$7,$8,$9::timestamptz,$9::timestamptz + interval '30 minutes',
           CASE WHEN $8 = 'cancelled' THEN now() END)`,
        [
          appointment,
          org,
          org === organizationA ? doctorA : doctorB,
          org === organizationA ? patientA : patientB,
          org === organizationA ? branchA : branchB,
          staff,
          mode,
          status,
          `2031-06-01T${String(hour).padStart(2, '0')}:00Z`,
        ],
      );
    await book(appointments.scheduled, 8, 'scheduled');
    await book(appointments.live, 9, 'in_progress');
    await book(appointments.cancelled, 10, 'cancelled');
    await book(appointments.inPerson, 11, 'scheduled', 'in_person');
    await book(appointments.completed, 12, 'completed');
    await book(appointments.checkedIn, 13, 'checked_in');
    await book(appointments.foreign, 8, 'confirmed', 'video', organizationB);
    await q(
      `INSERT INTO encounters (organization_id,branch_id,patient_id,doctor_id,appointment_id,encounter_type,started_at)
       VALUES ($1,$2,$3,$4,$5,'video','2031-06-01T09:01Z')`,
      [organizationA, branchA, patientA, doctorA, appointments.live],
    );
    await q(
      `INSERT INTO invitations (organization_id,email,role,branch_id,token_hash,invited_by,expires_at)
       VALUES ($1,'r4-migration-doctor@example.test','doctor',$2,decode(repeat('bb',32),'hex'),$3,now()+interval '1 day')`,
      [organizationA, branchA, staff],
    );
  }, 180_000);

  afterAll(async () => {
    try {
      await db?.stop();
    } finally {
      await Promise.all([baseline?.dispose(), m4?.dispose()]);
    }
  });

  it('backfills only active video visits, adds no extra triggers or worker grants, enforces append-only chat, and down restores the 0010 catalog', async () => {
    const url = db.connectionString('clinic_migrator');
    const before = await catalog();
    await runMigrations(url, 'up', m4.directory);

    const sessions = async () =>
      (
        await db.adminPool.query<{
          appointment_id: string;
          status: string;
          started_at: Date | null;
          opens_at: Date;
          closes_at: Date;
          provider_room_name: string;
        }>(
          'SELECT appointment_id, status, started_at, opens_at, closes_at, provider_room_name FROM video_sessions ORDER BY appointment_id',
        )
      ).rows;
    const backfilled = await sessions();
    expect(backfilled.map(({ appointment_id, status }) => [appointment_id, status])).toEqual([
      [appointments.scheduled, 'scheduled'],
      [appointments.live, 'live'],
      [appointments.checkedIn, 'scheduled'],
      [appointments.foreign, 'scheduled'],
    ]);
    expect(backfilled[1].started_at).toEqual(new Date('2031-06-01T09:01Z'));
    expect(backfilled[0]).toMatchObject({
      opens_at: new Date('2031-06-01T07:50Z'),
      closes_at: new Date('2031-06-01T09:00Z'),
    });
    for (const { provider_room_name: name } of backfilled) {
      expect(name).toMatch(/^[0-9a-f]{32}$/);
      for (const value of [...Object.values(appointments), patientA, patientB, organizationA])
        expect(name).not.toContain(value.replaceAll('-', '').slice(-12));
    }

    const after = await catalog();
    const triggers = after.triggers.filter(({ rel }) => tables.includes(rel));
    expect(triggers.map(({ rel }) => rel)).toEqual(['video_sessions']);
    const policies = after.policies.filter(({ tablename }) => tables.includes(tablename));
    expect(
      policies.map(({ tablename, policyname, cmd }) => `${tablename}:${policyname}:${cmd}`),
    ).toEqual([
      'consultation_messages:tenant_isolation:ALL',
      'patient_accounts:own_patient_accounts:SELECT',
      'patient_accounts:tenant_isolation:ALL',
      'video_sessions:tenant_isolation:ALL',
    ]);
    const grants = after.grants.filter(({ table_name }) => tables.includes(table_name));
    expect(grants.filter(({ grantee }) => grantee === 'clinic_worker')).toEqual([]);
    expect(
      grants
        .filter(
          ({ grantee, table_name }) =>
            grantee === 'clinic_app' && table_name === 'consultation_messages',
        )
        .map(({ privilege_type }) => privilege_type),
    ).toEqual(['INSERT', 'SELECT']);
    expect(
      after.tables
        .filter(({ relname }) => tables.includes(relname))
        .every(({ relrowsecurity, relforcerowsecurity }) => relrowsecurity && relforcerowsecurity),
    ).toBe(true);
    const fks = after.constraints.filter(
      ({ rel, def }) => tables.includes(rel) && def.startsWith('FOREIGN KEY'),
    );
    expect(fks.map(({ def }) => def).sort()).toEqual(
      [
        'FOREIGN KEY (ended_by) REFERENCES users(id)',
        'FOREIGN KEY (organization_id, appointment_id) REFERENCES appointments(organization_id, id)',
        'FOREIGN KEY (organization_id, patient_id) REFERENCES patients(organization_id, id)',
        'FOREIGN KEY (organization_id, video_session_id) REFERENCES video_sessions(organization_id, id)',
        'FOREIGN KEY (sender_user_id) REFERENCES users(id)',
        'FOREIGN KEY (user_id) REFERENCES users(id)',
      ].sort(),
    );

    const app = await db.appPool.connect();
    const worker = await db.workerPool.connect();
    try {
      await app.query('BEGIN');
      await app.query("SELECT set_config('app.current_org_id',$1,true)", [organizationA]);
      const [{ id: sessionA }] = (
        await app.query('SELECT id FROM video_sessions WHERE appointment_id = $1', [
          appointments.scheduled,
        ])
      ).rows;
      expect((await app.query('SELECT appointment_id FROM video_sessions')).rows).toHaveLength(3);
      await app.query('SAVEPOINT s');
      await expect(
        app.query(
          `INSERT INTO video_sessions (organization_id,appointment_id,provider_room_name,opens_at,closes_at)
           VALUES ($1,$2,'r4foreign',now(),now()+interval '1 hour')`,
          [organizationB, appointments.foreign],
        ),
      ).rejects.toMatchObject({ code: '42501' });
      await app.query('ROLLBACK TO SAVEPOINT s');
      const [{ id: message }] = (
        await app.query(
          "INSERT INTO consultation_messages (organization_id,video_session_id,sender_user_id,body) VALUES ($1,$2,$3,'r4 chat') RETURNING id",
          [organizationA, sessionA, staff],
        )
      ).rows;
      for (const statement of [
        "UPDATE consultation_messages SET body = 'edited' WHERE id = $1",
        'DELETE FROM consultation_messages WHERE id = $1',
      ]) {
        await app.query('SAVEPOINT s');
        await expect(app.query(statement, [message])).rejects.toMatchObject({ code: '42501' });
        await app.query('ROLLBACK TO SAVEPOINT s');
      }
      await app.query('SAVEPOINT s');
      await expect(app.query('TRUNCATE consultation_messages')).rejects.toMatchObject({
        code: '42501',
      });
      await app.query('ROLLBACK TO SAVEPOINT s');
      for (const body of ['', 'x'.repeat(2001)]) {
        await app.query('SAVEPOINT s');
        await expect(
          app.query(
            'INSERT INTO consultation_messages (organization_id,video_session_id,sender_user_id,body) VALUES ($1,$2,$3,$4)',
            [organizationA, sessionA, staff, body],
          ),
        ).rejects.toMatchObject({ code: '23514' });
        await app.query('ROLLBACK TO SAVEPOINT s');
      }
      await app.query(
        'INSERT INTO patient_accounts (organization_id,patient_id,user_id) VALUES ($1,$2,$3)',
        [organizationA, patientA, portalUser],
      );
      await app.query('SAVEPOINT s');
      await expect(
        app.query(
          'INSERT INTO patient_accounts (organization_id,patient_id,user_id) VALUES ($1,$2,$3)',
          [organizationA, patientA, staff],
        ),
      ).rejects.toMatchObject({ code: '23505' });
      await app.query('ROLLBACK TO SAVEPOINT s');
      await app.query('COMMIT');

      await app.query('BEGIN');
      await app.query("SELECT set_config('app.current_user_id',$1,true)", [staff]);
      expect((await app.query('SELECT * FROM patient_accounts')).rows).toEqual([]);
      await app.query("SELECT set_config('app.current_user_id',$1,true)", [portalUser]);
      expect((await app.query('SELECT patient_id FROM patient_accounts')).rows).toEqual([
        { patient_id: patientA },
      ]);
      expect((await app.query('SELECT id FROM video_sessions')).rows).toEqual([]);
      await app.query('SAVEPOINT s');
      await expect(
        app.query("UPDATE patient_accounts SET relationship = 'self' RETURNING patient_id"),
      ).resolves.toMatchObject({ rowCount: 0 });
      await app.query('ROLLBACK TO SAVEPOINT s');
      await app.query('ROLLBACK');

      for (const table of tables) {
        await expect(worker.query(`SELECT 1 FROM ${table} LIMIT 1`)).rejects.toMatchObject({
          code: '42501',
        });
      }
    } finally {
      await app.query('ROLLBACK').catch(() => undefined);
      app.release();
      worker.release();
    }

    await db.adminPool.query(
      `INSERT INTO invitations (organization_id,email,role,patient_id,token_hash,invited_by,expires_at)
       VALUES ($1,'r4-migration-portal@example.test','patient',$2,decode(repeat('cc',32),'hex'),$3,now()+interval '1 day')`,
      [organizationA, patientA, staff],
    );
    await runMigrations(url, 'down', m4.directory);
    expect(await catalog()).toEqual(before);
    expect((await db.adminPool.query('SELECT role FROM invitations ORDER BY role')).rows).toEqual([
      { role: 'doctor' },
    ]);

    await runMigrations(url, 'up', m4.directory);
    const reapplied = await sessions();
    expect(reapplied.map(({ appointment_id, status }) => [appointment_id, status])).toEqual(
      backfilled.map(({ appointment_id, status }) => [appointment_id, status]),
    );
    expect(await catalog()).toEqual(after);
  });
});

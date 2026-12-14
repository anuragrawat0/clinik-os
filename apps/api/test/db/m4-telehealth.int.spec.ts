import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/core/db/migrate';
import {
  createM3bMigrationFixture,
  createM4MigrationFixture,
  createM4ProvisioningMigrationFixture,
  organizationA,
  organizationB,
  startDatabaseHarness,
  type DatabaseHarness,
} from './harness';

let db: DatabaseHarness;
let baseline: Awaited<ReturnType<typeof createM3bMigrationFixture>>;
let m4: Awaited<ReturnType<typeof createM4MigrationFixture>>;
const branch = '20000000-0000-0000-0000-000000000001';
const doctor = '20000000-0000-0000-0000-000000000002';
const staff = '20000000-0000-0000-0000-000000000003';
const patient = '20000000-0000-0000-0000-000000000004';
const appointment = '20000000-0000-0000-0000-000000000005';
const portalUser = '20000000-0000-0000-0000-000000000006';

describe('0011 migration', () => {
  beforeAll(async () => {
    baseline = await createM3bMigrationFixture();
    m4 = await createM4MigrationFixture();
    db = await startDatabaseHarness(baseline.directory);
    await db.adminPool.query(
      `INSERT INTO organizations (id, name, slug)
      VALUES ($1,'M4 fixture','m4-fixture'), ($2,'M4 other','m4-other')`,
      [organizationA, organizationB],
    );
    await db.adminPool.query(
      `INSERT INTO users (id,email,full_name,password_hash,status)
      VALUES ($1,'m4-migration-staff@example.test','Synthetic Staff','test','active'),
             ($2,'m4-migration-patient@example.test','Synthetic Patient','test','active')`,
      [staff, portalUser],
    );
    await db.adminPool.query(
      "INSERT INTO branches (id,organization_id,name,code,timezone) VALUES ($1,$2,'M4 Branch','M4','UTC')",
      [branch, organizationA],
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
      "INSERT INTO patients (id,organization_id,mrn,first_name,last_name,date_of_birth) VALUES ($1,$2,'M4-fixture','Synthetic','Patient','2000-01-01')",
      [patient, organizationA],
    );
    await db.adminPool.query(
      `INSERT INTO appointments (id,organization_id,doctor_id,patient_id,branch_id,booked_by,booking_channel,visit_mode,starts_at,ends_at)
      VALUES ($1,$2,$3,$4,$5,$6,'staff','video','2031-06-01T08:00Z','2031-06-01T08:30Z')`,
      [appointment, organizationA, doctor, patient, branch, staff],
    );
  }, 180_000);

  afterAll(async () => {
    try {
      await db?.stop();
    } finally {
      await Promise.all([baseline?.dispose(), m4?.dispose()]);
    }
  });

  it('rolls up/down/up on populated 0010 and retains RLS, composite FKs and append-only chat grants', async () => {
    const url = db.connectionString('clinic_migrator');
    const catalog = async () =>
      (
        await db.adminPool.query(`SELECT relname, relrowsecurity, relforcerowsecurity,
      has_table_privilege('clinic_worker',oid,'SELECT,INSERT,UPDATE,DELETE') AS worker,
      has_table_privilege('clinic_app',oid,'UPDATE,DELETE') AS mutates
      FROM pg_class WHERE relname IN ('video_sessions','consultation_messages','patient_accounts') ORDER BY relname`)
      ).rows;
    await runMigrations(url, 'up', m4.directory);
    const applied = await catalog();
    expect(applied).toEqual(
      ['consultation_messages', 'patient_accounts', 'video_sessions'].map((relname) => ({
        relname,
        relrowsecurity: true,
        relforcerowsecurity: true,
        worker: false,
        mutates: relname !== 'consultation_messages',
      })),
    );
    const session = async () =>
      (
        await db.adminPool.query(
          'SELECT id, opens_at, closes_at FROM video_sessions WHERE appointment_id = $1',
          [appointment],
        )
      ).rows[0];
    const first = await session();
    expect(first).toMatchObject({
      opens_at: new Date('2031-06-01T07:50Z'),
      closes_at: new Date('2031-06-01T09:00Z'),
    });
    await db.adminPool.query(
      'INSERT INTO patient_accounts (organization_id,patient_id,user_id) VALUES ($1,$2,$3)',
      [organizationA, patient, portalUser],
    );
    await db.adminPool.query(
      `INSERT INTO invitations (organization_id,email,role,patient_id,token_hash,invited_by,expires_at)
      VALUES ($1,'m4-migration-patient@example.test','patient',$2,decode(repeat('aa',32),'hex'),$3,now()+interval '1 day')`,
      [organizationA, patient, staff],
    );
    const runtime = await db.appPool.connect();
    try {
      await runtime.query('BEGIN');
      expect((await runtime.query('SELECT id FROM video_sessions')).rows).toEqual([]);
      await runtime.query("SELECT set_config('app.current_user_id',$1,true)", [portalUser]);
      expect((await runtime.query('SELECT patient_id FROM patient_accounts')).rows).toEqual([
        { patient_id: patient },
      ]);
      await runtime.query("SELECT set_config('app.current_org_id',$1,true)", [organizationB]);
      expect((await runtime.query('SELECT patient_id FROM patient_accounts')).rows).toEqual([]);
      await expect(
        runtime.query(
          'INSERT INTO consultation_messages (organization_id,video_session_id,sender_user_id,body) VALUES ($1,$2,$3,$4)',
          [organizationB, first.id, portalUser, 'Synthetic fixture'],
        ),
      ).rejects.toMatchObject({ code: '23503' });
    } finally {
      await runtime.query('ROLLBACK');
      runtime.release();
    }
    await runMigrations(url, 'down', m4.directory);
    expect(await catalog()).toEqual([]);
    expect(
      (await db.adminPool.query('SELECT id FROM appointments WHERE id = $1', [appointment])).rows,
    ).toEqual([{ id: appointment }]);
    await runMigrations(url, 'up', m4.directory);
    expect(await catalog()).toEqual(applied);
    expect(await session()).toMatchObject({ opens_at: first.opens_at, closes_at: first.closes_at });
  });

  it('rolls 0012 up/down/up from populated 0011 and retains the existing room name', async () => {
    const provision = await createM4ProvisioningMigrationFixture();
    const url = db.connectionString('clinic_migrator');
    try {
      await runMigrations(url, 'up', m4.directory);
      const select = async (columns: string) =>
        (
          await db.adminPool.query(
            `SELECT ${columns} FROM video_sessions WHERE appointment_id = $1`,
            [appointment],
          )
        ).rows[0];
      const existing = await select('id, provider_room_name');
      await db.adminPool.query(
        `INSERT INTO audit_logs (organization_id,actor_type,action,resource_type,resource_id,outcome)
         VALUES ($1,'user','video.join','video_session',$2,'success')`,
        [organizationA, existing.id],
      );
      const fields = 'id, provider_room_name, room_creation_claimed, pending_room_deletions';
      for (const phase of ['up', 'down', 'up'] as const) {
        await runMigrations(url, phase, provision.directory);
        if (phase === 'up')
          expect(await select(fields)).toEqual({
            ...existing,
            room_creation_claimed: true,
            pending_room_deletions: [],
          });
        else {
          await expect(select(fields)).rejects.toMatchObject({ code: '42703' });
          expect(await select('id, provider_room_name')).toEqual(existing);
        }
      }
    } finally {
      await provision.dispose();
    }
  });
});

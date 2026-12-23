import { createHash, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { DateTime } from 'luxon';
import type { DatabaseConnection } from '../core/db/database.module';
import type { TenantTransaction } from '../core/db/transaction-context';
import { runInTenant } from '../core/jobs/run-in-tenant';
import { PasswordService } from '../modules/identity/core';
import { importBundleInTenant } from '../modules/fhir-import/seed';
import { mapBundle } from '../modules/fhir-import/synthea';
import { videoWindow } from '../modules/telehealth/video-window';

export class DemoInputError extends Error {}
export const demoUsers = [
  ['demo-platform', 'platform_admin'],
  ['demo-owner', 'org_owner'],
  ['demo-admin', 'org_admin'],
  ['demo-manager', 'branch_manager'],
  ['demo-doctor', 'doctor'],
  ['demo-doctor2', 'doctor'],
  ['demo-desk', 'receptionist'],
  ['demo-patient', 'patient'],
] as const;
const clinics = ['demo-lotus', 'demo-cedar'];
const zone = 'Asia/Kolkata';
const email = (login: string) => login + '@example.test';
// Stable fixture keys also identify rescheduled and cancelled occurrences on a later run.
function id(key: string) {
  const hex = createHash('sha256')
    .update('clinik-demo-v1/' + key)
    .digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '4' + hex.slice(13, 16),
    '8' + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-');
}
function requireDemo(slug: string) {
  if (!slug.startsWith('demo-')) throw new DemoInputError('Refusing a non-demo clinic.');
}

export async function demoSetup(
  connection: DatabaseConnection,
  directory: string,
  password: string,
  now: Date,
  slugs: readonly string[] = clinics,
) {
  if (process.env.NODE_ENV === 'production')
    throw new DemoInputError('Demo setup refuses production.');
  for (const slug of slugs) requireDemo(slug);
  const passwords = new PasswordService();
  for (const [login] of demoUsers) {
    const result = passwords.checkPolicy(password, { email: email(login), fullName: login });
    if (result !== 'ok')
      throw new DemoInputError(
        'DEMO_PASSWORD must pass the normal password policy (12–128 characters). ' + result,
      );
  }
  const files = (await readdir(directory)).filter((name) => name.endsWith('.json')).sort();
  if (!files.length) throw new DemoInputError('No Synthea bundles found.');
  return connection.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7140069)`);
    const existing = await tx.execute(
      sql`select id,slug,default_timezone as zone from organizations where id in (${sql.join(
        slugs.map((slug) => sql`${id(slug)}::uuid`),
        sql`,`,
      )}) for update`,
    );
    for (const row of existing.rows) {
      requireDemo(String(row.slug));
      if (id(String(row.slug)) !== row.id)
        throw new DemoInputError('Refusing a renamed demo clinic.');
    }
    const initial = existing.rows.length === 0;
    if (!initial && existing.rows.length !== slugs.length)
      throw new DemoInputError('Incomplete demo clinics. Existing accounts were left unchanged.');
    if (initial) {
      for (const [login, role] of demoUsers) {
        const hash = await passwords.hash(password);
        const user =
          await tx.execute(sql`insert into users(id,email,password_hash,full_name,status,email_verified_at,is_platform_admin)
          values(${id(login)},${email(login)},${hash},${login.replace('-', ' ')},'active',now(),${role === 'platform_admin'})
          on conflict do nothing returning id`);
        if (!user.rowCount)
          throw new DemoInputError('A demo login already exists. No account or role was changed.');
      }
    }
    let added = 0;
    for (const slug of slugs) {
      const org = id(slug);
      const timezone = String(existing.rows.find((row) => row.id === org)?.zone ?? zone);
      const day = DateTime.fromJSDate(now, { zone: timezone }).startOf('day');
      if (initial)
        await tx.execute(
          sql`insert into organizations(id,slug,name,default_timezone) values(${org},${slug},${slug === 'demo-lotus' ? 'Lotus Demo Clinic' : 'Cedar Demo Clinic'},${zone})`,
        );
      await runInTenant(tx, org, async (tenant) => {
        if (initial) {
          await provision(tenant, slug);
          for (const file of files) {
            const bundle = mapBundle(JSON.parse(await readFile(join(directory, file), 'utf8')));
            await importBundleInTenant(connection, tenant, org, bundle);
          }
          await history(tenant, slug, day.minus({ days: 1 }).set({ hour: 10 }));
          await billing(tenant, slug);
          added++;
          added += await visits(tenant, slug, day.plus({ days: 3 }));
        }
        added += await visits(tenant, slug, day);
      });
    }
    return added;
  });
}

async function provision(tx: TenantTransaction, slug: string) {
  const org = id(slug),
    patient = id(slug + '/patient');
  for (const code of ['MAIN', 'WEST']) {
    await tx.execute(
      sql`insert into branches(id,organization_id,name,code,timezone) values(${id(slug + code)},${org},${code === 'MAIN' ? 'Main' : 'West'},${code},${zone})`,
    );
  }
  for (const [login, role] of demoUsers) {
    if (role === 'platform_admin' || role === 'patient') continue;
    const user = id(login),
      branch = id(slug + (login === 'demo-doctor2' ? 'WEST' : 'MAIN'));
    await tx.execute(
      sql`insert into organization_members(organization_id,user_id) values(${org},${user})`,
    );
    await tx.execute(
      sql`insert into staff_role_assignments(organization_id,user_id,role,branch_id) values(${org},${user},${role},${role.startsWith('org_') ? null : branch})`,
    );
    if (role !== 'doctor') continue;
    const doctor = id(slug + login);
    await tx.execute(
      sql`insert into doctors(id,organization_id,user_id,display_name) values(${doctor},${org},${user},${login === 'demo-doctor' ? 'Dr Demo Main' : 'Dr Demo West'})`,
    );
    await tx.execute(sql`insert into availability_rules(organization_id,doctor_id,branch_id,iso_weekday,start_minute,end_minute,slot_minutes,visit_mode,effective_from)
      select ${org},${doctor},${branch},n,540,1080,15,'both','2020-01-01' from generate_series(1,7)n`);
  }
  await tx.execute(sql`insert into patients(id,organization_id,mrn,first_name,last_name,date_of_birth,email,verification_status,verified_at,verified_by)
    values(${patient},${org},'MRN-'||lpad(nextval('mrn_seq')::text,6,'0'),'Demo','Orchid','1992-02-14',${email('demo-patient')},'verified',now(),${id('demo-desk')})`);
  await tx.execute(
    sql`insert into patient_accounts(organization_id,user_id,patient_id) values(${org},${id('demo-patient')},${patient})`,
  );
  await tx.execute(sql`insert into service_codes(id,organization_id,code,name,category,unit_price_minor) values
    (${id(slug + 'consult')},${org},'CONSULT','Consultation','consultation',50000),
    (${id(slug + 'lab')},${org},'LAB','Lab panel','lab',30000)`);
}

// D69: fixed historical fixtures, never a switch on the public booking path.
async function appointment(
  tx: TenantTransaction,
  slug: string,
  at: DateTime,
  mode: 'video' | 'in_person',
  completed = false,
) {
  const org = id(slug),
    key = id(slug + at.toISODate() + mode + (completed ? '/history' : '')),
    startsAt = at.toJSDate(),
    endsAt = at.plus({ minutes: 15 }).toJSDate();
  const row =
    await tx.execute(sql`insert into appointments(id,organization_id,branch_id,doctor_id,patient_id,service_code_id,visit_mode,status,starts_at,ends_at,booking_channel,booked_by)
    values(${key},${org},${id(slug + 'MAIN')},${id(slug + 'demo-doctor')},${id(slug + '/patient')},${id(slug + 'consult')},${mode},${completed ? 'completed' : 'scheduled'},${startsAt},${endsAt},'staff',${id('demo-desk')})
    on conflict(id) do nothing returning id`);
  if (!row.rowCount) return;
  if (mode === 'video') {
    const window = videoWindow({ startsAt, endsAt });
    await tx.execute(sql`insert into video_sessions(organization_id,appointment_id,provider_room_name,opens_at,closes_at)
      values(${org},${key},${randomUUID().replaceAll('-', '')},${window.opensAt},${window.closesAt})`);
  }
  return key;
}
async function visits(tx: TenantTransaction, slug: string, day: DateTime) {
  const desk = await appointment(tx, slug, day.set({ hour: 10 }), 'in_person');
  const video = await appointment(tx, slug, day.set({ hour: 15 }), 'video');
  return Number(!!desk) + Number(!!video);
}

async function history(tx: TenantTransaction, slug: string, at: DateTime) {
  const org = id(slug),
    doctor = id(slug + 'demo-doctor'),
    patient = id(slug + '/patient'),
    visit = id(slug + 'encounter');
  const past = await appointment(tx, slug, at, 'in_person', true);
  const end = at.plus({ minutes: 15 }).toJSDate();
  await tx.execute(sql`insert into encounters(id,organization_id,branch_id,doctor_id,patient_id,appointment_id,encounter_type,status,started_at,ended_at,closed_at,patient_summary,patient_summary_released_at)
    values(${visit},${org},${id(slug + 'MAIN')},${doctor},${patient},${past},'in_person','closed',${at.toJSDate()},${end},${end},'Synthetic follow-up summary',${end})`);
  await tx.execute(sql`insert into soap_notes(organization_id,encounter_id,author_doctor_id,version,status,subjective,signed_at)
    values(${org},${visit},${doctor},1,'signed','Demo private note',${end})`);
  await tx.execute(sql`insert into observations(organization_id,patient_id,encounter_id,category,code,display,value_text,effective_at,released_to_patient_at)
    values(${org},${patient},${visit},'laboratory','DEMO','Synthetic panel','Synthetic result',${end},${end})`);
}

async function billing(tx: TenantTransaction, slug: string) {
  const org = id(slug),
    patient = id(slug + '/patient'),
    staff = id('demo-desk'),
    policy = id(slug + 'policy');
  await tx.execute(
    sql`insert into insurance_policies(id,organization_id,patient_id,payer_name,member_id) values(${policy},${org},${patient},'Demo Cover','DEMO-1')`,
  );
  for (const status of ['draft', 'issued', 'partially_paid', 'paid']) {
    const invoice = id(slug + status);
    await tx.execute(sql`insert into invoices(id,organization_id,branch_id,patient_id,subtotal_minor,total_minor,created_by)
      values(${invoice},${org},${id(slug + 'MAIN')},${patient},50000,50000,${staff})`);
    await tx.execute(sql`insert into invoice_items(organization_id,invoice_id,service_code_id,description,quantity,unit_price_minor,line_subtotal_minor)
      values(${org},${invoice},${id(slug + 'consult')},'Consultation',1,50000,50000)`);
    if (status === 'draft') continue;
    const paid = status === 'paid' ? 50000 : status === 'partially_paid' ? 10000 : 0;
    await tx.execute(
      sql`update invoices set status=${status},amount_paid_minor=${paid},issued_at=now(),invoice_number='INV-'||lpad(nextval('invoice_number_seq')::text,6,'0') where organization_id=${org} and id=${invoice}`,
    );
    if (paid)
      await tx.execute(sql`insert into payments(organization_id,invoice_id,method,status,recorded_by,amount_minor,received_at)
      values(${org},${invoice},'cash','succeeded',${staff},${paid},now())`);
    if (status === 'partially_paid')
      await tx.execute(sql`insert into insurance_claims(organization_id,patient_id,invoice_id,insurance_policy_id,claim_number,amount_claimed_minor,created_by)
      values(${org},${patient},${invoice},${policy},'CLM-'||lpad(nextval('claim_number_seq')::text,6,'0'),40000,${staff})`);
  }
}

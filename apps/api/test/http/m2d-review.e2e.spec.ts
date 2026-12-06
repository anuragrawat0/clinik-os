import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { SendMailOptions } from 'nodemailer';
import { Pool } from 'pg';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runInTenant } from '../../src/core/jobs/run-in-tenant';
import { NotificationDelivery } from '../../src/modules/notifications/notification-delivery';
import {
  notificationQueue,
  NotificationWorker,
} from '../../src/modules/notifications/notification-worker';
import { organizationA } from '../db/harness';
import { FakeClock } from '../helpers/fake-clock';
import {
  type M2aHttp,
  orgPath,
  pendingPatient,
  primaryBranch,
  startM2aHttp,
} from '../helpers/m2a-http';

// Opus review probes for M2d (reminder worker). Synthetic data only.
const clock = new FakeClock();
const recipient = 'review-orchid@example.test';
const reason = 'Synthetic-review-reason-m2d';
const futureStart = '2026-03-30T09:00:00.000Z';
const sendMail = vi.fn<(message: SendMailOptions) => Promise<unknown>>();
let http: M2aHttp;
const bosses: PgBoss[] = [];
const pools: Pool[] = [];
const workers: NotificationWorker[] = [];
const activeDuringSend: number[] = [];

async function fixture() {
  const doctor = await http.member([{ role: 'doctor', branchId: primaryBranch }]);
  const owner = await http.member([{ role: 'org_owner', branchId: null }]);
  const doctorId = randomUUID();
  const patientId = await pendingPatient(http.harness, organizationA);
  const { adminPool } = http.harness;
  await adminPool.query('UPDATE patients SET email = $1 WHERE id = $2', [recipient, patientId]);
  await adminPool.query(
    'INSERT INTO doctors (id, organization_id, user_id, display_name) VALUES ($1, $2, $3, $4)',
    [doctorId, organizationA, doctor.id, 'Fixture Doctor'],
  );
  await adminPool.query(
    `INSERT INTO availability_rules
      (organization_id, doctor_id, branch_id, iso_weekday, start_minute, end_minute, slot_minutes, effective_from)
     VALUES ($1, $2, $3, 1, 540, 660, 30, '2026-03-23')`,
    [organizationA, doctorId, primaryBranch],
  );
  return { owner, doctorId, patientId };
}

async function bookWithDueReminder() {
  const { owner, doctorId, patientId } = await fixture();
  const { body } = await http
    .call('post', `${orgPath()}/appointments`, owner.cookie)
    .set('Idempotency-Key', randomUUID())
    .send({
      doctorId,
      patientId,
      branchId: primaryBranch,
      startsAt: futureStart,
      visitMode: 'in_person',
      reason,
    })
    .expect(201);
  const id = body.id as string;
  await http.harness.adminPool.query(
    `UPDATE notifications SET scheduled_for = now()
     WHERE organization_id = $1 AND related_type = 'appointment' AND related_id = $2
       AND template = 'appointment.reminder_24h'`,
    [organizationA, id],
  );
  return { owner, id };
}

async function seedRaw(template = 'appointment.confirmation', relatedId: string = randomUUID()) {
  const { rows } = await http.harness.adminPool.query<{ id: string }>(
    `INSERT INTO notifications (organization_id, recipient_email, template, related_type, related_id, dedupe_key, scheduled_for)
     VALUES ($1, $2, $3, 'appointment', $4, $5, now() - interval '1 second') RETURNING id`,
    [organizationA, recipient, template, relatedId, `review-${randomUUID()}`],
  );
  return rows[0].id;
}

async function drain(index = 0) {
  const jobs = await bosses[index].fetch<unknown>(notificationQueue, {
    includeMetadata: true,
    batchSize: 20,
  });
  for (const job of jobs) {
    try {
      await workers[index].process(job.data, job.createdOn);
    } finally {
      await bosses[index].complete(notificationQueue, job.id);
    }
  }
  return jobs.length;
}

async function rows() {
  const { rows: result } = await http.harness.adminPool.query<{
    template: string;
    status: string;
    attempts: number;
    last_error: string | null;
    has_sent_at: boolean;
  }>(
    `SELECT template, status, attempts, last_error, sent_at IS NOT NULL AS has_sent_at
     FROM notifications ORDER BY template`,
  );
  return result;
}

describe('M2d review probes', () => {
  beforeAll(async () => {
    http = await startM2aHttp(clock);
    const connectionString = http.harness.connectionString('clinic_worker');
    for (let index = 0; index < 2; index++) {
      const pool = new Pool({ connectionString, statement_timeout: 2_000 });
      const boss = new PgBoss({
        connectionString,
        schema: 'pgboss',
        createSchema: false,
        schedule: false,
        supervise: false,
      });
      pools.push(pool);
      bosses.push(boss);
      boss.on('error', () => undefined);
      await boss.start();
      await boss.createQueue(notificationQueue, { retryLimit: 0 });
      const db = drizzle(pool);
      const delivery = new NotificationDelivery(
        (orgId, work) => runInTenant(db, orgId, work),
        {
          sendMail: (message) => {
            activeDuringSend.push(pool.totalCount - pool.idleCount);
            return sendMail(message);
          },
        },
        'mail@example.test',
      );
      workers.push(new NotificationWorker(pool, boss, delivery));
    }
  }, 180_000);

  afterAll(async () => {
    await Promise.all(bosses.map((boss) => boss.stop()));
    await Promise.all(pools.map((pool) => pool.end()));
    await http?.close();
  });

  beforeEach(async () => {
    sendMail.mockReset().mockResolvedValue(undefined);
    activeDuringSend.length = 0;
    clock.set(new Date('2026-03-23T07:00:00Z'));
    await http.seed();
    await bosses[0].deleteAllJobs(notificationQueue);
  });

  it('R1 a stale sending row is reclaimed by exactly one of two concurrent workers', async () => {
    await bookWithDueReminder();
    const { adminPool } = http.harness;
    await adminPool.query(
      `UPDATE notifications SET status = 'sending', sent_at = now() - interval '6 minutes'`,
    );
    const claimed = await Promise.all(workers.map((worker) => worker.discover()));
    expect(claimed[0] + claimed[1]).toBe(2);
    const processed = await Promise.all([drain(0), drain(1)]);
    expect(processed[0] + processed[1]).toBe(2);
    expect(sendMail.mock.calls.map(([m]) => m.subject).sort()).toEqual([
      'Appointment booked',
      'Appointment reminder',
    ]);
    expect(await workers[1].discover()).toBe(0);
    expect(await rows()).toMatchObject([
      { status: 'sent', attempts: 1 },
      { status: 'sent', attempts: 1 },
    ]);
  });

  it('R2 an SMTP error naming the recipient stores a code only and leaks nothing to jobs or audit', async () => {
    const { id } = await bookWithDueReminder();
    sendMail.mockRejectedValue(new Error(`550 <${recipient}> rejected: ${reason}`));
    expect(await workers[0].discover()).toBe(2);
    await drain();
    const after = await rows();
    expect(after.map(({ last_error }) => last_error)).toEqual([
      'SMTP_DELIVERY_FAILED',
      'SMTP_DELIVERY_FAILED',
    ]);
    // A failed, retrying row has sent_at set but is never "sent".
    expect(after.every(({ status, has_sent_at }) => status === 'pending' && has_sent_at)).toBe(
      true,
    );
    const { adminPool } = http.harness;
    const jobs = await adminPool.query(
      `SELECT data::text || coalesce(output::text, '') AS blob FROM pgboss.job WHERE name = $1`,
      [notificationQueue],
    );
    const audit = await adminPool.query(
      `SELECT coalesce(metadata::text, '') AS blob FROM audit_logs WHERE resource_type = 'notification'`,
    );
    for (const { blob } of [...jobs.rows, ...audit.rows] as { blob: string }[]) {
      expect(blob).not.toContain(recipient);
      expect(blob).not.toContain(reason);
      expect(blob).not.toContain('Synthetic');
    }
    expect(jobs.rows.length).toBeGreaterThan(0);
    expect(id).toBeTruthy();
  });

  it('R3 SMTP runs with no worker DB client checked out', async () => {
    await bookWithDueReminder();
    expect(await workers[0].discover()).toBe(2);
    await drain();
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(activeDuringSend).toEqual([0, 0]);
  });

  it('R4 a cancelled reminder that is already due is never sent', async () => {
    const { owner, id } = await bookWithDueReminder();
    await http
      .call('post', `${orgPath()}/appointments/${id}/cancel`, owner.cookie)
      .send({ reasonCode: 'other' })
      .expect(200);
    await workers[0].discover();
    await drain();
    expect(sendMail.mock.calls.map(([m]) => m.subject).sort()).toEqual([
      'Appointment booked',
      'Appointment cancelled',
    ]);
    expect((await rows()).find(({ template }) => template === 'appointment.reminder_24h')).toEqual(
      expect.objectContaining({ status: 'cancelled', has_sent_at: false }),
    );
  });

  it('R5 cancelling while the reminder is claimed (sending) still suppresses the send', async () => {
    const { owner, id } = await bookWithDueReminder();
    expect(await workers[0].discover()).toBe(2);
    await http
      .call('post', `${orgPath()}/appointments/${id}/cancel`, owner.cookie)
      .send({ reasonCode: 'other' })
      .expect(200);
    await drain();
    expect(sendMail.mock.calls.map(([m]) => m.subject)).toEqual(['Appointment booked']);
    const reminder = (await rows()).find(({ template }) => template === 'appointment.reminder_24h');
    expect(reminder).toEqual(expect.objectContaining({ status: 'cancelled' }));
  });

  it('R7 an obsolete-lease job running concurrently with the reclaimed job does not double-send', async () => {
    await bookWithDueReminder();
    const { adminPool } = http.harness;
    await adminPool.query(
      `UPDATE notifications SET scheduled_for = now() + interval '1 day'
       WHERE template = 'appointment.confirmation'`,
    );
    expect(await workers[0].discover()).toBe(1);
    await adminPool.query(`UPDATE notifications SET sent_at = now() - interval '6 minutes'`);
    expect(await workers[1].discover()).toBe(1);
    const jobs = await bosses[0].fetch<unknown>(notificationQueue, {
      includeMetadata: true,
      batchSize: 20,
    });
    expect(jobs).toHaveLength(2);
    await Promise.all(jobs.map((job) => workers[0].process(job.data, job.createdOn)));
    expect(sendMail).toHaveBeenCalledOnce();
  });

  it('R6 an unrenderable row fails after three attempts and exhausted rows stay out of discovery', async () => {
    const id = await seedRaw('appointment.unknown_template');
    const { adminPool } = http.harness;
    expect(await workers[0].discover()).toBe(1);
    for (let cycle = 1; cycle <= 3; cycle++) {
      expect(await drain()).toBe(1);
      await adminPool.query(
        `UPDATE notifications SET sent_at = now() - interval '6 minutes' WHERE id = $1`,
        [id],
      );
      expect(await workers[0].discover()).toBe(cycle < 3 ? 1 : 0);
    }
    expect(await rows()).toMatchObject([
      { status: 'failed', attempts: 3, last_error: 'NOTIFICATION_LEASE_EXPIRED' },
    ]);

    // An exhausted row in a discoverable status must also be excluded by the attempt cap.
    const exhaustedPending = await seedRaw('appointment.unknown_template');
    await adminPool.query('UPDATE notifications SET attempts = 3 WHERE id = $1', [
      exhaustedPending,
    ]);
    for (let cycle = 0; cycle < 2; cycle++) {
      expect(await workers[1].discover()).toBe(0);
      expect(await drain(1)).toBe(0);
    }
    const audits = await adminPool.query(
      `SELECT count(*)::int AS n FROM audit_logs WHERE action = 'job.tenant_mismatch' AND resource_id = $1`,
      [id],
    );
    expect(audits.rows[0].n).toBe(3);
    expect(sendMail).not.toHaveBeenCalled();
  });
});

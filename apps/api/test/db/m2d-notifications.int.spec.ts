import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { SendMailOptions } from 'nodemailer';
import { Pool, type PoolClient } from 'pg';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '../../src/core/db/migrate';
import { runInTenant } from '../../src/core/jobs/run-in-tenant';
import { NotificationDelivery } from '../../src/modules/notifications/notification-delivery';
import {
  notificationQueue,
  NotificationWorker,
} from '../../src/modules/notifications/notification-worker';
import {
  createM2dMigrationFixture,
  organizationA,
  organizationB,
  startDatabaseHarness,
} from './harness';
import { FakeClock } from '../helpers/fake-clock';
import {
  foreignBranch,
  type M2aHttp,
  orgPath,
  pendingPatient,
  primaryBranch,
  startM2aHttp,
} from '../helpers/m2a-http';

const clock = new FakeClock();
const recipient = 'orchid@example.test';
const appointmentReason = 'Synthetic clinical details';
const firstStartsAt = '2026-03-23T09:00:00.000Z';
const newStart = '2026-03-23T09:30:00.000Z';
const sendMail = vi.fn<(message: SendMailOptions) => Promise<unknown>>();
let http: M2aHttp;
let m2d: Awaited<ReturnType<typeof createM2dMigrationFixture>>;
const bosses: PgBoss[] = [];
const pools: Pool[] = [];
const workers: NotificationWorker[] = [];

async function fixture(orgId = organizationA) {
  const branchId = orgId === organizationA ? primaryBranch : foreignBranch;
  const doctor = await http.member([{ role: 'doctor', branchId }], orgId);
  const doctorId = randomUUID();
  const patientId = await pendingPatient(http.harness, orgId);
  const { adminPool } = http.harness;
  await adminPool.query('UPDATE patients SET email = $1 WHERE id = $2', [recipient, patientId]);
  await adminPool.query(
    'INSERT INTO doctors (id, organization_id, user_id, display_name) VALUES ($1, $2, $3, $4)',
    [doctorId, orgId, doctor.id, 'Fixture Doctor'],
  );
  return { doctor, doctorId, patientId, branchId };
}

async function seedNotifications(
  count: number,
  orgId = organizationA,
  distinctRecipients = false,
  recordedFixture?: Awaited<ReturnType<typeof fixture>>,
) {
  const { doctor, doctorId, patientId, branchId } = recordedFixture ?? (await fixture(orgId));
  const {
    rows: [appointment],
  } = await http.harness.adminPool.query<{ id: string }>(
    `INSERT INTO appointments (organization_id, doctor_id, branch_id, patient_id, starts_at, ends_at,
      visit_mode, reason, booked_by, booking_channel)
     VALUES ($1, $2, $3, $4, $5, '2026-03-30T15:30:00Z', 'in_person', $6, $7, 'staff') RETURNING id`,
    [orgId, doctorId, branchId, patientId, '2026-03-30T15:00:00Z', appointmentReason, doctor.id],
  );
  const { rows } = await http.harness.adminPool.query<{ id: string }>(
    `INSERT INTO notifications (organization_id, recipient_email, template, related_type, related_id, dedupe_key, scheduled_for)
     SELECT $1, CASE WHEN $5 THEN 'recipient-' || n || '@example.test' ELSE $2 END,
      CASE WHEN n = 1 THEN 'appointment.confirmation' ELSE 'appointment.reminder_24h' END,
      'appointment', $3::uuid, 'seed-' || $3::uuid::text || '-' || n, now() - interval '1 second'
     FROM generate_series(1, $4) n RETURNING id`,
    [orgId, recipient, appointment.id, count, distinctRecipients],
  );
  return rows.map(({ id }) => id);
}

async function drain(index = 0) {
  const boss = bosses[index];
  const jobs = await boss.fetch<unknown>(notificationQueue, {
    includeMetadata: true,
    batchSize: 20,
  });
  for (const job of jobs) {
    await workers[index].process(job.data, job.createdOn);
    await boss.complete(notificationQueue, job.id);
  }
  return jobs.length;
}

async function notificationIds() {
  const { rows } = await http.harness.adminPool.query<{ id: string }>(
    'SELECT id FROM notifications',
  );
  return rows.map(({ id }) => id);
}

async function relatedAppointment(notificationId: string) {
  const {
    rows: [row],
  } = await http.harness.adminPool.query<{ related_id: string }>(
    'SELECT related_id FROM notifications WHERE id = $1',
    [notificationId],
  );
  return row.related_id;
}

// D67 cancels the inactive chart's future visit, which queues exactly one D41 notice.
async function drainCancellationNotice(knownIds: string[], appointmentId: string) {
  const { adminPool } = http.harness;
  const { rows: queued } = await adminPool.query<{ id: string }>(
    `SELECT id, template, related_type, related_id, recipient_email, status, attempts
     FROM notifications WHERE NOT (id = ANY($1::uuid[]))`,
    [knownIds],
  );
  expect(queued).toEqual([
    {
      id: expect.any(String),
      template: 'appointment.cancellation',
      related_type: 'appointment',
      related_id: appointmentId,
      recipient_email: recipient,
      status: 'pending',
      attempts: 0,
    },
  ]);
  const mailsBefore = sendMail.mock.calls.length;
  expect(await workers[0].discover()).toBe(1);
  expect(await drain()).toBe(1);
  expect(
    sendMail.mock.calls
      .slice(mailsBefore)
      .map(([mail]) => ({ to: mail.to, subject: mail.subject })),
  ).toEqual([{ to: recipient, subject: 'Appointment cancelled' }]);
  const { rows: delivered } = await adminPool.query(
    'SELECT status, attempts, last_error FROM notifications WHERE id = $1',
    [queued[0].id],
  );
  expect(delivered).toEqual([{ status: 'sent', attempts: 0, last_error: null }]);
  expect(await workers[0].discover()).toBe(0);
  expect(await drain()).toBe(0);
  expect(sendMail).toHaveBeenCalledTimes(mailsBefore + 1);
}

async function statuses() {
  const { rows } = await http.harness.adminPool.query<{ status: string; count: number }>(
    'SELECT status, count(*)::int AS count FROM notifications GROUP BY status ORDER BY status',
  );
  return rows;
}

describe('M2d worker and notification lifecycle', () => {
  beforeAll(async () => {
    m2d = await createM2dMigrationFixture();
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
        { sendMail },
        'mail@example.test',
      );
      workers.push(new NotificationWorker(pool, boss, delivery));
    }
  }, 180_000);

  afterAll(async () => {
    await Promise.all(bosses.map((boss) => boss.stop()));
    await Promise.all(pools.map((pool) => pool.end()));
    await http?.close();
    await m2d?.dispose();
  });

  beforeEach(async () => {
    sendMail.mockReset().mockResolvedValue(undefined);
    clock.set(new Date('2026-03-23T07:00:00Z'));
    await http.seed();
    await bosses[0].deleteAllJobs(notificationQueue);
  });

  it('applies, rolls back and reapplies only the worker grants and policies', async ({
    onTestFinished,
  }) => {
    // Only the grants round trip targets 0008. HTTP handlers require the current schema.
    const pinned = await startDatabaseHarness(m2d.directory);
    onTestFinished(() => pinned.stop());
    const { workerPool, connectionString } = pinned;
    const migrator = connectionString('clinic_migrator');
    await runMigrations(migrator, 'down', m2d.directory);
    try {
      await expect(workerPool.query('SELECT id FROM notifications')).rejects.toMatchObject({
        code: '42501',
      });
      await expect(workerPool.query('SELECT id FROM appointments')).rejects.toMatchObject({
        code: '42501',
      });
    } finally {
      await runMigrations(migrator, 'up', m2d.directory);
    }
    const { rows } = await workerPool.query<{ polname: string }>(
      "SELECT polname FROM pg_policy WHERE polrelid = 'notifications'::regclass ORDER BY polname",
    );
    expect(rows.map(({ polname }) => polname)).toEqual([
      'tenant_isolation',
      'worker_due_select',
      'worker_due_update',
    ]);
  }, 180_000);

  it('W1 rejects out-of-context writes and keeps discovery and audit access scoped', async () => {
    const [id] = await seedNotifications(1, organizationB);
    const { workerPool, adminPool } = http.harness;
    await adminPool.query("UPDATE notifications SET scheduled_for = now() + interval '1 hour'");
    for (const table of ['branches', 'doctors', 'appointments', 'notifications', 'audit_logs']) {
      expect((await workerPool.query(`SELECT 1 FROM ${table}`)).rowCount).toBe(0);
    }
    for (const table of ['users', 'sessions', 'patients', 'organizations']) {
      await expect(workerPool.query(`SELECT 1 FROM ${table}`)).rejects.toMatchObject({
        code: '42501',
      });
    }
    await expect(
      workerPool.query(
        `INSERT INTO notifications (organization_id, recipient_email, template, dedupe_key, scheduled_for)
         VALUES ($1, $2, 'appointment.confirmation', 'forbidden', now())`,
        [organizationB, recipient],
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      workerPool.query(
        `INSERT INTO audit_logs (organization_id, actor_type, action, resource_type, outcome)
         VALUES ($1, 'system', 'test.write', 'notification', 'error')`,
        [organizationB],
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await adminPool.query(
      `UPDATE notifications SET scheduled_for = now(), status = 'pending' WHERE id = $1`,
      [id],
    );
    expect((await workerPool.query('SELECT id FROM notifications')).rows).toEqual([{ id }]);
    for (const column of ['organization_id', 'recipient_email']) {
      await expect(
        workerPool.query(`UPDATE notifications SET ${column} = ${column} WHERE id = $1`, [id]),
      ).rejects.toMatchObject({ code: '42501' });
    }
    await expect(
      workerPool.query("UPDATE notifications SET status = 'sent' WHERE id = $1", [id]),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await statuses()).toEqual([{ status: 'pending', count: 1 }]);
  });

  it('W2 audits both foreign notification IDs and foreign appointment links with IDs only', async () => {
    const [foreignId] = await seedNotifications(1, organizationB);
    const [localId] = await seedNotifications(1);
    const { adminPool, workerPool } = http.harness;
    await adminPool.query(
      `UPDATE notifications SET related_id = (SELECT related_id FROM notifications WHERE id = $1)
       WHERE id = $2`,
      [foreignId, localId],
    );
    const notificationState =
      'SELECT id, status, attempts, last_error, sent_at FROM notifications ORDER BY id';
    const before = await adminPool.query(notificationState);
    await bosses[0].send(notificationQueue, { orgId: organizationA, entityIds: [foreignId] });
    await bosses[0].send(notificationQueue, { orgId: organizationA, entityIds: [localId] });
    expect(await drain()).toBe(2);
    expect(sendMail).not.toHaveBeenCalled();
    expect((await adminPool.query(notificationState)).rows).toEqual(before.rows);

    const { rows } = await adminPool.query(
      `SELECT organization_id, resource_id, metadata, patient_id FROM audit_logs
       WHERE action = 'job.tenant_mismatch' ORDER BY resource_id COLLATE "C"`,
    );
    expect(rows).toEqual(
      [foreignId, localId].sort().map((id) => ({
        organization_id: organizationA,
        resource_id: id,
        metadata: {},
        patient_id: null,
      })),
    );
    expect((await workerPool.query('SELECT 1 FROM audit_logs')).rowCount).toBe(0);
    expect(
      await runInTenant(
        drizzle(workerPool),
        organizationB,
        async (tx) => (await tx.execute('SELECT 1 FROM audit_logs')).rowCount,
      ),
    ).toBe(0);
  });

  it('W4 sends each of 20 due rows once through two independent workers', async () => {
    const ids = await seedNotifications(20, organizationA, true);
    const claimed = await Promise.all(workers.map((worker) => worker.discover()));
    expect(claimed[0] + claimed[1]).toBe(20);
    const { rows } = await http.harness.adminPool.query<{ data: unknown }>(
      'SELECT data FROM pgboss.job WHERE name = $1',
      [notificationQueue],
    );
    expect(rows.map(({ data }) => data)).toHaveLength(20);
    expect(rows.map(({ data }) => data)).toEqual(
      expect.arrayContaining(ids.map((id) => ({ orgId: organizationA, entityIds: [id] }))),
    );
    const processed = await Promise.all([drain(), drain(1)]);
    expect(processed[0] + processed[1]).toBe(20);
    expect(await workers[1].discover()).toBe(0);
    expect(sendMail.mock.calls.map(([message]) => String(message.to)).sort()).toEqual(
      Array.from({ length: 20 }, (_, index) => `recipient-${index + 1}@example.test`).sort(),
    );
    expect(await statuses()).toEqual([{ status: 'sent', count: 20 }]);
  });

  it('W4 skips a row locked by another transaction and finishes it after the lock releases', async () => {
    const [id] = await seedNotifications(2);
    const locker: PoolClient = await pools[0].connect();
    try {
      await locker.query('BEGIN');
      await locker.query('SELECT id FROM notifications WHERE id = $1 FOR UPDATE', [id]);
      expect(await workers[1].discover()).toBe(1);
      expect(await drain(1)).toBe(1);
    } finally {
      await locker.query('ROLLBACK');
      locker.release();
    }
    expect(await workers[0].discover()).toBe(1);
    expect(await drain()).toBe(1);
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(await statuses()).toEqual([{ status: 'sent', count: 2 }]);
  });

  it('renders confirmation and reminder with only the recipient and branch-local appointment details', async () => {
    await seedNotifications(2);
    await http.harness.adminPool.query("UPDATE branches SET timezone = 'America/New_York'");
    await workers[0].discover();
    await drain();
    const expected = ['Appointment booked', 'Appointment reminder'].map((subject) => ({
      to: recipient,
      from: 'mail@example.test',
      subject,
      text: `${subject}\nPrimary branch\nFixture Doctor\n\nMon, Mar 30, 2026 at 11:00 AM Eastern Daylight Time\n`,
    }));
    expect(sendMail.mock.calls.map(([message]) => message)).toEqual(
      expect.arrayContaining(expected),
    );
    expect(sendMail).toHaveBeenCalledTimes(2);
  });

  it('closes a claimed inactive-patient reminder without sending or retrying', async () => {
    const patientFixture = await fixture();
    const [, reminderId] = await seedNotifications(2, organizationA, false, patientFixture);
    const { adminPool } = http.harness;
    await adminPool.query(
      "UPDATE notifications SET scheduled_for = now() + interval '1 hour' WHERE id <> $1",
      [reminderId],
    );
    expect(await workers[0].discover()).toBe(1);
    const owner = await http.member([{ role: 'org_owner', branchId: null }]);
    const knownIds = await notificationIds();
    await http
      .call('post', `${orgPath()}/patients/${patientFixture.patientId}/deactivate`, owner.cookie)
      .send({ reasonCode: 'other' })
      .expect(200);
    expect(await drain()).toBe(1);
    expect(sendMail).not.toHaveBeenCalled();
    const reminderState = async () =>
      (
        await adminPool.query(
          'SELECT status, attempts, last_error, sent_at FROM notifications WHERE id = $1',
          [reminderId],
        )
      ).rows;
    const closed = [
      { status: 'cancelled', attempts: 0, last_error: 'PATIENT_INACTIVE', sent_at: null },
    ];
    expect(await reminderState()).toEqual(closed);
    await drainCancellationNotice(knownIds, await relatedAppointment(reminderId));
    expect(await reminderState()).toEqual(closed);
  });

  it.each(['deactivate', 'mark-duplicate'] as const)(
    'cancels only the affected patient’s reminders before %s returns',
    async (action) => {
      const { adminPool } = http.harness;
      const patient = await fixture();
      const other = await fixture();
      const [confirmation, pending, claimed] = await seedNotifications(
        3,
        organizationA,
        false,
        patient,
      );
      const [, otherReminder] = await seedNotifications(2, organizationA, false, other);
      const [, foreignReminder] = await seedNotifications(2, organizationB);
      const { rows: additional } = await adminPool.query<{ id: string }>(
        `INSERT INTO notifications (organization_id, recipient_email, template, related_type, related_id, dedupe_key, scheduled_for)
         SELECT organization_id, recipient_email, notice.template, related_type, related_id, notice.template, scheduled_for
         FROM notifications CROSS JOIN (VALUES ('appointment.rescheduled'), ('appointment.cancellation')) notice(template)
         WHERE id = $1 RETURNING id`,
        [confirmation],
      );
      await adminPool.query(
        "UPDATE notifications SET scheduled_for = now() + interval '1 hour' WHERE id <> $1",
        [claimed],
      );
      const reminderState = async (ids: string[]) =>
        (
          await adminPool.query(
            'SELECT id, status, attempts, last_error, sent_at FROM notifications WHERE id = ANY($1) ORDER BY id',
            [ids],
          )
        ).rows;
      const unaffected = [
        confirmation,
        otherReminder,
        foreignReminder,
        ...additional.map(({ id }) => id),
      ];
      const before = await reminderState(unaffected);
      expect(await workers[0].discover()).toBe(1);
      expect(await reminderState([pending, claimed])).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: pending, status: 'pending' }),
          expect.objectContaining({ id: claimed, status: 'sending' }),
        ]),
      );
      const owner = await http.member([{ role: 'org_owner', branchId: null }]);
      const knownIds = await notificationIds();
      await http
        .call('post', `${orgPath()}/patients/${patient.patientId}/${action}`, owner.cookie)
        .send(
          action === 'deactivate'
            ? { reasonCode: 'other' }
            : { existingPatientId: other.patientId },
        )
        .expect(200);
      expect(await reminderState([pending, claimed])).toEqual(
        [pending, claimed].sort().map((id) => ({
          id,
          status: 'cancelled',
          attempts: 0,
          last_error: 'PATIENT_INACTIVE',
          sent_at: null,
        })),
      );
      expect(await reminderState(unaffected)).toEqual(before);
      expect(await drain()).toBe(1);
      expect(sendMail).not.toHaveBeenCalled();
      const closed = [pending, claimed].sort().map((id) => ({
        id,
        status: 'cancelled',
        attempts: 0,
        last_error: 'PATIENT_INACTIVE',
        sent_at: null,
      }));
      await drainCancellationNotice(knownIds, await relatedAppointment(claimed));
      expect(await reminderState([pending, claimed])).toEqual(closed);
      await adminPool.query('UPDATE notifications SET scheduled_for = now() WHERE id = $1', [
        otherReminder,
      ]);
      expect(await workers[0].discover()).toBe(1);
      expect(await drain()).toBe(1);
      expect(sendMail.mock.calls.map(([mail]) => mail.subject)).toEqual([
        'Appointment cancelled',
        'Appointment reminder',
      ]);
      const { rows: otherState } = await adminPool.query(
        'SELECT status, attempts FROM notifications WHERE id = $1',
        [otherReminder],
      );
      expect(otherState).toEqual([{ status: 'sent', attempts: 0 }]);
      expect(await workers[0].discover()).toBe(0);
      expect(await drain()).toBe(0);
      expect(await reminderState([pending, claimed])).toEqual(closed);
    },
  );

  it('ignores an obsolete lease when reclaiming a sending row after five minutes', async () => {
    await seedNotifications(1);
    expect(await workers[0].discover()).toBe(1);
    expect(await workers[1].discover()).toBe(0);
    await http.harness.adminPool.query(
      "UPDATE notifications SET sent_at = now() - interval '5 minutes 1 second'",
    );
    expect(await workers[1].discover()).toBe(1);
    expect(await drain()).toBe(2);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(await statuses()).toEqual([{ status: 'sent', count: 1 }]);
    const { rows } = await http.harness.adminPool.query('SELECT attempts FROM notifications');
    expect(rows).toEqual([{ attempts: 1 }]);
  });

  it('retries with backoff, then stores only a fixed code after three failures', async () => {
    await seedNotifications(1);
    sendMail.mockRejectedValue(new Error(`${recipient}: ${appointmentReason}`));
    const { adminPool } = http.harness;
    for (const attempts of [1, 2, 3]) {
      expect(await workers[0].discover()).toBe(1);
      await drain();
      const result = await adminPool.query(
        'SELECT attempts, status, last_error, sent_at > now() AS backing_off FROM notifications',
      );
      expect(result.rows).toEqual([
        {
          attempts,
          status: attempts === 3 ? 'failed' : 'pending',
          last_error: 'SMTP_DELIVERY_FAILED',
          backing_off: attempts === 3 ? null : true,
        },
      ]);
      expect(await workers[1].discover()).toBe(0);
      if (attempts < 3)
        await adminPool.query("UPDATE notifications SET sent_at = now() - interval '1 second'");
    }
    expect(sendMail).toHaveBeenCalledTimes(3);
  });

  it('replaces a scheduled reminder on reschedule and queues one cancellation for the series', async () => {
    clock.set(new Date('2026-03-22T07:00:00Z'));
    const { doctorId, patientId, branchId } = await fixture();
    const owner = await http.member([{ role: 'org_owner', branchId: null }]);
    const { adminPool } = http.harness;
    await adminPool.query(
      `INSERT INTO availability_rules
        (organization_id, doctor_id, branch_id, iso_weekday, start_minute, end_minute, slot_minutes, effective_from)
       VALUES ($1, $2, $3, 1, 540, 660, 30, '2026-03-23')`,
      [organizationA, doctorId, branchId],
    );
    const seriesPath = `${orgPath()}/appointment-series`;
    const { body } = await http
      .call('post', seriesPath, owner.cookie)
      .send({
        doctorId,
        patientId,
        branchId,
        firstStartsAt,
        frequency: 'weekly',
        occurrences: 3,
        visitMode: 'in_person',
        reason: appointmentReason,
      })
      .expect(201);
    const id: string = body.appointments[0].id;
    await http
      .call('post', `${orgPath()}/appointments/${id}/reschedule`, owner.cookie)
      .set('If-Match', '1')
      .send({ startsAt: newStart, visitMode: 'in_person' })
      .expect(200);
    const moved = await adminPool.query(
      'SELECT dedupe_key, status, scheduled_for FROM notifications WHERE related_id = $1 ORDER BY dedupe_key',
      [id],
    );
    expect(moved.rows).toEqual([
      {
        dedupe_key: `reminder24h:${id}:1`,
        status: 'cancelled',
        scheduled_for: new Date('2026-03-22T09:00:00Z'),
      },
      {
        dedupe_key: `reminder24h:${id}:2`,
        status: 'pending',
        scheduled_for: new Date('2026-03-22T09:30:00Z'),
      },
      { dedupe_key: `rescheduled:${id}:2`, status: 'pending', scheduled_for: clock.now() },
    ]);
    await http
      .call('post', `${seriesPath}/${body.id}/cancel?scope=future`, owner.cookie)
      .send({ reasonCode: 'other' })
      .expect(200);
    expect(await statuses()).toEqual([
      { status: 'cancelled', count: 4 },
      { status: 'pending', count: 3 },
    ]);
    await workers[0].discover();
    await drain();
    expect(sendMail.mock.calls.map(([message]) => message.subject).sort()).toEqual([
      'Appointment rescheduled',
      'Appointment series booked',
      'Appointment series cancelled',
    ]);
    for (const [message] of sendMail.mock.calls) {
      expect(message.text).toContain('Mon, Mar 23, 2026 at 9:30 AM');
      if (message.subject !== 'Appointment rescheduled') {
        expect(message.text).toContain('Mon, Mar 30, 2026 at 9:00 AM');
        expect(message.text).toContain('Mon, Apr 6, 2026 at 9:00 AM');
      }
      expect(message.text).not.toContain(appointmentReason);
    }
  });

  it('queues one notice per reschedule within 24 hours and delivers each recorded branch-local time', async () => {
    const { doctorId, patientId, branchId } = await fixture();
    const owner = await http.member([{ role: 'org_owner', branchId: null }]);
    const { adminPool } = http.harness;
    await adminPool.query("UPDATE branches SET timezone = 'Asia/Kolkata' WHERE id = $1", [
      branchId,
    ]);
    await adminPool.query(
      `INSERT INTO availability_rules
        (organization_id, doctor_id, branch_id, iso_weekday, start_minute, end_minute, slot_minutes, effective_from)
       VALUES ($1, $2, $3, 1, 870, 960, 30, '2026-03-23')`,
      [organizationA, doctorId, branchId],
    );
    const path = `${orgPath()}/appointments`;
    const { body } = await http
      .call('post', path, owner.cookie)
      .set('Idempotency-Key', randomUUID())
      .send({ doctorId, patientId, branchId, startsAt: firstStartsAt, visitMode: 'in_person' })
      .expect(201);
    for (const [version, startsAt] of [
      [1, newStart],
      [2, '2026-03-23T10:00:00Z'],
    ] as const) {
      await http
        .call('post', `${path}/${body.id}/reschedule`, owner.cookie)
        .set('If-Match', String(version))
        .send({ startsAt })
        .expect(200);
    }
    const { rows } = await adminPool.query(
      'SELECT template, dedupe_key, payload FROM notifications WHERE related_id = $1 ORDER BY dedupe_key',
      [body.id],
    );
    expect(rows.map(({ template }) => template)).toEqual([
      'appointment.confirmation',
      'appointment.rescheduled',
      'appointment.rescheduled',
    ]);
    for (const [index, time] of ['3:00 PM', '3:30 PM'].entries()) {
      expect(rows[index + 1]).toEqual({
        template: 'appointment.rescheduled',
        dedupe_key: `rescheduled:${body.id}:${index + 2}`,
        payload: {
          appointmentId: body.id,
          doctorId,
          patientId,
          branchId,
          date: '2026-03-23',
          time,
          branchName: 'Primary branch',
          doctorName: 'Fixture Doctor',
        },
      });
    }
    expect(await workers[0].discover()).toBe(3);
    expect(await drain()).toBe(3);
    const notices = sendMail.mock.calls
      .map(([message]) => message)
      .filter((message) => message.subject === 'Appointment rescheduled');
    expect(notices.map(({ text }) => text).sort()).toEqual(
      ['3:00 PM', '3:30 PM'].map(
        (time) =>
          `Appointment rescheduled\nPrimary branch\nFixture Doctor\n\nMon, Mar 23, 2026 at ${time} India Standard Time\n`,
      ),
    );
  });

  it('dispatches a due row through the registered pg-boss cron and worker', async () => {
    await seedNotifications(1);
    const boss = new PgBoss({
      connectionString: http.harness.connectionString('clinic_worker'),
      schema: 'pgboss',
      createSchema: false,
      supervise: false,
      cronMonitorIntervalSeconds: 5,
      cronWorkerIntervalSeconds: 1,
    });
    const errors: Error[] = [];
    boss.on('error', (error) => errors.push(error));
    const db = drizzle(pools[0]);
    const delivery = new NotificationDelivery(
      (orgId, work) => runInTenant(db, orgId, work),
      { sendMail },
      'mail@example.test',
    );
    try {
      await boss.start();
      await new NotificationWorker(pools[0], boss, delivery).start();
      const schedules = await boss.getSchedules(notificationQueue);
      expect(schedules.map(({ cron }) => cron).sort()).toEqual(['0 * * * * *', '30 * * * * *']);
      await expect
        .poll(statuses, { timeout: 45_000, interval: 750 })
        .toEqual([{ status: 'sent', count: 1 }]);
      expect(sendMail).toHaveBeenCalledOnce();
      expect(errors).toEqual([]);
    } finally {
      await boss.stop();
    }
  });
});

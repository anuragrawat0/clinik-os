import type { PgBoss } from 'pg-boss';
import type { Pool } from 'pg';
import { z } from 'zod';
import { notificationAttemptLimit, type NotificationDelivery } from './notification-delivery';
import { logNotificationError, notificationQueue } from './notification-log';

export { notificationQueue } from './notification-log';
const discovery = { orgId: null, entityIds: [] };
const jobData = z.union([
  z.strictObject({ orgId: z.null(), entityIds: z.tuple([]) }),
  z.strictObject({ orgId: z.guid(), entityIds: z.tuple([z.guid()]) }),
]);

type DueNotification = { id: string; organization_id: string; exhausted: boolean };

export class NotificationWorker {
  constructor(
    private readonly pool: Pool,
    private readonly boss: PgBoss,
    private readonly delivery: NotificationDelivery,
  ) {}

  async start(): Promise<void> {
    await this.boss.createQueue(notificationQueue, { retryLimit: 0, expireInSeconds: 60 });
    // pg-boss deduplicates cron occurrences in minute-wide slots per schedule key.
    await this.boss.schedule(notificationQueue, '0 * * * * *', discovery, { key: 'on-minute' });
    await this.boss.schedule(notificationQueue, '30 * * * * *', discovery, { key: 'half-minute' });
    await this.boss.work(
      notificationQueue,
      { includeMetadata: true, localConcurrency: 5 },
      async ([job]) => this.process(job.data, job.createdOn),
    );
  }

  async process(data: unknown, createdOn: Date): Promise<void> {
    const input = jobData.safeParse(data);
    if (!input.success) throw new Error('INVALID_NOTIFICATION_JOB');
    const { orgId, entityIds } = input.data;
    try {
      if (orgId === null) await this.discover();
      else await this.delivery.deliver(orgId, entityIds[0], createdOn);
    } catch (error) {
      logNotificationError(error, orgId === null ? null : entityIds[0]);
      throw new Error('NOTIFICATION_JOB_FAILED');
    }
  }

  async discover(): Promise<number> {
    const client = await this.pool.connect();
    const exhausted: DueNotification[] = [];
    let queuedCount = 0;
    try {
      await client.query('BEGIN');
      // With the restricted column grant, sent_at holds the active lease or retry deadline
      // until delivery succeeds. The queue insert shares this transaction and its timestamp.
      const { rows } = await client.query<DueNotification>(
        `
        WITH due AS (
          SELECT id, organization_id
          FROM notifications
          WHERE scheduled_for <= now()
            AND attempts < $1
            AND (
              (status = 'pending' AND (sent_at IS NULL OR sent_at <= now()))
              OR (status = 'sending' AND (sent_at IS NULL OR sent_at <= now() - interval '5 minutes'))
            )
          ORDER BY scheduled_for, id
          LIMIT 20
          FOR UPDATE SKIP LOCKED
        ), claimed AS (
          UPDATE notifications n
          SET status = 'sending', sent_at = date_trunc('milliseconds', now()),
              attempts = n.attempts + CASE WHEN n.status = 'sending' THEN 1 ELSE 0 END
          FROM due
          WHERE n.id = due.id AND n.organization_id = due.organization_id
            AND (n.status = 'pending' OR n.attempts < $1 - 1)
          RETURNING n.id, n.organization_id
        )
        SELECT due.id, due.organization_id, claimed.id IS NULL AS exhausted
        FROM due LEFT JOIN claimed USING (id, organization_id)
        `,
        [notificationAttemptLimit],
      );
      for (const row of rows) {
        if (row.exhausted) {
          exhausted.push(row);
          continue;
        }
        const queued = await this.boss.send(
          notificationQueue,
          { orgId: row.organization_id, entityIds: [row.id] },
          { db: { executeSql: (query, values) => client.query(query, values) } },
        );
        if (!queued) throw new Error('NOTIFICATION_QUEUE_INSERT_FAILED');
        queuedCount++;
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    // The terminal status requires a tenant transaction. Recheck the stale lease there so
    // concurrent discovery, cancellation, or a late delivery cannot overwrite a newer state.
    for (const row of exhausted) await this.delivery.failExpiredLease(row.organization_id, row.id);
    return queuedCount;
  }
}

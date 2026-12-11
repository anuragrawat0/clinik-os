import type { PgBoss } from 'pg-boss';
import pino from 'pino';
import { Pool } from 'pg';
import { expect, it, vi } from 'vitest';
import { logger } from '../../src/core/logging/logger';
import { NotificationDelivery } from '../../src/modules/notifications/notification-delivery';
import { NotificationWorker } from '../../src/modules/notifications/notification-worker';

it('logs only safe discovery error fields and still fails the job', async () => {
  const pool = new Pool();
  const worker = new NotificationWorker(
    pool,
    {} as PgBoss,
    new NotificationDelivery(vi.fn(), { sendMail: vi.fn() }, 'sender@example.test'),
  );
  const message = 'recipient@example.test in a synthetic payload';
  vi.spyOn(worker, 'discover').mockRejectedValue(
    Object.assign(new TypeError(message), { code: 'ETIMEDOUT' }),
  );
  const stream = (logger as unknown as Record<symbol, { write: (value: string) => void }>)[
    pino.symbols.streamSym
  ];
  const write = vi.spyOn(stream, 'write').mockImplementation(() => undefined);
  try {
    await expect(worker.process({ orgId: null, entityIds: [] }, new Date())).rejects.toThrow(
      'NOTIFICATION_JOB_FAILED',
    );
    expect(write).toHaveBeenCalledTimes(1);
    const { level, time, service, msg, ...fields } = JSON.parse(write.mock.calls[0][0]);
    expect({ level, time, service, msg }).toEqual({
      level: 50,
      time: expect.any(Number),
      service: expect.any(String),
      msg: 'Notification processing failed',
    });
    expect(fields).toEqual({
      jobName: 'send-notification',
      notificationId: null,
      errorClass: 'TypeError',
      code: 'ETIMEDOUT',
    });
  } finally {
    write.mockRestore();
    await pool.end();
  }
});

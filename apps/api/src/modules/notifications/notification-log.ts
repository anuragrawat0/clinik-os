import { DrizzleQueryError } from 'drizzle-orm';
import { logger } from '../../core/logging/logger';
import { errorClass, errorCode } from '../../core/logging/startup-failure';

export const notificationQueue = 'send-notification';

export function logNotificationError(error: unknown, notificationId: string | null): void {
  const cause = error instanceof DrizzleQueryError ? error.cause : error;
  logger.error(
    {
      jobName: notificationQueue,
      notificationId,
      errorClass: errorClass(cause),
      code: errorCode(cause) ?? null,
    },
    'Notification processing failed',
  );
}

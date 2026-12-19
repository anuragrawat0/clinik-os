import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { loadWorkerConfig } from './core/config/config';
import { DATABASE, DatabaseConnection } from './core/db/database.module';
import { JobsModule, JobsService } from './core/jobs/jobs.module';
import { logger } from './core/logging/logger';
import { StartupFailure } from './core/logging/startup-failure';
import { createSmtpTransport } from './modules/notifications/auth-mailer';
import { NotificationDelivery } from './modules/notifications/notification-delivery';
import { NotificationWorker } from './modules/notifications/notification-worker';

@Module({ imports: [JobsModule] })
export class WorkerModule implements OnModuleInit {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseConnection,
    @Inject(JobsService) private readonly jobs: JobsService,
  ) {}

  async onModuleInit(): Promise<void> {
    const config = loadWorkerConfig();
    const delivery = new NotificationDelivery(
      this.jobs.runInTenant.bind(this.jobs),
      createSmtpTransport(config),
      config.MAIL_FROM,
    );
    await new NotificationWorker(this.database.pool, this.jobs.boss, delivery)
      .start()
      .catch((cause: unknown) => {
        throw new StartupFailure('notifications.start', cause);
      });
    logger.info('pg-boss worker process started');
  }
}

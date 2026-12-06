import { Inject, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PgBoss } from 'pg-boss';
import { loadWorkerConfig } from '../config/config';
import { DATABASE, DatabaseConnection, DatabaseModule } from '../db/database.module';
import type { TenantTransaction } from '../db/transaction-context';
import { logger } from '../logging/logger';
import { errorClass, errorCode } from '../logging/startup-failure';
import { runInTenant } from './run-in-tenant';

const workerConfig = loadWorkerConfig();

export class JobsService implements OnModuleInit, OnModuleDestroy {
  readonly boss = new PgBoss({
    connectionString: workerConfig.WORKER_DATABASE_URL,
    schema: 'pgboss',
    createSchema: false,
    instanceName: 'clinik-worker',
    cronMonitorIntervalSeconds: 5,
    cronWorkerIntervalSeconds: 1,
  });

  constructor(@Inject(DATABASE) private readonly database: DatabaseConnection) {
    this.boss.on('error', (error: Error) =>
      logger.error({ errorClass: errorClass(error), code: errorCode(error) }, 'pg-boss error'),
    );
  }

  async onModuleInit(): Promise<void> {
    await this.boss.start();
  }

  async onModuleDestroy(): Promise<void> {
    await this.boss.stop();
  }

  runInTenant<T>(
    orgId: string,
    operation: (transaction: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return runInTenant(this.database.db, orgId, operation);
  }
}

@Module({
  imports: [
    DatabaseModule.forRuntimeRole(
      workerConfig.WORKER_DATABASE_URL,
      'clinic_worker',
      'clinik-worker',
    ),
  ],
  providers: [
    {
      provide: JobsService,
      useFactory: (database: DatabaseConnection) => new JobsService(database),
      inject: [DATABASE],
    },
  ],
  exports: [JobsService, DatabaseModule],
})
export class JobsModule {}

import { Module } from '@nestjs/common';
import { apiConfig, database } from '../../app.wiring';
import { AccessModule } from '../../core/access/access.module';
import { AuditModule } from '../../core/audit';
import { CLOCK, type Clock } from '../../core/clock/clock';
import { EmrModule } from '../emr';
import { DAILY, DailyClient, FakeDailyClient } from './daily';
import { PortalVideoController, TelehealthController } from './telehealth.controller';
import { TelehealthService } from './telehealth.service';

@Module({
  imports: [database, AuditModule.register(database), AccessModule, EmrModule],
  controllers: [TelehealthController, PortalVideoController],
  providers: [
    TelehealthService,
    {
      provide: DAILY,
      inject: [CLOCK],
      useFactory: (clock: Clock) => {
        const { DAILY_API_KEY: key, DAILY_DOMAIN: domain } = apiConfig;
        return key && domain ? new DailyClient(key, domain) : new FakeDailyClient(clock);
      },
    },
  ],
})
export class TelehealthModule {}

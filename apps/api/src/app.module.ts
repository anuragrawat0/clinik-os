import { Module } from '@nestjs/common';
import { database, identityCore } from './app.wiring';
import { AccessModule } from './core/access/access.module';
import { AuditModule } from './core/audit/audit.module';
import { CoreAuthModule } from './core/auth/auth.module';
import { ClockModule } from './core/clock/clock';
import { EventsModule } from './core/events';
import { HealthController } from './core/health/health.controller';
import { IdentityHttpModule } from './modules/identity/identity-http.module';
import { EmrModule } from './modules/emr';
import { PatientsModule } from './modules/patients';
import { PlatformAdminModule } from './modules/platform-admin/platform-admin.module';
import { SchedulingModule } from './modules/scheduling';
import { TenancyModule } from './modules/tenancy';
import { TelehealthModule } from './modules/telehealth';
import { BillingModule } from './modules/billing';
import { PortalModule } from './modules/portal';

export { database, identityCore };

@Module({
  imports: [
    database,
    ClockModule,
    AuditModule.register(database),
    identityCore,
    CoreAuthModule.register(identityCore),
    AccessModule,
    EventsModule,
    IdentityHttpModule,
    TenancyModule,
    PlatformAdminModule,
    SchedulingModule,
    EmrModule,
    PatientsModule,
    TelehealthModule,
    BillingModule,
    PortalModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}

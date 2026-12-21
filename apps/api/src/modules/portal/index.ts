import { Module } from '@nestjs/common';
import { database, identityCore } from '../../app.wiring';
import { AuditModule } from '../../core/audit';
import { BillingModule } from '../billing';
import { FilesModule } from '../files';
import { AuthMailModule } from '../notifications/auth-mail.module';
import { PatientsModule } from '../patients';
import { SchedulingModule } from '../scheduling';
import { PortalAccess } from './portal-access';
import { PortalController, RegistrationController } from './portal.controller';
import { RegistrationService } from './registration.service';

@Module({
  imports: [
    database,
    identityCore,
    AuditModule.register(database),
    PatientsModule,
    AuthMailModule,
    SchedulingModule,
    FilesModule,
    BillingModule,
  ],
  providers: [PortalAccess, RegistrationService],
  controllers: [RegistrationController, PortalController],
})
export class PortalModule {}

import { Module } from '@nestjs/common';
import { database, identityCore } from '../../app.wiring';
import { AuditModule } from '../../core/audit';
import { TenancyModule } from '../tenancy';
import { AvailabilityController, SlotsController } from './availability.controller';
import { AvailabilityService } from './availability.service';
import { DoctorController } from './doctor.controller';
import { DoctorService } from './doctor.service';

@Module({
  imports: [AuditModule.register(database), identityCore, TenancyModule],
  controllers: [DoctorController, AvailabilityController, SlotsController],
  providers: [DoctorService, AvailabilityService],
})
export class SchedulingModule {}

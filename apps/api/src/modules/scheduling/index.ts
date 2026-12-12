import { Module } from '@nestjs/common';
import { database, identityCore } from '../../app.wiring';
import { AuditModule } from '../../core/audit';
import { AppointmentOutboxModule } from '../notifications/appointment-outbox';
import { TenancyModule } from '../tenancy';
import { AppointmentController, AppointmentSeriesController } from './appointment.controller';
import { AppointmentRules } from './appointment-rules';
import { AppointmentService } from './appointment.service';
import { AvailabilityController, SlotsController } from './availability.controller';
import { AvailabilityService } from './availability.service';
import { DoctorController } from './doctor.controller';
import { DoctorService } from './doctor.service';

@Module({
  imports: [AuditModule.register(database), identityCore, TenancyModule, AppointmentOutboxModule],
  controllers: [
    DoctorController,
    AvailabilityController,
    SlotsController,
    AppointmentController,
    AppointmentSeriesController,
  ],
  providers: [DoctorService, AvailabilityService, AppointmentRules, AppointmentService],
  exports: [AppointmentService],
})
export class SchedulingModule {}

export { AppointmentService };
export { BookingResultDto } from './appointment.dto';

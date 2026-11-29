import { Module } from '@nestjs/common';
import { database, identityCore } from '../../app.wiring';
import { AuditModule } from '../../core/audit';
import { DoctorController } from './doctor.controller';
import { DoctorService } from './doctor.service';

@Module({
  imports: [AuditModule.register(database), identityCore],
  controllers: [DoctorController],
  providers: [DoctorService],
})
export class SchedulingModule {}

import { Module } from '@nestjs/common';
import { database, identityCore } from '../../app.wiring';
import { AuditModule } from '../../core/audit';
import { SchedulingModule } from '../scheduling';
import { InsuranceService } from './insurance.service';
import { PatientController } from './patient.controller';
import { PatientService } from './patient.service';

@Module({
  imports: [SchedulingModule, AuditModule.register(database), identityCore],
  controllers: [PatientController],
  providers: [PatientService, InsuranceService],
  exports: [PatientService],
})
export class PatientsModule {}
export { PatientService };

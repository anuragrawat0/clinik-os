import { Module } from '@nestjs/common';
import { database } from '../../app.wiring';
import { AccessModule } from '../../core/access/access.module';
import { AuditModule } from '../../core/audit';
import { SchedulingModule } from '../scheduling';
import { TenancyModule } from '../tenancy';
import { ClinicalReadInterceptor } from './clinical-read.interceptor';
import { ClinicalRecordsService } from './clinical-records.service';
import { EmrController } from './emr.controller';
import { EncounterService } from './encounter.service';

@Module({
  imports: [AccessModule, AuditModule.register(database), SchedulingModule, TenancyModule],
  controllers: [EmrController],
  providers: [ClinicalReadInterceptor, ClinicalRecordsService, EncounterService],
})
export class EmrModule {}

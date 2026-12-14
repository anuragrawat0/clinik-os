import { Module } from '@nestjs/common';
import { database } from '../../app.wiring';
import { AccessModule } from '../../core/access/access.module';
import { AuditModule } from '../../core/audit';
import { SchedulingModule } from '../scheduling';
import { FilesModule } from '../files';
import { TenancyModule } from '../tenancy';
import { ClinicalReadInterceptor } from '../../core/access/clinical-read.interceptor';
import { ClinicalRecordsService } from './clinical-records.service';
import { EmrController } from './emr.controller';
import { EncounterService } from './encounter.service';
import { LabController } from './lab.controller';
import { LabService } from './lab.service';
import { VisitSummaryService } from './visit-summary.service';

@Module({
  imports: [
    AccessModule,
    AuditModule.register(database),
    SchedulingModule,
    TenancyModule,
    FilesModule,
  ],
  controllers: [EmrController, LabController],
  providers: [
    ClinicalReadInterceptor,
    ClinicalRecordsService,
    EncounterService,
    LabService,
    VisitSummaryService,
  ],
  exports: [ClinicalRecordsService, ClinicalReadInterceptor],
})
export class EmrModule {}

import { Module } from '@nestjs/common';
import { database } from '../../app.wiring';
import { AccessModule } from '../../core/access/access.module';
import { ClinicalReadInterceptor } from '../../core/access/clinical-read.interceptor';
import { AuditModule } from '../../core/audit';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { FILE_STORAGE, initializeStorage } from './storage';

@Module({
  imports: [database, AccessModule, AuditModule.register(database)],
  controllers: [FilesController],
  providers: [
    ClinicalReadInterceptor,
    FilesService,
    { provide: FILE_STORAGE, useFactory: initializeStorage },
  ],
  exports: [FilesService],
})
export class FilesModule {}

export { FilesService } from './files.service';

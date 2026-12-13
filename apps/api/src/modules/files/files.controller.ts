import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiParam,
  ApiProperty,
  ApiResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { HideFromPlatformAdmin, Require, tenantResourceId } from '../../core/access/access';
import { ClinicalResource } from '../../core/access/clinical-read-access';
import { clinicalRead, ClinicalReadInterceptor } from '../../core/access/clinical-read.interceptor';
import { fileTypes } from '../../core/db/schema/m3b';
import { parseInput } from '../../core/errors/http-validation';
import {
  CurrentTenant,
  type TenantOperation,
} from '../../core/tenancy-context/request-transaction';
import { FilesService } from './files.service';
import { MAX_FILE_BYTES } from './storage';

const upload = z.strictObject({
  originalName: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .refine((name) => !name.includes('\0')),
  contentType: z.enum(fileTypes),
  sizeBytes: z.number().int().positive().max(MAX_FILE_BYTES),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

class UploadInputDto {
  @ApiProperty({ type: String, maxLength: 255 }) originalName!: string;
  @ApiProperty({ type: String, enum: fileTypes }) contentType!: string;
  @ApiProperty({ type: Number, maximum: MAX_FILE_BYTES, minimum: 1 }) sizeBytes!: number;
  @ApiProperty({ type: String, minLength: 64, maxLength: 64 }) sha256!: string;
}

class StorageUrlDto {
  @ApiProperty({ type: String }) url!: string;
}

class UploadDto extends StorageUrlDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
}

class FileStatusDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, enum: ['pending_upload', 'available', 'rejected'] }) status!: string;
}

@ApiParam({ name: 'orgId', type: String, format: 'uuid' })
@ApiResponse({ status: 400, description: 'INVALID_REQUEST' })
@ApiResponse({ status: 403, description: 'FORBIDDEN' })
@ApiResponse({ status: 404, description: 'NOT_FOUND' })
@ApiResponse({ status: 503, description: 'STORAGE_UNAVAILABLE or SERVICE_UNAVAILABLE' })
@HideFromPlatformAdmin()
@UseInterceptors(ClinicalReadInterceptor)
@Controller('orgs/:orgId')
export class FilesController {
  constructor(@Inject(FilesService) private readonly files: FilesService) {}

  @Post('encounters/:id/files')
  @Require('clinical.file.access')
  @ApiBody({ type: UploadInputDto })
  @ApiCreatedResponse({ type: UploadDto })
  upload(@CurrentTenant() actor: TenantOperation, @Param('id') id: string, @Body() body: unknown) {
    return this.files.start(actor, tenantResourceId(id), parseInput(upload, body));
  }

  @Post('files/:id/confirm')
  @Require('clinical.file.access')
  @HttpCode(200)
  @ApiOkResponse({ type: FileStatusDto })
  @ApiResponse({ status: 409, description: 'FILE_UPLOAD_MISSING or FILE_NOT_AVAILABLE' })
  confirm(@CurrentTenant() actor: TenantOperation, @Param('id') id: string) {
    return this.files.confirm(actor, tenantResourceId(id));
  }

  @Get('files/:id/download')
  @Require('clinical.file.access')
  @ClinicalResource('file_download', 'file')
  @ApiOkResponse({ type: StorageUrlDto })
  @ApiResponse({ status: 409, description: 'FILE_NOT_AVAILABLE' })
  async download(@CurrentTenant() actor: TenantOperation, @Param('id') id: string) {
    const fileId = tenantResourceId(id);
    const { patientId, url } = await this.files.download(actor, fileId);
    return clinicalRead(patientId, 'file_download', fileId, { url });
  }
}

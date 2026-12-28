import {
  Body,
  Controller,
  createParamDecorator,
  Get,
  Headers,
  HttpCode,
  HttpException,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseInterceptors,
  type ExecutionContext,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
  ApiResponse,
} from '@nestjs/swagger';
import { HideFromPlatformAdmin, Require, tenantResourceId } from '../../core/access/access';
import { ClinicalResource } from '../../core/access/clinical-read-access';
import { parseInput } from '../../core/errors/http-validation';
import {
  CurrentTenant,
  type TenantOperation,
} from '../../core/tenancy-context/request-transaction';
import { BookingResultDto } from '../scheduling';
import { ClinicalReadInterceptor, clinicalRead } from '../../core/access/clinical-read.interceptor';
import { ClinicalRecordsService } from './clinical-records.service';
import { EncounterService, invalidTransition } from './encounter.service';
import {
  AllergyDto,
  AllergyInputDto,
  AmendmentDto,
  ChartDto,
  ChartLabPageDto,
  ChartVisitPageDto,
  DiagnosisDto,
  DiagnosisInputDto,
  DiagnosisUpdateDto,
  EncounterOpenedDto,
  PrescriptionDto,
  PrescriptionInputDto,
  PrescriptionStateDto,
  SoapFieldsDto,
  SoapNoteDto,
  WorkspaceDto,
} from './emr.dto';
import {
  allergyInput,
  amendInput,
  diagnosisInput,
  diagnosisUpdateInput,
  parsePrescriptionInput,
  soapInput,
} from './emr-input';

const RequestMeta = createParamDecorator((_data: unknown, context: ExecutionContext) => ({
  requestId: context.switchToHttp().getRequest<{ id?: string }>().id,
}));
type Meta = { requestId?: string };

function matchDraft(value: string | undefined) {
  if (!value) throw new HttpException({ code: 'VERSION_REQUIRED' }, 428);
  if (!/^"[1-9][0-9]{0,9}-[1-9][0-9]{0,9}"$/.test(value)) {
    throw new HttpException({ code: 'INVALID_REQUEST' }, 400);
  }
  return value;
}

const ifMatch = {
  name: 'If-Match',
  required: true,
  description: 'ETag of the current SOAP draft, including quotes',
};

@ApiParam({ name: 'orgId', type: String, format: 'uuid' })
@ApiResponse({ status: 400, description: 'INVALID_REQUEST' })
@ApiResponse({ status: 403, description: 'FORBIDDEN' })
@ApiResponse({ status: 404, description: 'NOT_FOUND' })
@ApiResponse({ status: 503, description: 'SERVICE_UNAVAILABLE' })
@HideFromPlatformAdmin()
@Require('clinical.read')
@UseInterceptors(ClinicalReadInterceptor)
@Controller('orgs/:orgId')
export class EmrController {
  constructor(
    @Inject(EncounterService) private readonly visits: EncounterService,
    @Inject(ClinicalRecordsService) private readonly records: ClinicalRecordsService,
  ) {}

  @Post('appointments/:id/encounter')
  @Require('clinical.write')
  @ApiCreatedResponse({ type: EncounterOpenedDto })
  @ApiResponse({
    status: 409,
    description:
      'ENCOUNTER_ALREADY_EXISTS, INVALID_TRANSITION, VIDEO_WINDOW_CLOSED, or VIDEO_SESSION_UNAVAILABLE',
  })
  @ApiResponse({ status: 422, description: 'PATIENT_NOT_VERIFIED' })
  open(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @RequestMeta() meta: Meta,
  ) {
    return this.visits.open(actor, tenantResourceId(id), meta);
  }

  @Get('appointments/:id/encounter')
  @ClinicalResource('encounter', 'appointment')
  @ApiOkResponse({ type: WorkspaceDto })
  async fromAppointment(@CurrentTenant() actor: TenantOperation, @Param('id') id: string) {
    const visit = await this.visits.workspace(actor, { appointmentId: tenantResourceId(id) });
    return clinicalRead(visit.patientId, 'encounter', visit.id, visit);
  }

  @Get('encounters/:id')
  @ClinicalResource('encounter', 'encounter')
  @ApiOkResponse({ type: WorkspaceDto })
  async workspace(@CurrentTenant() actor: TenantOperation, @Param('id') id: string) {
    const visit = await this.visits.workspace(actor, { encounterId: tenantResourceId(id) });
    return clinicalRead(visit.patientId, 'encounter', visit.id, visit);
  }

  @Post('encounters/:id/close')
  @Require('clinical.write')
  @HttpCode(200)
  @ApiOkResponse({ type: BookingResultDto })
  @ApiResponse({ status: 409, description: 'ENCOUNTER_NOT_SIGNED or INVALID_TRANSITION' })
  close(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @RequestMeta() meta: Meta,
  ) {
    return this.visits.close(actor, tenantResourceId(id), meta);
  }

  @Get('encounters/:id/soap-notes')
  @ClinicalResource('soap_note', 'encounter')
  @ApiOkResponse({ type: [SoapNoteDto] })
  async history(@CurrentTenant() actor: TenantOperation, @Param('id') id: string) {
    const encounterId = tenantResourceId(id);
    const { patientId, notes } = await this.visits.history(actor, encounterId);
    return clinicalRead(patientId, 'soap_note', encounterId, notes);
  }

  @Patch('encounters/:id/soap-note')
  @Require('clinical.write')
  @ApiBody({ type: SoapFieldsDto })
  @ApiHeader(ifMatch)
  @ApiOkResponse({ type: SoapNoteDto })
  @ApiResponse({
    status: 409,
    description: 'VERSION_CONFLICT, NOTE_NOT_DRAFT, or INVALID_TRANSITION',
  })
  @ApiResponse({ status: 428, description: 'VERSION_REQUIRED' })
  saveNote(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Body() body: unknown,
    @Headers('if-match') match: string | undefined,
    @RequestMeta() meta: Meta,
  ) {
    return this.visits.saveNote(
      actor,
      tenantResourceId(id),
      matchDraft(match),
      parseInput(soapInput, body),
      meta,
    );
  }

  @Post('encounters/:id/soap-note/sign')
  @Require('clinical.write')
  @HttpCode(200)
  @ApiHeader(ifMatch)
  @ApiOkResponse({ type: SoapNoteDto })
  @ApiResponse({
    status: 409,
    description: 'VERSION_CONFLICT, NOTE_NOT_DRAFT, or INVALID_TRANSITION',
  })
  @ApiResponse({ status: 428, description: 'VERSION_REQUIRED' })
  signNote(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Headers('if-match') match: string | undefined,
    @RequestMeta() meta: Meta,
  ) {
    return this.visits.signNote(actor, tenantResourceId(id), matchDraft(match), meta);
  }

  @Post('encounters/:id/soap-note/amend')
  @Require('clinical.write')
  @ApiBody({ type: AmendmentDto })
  @ApiCreatedResponse({ type: SoapNoteDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  amend(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Body() body: unknown,
    @RequestMeta() meta: Meta,
  ) {
    return this.visits.amend(
      actor,
      tenantResourceId(id),
      parseInput(amendInput, body).reason,
      meta,
    );
  }

  @Get('encounters/:id/diagnoses')
  @ClinicalResource('diagnosis', 'encounter')
  @ApiOkResponse({ type: [DiagnosisDto] })
  async diagnoses(@CurrentTenant() actor: TenantOperation, @Param('id') id: string) {
    const encounterId = tenantResourceId(id);
    const { patientId, diagnoses } = await this.records.listDiagnoses(actor, encounterId);
    return clinicalRead(patientId, 'diagnosis', encounterId, diagnoses);
  }

  @Post('encounters/:id/diagnoses')
  @Require('clinical.write')
  @ApiBody({ type: DiagnosisInputDto })
  @ApiCreatedResponse({ type: DiagnosisDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  addDiagnosis(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Body() body: unknown,
    @RequestMeta() meta: Meta,
  ) {
    return this.records.addDiagnosis(
      actor,
      tenantResourceId(id),
      parseInput(diagnosisInput, body),
      meta,
    );
  }

  @Patch('encounters/:id/diagnoses/:diagnosisId')
  @Require('clinical.write')
  @ApiBody({ type: DiagnosisUpdateDto })
  @ApiOkResponse({ type: DiagnosisDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  updateDiagnosis(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Param('diagnosisId') diagnosisId: string,
    @Body() body: unknown,
    @RequestMeta() meta: Meta,
  ) {
    return this.records.updateDiagnosis(
      actor,
      tenantResourceId(id),
      tenantResourceId(diagnosisId),
      parseInput(diagnosisUpdateInput, body),
      meta,
    );
  }

  @Get('encounters/:id/prescriptions')
  @ClinicalResource('prescription', 'encounter')
  @ApiOkResponse({ type: [PrescriptionDto] })
  async prescriptions(@CurrentTenant() actor: TenantOperation, @Param('id') id: string) {
    const encounterId = tenantResourceId(id);
    const { patientId, prescriptions } = await this.records.encounterPrescriptions(
      actor,
      encounterId,
    );
    return clinicalRead(patientId, 'prescription', encounterId, prescriptions);
  }

  @Post('encounters/:id/prescriptions')
  @Require('clinical.write')
  @ApiBody({ type: PrescriptionInputDto })
  @ApiCreatedResponse({ type: PrescriptionDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  draftPrescription(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Body() body: unknown,
    @RequestMeta() meta: Meta,
  ) {
    return this.records.savePrescription(
      actor,
      tenantResourceId(id),
      parsePrescriptionInput(body),
      meta,
    );
  }

  @Patch('encounters/:id/prescriptions/:prescriptionId')
  @Require('clinical.write')
  @ApiBody({ type: PrescriptionInputDto })
  @ApiOkResponse({ type: PrescriptionDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  editPrescription(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Param('prescriptionId') prescriptionId: string,
    @Body() body: unknown,
    @RequestMeta() meta: Meta,
  ) {
    return this.records.savePrescription(
      actor,
      tenantResourceId(id),
      parsePrescriptionInput(body),
      meta,
      tenantResourceId(prescriptionId),
    );
  }

  @Post('encounters/:id/prescriptions/:prescriptionId/:action')
  @Require('clinical.write')
  @HttpCode(200)
  @ApiParam({ name: 'action', enum: ['sign', 'cancel', 'complete'] })
  @ApiOkResponse({ type: PrescriptionStateDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION or ENCOUNTER_CLOSED' })
  changePrescription(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Param('prescriptionId') prescriptionId: string,
    @Param('action') action: string,
    @RequestMeta() meta: Meta,
  ) {
    const target =
      action === 'sign'
        ? 'active'
        : action === 'cancel'
          ? 'cancelled'
          : action === 'complete'
            ? 'completed'
            : invalidTransition();
    return this.records.transitionPrescription(
      actor,
      tenantResourceId(id),
      tenantResourceId(prescriptionId),
      target,
      meta,
    );
  }

  @Get('patients/:id/chart')
  @ClinicalResource('chart', 'patient')
  @ApiOkResponse({ type: ChartDto })
  async chart(@CurrentTenant() actor: TenantOperation, @Param('id') id: string) {
    const patientId = tenantResourceId(id);
    return clinicalRead(patientId, 'chart', patientId, await this.records.chart(actor, patientId));
  }

  @Get('patients/:id/chart/lab-results')
  @ClinicalResource('chart', 'patient')
  @ApiQuery({ name: 'cursor', required: false, type: String, description: 'Opaque page cursor' })
  @ApiOkResponse({ type: ChartLabPageDto })
  @ApiResponse({ status: 400, description: 'INVALID_CURSOR' })
  async chartLabs(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Query('cursor') cursor: unknown,
  ) {
    const patientId = tenantResourceId(id);
    const page = await this.records.olderLabs(actor, patientId, cursor);
    return clinicalRead(patientId, 'chart', patientId, page);
  }

  @Get('patients/:id/chart/visits')
  @ClinicalResource('chart', 'patient')
  @ApiQuery({ name: 'cursor', required: false, type: String, description: 'Opaque page cursor' })
  @ApiOkResponse({ type: ChartVisitPageDto })
  @ApiResponse({ status: 400, description: 'INVALID_CURSOR' })
  async chartVisits(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Query('cursor') cursor: unknown,
  ) {
    const patientId = tenantResourceId(id);
    const page = await this.records.olderVisits(actor, patientId, cursor);
    return clinicalRead(patientId, 'chart', patientId, page);
  }

  @Post('patients/:id/allergies')
  @Require('clinical.allergy.write')
  @ApiBody({ type: AllergyInputDto })
  @ApiCreatedResponse({ type: AllergyDto })
  addAllergy(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Body() body: unknown,
    @RequestMeta() meta: Meta,
  ) {
    return this.records.saveAllergy(
      actor,
      tenantResourceId(id),
      parseInput(allergyInput, body),
      meta,
    );
  }

  @Patch('patients/:id/allergies/:allergyId')
  @Require('clinical.allergy.write')
  @ApiBody({ type: AllergyInputDto })
  @ApiOkResponse({ type: AllergyDto })
  editAllergy(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Param('allergyId') allergyId: string,
    @Body() body: unknown,
    @RequestMeta() meta: Meta,
  ) {
    return this.records.saveAllergy(
      actor,
      tenantResourceId(id),
      parseInput(allergyInput, body),
      meta,
      tenantResourceId(allergyId),
    );
  }
}

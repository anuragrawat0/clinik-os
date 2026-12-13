import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiParam, ApiResponse } from '@nestjs/swagger';
import { HideFromPlatformAdmin, Require, tenantResourceId } from '../../core/access/access';
import { ClinicalResource, type ClinicalReadRequest } from '../../core/access/clinical-read-access';
import {
  clinicalRead,
  clinicalReadCollection,
  ClinicalReadInterceptor,
} from '../../core/access/clinical-read.interceptor';
import { parseInput } from '../../core/errors/http-validation';
import {
  CurrentTenant,
  type TenantOperation,
} from '../../core/tenancy-context/request-transaction';
import {
  correctionInput,
  labOrderInput,
  labResultInput,
  parseLabResult,
  summaryInput,
} from './lab-input';
import {
  CorrectionInputDto,
  LabOrderDto,
  LabOrderIdDto,
  LabOrderInputDto,
  LabOrderStateDto,
  LabResultInputDto,
  LabStatusDto,
  ObservationDto,
  OpenVisitDto,
  SummaryDto,
  SummaryInputDto,
} from './lab.dto';
import { LabService } from './lab.service';
import { VisitSummaryService } from './visit-summary.service';

type Params = { id: string; orderId: string; testId: string; resultId: string };
const meta = ({ id }: ClinicalReadRequest) => ({ requestId: id });
const resultPath = 'encounters/:id/lab-orders/:orderId/tests/:testId/results';

@ApiParam({ name: 'orgId', type: String, format: 'uuid' })
@ApiResponse({ status: 400, description: 'INVALID_REQUEST' })
@ApiResponse({ status: 403, description: 'FORBIDDEN' })
@ApiResponse({ status: 404, description: 'NOT_FOUND' })
@ApiResponse({ status: 503, description: 'SERVICE_UNAVAILABLE' })
@HideFromPlatformAdmin()
@UseInterceptors(ClinicalReadInterceptor)
@Controller('orgs/:orgId')
export class LabController {
  constructor(
    @Inject(LabService) private readonly labs: LabService,
    @Inject(VisitSummaryService) private readonly summaries: VisitSummaryService,
  ) {}

  @Get('encounters/:id/lab-orders')
  @Require('clinical.read')
  @ClinicalResource('lab_order', 'encounter')
  @ApiOkResponse({ type: [LabOrderDto] })
  async orders(@CurrentTenant() actor: TenantOperation, @Param('id') id: string) {
    const encounterId = tenantResourceId(id);
    const { patientId, orders } = await this.labs.list(actor, encounterId);
    return clinicalRead(patientId, 'lab_order', encounterId, orders);
  }

  @Get('appointments/:id/lab-status')
  @Require('lab.order.read')
  @ClinicalResource('lab_status', 'appointment')
  @ApiOkResponse({ type: [LabStatusDto] })
  async status(@CurrentTenant() actor: TenantOperation, @Param('id') id: string) {
    const appointmentId = tenantResourceId(id);
    const { patientId, orders } = await this.labs.statusForAppointment(actor, appointmentId);
    return clinicalRead(patientId, 'lab_status', appointmentId, orders);
  }

  @Post('encounters/:id/lab-orders')
  @Require('clinical.write')
  @ApiBody({ type: LabOrderInputDto })
  @ApiCreatedResponse({ type: LabOrderIdDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  create(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: ClinicalReadRequest,
  ) {
    return this.labs.create(
      actor,
      tenantResourceId(id),
      parseInput(labOrderInput, body),
      meta(req),
    );
  }

  @Post('encounters/:id/lab-orders/:orderId/cancel')
  @Require('clinical.write')
  @HttpCode(200)
  @ApiOkResponse({ type: LabOrderStateDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  cancel(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Param('orderId') orderId: string,
    @Req() req: ClinicalReadRequest,
  ) {
    return this.labs.setOrderStatus(
      actor,
      tenantResourceId(id),
      tenantResourceId(orderId),
      'cancelled',
      meta(req),
    );
  }

  @Post('encounters/:id/lab-orders/:orderId/collect')
  @Require('clinical.write')
  @HttpCode(200)
  @ApiOkResponse({ type: LabOrderStateDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  collect(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Param('orderId') orderId: string,
    @Req() req: ClinicalReadRequest,
  ) {
    return this.labs.setOrderStatus(
      actor,
      tenantResourceId(id),
      tenantResourceId(orderId),
      'specimen_collected',
      meta(req),
    );
  }

  @Post(resultPath)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiParam({ name: 'orderId', type: String, format: 'uuid' })
  @ApiParam({ name: 'testId', type: String, format: 'uuid' })
  @Require('clinical.write')
  @ApiBody({ type: LabResultInputDto })
  @ApiCreatedResponse({ type: ObservationDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_REQUEST with fieldErrors for invalid result fields',
  })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION or FILE_NOT_AVAILABLE' })
  enter(
    @CurrentTenant() actor: TenantOperation,
    @Param() p: Params,
    @Body() body: unknown,
    @Req() req: ClinicalReadRequest,
  ) {
    return this.labs.enter(
      actor,
      tenantResourceId(p.id),
      tenantResourceId(p.orderId),
      tenantResourceId(p.testId),
      parseLabResult(labResultInput, body),
      meta(req),
    );
  }

  @Post(`${resultPath}/:resultId/correct`)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiParam({ name: 'orderId', type: String, format: 'uuid' })
  @ApiParam({ name: 'testId', type: String, format: 'uuid' })
  @ApiParam({ name: 'resultId', type: String, format: 'uuid' })
  @Require('clinical.write')
  @ApiBody({ type: CorrectionInputDto })
  @ApiCreatedResponse({ type: ObservationDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_REQUEST with fieldErrors for invalid result fields',
  })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION or FILE_NOT_AVAILABLE' })
  correct(
    @CurrentTenant() actor: TenantOperation,
    @Param() p: Params,
    @Body() body: unknown,
    @Req() req: ClinicalReadRequest,
  ) {
    return this.labs.correct(
      actor,
      tenantResourceId(p.id),
      tenantResourceId(p.orderId),
      tenantResourceId(p.testId),
      tenantResourceId(p.resultId),
      parseLabResult(correctionInput, body),
      meta(req),
    );
  }

  @Post(`${resultPath}/:resultId/release`)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiParam({ name: 'orderId', type: String, format: 'uuid' })
  @ApiParam({ name: 'testId', type: String, format: 'uuid' })
  @ApiParam({ name: 'resultId', type: String, format: 'uuid' })
  @Require('clinical.write')
  @HttpCode(200)
  @ApiOkResponse({ type: ObservationDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  release(
    @CurrentTenant() actor: TenantOperation,
    @Param() p: Params,
    @Req() req: ClinicalReadRequest,
  ) {
    return this.labs.release(
      actor,
      tenantResourceId(p.id),
      tenantResourceId(p.orderId),
      tenantResourceId(p.testId),
      tenantResourceId(p.resultId),
      meta(req),
    );
  }

  @Get('encounters/:id/patient-summary')
  @Require('clinical.released.read')
  @ClinicalResource('visit_summary', 'encounter')
  @ApiOkResponse({ type: SummaryDto })
  async summary(@CurrentTenant() actor: TenantOperation, @Param('id') id: string) {
    const encounterId = tenantResourceId(id);
    const { patientId, summary } = await this.summaries.read(actor, encounterId);
    return clinicalRead(patientId, 'visit_summary', encounterId, summary);
  }

  @Patch('encounters/:id/patient-summary')
  @Require('clinical.write')
  @ApiBody({ type: SummaryInputDto })
  @ApiOkResponse({ type: SummaryDto })
  @ApiResponse({ status: 409, description: 'SUMMARY_RELEASED or INVALID_TRANSITION' })
  write(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: ClinicalReadRequest,
  ) {
    return this.summaries.write(
      actor,
      tenantResourceId(id),
      meta(req),
      parseInput(summaryInput, body).text,
    );
  }

  @Post('encounters/:id/patient-summary/release')
  @Require('clinical.write')
  @HttpCode(200)
  @ApiOkResponse({ type: SummaryDto })
  @ApiResponse({ status: 409, description: 'SUMMARY_RELEASED or INVALID_TRANSITION' })
  releaseSummary(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Req() req: ClinicalReadRequest,
  ) {
    return this.summaries.write(actor, tenantResourceId(id), meta(req));
  }

  @Get('my-open-visits')
  @Require('clinical.read')
  @ClinicalResource('open_visits', 'collection')
  @ApiOkResponse({ type: [OpenVisitDto] })
  async openVisits(@CurrentTenant() actor: TenantOperation) {
    const rows = await this.summaries.openVisits(actor);
    return clinicalReadCollection(
      'open_visits',
      actor.userId,
      rows.map(({ id, mrn, startedAt, timezone, unsigned }) => ({
        id,
        mrn,
        startedAt,
        timezone,
        unsigned: unsigned !== null,
      })),
      rows.map(({ id, patientId }) => ({ patientId, resourceId: id })),
    );
  }
}

import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiHeader,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { HideFromPlatformAdmin, Require, tenantResourceId } from '../../core/access/access';
import { appointmentStatuses } from '../../core/db/schema/m2c';
import { parseInput } from '../../core/errors/http-validation';
import {
  CurrentTenant,
  type TenantOperation,
} from '../../core/tenancy-context/request-transaction';
import { ClientIpResolver, requestMetaFrom } from '../identity/core';
import {
  AppointmentDto,
  BookingDto,
  BookingResultDto,
  CancellationDto,
  RescheduleDto,
  SeriesBookingDto,
  SeriesCancelledDto,
  SeriesConflictProblemDto,
  SeriesResultDto,
  appointmentQuery,
  bookingInput,
  cancellationInput,
  futureScope,
  keyInput,
  rescheduleInput,
  seriesInput,
  versionInput,
} from './appointment.dto';
import { appointmentManage, appointmentRead, seriesManage } from './appointment-rules';
import { AppointmentService } from './appointment.service';

@ApiTags('appointments')
@ApiCookieAuth()
@ApiParam({ name: 'orgId', type: String, format: 'uuid' })
@ApiResponse({ status: 400, description: 'Invalid request' })
@ApiResponse({ status: 403, description: 'Permission denied' })
@ApiResponse({ status: 404, description: 'Resource unavailable' })
@HideFromPlatformAdmin()
@Controller('orgs/:orgId/appointments')
export class AppointmentController {
  constructor(
    @Inject(AppointmentService) private readonly appointments: AppointmentService,
    @Inject(ClientIpResolver) private readonly ipResolver: ClientIpResolver,
  ) {}

  @Get()
  @Require(appointmentRead)
  @ApiQuery({ name: 'branchId', type: String, format: 'uuid', required: false })
  @ApiQuery({ name: 'doctorId', type: String, format: 'uuid', required: false })
  @ApiQuery({ name: 'patientId', type: String, format: 'uuid', required: false })
  @ApiQuery({ name: 'from', type: String, format: 'date-time' })
  @ApiQuery({ name: 'to', type: String, format: 'date-time' })
  @ApiQuery({ name: 'status', enum: appointmentStatuses, required: false })
  @ApiOkResponse({ type: [AppointmentDto] })
  list(@CurrentTenant() actor: TenantOperation, @Query() query: unknown) {
    return this.appointments.list(actor, parseInput(appointmentQuery, query));
  }

  @Get(':id')
  @Require(appointmentRead)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiOkResponse({ type: AppointmentDto })
  get(@CurrentTenant() actor: TenantOperation, @Param('id') id: string) {
    return this.appointments.get(actor, tenantResourceId(id));
  }

  @Post()
  @Require(appointmentManage)
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: '8–128 printable characters' })
  @ApiBody({ type: BookingDto })
  @ApiCreatedResponse({ type: BookingResultDto })
  @ApiResponse({ status: 400, description: 'INVALID_REQUEST or IDEMPOTENCY_KEY_REQUIRED' })
  @ApiResponse({
    status: 409,
    description: 'SLOT_TAKEN, PATIENT_DOUBLE_BOOKED, or OUTSIDE_AVAILABILITY',
  })
  @ApiResponse({
    status: 422,
    description:
      'APPOINTMENT_IN_PAST, IDEMPOTENCY_KEY_REUSED, or inactive or unassigned booking resources',
  })
  async book(
    @CurrentTenant() actor: TenantOperation,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (!key) throw new HttpException({ code: 'IDEMPOTENCY_KEY_REQUIRED' }, 400);
    const result = await this.appointments.book(
      actor,
      parseInput(keyInput, key),
      parseInput(bookingInput, body),
      requestMetaFrom(req, this.ipResolver),
    );
    response.status(result.status);
    return result.body;
  }

  @Post(':id/confirm')
  @Require(appointmentManage)
  @HttpCode(200)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiOkResponse({ type: BookingResultDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  confirm(@CurrentTenant() actor: TenantOperation, @Param('id') id: string, @Req() req: Request) {
    return this.appointments.transition(
      actor,
      tenantResourceId(id),
      'confirmed',
      requestMetaFrom(req, this.ipResolver),
    );
  }

  @Post(':id/check-in')
  @Require('appointment.check_in')
  @HttpCode(200)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiOkResponse({ type: BookingResultDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  checkIn(@CurrentTenant() actor: TenantOperation, @Param('id') id: string, @Req() req: Request) {
    return this.appointments.transition(
      actor,
      tenantResourceId(id),
      'checked_in',
      requestMetaFrom(req, this.ipResolver),
    );
  }

  @Post(':id/no-show')
  @Require('appointment.check_in')
  @HttpCode(200)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiOkResponse({ type: BookingResultDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  noShow(@CurrentTenant() actor: TenantOperation, @Param('id') id: string, @Req() req: Request) {
    return this.appointments.transition(
      actor,
      tenantResourceId(id),
      'no_show',
      requestMetaFrom(req, this.ipResolver),
    );
  }

  @Post(':id/complete')
  @Require('appointment.complete')
  @HttpCode(200)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiOkResponse({ type: BookingResultDto })
  @ApiResponse({ status: 409, description: 'ENCOUNTER_NOT_SIGNED or INVALID_TRANSITION' })
  complete(@CurrentTenant() actor: TenantOperation, @Param('id') id: string, @Req() req: Request) {
    return this.appointments.transition(
      actor,
      tenantResourceId(id),
      'completed',
      requestMetaFrom(req, this.ipResolver),
    );
  }

  @Post(':id/cancel')
  @Require(appointmentManage)
  @HttpCode(200)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiBody({ type: CancellationDto })
  @ApiOkResponse({ type: BookingResultDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  cancel(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const { reasonCode } = parseInput(cancellationInput, body);
    return this.appointments.transition(
      actor,
      tenantResourceId(id),
      'cancelled',
      requestMetaFrom(req, this.ipResolver),
      reasonCode,
    );
  }

  @Post(':id/reschedule')
  @Require(appointmentManage)
  @HttpCode(200)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiHeader({
    name: 'If-Match',
    required: true,
    description: 'Current integer appointment version',
  })
  @ApiBody({ type: RescheduleDto })
  @ApiOkResponse({ type: BookingResultDto })
  @ApiResponse({
    status: 409,
    description:
      'VERSION_CONFLICT, INVALID_TRANSITION, SLOT_TAKEN, PATIENT_DOUBLE_BOOKED, or OUTSIDE_AVAILABILITY',
  })
  @ApiResponse({ status: 428, description: 'VERSION_REQUIRED' })
  @ApiResponse({
    status: 422,
    description: 'APPOINTMENT_IN_PAST or inactive or unassigned booking resources',
  })
  reschedule(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Headers('if-match') match: string | undefined,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    if (!match) throw new HttpException({ code: 'VERSION_REQUIRED' }, 428);
    return this.appointments.reschedule(
      actor,
      tenantResourceId(id),
      parseInput(versionInput, match),
      parseInput(rescheduleInput, body),
      requestMetaFrom(req, this.ipResolver),
    );
  }
}

@ApiTags('appointment series')
@ApiCookieAuth()
@ApiParam({ name: 'orgId', type: String, format: 'uuid' })
@ApiResponse({ status: 400, description: 'Invalid request' })
@ApiResponse({ status: 403, description: 'Permission denied' })
@ApiResponse({ status: 404, description: 'Resource unavailable' })
@HideFromPlatformAdmin()
@Controller('orgs/:orgId/appointment-series')
export class AppointmentSeriesController {
  constructor(
    @Inject(AppointmentService) private readonly appointments: AppointmentService,
    @Inject(ClientIpResolver) private readonly ipResolver: ClientIpResolver,
  ) {}

  @Post()
  @Require(seriesManage)
  @ApiBody({ type: SeriesBookingDto })
  @ApiCreatedResponse({ type: SeriesResultDto })
  @ApiExtraModels(SeriesConflictProblemDto)
  @ApiResponse({ status: 422, description: 'APPOINTMENT_IN_PAST' })
  @ApiResponse({
    status: 409,
    description: 'SERIES_CONFLICT',
    content: {
      'application/problem+json': { schema: { $ref: getSchemaPath(SeriesConflictProblemDto) } },
    },
  })
  create(@CurrentTenant() actor: TenantOperation, @Body() body: unknown, @Req() req: Request) {
    return this.appointments.createSeries(
      actor,
      parseInput(seriesInput, body),
      requestMetaFrom(req, this.ipResolver),
    );
  }

  @Post(':id/cancel')
  @Require(seriesManage)
  @HttpCode(200)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiQuery({ name: 'scope', enum: ['future'] })
  @ApiBody({ type: CancellationDto })
  @ApiOkResponse({ type: SeriesCancelledDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  cancel(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Query() query: unknown,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    parseInput(futureScope, query);
    return this.appointments.cancelSeries(
      actor,
      tenantResourceId(id),
      parseInput(cancellationInput, body).reasonCode,
      requestMetaFrom(req, this.ipResolver),
    );
  }
}

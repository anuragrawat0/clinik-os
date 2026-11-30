import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { HideFromPlatformAdmin, Require, tenantResourceId } from '../../core/access/access';
import { parseInput } from '../../core/errors/http-validation';
import {
  CurrentTenant,
  type TenantOperation,
} from '../../core/tenancy-context/request-transaction';
import { ClientIpResolver, requestMetaFrom } from '../identity/core';
import {
  AvailabilityExceptionDto,
  AvailabilityRuleDto,
  NewExceptionDto,
  ReplaceRulesDto,
  SlotsDto,
  exceptionQueryInput,
  newExceptionInput,
  replaceRulesInput,
  ruleQueryInput,
  slotQueryInput,
} from './availability.dto';
import { AvailabilityService } from './availability.service';
import { bookableModes } from './slot-engine';

@ApiTags('availability')
@ApiCookieAuth()
@ApiParam({ name: 'orgId', type: String, format: 'uuid' })
@ApiParam({ name: 'doctorId', type: String, format: 'uuid' })
@ApiResponse({ status: 400, description: 'Invalid request' })
@ApiResponse({ status: 403, description: 'Permission denied' })
@ApiResponse({ status: 404, description: 'Resource unavailable' })
@ApiResponse({
  status: 422,
  description: 'Doctor inactive, branch inactive, or doctor not assigned at the branch',
})
@HideFromPlatformAdmin()
@Controller('orgs/:orgId/doctors/:doctorId')
export class AvailabilityController {
  constructor(
    @Inject(AvailabilityService) private readonly availability: AvailabilityService,
    @Inject(ClientIpResolver) private readonly ipResolver: ClientIpResolver,
  ) {}

  @Get('availability-rules')
  @Require('schedule.read')
  @ApiQuery({ name: 'branchId', type: String, format: 'uuid' })
  @ApiQuery({ name: 'on', type: String, format: 'date' })
  @ApiOkResponse({ type: [AvailabilityRuleDto] })
  rules(
    @CurrentTenant() actor: TenantOperation,
    @Param('doctorId') doctorId: string,
    @Query() query: unknown,
  ) {
    return this.availability.rules(
      actor,
      tenantResourceId(doctorId),
      parseInput(ruleQueryInput, query),
    );
  }

  @Put('availability-rules')
  @Require('doctor.schedule.manage')
  @HttpCode(204)
  @ApiBody({ type: ReplaceRulesDto })
  @ApiNoContentResponse()
  @ApiResponse({ status: 409, description: 'AVAILABILITY_OVERLAP' })
  @ApiResponse({
    status: 422,
    description:
      'EFFECTIVE_DATE_IN_PAST, BRANCH_INACTIVE, DOCTOR_INACTIVE, or DOCTOR_NOT_AT_BRANCH',
  })
  replaceRules(
    @CurrentTenant() actor: TenantOperation,
    @Param('doctorId') doctorId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.availability.replaceRules(
      actor,
      tenantResourceId(doctorId),
      parseInput(replaceRulesInput, body),
      requestMetaFrom(req, this.ipResolver),
    );
  }

  @Get('availability-exceptions')
  @Require('schedule.read')
  @ApiQuery({ name: 'from', type: String, format: 'date-time', required: false })
  @ApiQuery({ name: 'to', type: String, format: 'date-time', required: false })
  @ApiOkResponse({ type: [AvailabilityExceptionDto] })
  exceptions(
    @CurrentTenant() actor: TenantOperation,
    @Param('doctorId') doctorId: string,
    @Query() query: unknown,
  ) {
    return this.availability.exceptions(
      actor,
      tenantResourceId(doctorId),
      parseInput(exceptionQueryInput, query),
    );
  }

  @Post('availability-exceptions')
  @Require('doctor.schedule.manage')
  @ApiBody({ type: NewExceptionDto })
  @ApiCreatedResponse({ type: AvailabilityExceptionDto })
  createException(
    @CurrentTenant() actor: TenantOperation,
    @Param('doctorId') doctorId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.availability.createException(
      actor,
      tenantResourceId(doctorId),
      parseInput(newExceptionInput, body),
      requestMetaFrom(req, this.ipResolver),
    );
  }

  @Delete('availability-exceptions/:id')
  @Require('doctor.schedule.manage')
  @HttpCode(204)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiNoContentResponse()
  deleteException(
    @CurrentTenant() actor: TenantOperation,
    @Param('doctorId') doctorId: string,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.availability.deleteException(
      actor,
      tenantResourceId(doctorId),
      tenantResourceId(id),
      requestMetaFrom(req, this.ipResolver),
    );
  }
}

@ApiTags('slots')
@ApiCookieAuth()
@ApiParam({ name: 'orgId', type: String, format: 'uuid' })
@ApiParam({ name: 'branchId', type: String, format: 'uuid' })
@HideFromPlatformAdmin()
@Controller('orgs/:orgId/branches/:branchId/slots')
export class SlotsController {
  constructor(@Inject(AvailabilityService) private readonly availability: AvailabilityService) {}

  @Get()
  @Require('slots.read')
  @ApiQuery({ name: 'doctorId', type: String, format: 'uuid' })
  @ApiQuery({ name: 'from', type: String, format: 'date-time' })
  @ApiQuery({ name: 'to', type: String, format: 'date-time' })
  @ApiQuery({ name: 'mode', enum: bookableModes, required: false })
  @ApiOkResponse({ type: SlotsDto })
  @ApiResponse({ status: 400, description: 'Invalid range (maximum 31 days)' })
  @ApiResponse({ status: 403, description: 'Permission denied' })
  @ApiResponse({ status: 404, description: 'Resource unavailable' })
  @ApiResponse({
    status: 422,
    description: 'Doctor inactive, branch inactive, or doctor not assigned at the branch',
  })
  slots(
    @CurrentTenant() actor: TenantOperation,
    @Param('branchId') branchId: string,
    @Query() query: unknown,
  ) {
    return this.availability.slots(
      actor,
      tenantResourceId(branchId),
      parseInput(slotQueryInput, query),
    );
  }
}

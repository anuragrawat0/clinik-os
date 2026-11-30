import { Body, Controller, Get, Inject, Param, Patch, Query, Req } from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { HideFromPlatformAdmin, Require, tenantResourceId } from '../../core/access/access';
import { parseInput } from '../../core/errors/http-validation';
import { CursorPageQueries } from '../../core/pagination/cursor';
import {
  CurrentTenant,
  type TenantOperation,
} from '../../core/tenancy-context/request-transaction';
import { ClientIpResolver, requestMetaFrom } from '../identity/core';
import {
  DoctorDetailDto,
  DoctorDto,
  DoctorPageDto,
  DoctorPatchDto,
  doctorListInput,
  doctorPatchInput,
} from './doctor.dto';
import { DoctorService } from './doctor.service';

@ApiTags('doctors')
@ApiCookieAuth()
@ApiParam({ name: 'orgId', type: String, format: 'uuid' })
@ApiResponse({ status: 403, description: 'Permission denied' })
@ApiResponse({ status: 404, description: 'Resource unavailable' })
@HideFromPlatformAdmin()
@Controller('orgs/:orgId/doctors')
export class DoctorController {
  constructor(
    @Inject(DoctorService) private readonly doctors: DoctorService,
    @Inject(ClientIpResolver) private readonly ipResolver: ClientIpResolver,
  ) {}

  @Get()
  @Require('schedule.read')
  @CursorPageQueries()
  @ApiQuery({ name: 'branchId', type: String, format: 'uuid', required: false })
  @ApiQuery({ name: 'active', type: Boolean, required: false })
  @ApiOkResponse({ type: DoctorPageDto })
  list(@CurrentTenant() actor: TenantOperation, @Query() query: unknown) {
    return this.doctors.list(actor, parseInput(doctorListInput, query));
  }

  @Get(':doctorId')
  @Require('schedule.read')
  @ApiParam({ name: 'doctorId', type: String, format: 'uuid' })
  @ApiOkResponse({ type: DoctorDetailDto })
  get(@CurrentTenant() actor: TenantOperation, @Param('doctorId') id: string) {
    return this.doctors.get(actor, tenantResourceId(id));
  }

  @Patch(':doctorId')
  @Require('doctor.profile.manage', 'doctor.registration.manage')
  @ApiParam({ name: 'doctorId', type: String, format: 'uuid' })
  @ApiBody({ type: DoctorPatchDto })
  @ApiOkResponse({ type: DoctorDto })
  patch(
    @CurrentTenant() actor: TenantOperation,
    @Param('doctorId') id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.doctors.patch(
      actor,
      tenantResourceId(id),
      parseInput(doctorPatchInput, body),
      requestMetaFrom(req, this.ipResolver),
    );
  }
}

import { deactivatePatientInput, markDuplicateInput } from '@clinik/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { HideFromPlatformAdmin, Require, tenantResourceId } from '../../core/access/access';
import { parseInput } from '../../core/errors/http-validation';
import { CursorPageQueries, pageLimit } from '../../core/pagination/cursor';
import {
  CurrentTenant,
  type TenantOperation,
} from '../../core/tenancy-context/request-transaction';
import { ClientIpResolver, requestMetaFrom } from '../identity/core';
import { InsuranceService } from './insurance.service';
import {
  CreatePolicyDto,
  DeactivateDuplicateDto,
  DeactivateReasonDto,
  DuplicatePageDto,
  DuplicateProblemDto,
  MarkDuplicateDto,
  PatchPolicyDto,
  PatientCreateDto,
  PatientDto,
  PatientPageDto,
  PatientPatchDto,
  PatientSearchDto,
  PolicyDto,
  PolicyPageDto,
  duplicateMatchCap,
  policyInput,
  policyPatchInput,
} from './patient.dto';
import { PatientService } from './patient.service';

const pageInput = z.strictObject({ cursor: z.string().optional(), limit: pageLimit });
const patientParam = () => ApiParam({ name: 'patientId', type: String, format: 'uuid' });

@ApiTags('patients')
@ApiCookieAuth()
@ApiParam({ name: 'orgId', type: String, format: 'uuid' })
@ApiResponse({ status: 403, description: 'Permission denied' })
@ApiResponse({ status: 404, description: 'Resource unavailable' })
@HideFromPlatformAdmin()
@Controller('orgs/:orgId')
export class PatientController {
  constructor(
    @Inject(PatientService) private readonly patients: PatientService,
    @Inject(InsuranceService) private readonly insurance: InsuranceService,
    @Inject(ClientIpResolver) private readonly ipResolver: ClientIpResolver,
  ) {}

  @Post('patients/search')
  @HttpCode(200)
  @Require('patient.demographics')
  @ApiBody({ type: PatientSearchDto })
  @ApiOkResponse({ type: PatientPageDto })
  search(@CurrentTenant() actor: TenantOperation, @Body() body: unknown) {
    return this.patients.search(actor, body ?? {});
  }

  @Post('patients')
  @Require('patient.demographics')
  @ApiBody({ type: PatientCreateDto })
  @ApiCreatedResponse({ type: PatientDto })
  @ApiExtraModels(DuplicateProblemDto)
  @ApiConflictResponse({
    description: 'Possible duplicates in this organization',
    content: {
      'application/problem+json': { schema: { $ref: getSchemaPath(DuplicateProblemDto) } },
    },
  })
  create(@CurrentTenant() actor: TenantOperation, @Body() body: unknown, @Req() req: Request) {
    return this.patients.create(actor, body, requestMetaFrom(req, this.ipResolver));
  }

  @Get('patients/:patientId')
  @Require('patient.demographics')
  @patientParam()
  @ApiOkResponse({ type: PatientDto })
  @ApiQuery({ name: 'previewCancellation', required: false, enum: ['true'] })
  get(
    @CurrentTenant() actor: TenantOperation,
    @Param('patientId') id: string,
    @Query('previewCancellation') preview: unknown,
  ) {
    return this.patients.get(
      actor,
      tenantResourceId(id),
      parseInput(z.literal('true').optional(), preview) === 'true',
    );
  }

  @Patch('patients/:patientId')
  @Require('patient.demographics')
  @patientParam()
  @ApiBody({ type: PatientPatchDto })
  @ApiOkResponse({ type: PatientDto })
  patch(
    @CurrentTenant() actor: TenantOperation,
    @Param('patientId') id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.patients.patch(
      actor,
      tenantResourceId(id),
      body,
      requestMetaFrom(req, this.ipResolver),
    );
  }

  @Get('patients/:patientId/possible-duplicates')
  @Require('patient.verify')
  @patientParam()
  @CursorPageQueries(duplicateMatchCap, duplicateMatchCap)
  @ApiOkResponse({ type: DuplicatePageDto })
  possibleDuplicates(
    @CurrentTenant() actor: TenantOperation,
    @Param('patientId') id: string,
    @Query() query: unknown,
  ) {
    const { cursor, limit } = parseInput(pageInput, query);
    return this.patients.possibleDuplicates(actor, tenantResourceId(id), cursor, limit);
  }

  @Post('patients/:patientId/verify')
  @HttpCode(200)
  @Require('patient.verify')
  @patientParam()
  @ApiOkResponse({ type: PatientDto })
  @ApiConflictResponse({ description: 'The patient state changed' })
  verify(
    @CurrentTenant() actor: TenantOperation,
    @Param('patientId') id: string,
    @Req() req: Request,
  ) {
    return this.patients.verify(actor, tenantResourceId(id), requestMetaFrom(req, this.ipResolver));
  }

  @Post('patients/:patientId/mark-duplicate')
  @HttpCode(200)
  @Require('patient.verify')
  @patientParam()
  @ApiBody({ type: MarkDuplicateDto })
  @ApiOkResponse({ type: PatientDto })
  @ApiConflictResponse({ description: 'The patient state changed' })
  markDuplicate(
    @CurrentTenant() actor: TenantOperation,
    @Param('patientId') id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const input = parseInput(markDuplicateInput, body);
    return this.patients.markDuplicate(
      actor,
      tenantResourceId(id),
      input,
      requestMetaFrom(req, this.ipResolver),
    );
  }

  @Post('patients/:patientId/deactivate')
  @HttpCode(200)
  @Require('patient.deactivate')
  @patientParam()
  @ApiExtraModels(DeactivateReasonDto, DeactivateDuplicateDto)
  @ApiBody({
    schema: {
      oneOf: [DeactivateReasonDto, DeactivateDuplicateDto].map((type) => ({
        $ref: getSchemaPath(type),
      })),
    },
  })
  @ApiOkResponse({ type: PatientDto })
  @ApiConflictResponse({ description: 'The patient state changed' })
  deactivate(
    @CurrentTenant() actor: TenantOperation,
    @Param('patientId') id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const input = parseInput(deactivatePatientInput, body);
    return this.patients.deactivate(
      actor,
      tenantResourceId(id),
      input,
      requestMetaFrom(req, this.ipResolver),
    );
  }

  @Post('patients/:patientId/reactivate')
  @HttpCode(200)
  @Require('patient.deactivate')
  @patientParam()
  @ApiOkResponse({ type: PatientDto })
  @ApiConflictResponse({
    description: 'The patient is active, or was not deactivated for an ordinary reason',
  })
  reactivate(
    @CurrentTenant() actor: TenantOperation,
    @Param('patientId') id: string,
    @Req() req: Request,
  ) {
    return this.patients.reactivate(
      actor,
      tenantResourceId(id),
      requestMetaFrom(req, this.ipResolver),
    );
  }

  @Get('patients/:patientId/insurance-policies')
  @Require('patient.demographics')
  @patientParam()
  @CursorPageQueries()
  @ApiOkResponse({ type: PolicyPageDto })
  listPolicies(
    @CurrentTenant() actor: TenantOperation,
    @Param('patientId') id: string,
    @Query() query: unknown,
  ) {
    const { cursor, limit } = parseInput(pageInput, query);
    return this.insurance.list(actor, tenantResourceId(id), cursor, limit);
  }

  @Post('patients/:patientId/insurance-policies')
  @Require('insurance.manage')
  @patientParam()
  @ApiBody({ type: CreatePolicyDto })
  @ApiCreatedResponse({ type: PolicyDto })
  @ApiConflictResponse({ description: 'An active primary policy already exists' })
  createPolicy(
    @CurrentTenant() actor: TenantOperation,
    @Param('patientId') id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.insurance.create(
      actor,
      tenantResourceId(id),
      parseInput(policyInput, body),
      requestMetaFrom(req, this.ipResolver),
    );
  }

  @Patch('insurance-policies/:policyId')
  @Require('insurance.manage')
  @ApiParam({ name: 'policyId', type: String, format: 'uuid' })
  @ApiBody({ type: PatchPolicyDto })
  @ApiOkResponse({ type: PolicyDto })
  @ApiConflictResponse({ description: 'An active primary policy already exists' })
  patchPolicy(
    @CurrentTenant() actor: TenantOperation,
    @Param('policyId') id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.insurance.patch(
      actor,
      tenantResourceId(id),
      parseInput(policyPatchInput, body),
      requestMetaFrom(req, this.ipResolver),
    );
  }
}

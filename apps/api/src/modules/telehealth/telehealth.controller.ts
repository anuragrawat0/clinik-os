import {
  applyDecorators,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { HideFromPlatformAdmin, Require, tenantResourceId } from '../../core/access/access';
import { ClinicalResource } from '../../core/access/clinical-read-access';
import { ClinicalReadInterceptor, clinicalRead } from '../../core/access/clinical-read.interceptor';
import { CurrentAuth } from '../../core/auth';
import {
  CurrentTenant,
  type TenantOperation,
} from '../../core/tenancy-context/request-transaction';
import { ClinicalRecordsService } from '../emr/clinical-records.service';
import { ChartDto, ChartLabPageDto, ChartVisitPageDto } from '../emr/emr.dto';
import {
  ChatInputDto,
  ChatMessageDto,
  ChatPageDto,
  VideoTokenDto,
  VideoVisitDto,
} from './telehealth.dto';
import { TelehealthService } from './telehealth.service';

type RequestWithId = Request & { id: string };

const portalSessionParams = () =>
  applyDecorators(
    ApiParam({ name: 'clinicId', type: String, format: 'uuid' }),
    ApiParam({ name: 'id', type: String, format: 'uuid' }),
  );

@ApiTags('telehealth')
@ApiParam({ name: 'orgId', type: String, format: 'uuid' })
@ApiParam({ name: 'id', type: String, format: 'uuid' })
@ApiResponse({ status: 403, description: 'FORBIDDEN' })
@ApiResponse({ status: 404, description: 'NOT_FOUND' })
@HideFromPlatformAdmin()
@Require('telehealth.participate')
@Controller('orgs/:orgId')
export class TelehealthController {
  constructor(
    @Inject(TelehealthService) private readonly video: TelehealthService,
    @Inject(ClinicalRecordsService) private readonly records: ClinicalRecordsService,
  ) {}

  @Get('appointments/:id/video-session')
  @ApiOkResponse({ type: VideoVisitDto })
  room(@CurrentTenant() actor: TenantOperation, @Param('id') id: string) {
    return this.video.room(actor, { appointmentId: tenantResourceId(id) }, 'Doctor');
  }

  @Post('video-sessions/:id/token')
  @HttpCode(200)
  @ApiOkResponse({ type: VideoTokenDto })
  @ApiResponse({ status: 409, description: 'VIDEO_WINDOW_CLOSED or VIDEO_SESSION_UNAVAILABLE' })
  @ApiResponse({ status: 503, description: 'DAILY_UNAVAILABLE or SERVICE_UNAVAILABLE' })
  async token(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Req() req: RequestWithId,
  ) {
    const session = await this.video.prepareToken(actor, tenantResourceId(id), 'Doctor');
    const response: VideoTokenDto = { roomUrl: null };
    actor.afterCommit(async () => {
      const { orgId, userId, roles } = actor;
      response.roomUrl = (
        await this.video.mint(orgId, userId, roles, session, 'Doctor', req.id)
      ).roomUrl;
    });
    return response;
  }

  @Post('video-sessions/:id/end')
  @Require('telehealth.consult')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiResponse({ status: 503, description: 'DAILY_UNAVAILABLE or SERVICE_UNAVAILABLE' })
  end(@CurrentTenant() actor: TenantOperation, @Param('id') id: string, @Req() req: RequestWithId) {
    return this.video.end(actor, tenantResourceId(id), req.id);
  }

  @Get('video-sessions/:id/chart')
  @Require('telehealth.consult')
  @ClinicalResource('chart', 'video_session')
  @UseInterceptors(ClinicalReadInterceptor)
  @ApiOkResponse({ type: ChartDto })
  async chart(@CurrentTenant() actor: TenantOperation, @Param('id') id: string) {
    const sessionId = tenantResourceId(id);
    const patientId = await this.video.chartPatient(actor, sessionId);
    return clinicalRead(patientId, 'chart', sessionId, await this.records.chart(actor, patientId));
  }

  @Get('video-sessions/:id/chart/lab-results')
  @Require('telehealth.consult')
  @ClinicalResource('chart', 'video_session')
  @UseInterceptors(ClinicalReadInterceptor)
  @ApiQuery({ name: 'cursor', required: false, type: String, description: 'Opaque page cursor' })
  @ApiOkResponse({ type: ChartLabPageDto })
  @ApiResponse({ status: 400, description: 'INVALID_CURSOR' })
  async chartLabs(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Query('cursor') cursor: unknown,
  ) {
    const sessionId = tenantResourceId(id);
    const patientId = await this.video.chartPatient(actor, sessionId);
    const page = await this.records.olderLabs(actor, patientId, cursor);
    return clinicalRead(patientId, 'chart', sessionId, page);
  }

  @Get('video-sessions/:id/chart/visits')
  @Require('telehealth.consult')
  @ClinicalResource('chart', 'video_session')
  @UseInterceptors(ClinicalReadInterceptor)
  @ApiQuery({ name: 'cursor', required: false, type: String, description: 'Opaque page cursor' })
  @ApiOkResponse({ type: ChartVisitPageDto })
  @ApiResponse({ status: 400, description: 'INVALID_CURSOR' })
  async chartVisits(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Query('cursor') cursor: unknown,
  ) {
    const sessionId = tenantResourceId(id);
    const patientId = await this.video.chartPatient(actor, sessionId);
    const page = await this.records.olderVisits(actor, patientId, cursor);
    return clinicalRead(patientId, 'chart', sessionId, page);
  }

  @Get('video-sessions/:id/messages')
  @ClinicalResource('consultation_messages', 'video_session')
  @UseInterceptors(ClinicalReadInterceptor)
  @ApiQuery({ name: 'after', required: false, type: String })
  @ApiOkResponse({ type: ChatPageDto })
  @ApiResponse({ status: 400, description: 'INVALID_CURSOR' })
  @ApiResponse({ status: 409, description: 'VIDEO_WINDOW_CLOSED' })
  async messages(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Query('after') after: unknown,
    @Req() req: RequestWithId,
  ) {
    const sessionId = tenantResourceId(id);
    const { patientId, page } = await this.video.messages(actor, sessionId, 'Doctor', after);
    return clinicalRead(
      patientId,
      'consultation_messages',
      sessionId,
      page,
      req.method === 'GET' && page.items.length > 0,
    );
  }

  @Post('video-sessions/:id/messages')
  @ApiBody({ type: ChatInputDto })
  @ApiCreatedResponse({ type: ChatMessageDto })
  @ApiResponse({ status: 409, description: 'VIDEO_WINDOW_CLOSED or VIDEO_SESSION_UNAVAILABLE' })
  @ApiResponse({ status: 400, description: 'INVALID_REQUEST' })
  send(@CurrentTenant() actor: TenantOperation, @Param('id') id: string, @Body() body: unknown) {
    return this.video.send(actor, tenantResourceId(id), 'Doctor', body);
  }
}

type PortalAuth = { userId: string };

@ApiTags('portal')
@ApiResponse({ status: 401, description: 'UNAUTHENTICATED' })
@ApiResponse({ status: 404, description: 'NOT_FOUND' })
@HideFromPlatformAdmin()
@Require('portal.video.read')
@Controller('portal')
export class PortalVideoController {
  constructor(@Inject(TelehealthService) private readonly video: TelehealthService) {}

  @Get('video-visits')
  @ApiOkResponse({ type: [VideoVisitDto] })
  visits(@CurrentAuth() auth: PortalAuth, @Req() req: RequestWithId) {
    return this.video.portalVisits(auth.userId, req.id);
  }

  @Get('clinics/:clinicId/video-sessions/:id')
  @portalSessionParams()
  @ApiOkResponse({ type: VideoVisitDto })
  async room(
    @CurrentAuth() auth: PortalAuth,
    @Param('clinicId') clinicId: string,
    @Param('id') id: string,
    @Req() req: RequestWithId,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { view, revision } = await this.video.portal(
      tenantResourceId(clinicId),
      auth.userId,
      (actor) =>
        this.video.portalRoom(actor, tenantResourceId(id), req.id, req.header('X-Visit-Revision')),
    );
    res.setHeader('X-Visit-Revision', revision);
    return view;
  }

  @Post('clinics/:clinicId/video-sessions/:id/token')
  @portalSessionParams()
  @HttpCode(200)
  @ApiOkResponse({ type: VideoTokenDto })
  @ApiResponse({ status: 409, description: 'VIDEO_WINDOW_CLOSED or VIDEO_SESSION_UNAVAILABLE' })
  @ApiResponse({ status: 503, description: 'DAILY_UNAVAILABLE or SERVICE_UNAVAILABLE' })
  async token(
    @CurrentAuth() auth: PortalAuth,
    @Param('clinicId') clinicId: string,
    @Param('id') id: string,
    @Req() req: RequestWithId,
  ) {
    const orgId = tenantResourceId(clinicId);
    const session = await this.video.portal(orgId, auth.userId, (actor) =>
      this.video.prepareToken(actor, tenantResourceId(id), 'Patient'),
    );
    return this.video.mint(orgId, auth.userId, [], session, 'Patient', req.id);
  }

  @Get('clinics/:clinicId/video-sessions/:id/messages')
  @portalSessionParams()
  @ApiQuery({ name: 'after', required: false, type: String })
  @ApiOkResponse({ type: ChatPageDto })
  @ApiResponse({ status: 400, description: 'INVALID_CURSOR' })
  @ApiResponse({ status: 409, description: 'VIDEO_WINDOW_CLOSED' })
  messages(
    @CurrentAuth() auth: PortalAuth,
    @Param('clinicId') clinicId: string,
    @Param('id') id: string,
    @Query('after') after: unknown,
    @Req() req: RequestWithId,
  ) {
    return this.video.portal(
      tenantResourceId(clinicId),
      auth.userId,
      async (actor) =>
        (
          await this.video.messages(
            actor,
            tenantResourceId(id),
            'Patient',
            after,
            req.method === 'GET' ? req.id : undefined,
          )
        ).page,
    );
  }

  @Post('clinics/:clinicId/video-sessions/:id/messages')
  @portalSessionParams()
  @ApiBody({ type: ChatInputDto })
  @ApiCreatedResponse({ type: ChatMessageDto })
  @ApiResponse({ status: 409, description: 'VIDEO_WINDOW_CLOSED or VIDEO_SESSION_UNAVAILABLE' })
  @ApiResponse({ status: 400, description: 'INVALID_REQUEST' })
  send(
    @CurrentAuth() auth: PortalAuth,
    @Param('clinicId') clinicId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.video.portal(tenantResourceId(clinicId), auth.userId, (actor) =>
      this.video.send(actor, tenantResourceId(id), 'Patient', body),
    );
  }
}

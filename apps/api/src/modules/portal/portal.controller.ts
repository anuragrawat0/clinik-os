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
  ApiAcceptedResponse,
  ApiBody,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { and, desc, eq, gt, inArray, asc, ne } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { HideFromPlatformAdmin, Require, tenantResourceId } from '../../core/access/access';
import { CurrentAuth, Public, readSessionCookie } from '../../core/auth';
import { CLOCK, type Clock } from '../../core/clock/clock';
import { branches } from '../../core/db/schema/m1a';
import { doctors } from '../../core/db/schema/m2a';
import { appointments as a, appointmentModes } from '../../core/db/schema/m2c';
import { videoSessions } from '../../core/db/schema/m4';
import { parseInput } from '../../core/errors/http-validation';
import { PortalBillingService, PortalInvoiceDto } from '../billing';
import { FilesService } from '../files';
import { ClientIpResolver, requestMetaFrom, type SessionContext } from '../identity/core';
import {
  AppointmentService,
  AvailabilityService,
  BookingResultDto,
  bookingInput,
  keyInput,
  slotQueryInput,
  canPatientCancel,
} from '../scheduling';
import { PortalAccess, type Profile } from './portal-access';
import { RegistrationService, bookableDoctors } from './registration.service';
import {
  AcceptedDto,
  ClinicDirectoryDto,
  LinkedProfileDto,
  PortalAppointmentDto,
  PortalBookingDto,
  PortalDiagnosisDto,
  PortalPrescriptionDto,
  PortalLabDto,
  PortalReportDto,
  PortalSlotsDto,
  PortalVisitDto,
  RegisterDto,
} from './portal.dto';
import * as records from './records';

const profileParam = ApiParam({
  name: 'patientId',
  type: String,
  description: 'Session-specific selector from GET /portal/profiles',
});
const slugParam = ApiParam({ name: 'slug', type: String });
const idParam = ApiParam({ name: 'id', type: String, format: 'uuid' });
const portalBooking = bookingInput.pick({
  branchId: true,
  doctorId: true,
  visitMode: true,
  startsAt: true,
});
type ReqId = Request & { id: string };

@ApiTags('portal')
@Controller('portal/orgs/:slug')
@slugParam
@Public()
export class RegistrationController {
  constructor(
    @Inject(RegistrationService) private readonly registration: RegistrationService,
    @Inject(ClientIpResolver) private readonly ips: ClientIpResolver,
  ) {}
  @Get()
  @ApiOkResponse({ type: ClinicDirectoryDto })
  directory(@Param('slug') slug: string) {
    return this.registration.directory(slug);
  }
  @Post('register')
  @HttpCode(202)
  @ApiBody({ type: RegisterDto })
  @ApiAcceptedResponse({ type: AcceptedDto })
  @ApiResponse({
    status: 429,
    description: 'RATE_LIMITED',
    headers: { 'Retry-After': { schema: { type: 'integer' } } },
  })
  @ApiResponse({ status: 422, description: 'Password policy rejected the password' })
  async register(
    @Param('slug') slug: string,
    @Body() input: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.registration.register(
      slug,
      input,
      requestMetaFrom(req, this.ips),
      readSessionCookie(req),
    );
    if (result.retryAfterSec !== undefined) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      throw new HttpException({ code: 'RATE_LIMITED' }, 429);
    }
    // Keep the internal request ID for diagnostics, omit variable headers on D64 responses.
    res.removeHeader('X-Request-Id');
    res.sendDate = false;
    return result;
  }
}

@ApiTags('portal')
@ApiCookieAuth()
@ApiResponse({ status: 404, description: 'NOT_FOUND' })
@HideFromPlatformAdmin()
@Controller('portal')
export class PortalController {
  constructor(
    @Inject(PortalAccess) private readonly access: PortalAccess,
    @Inject(AppointmentService) private readonly appointments: AppointmentService,
    @Inject(AvailabilityService) private readonly availability: AvailabilityService,
    @Inject(PortalBillingService) private readonly bills: PortalBillingService,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Get('profiles')
  @Require('portal.profile.read')
  @ApiOkResponse({ type: [LinkedProfileDto] })
  profiles(@CurrentAuth() auth: SessionContext, @Req() req: ReqId) {
    return this.access.profiles(auth, req.id);
  }

  @Get('orgs/:slug/branches/:branchId/slots')
  @Require('portal.appointment.read')
  @slugParam
  @ApiParam({ name: 'branchId', type: String })
  @ApiQuery({ name: 'doctorId', type: String })
  @ApiQuery({ name: 'from', type: String })
  @ApiQuery({ name: 'to', type: String })
  @ApiQuery({ name: 'mode', enum: appointmentModes, required: false })
  @ApiOkResponse({ type: PortalSlotsDto })
  slots(
    @CurrentAuth() auth: SessionContext,
    @Param('slug') slug: string,
    @Param('branchId') branchId: string,
    @Query() query: unknown,
    @Req() req: ReqId,
  ) {
    return this.access.one(auth, { slug }, async (p) => {
      const roster = await bookableDoctors(p.tx, p.orgId);
      if (!roster.some((d) => d.branchId === branchId))
        throw new HttpException({ code: 'NOT_FOUND' }, 404);
      const input = parseInput(slotQueryInput, query);
      const doctor = roster.find((d) => d.branchId === branchId && d.id === input.doctorId);
      if (!doctor) throw new HttpException({ code: 'NOT_FOUND' }, 404);
      const slots = await this.availability.freeSlots(p, doctor, branchId, doctor.timezone, input);
      if (slots.length) await this.access.read(p, 'slots', req.id);
      return {
        items: slots.map(({ startsAt, endsAt, visitModes }) => ({ startsAt, endsAt, visitModes })),
      };
    });
  }

  @Get('profiles/:patientId/appointments')
  @Require('portal.appointment.read')
  @profileParam
  @ApiQuery({ name: 'upcoming', type: Boolean, required: false })
  @ApiOkResponse({ type: [PortalAppointmentDto] })
  list(
    @CurrentAuth() auth: SessionContext,
    @Param('patientId') reference: string,
    @Query() query: unknown,
    @Req() req: ReqId,
  ) {
    return this.access.one(auth, { reference }, async (p) => {
      const { upcoming } = parseInput(
        z.strictObject({ upcoming: z.enum(['', 'true', 'false']).optional() }),
        query,
      );
      const future = upcoming !== undefined && upcoming !== 'false';
      const now = this.clock.now();
      const rows = await p.tx
        .select({
          id: a.id,
          branch: branches.name,
          doctor: doctors.displayName,
          timezone: branches.timezone,
          startsAt: a.startsAt,
          endsAt: a.endsAt,
          status: a.status,
          visitMode: a.visitMode,
          sessionId: videoSessions.id,
        })
        .from(a)
        .innerJoin(branches, and(eq(branches.organizationId, p.orgId), eq(branches.id, a.branchId)))
        .innerJoin(doctors, and(eq(doctors.organizationId, p.orgId), eq(doctors.id, a.doctorId)))
        .leftJoin(
          videoSessions,
          and(
            eq(videoSessions.organizationId, p.orgId),
            eq(videoSessions.appointmentId, a.id),
            eq(a.visitMode, 'video'),
            ne(videoSessions.status, 'ended'),
          ),
        )
        .where(
          and(
            eq(a.organizationId, p.orgId),
            eq(a.patientId, p.patientId),
            future
              ? and(
                  gt(a.endsAt, now),
                  inArray(a.status, ['scheduled', 'confirmed', 'checked_in', 'in_progress']),
                )
              : undefined,
          ),
        )
        .orderBy(future ? asc(a.startsAt) : desc(a.startsAt), a.id);
      if (rows.length) await this.access.read(p, 'appointments', req.id);
      return rows.map((row) => ({
        ...row,
        sessionId:
          p.verified && ['scheduled', 'confirmed', 'checked_in', 'in_progress'].includes(row.status)
            ? row.sessionId
            : null,
        clinicId: p.orgId,
        canCancel: canPatientCancel(row, now),
      }));
    });
  }

  @Post('profiles/:patientId/appointments')
  @Require('portal.appointment.book')
  @profileParam
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: PortalBookingDto })
  @ApiCreatedResponse({ type: BookingResultDto })
  @ApiResponse({ status: 400, description: 'IDEMPOTENCY_KEY_REQUIRED or INVALID_REQUEST' })
  @ApiResponse({
    status: 409,
    description: 'SLOT_TAKEN, PATIENT_DOUBLE_BOOKED or OUTSIDE_AVAILABILITY',
  })
  @ApiResponse({
    status: 422,
    description: 'APPOINTMENT_IN_PAST or IDEMPOTENCY_KEY_REUSED or PENDING_BOOKING_LIMIT',
  })
  book(
    @CurrentAuth() auth: SessionContext,
    @Param('patientId') reference: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: unknown,
    @Req() req: ReqId,
  ) {
    return this.access.one(
      auth,
      { reference },
      async (p) => {
        if (!key) throw new HttpException({ code: 'IDEMPOTENCY_KEY_REQUIRED' }, 400);
        const result = await this.appointments.bookForPatient(
          p,
          parseInput(keyInput, key),
          parseInput(portalBooking, body),
          { requestId: req.id },
        );
        return result.body;
      },
      true,
    );
  }

  @Post('appointments/:id/cancel')
  @HttpCode(200)
  @Require('portal.appointment.cancel')
  @idParam
  @ApiOkResponse({ type: BookingResultDto })
  @ApiResponse({ status: 422, description: 'CANCELLATION_WINDOW_CLOSED' })
  cancel(
    @CurrentAuth() auth: SessionContext,
    @Param('id') id: string,
    @Req() req: ReqId,
    @Body() body: unknown,
  ) {
    const appointmentId = tenantResourceId(id);
    return this.access.one(
      auth,
      { appointmentId },
      (p) => {
        parseInput(z.strictObject({}), body ?? {});
        return this.appointments.cancelForPatient(p, appointmentId, { requestId: req.id });
      },
      true,
    );
  }

  private read<T>(
    auth: SessionContext,
    reference: string,
    req: ReqId,
    resource: string,
    query: (p: Profile) => PromiseLike<T[]>,
  ) {
    return this.access.one(auth, { reference }, async (p) => {
      if (!p.verified) return [];
      const rows = await query(p);
      if (rows.length) await this.access.read(p, resource, req.id);
      return rows;
    });
  }

  @Get('profiles/:patientId/visits')
  @Require('portal.record.read')
  @profileParam
  @ApiOkResponse({ type: [PortalVisitDto] })
  visits(
    @CurrentAuth() auth: SessionContext,
    @Param('patientId') reference: string,
    @Req() req: ReqId,
  ) {
    return this.read(auth, reference, req, 'visits', records.visits);
  }

  @Get('profiles/:patientId/diagnoses')
  @Require('portal.record.read')
  @profileParam
  @ApiOkResponse({ type: [PortalDiagnosisDto] })
  diagnoses(
    @CurrentAuth() auth: SessionContext,
    @Param('patientId') reference: string,
    @Req() req: ReqId,
  ) {
    return this.read(auth, reference, req, 'diagnoses', records.diagnoses);
  }

  @Get('profiles/:patientId/prescriptions')
  @Require('portal.record.read')
  @profileParam
  @ApiOkResponse({ type: [PortalPrescriptionDto] })
  prescriptions(
    @CurrentAuth() auth: SessionContext,
    @Param('patientId') reference: string,
    @Req() req: ReqId,
  ) {
    return this.read(auth, reference, req, 'prescriptions', records.prescriptions);
  }

  @Get('profiles/:patientId/lab-results')
  @Require('portal.record.read')
  @profileParam
  @ApiOkResponse({ type: [PortalLabDto] })
  labs(
    @CurrentAuth() auth: SessionContext,
    @Param('patientId') reference: string,
    @Req() req: ReqId,
  ) {
    return this.read(auth, reference, req, 'labs', records.labs);
  }

  @Get('profiles/:patientId/invoices')
  @Require('portal.billing.read')
  @profileParam
  @ApiOkResponse({ type: [PortalInvoiceDto] })
  invoices(
    @CurrentAuth() auth: SessionContext,
    @Param('patientId') reference: string,
    @Req() req: ReqId,
  ) {
    return this.read(auth, reference, req, 'invoices', (p) =>
      this.bills.history(p.tx, p.orgId, p.userId, p.patientId),
    );
  }

  @Get('profiles/:patientId/lab-results/:id/download')
  @Require('portal.record.read')
  @profileParam
  @idParam
  @ApiOkResponse({ type: PortalReportDto })
  async download(
    @CurrentAuth() auth: SessionContext,
    @Param('patientId') reference: string,
    @Param('id') id: string,
    @Req() req: ReqId,
  ) {
    const file = await this.access.one(auth, { reference }, async (p) => {
      if (!p.verified) throw new HttpException({ code: 'NOT_FOUND' }, 404);
      const file = await records.report(p, tenantResourceId(id));
      await this.access.read(p, 'lab_report', req.id, file.id);
      return file;
    });
    return { url: await this.files.signReleasedReport(file) };
  }
}

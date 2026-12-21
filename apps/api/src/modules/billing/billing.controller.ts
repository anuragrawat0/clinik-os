import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpException,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { HideFromPlatformAdmin, Require, tenantResourceId } from '../../core/access/access';
import { CurrentAuth, Public, SkipCsrf } from '../../core/auth';
import { CursorPageQueries } from '../../core/pagination/cursor';
import {
  CurrentTenant,
  type TenantOperation,
} from '../../core/tenancy-context/request-transaction';
import {
  checkoutInput,
  CheckoutDto,
  CheckoutInputDto,
  claimDecisionInput,
  ClaimDecisionInputDto,
  ClaimDto,
  claimInput,
  ClaimInputDto,
  claimPatch,
  ClaimPatchDto,
  claimPaymentInput,
  ClaimPaymentInputDto,
  claimQuery,
  ClaimSummaryDto,
  idempotencyKeyInput,
  InvoiceDto,
  invoiceInput,
  InvoiceInputDto,
  InvoicePageDto,
  invoicePatch,
  InvoicePatchDto,
  invoiceQuery,
  manualPaymentInput,
  ManualPaymentInputDto,
  parseBilling,
  PaymentResultDto,
  PortalInvoiceDto,
  ServiceCodeDto,
  serviceCodeInput,
  ServiceCodeInputDto,
  serviceCodePatch,
  ServiceCodePatchDto,
  serviceCodeQuery,
  voidInput,
  VoidInputDto,
  WebhookAckDto,
} from './billing.dto';
import { invoiceStatuses, claimStatuses } from '../../core/db/schema/m5';
import { BillingService, parseVersion } from './billing.service';
import { PortalBillingService, invoiceRevision } from './portal-billing.service';
import { StripeWebhookService } from './webhook.service';

type RequestWithId = Request & { id?: string };
const meta = (req: RequestWithId) => ({ requestId: req.id });
const idParam = ApiParam({ name: 'id', type: String, format: 'uuid' });
const ifMatch = ApiHeader({
  name: 'If-Match',
  required: true,
  description: 'Invoice version from the last read',
});

@ApiTags('billing')
@ApiParam({ name: 'orgId', type: String, format: 'uuid' })
@ApiResponse({ status: 403, description: 'FORBIDDEN' })
@ApiResponse({ status: 404, description: 'NOT_FOUND' })
@HideFromPlatformAdmin()
@Controller('orgs/:orgId')
export class BillingController {
  constructor(@Inject(BillingService) private readonly billing: BillingService) {}

  @Get('service-codes')
  @Require('service_code.read')
  @ApiQuery({ name: 'includeInactive', enum: ['true', 'false'], required: false })
  @ApiOkResponse({ type: [ServiceCodeDto] })
  serviceCodes(@CurrentTenant() actor: TenantOperation, @Query() query: unknown) {
    const { includeInactive } = parseBilling(serviceCodeQuery, query);
    return this.billing.listServiceCodes(actor, includeInactive === 'true');
  }

  @Post('service-codes')
  @Require('service_code.manage')
  @ApiBody({ type: ServiceCodeInputDto })
  @ApiCreatedResponse({ type: ServiceCodeDto })
  @ApiResponse({ status: 400, description: 'INVALID_REQUEST' })
  @ApiResponse({ status: 409, description: 'SERVICE_CODE_TAKEN' })
  createServiceCode(
    @CurrentTenant() actor: TenantOperation,
    @Body() body: unknown,
    @Req() req: RequestWithId,
  ) {
    return this.billing.createServiceCode(actor, parseBilling(serviceCodeInput, body), meta(req));
  }

  @Patch('service-codes/:id')
  @Require('service_code.manage')
  @idParam
  @ApiBody({ type: ServiceCodePatchDto })
  @ApiOkResponse({ type: ServiceCodeDto })
  @ApiResponse({ status: 400, description: 'INVALID_REQUEST' })
  updateServiceCode(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: RequestWithId,
  ) {
    return this.billing.updateServiceCode(
      actor,
      tenantResourceId(id),
      parseBilling(serviceCodePatch, body),
      meta(req),
    );
  }

  @Get('invoices')
  @Require('invoice.read')
  @ApiQuery({ name: 'status', enum: invoiceStatuses, required: false })
  @ApiQuery({ name: 'unpaid', enum: ['true'], required: false })
  @ApiQuery({ name: 'branchId', type: String, format: 'uuid', required: false })
  @ApiQuery({ name: 'patientId', type: String, format: 'uuid', required: false })
  @CursorPageQueries()
  @ApiOkResponse({ type: InvoicePageDto })
  @ApiResponse({ status: 400, description: 'INVALID_REQUEST or INVALID_CURSOR' })
  invoices(@CurrentTenant() actor: TenantOperation, @Query() query: unknown) {
    return this.billing.listInvoices(actor, parseBilling(invoiceQuery, query));
  }

  @Post('invoices')
  @Require('billing.front_desk')
  @ApiBody({ type: InvoiceInputDto })
  @ApiCreatedResponse({ type: InvoiceDto })
  @ApiResponse({ status: 400, description: 'INVALID_REQUEST' })
  @ApiResponse({ status: 409, description: 'APPOINTMENT_ALREADY_INVOICED' })
  @ApiResponse({
    status: 422,
    description:
      'DISCOUNT_EXCEEDS_SUBTOTAL, INVALID_AMOUNT, PATIENT_NOT_VERIFIED, PATIENT_INACTIVE, BRANCH_INACTIVE, SERVICE_CODE_INACTIVE or APPOINTMENT_MISMATCH',
  })
  createInvoice(
    @CurrentTenant() actor: TenantOperation,
    @Body() body: unknown,
    @Req() req: RequestWithId,
  ) {
    return this.billing.createInvoice(actor, parseBilling(invoiceInput, body), meta(req));
  }

  @Get('invoices/:id')
  @Require('invoice.read')
  @idParam
  @ApiOkResponse({ type: InvoiceDto })
  invoice(@CurrentTenant() actor: TenantOperation, @Param('id') id: string) {
    return this.billing.getInvoice(actor, tenantResourceId(id));
  }

  @Patch('invoices/:id')
  @Require('billing.front_desk')
  @idParam
  @ifMatch
  @ApiBody({ type: InvoicePatchDto })
  @ApiOkResponse({ type: InvoiceDto })
  @ApiResponse({ status: 400, description: 'INVALID_REQUEST' })
  @ApiResponse({ status: 409, description: 'INVOICE_NOT_EDITABLE or VERSION_CONFLICT' })
  @ApiResponse({
    status: 422,
    description: 'DISCOUNT_EXCEEDS_SUBTOTAL, INVALID_AMOUNT or SERVICE_CODE_INACTIVE',
  })
  @ApiResponse({ status: 428, description: 'VERSION_REQUIRED' })
  updateInvoice(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Headers('if-match') version: string | undefined,
    @Body() body: unknown,
    @Req() req: RequestWithId,
  ) {
    const invoiceId = tenantResourceId(id);
    return this.billing.updateDraft(
      actor,
      invoiceId,
      parseVersion(version),
      parseBilling(invoicePatch, body),
      meta(req),
    );
  }

  @Delete('invoices/:id')
  @Require('billing.front_desk')
  @idParam
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiResponse({ status: 409, description: 'INVOICE_NOT_EDITABLE' })
  async deleteInvoice(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Req() req: RequestWithId,
  ) {
    await this.billing.deleteDraft(actor, tenantResourceId(id), meta(req));
  }

  @Post('invoices/:id/issue')
  @Require('billing.front_desk')
  @idParam
  @HttpCode(200)
  @ApiOkResponse({ type: InvoiceDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  @ApiResponse({ status: 422, description: 'INVOICE_EMPTY or INVOICE_TOTAL_ZERO' })
  issue(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Req() req: RequestWithId,
  ) {
    return this.billing.issue(actor, tenantResourceId(id), meta(req));
  }

  @Post('invoices/:id/void')
  @Require('billing.financial.manage')
  @idParam
  @HttpCode(200)
  @ApiBody({ type: VoidInputDto })
  @ApiOkResponse({ type: InvoiceDto })
  @ApiResponse({ status: 400, description: 'INVALID_REQUEST' })
  @ApiResponse({ status: 409, description: 'INVOICE_HAS_PAYMENTS or INVALID_TRANSITION' })
  voidInvoice(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: RequestWithId,
  ) {
    const invoiceId = tenantResourceId(id);
    return this.billing.void(actor, invoiceId, parseBilling(voidInput, body).reason, meta(req));
  }

  @Post('invoices/:id/payments')
  @Require('billing.front_desk')
  @idParam
  @ApiBody({ type: ManualPaymentInputDto })
  @ApiCreatedResponse({ type: PaymentResultDto })
  @ApiResponse({ status: 400, description: 'INVALID_REQUEST' })
  @ApiResponse({ status: 409, description: 'INVOICE_NOT_PAYABLE or CONCURRENT_UPDATE' })
  @ApiResponse({ status: 422, description: 'INVALID_AMOUNT or INVALID_DATE' })
  recordPayment(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: RequestWithId,
  ) {
    const invoiceId = tenantResourceId(id);
    return this.billing.recordPayment(
      actor,
      invoiceId,
      parseBilling(manualPaymentInput, body),
      meta(req),
    );
  }

  @Get('insurance-claims')
  @Require('claims.access')
  @ApiQuery({ name: 'status', enum: claimStatuses, required: false })
  @ApiQuery({ name: 'invoiceId', type: String, format: 'uuid', required: false })
  @ApiOkResponse({ type: [ClaimSummaryDto] })
  claims(@CurrentTenant() actor: TenantOperation, @Query() query: unknown) {
    return this.billing.listClaims(actor, parseBilling(claimQuery, query));
  }

  @Post('insurance-claims')
  @Require('claims.access')
  @ApiBody({ type: ClaimInputDto })
  @ApiCreatedResponse({ type: ClaimDto })
  @ApiResponse({ status: 400, description: 'INVALID_REQUEST' })
  @ApiResponse({ status: 409, description: 'INVOICE_NOT_CLAIMABLE' })
  @ApiResponse({
    status: 422,
    description: 'POLICY_NOT_FOR_PATIENT, POLICY_INACTIVE or CLAIM_EXCEEDS_INVOICE',
  })
  createClaim(
    @CurrentTenant() actor: TenantOperation,
    @Body() body: unknown,
    @Req() req: RequestWithId,
  ) {
    return this.billing.createClaim(actor, parseBilling(claimInput, body), meta(req));
  }

  @Get('insurance-claims/:id')
  @Require('claims.access')
  @idParam
  @ApiOkResponse({ type: ClaimDto })
  claim(@CurrentTenant() actor: TenantOperation, @Param('id') id: string) {
    return this.billing.getClaim(actor, tenantResourceId(id));
  }

  @Patch('insurance-claims/:id')
  @Require('claims.access')
  @idParam
  @ApiBody({ type: ClaimPatchDto })
  @ApiOkResponse({ type: ClaimDto })
  @ApiResponse({ status: 400, description: 'INVALID_REQUEST' })
  @ApiResponse({ status: 409, description: 'CLAIM_NOT_EDITABLE' })
  @ApiResponse({ status: 422, description: 'CLAIM_EXCEEDS_INVOICE' })
  updateClaim(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: RequestWithId,
  ) {
    const claimId = tenantResourceId(id);
    return this.billing.updateClaim(actor, claimId, parseBilling(claimPatch, body), meta(req));
  }

  @Post('insurance-claims/:id/submit')
  @Require('claims.access')
  @idParam
  @HttpCode(200)
  @ApiOkResponse({ type: ClaimDto })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  submitClaim(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Req() req: RequestWithId,
  ) {
    return this.billing.submitClaim(actor, tenantResourceId(id), meta(req));
  }

  @Post('insurance-claims/:id/record-decision')
  @Require('claims.access')
  @idParam
  @HttpCode(200)
  @ApiBody({ type: ClaimDecisionInputDto })
  @ApiOkResponse({ type: ClaimDto })
  @ApiResponse({ status: 400, description: 'INVALID_REQUEST' })
  @ApiResponse({ status: 409, description: 'INVALID_TRANSITION' })
  decideClaim(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: RequestWithId,
  ) {
    const claimId = tenantResourceId(id);
    return this.billing.decideClaim(
      actor,
      claimId,
      parseBilling(claimDecisionInput, body),
      meta(req),
    );
  }

  @Post('insurance-claims/:id/record-payment')
  @Require('claims.access')
  @idParam
  @HttpCode(200)
  @ApiBody({ type: ClaimPaymentInputDto })
  @ApiOkResponse({ type: ClaimDto })
  @ApiResponse({ status: 400, description: 'INVALID_REQUEST' })
  @ApiResponse({
    status: 409,
    description: 'INVALID_TRANSITION, INVOICE_NOT_PAYABLE or CONCURRENT_UPDATE',
  })
  @ApiResponse({ status: 422, description: 'INVALID_AMOUNT or INVALID_DATE' })
  claimPayment(
    @CurrentTenant() actor: TenantOperation,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: RequestWithId,
  ) {
    const claimId = tenantResourceId(id);
    return this.billing.recordClaimPayment(
      actor,
      claimId,
      parseBilling(claimPaymentInput, body),
      meta(req),
    );
  }
}

type PortalAuth = { userId: string };

@ApiTags('portal')
@ApiResponse({ status: 401, description: 'UNAUTHENTICATED' })
@ApiResponse({ status: 404, description: 'NOT_FOUND' })
@HideFromPlatformAdmin()
@Controller('portal/invoices')
export class PortalBillingController {
  constructor(@Inject(PortalBillingService) private readonly portal: PortalBillingService) {}

  @Get()
  @Require('portal.billing.read')
  @ApiOkResponse({ type: [PortalInvoiceDto] })
  list(@CurrentAuth() auth: PortalAuth, @Req() req: RequestWithId) {
    return this.portal.list(auth.userId, req.id);
  }

  @Get(':id')
  @Require('portal.billing.read')
  @idParam
  @ApiOkResponse({ type: PortalInvoiceDto })
  @ApiHeader({ name: 'If-None-Match', required: false })
  async get(
    @CurrentAuth() auth: PortalAuth,
    @Param('id') id: string,
    @Req() req: RequestWithId,
    @Res({ passthrough: true }) response: Response,
  ) {
    const previous = req.headers['if-none-match'];
    const view = await this.portal.get(auth.userId, tenantResourceId(id), req.id, previous);
    const revision = invoiceRevision(view);
    response.setHeader('X-Invoice-Revision', revision);
    if (previous === revision) {
      response.status(304);
      return;
    }
    return view;
  }

  @Post(':id/checkout')
  @Require('billing.pay_online')
  @idParam
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: '8–128 printable characters' })
  @ApiBody({ type: CheckoutInputDto })
  @ApiCreatedResponse({ type: CheckoutDto })
  @ApiResponse({ status: 400, description: 'INVALID_REQUEST or IDEMPOTENCY_KEY_REQUIRED' })
  @ApiResponse({ status: 409, description: 'INVOICE_NOT_PAYABLE or BALANCE_CHANGED' })
  @ApiResponse({ status: 422, description: 'IDEMPOTENCY_KEY_REUSED' })
  @ApiResponse({ status: 503, description: 'PAYMENT_PROVIDER_UNAVAILABLE' })
  async checkout(
    @CurrentAuth() auth: PortalAuth,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: unknown,
    @Req() req: RequestWithId,
    @Res({ passthrough: true }) response: Response,
  ) {
    const invoiceId = tenantResourceId(id);
    if (!key) throw new HttpException({ code: 'IDEMPOTENCY_KEY_REQUIRED' }, 400);
    const result = await this.portal.checkout(
      auth.userId,
      invoiceId,
      parseBilling(idempotencyKeyInput, key),
      parseBilling(checkoutInput, body).amountMinor,
      req.id,
    );
    response.status(result.status);
    return result.body;
  }
}

/**
 * Stripe calls this route. It has no session and no CSRF header; the signature over the raw body
 * (kept by the raw-body middleware for this path only) authenticates it.
 */
@ApiTags('webhooks')
@Public()
@SkipCsrf()
@Controller('webhooks')
export class StripeWebhookController {
  constructor(@Inject(StripeWebhookService) private readonly webhooks: StripeWebhookService) {}

  @Post('stripe')
  @HttpCode(200)
  @ApiHeader({ name: 'Stripe-Signature', required: true })
  @ApiOkResponse({ type: WebhookAckDto })
  @ApiResponse({ status: 400, description: 'STRIPE_SIGNATURE_INVALID or STRIPE_LIVEMODE_REJECTED' })
  @ApiResponse({ status: 503, description: 'WEBHOOK_RETRY or SERVICE_UNAVAILABLE' })
  async stripe(
    @Req() req: RequestWithId & { body?: unknown },
    @Headers('stripe-signature') signature: string | undefined,
  ): Promise<WebhookAckDto> {
    await this.webhooks.handle(req.body, signature, req.id);
    return { received: true };
  }
}

import { preventSelfAction } from '../../core/access/self-action';
import {
  balanceMinor,
  hasScope,
  invoiceTotals,
  overpaidMinor,
  rolePermissions,
  type Permission,
} from '@clinik/shared';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, DrizzleQueryError, eq, inArray, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { coversBranch, forbidden, notFound } from '../../core/access/access';
import { AuditWriter, type AuditEvent } from '../../core/audit';
import { CLOCK, type Clock } from '../../core/clock/clock';
import { InvalidFieldsException } from '../../core/errors/http-validation';
import { auditLogs, branches } from '../../core/db/schema/m1a';
import { insurancePolicies, patients } from '../../core/db/schema/m2a';
import { appointments } from '../../core/db/schema/m2c';
import {
  insuranceClaims,
  invoiceItems,
  invoices,
  payments,
  serviceCodes,
} from '../../core/db/schema/m5';
import type { TenantTransaction } from '../../core/db/transaction-context';
import { cursorPageWithPosition, cursorTimestamp, readCursor } from '../../core/pagination/cursor';
import type { TenantOperation } from '../../core/tenancy-context/request-transaction';
import {
  assertClaimTransition,
  assertInvoiceTransition,
  conflict,
  paymentState,
  unprocessable,
  type ClaimStatus,
} from './billing-rules';
import type {
  claimDecisionInput,
  claimInput,
  claimPatch,
  claimPaymentInput,
  claimQuery,
  ClaimDto,
  ClaimSummaryDto,
  invoiceInput,
  invoiceItemInput,
  invoicePatch,
  invoiceQuery,
  InvoiceDto,
  InvoiceSummaryDto,
  manualPaymentInput,
  PaymentDto,
  PaymentResultDto,
  serviceCodeInput,
  serviceCodePatch,
  ServiceCodeDto,
} from './billing.dto';

type Actor = TenantOperation;
type Meta = { requestId?: string };
type Invoice = typeof invoices.$inferSelect;
type Claim = typeof insuranceClaims.$inferSelect;
type ItemInput = z.infer<typeof invoiceItemInput>;

const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/;

export function databaseCode(error: unknown): { code?: string; constraint?: string } {
  const cause = error instanceof DrizzleQueryError ? error.cause : error;
  if (!cause || typeof cause !== 'object') return {};
  return {
    code: 'code' in cause && typeof cause.code === 'string' ? cause.code : undefined,
    constraint:
      'constraint' in cause && typeof cause.constraint === 'string' ? cause.constraint : undefined,
  };
}

/** Zero-padded to six digits and never truncated (`lpad` alone cuts longer values, D20). */
function sequenceNumber(
  prefix: 'INV-' | 'CLM-',
  sequence: 'invoice_number_seq' | 'claim_number_seq',
) {
  return sql`(SELECT ${prefix}::text || lpad(n::text, greatest(6, length(n::text)), '0') FROM nextval(${sequence}::regclass) AS n)`;
}

function rethrowServiceCode(error: unknown): never {
  const { code, constraint } = databaseCode(error);
  if (code === '23505' && constraint === 'service_codes_organization_id_code_key')
    conflict('SERVICE_CODE_TAKEN');
  throw error;
}

function rethrowInvoice(error: unknown): never {
  const { code, constraint } = databaseCode(error);
  if (code === '23505' && constraint === 'invoices_one_live_per_appt_uq')
    conflict('APPOINTMENT_ALREADY_INVOICED');
  throw error;
}

function rethrowClaim(error: unknown): never {
  const { code, constraint } = databaseCode(error);
  // The database refuses a policy that belongs to another patient (composite FK, §8).
  if (code === '23503' && constraint === 'insurance_claims_policy_patient_fkey')
    unprocessable('POLICY_NOT_FOR_PATIENT');
  throw error;
}

export function parseVersion(value: string | undefined): number {
  if (!value) throw new HttpException({ code: 'VERSION_REQUIRED' }, 428);
  const match = /^"?([1-9][0-9]{0,8})"?$/.exec(value);
  if (!match) throw new HttpException({ code: 'INVALID_REQUEST' }, 400);
  return Number(match[1]);
}

function serviceCodeView(row: typeof serviceCodes.$inferSelect): ServiceCodeDto {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    category: row.category,
    unitPriceMinor: row.unitPriceMinor,
    isActive: row.isActive,
  };
}

function paymentView(row: typeof payments.$inferSelect): PaymentDto {
  return {
    id: row.id,
    amountMinor: row.amountMinor,
    method: row.method,
    status: row.status,
    insuranceClaimId: row.insuranceClaimId,
    receivedAt: row.receivedAt,
    failureReason: row.failureReason,
    needsRefund: row.needsRefund,
    createdAt: row.createdAt,
  };
}

@Injectable()
export class BillingService {
  constructor(
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {}

  // ---------- scope helpers ----------

  private requireBranch(actor: Actor, permission: Permission, branchId: string) {
    if (!coversBranch(actor, permission, branchId)) forbidden();
  }

  /** `undefined` = whole organization; otherwise the branches the actor's B-scoped roles cover. */
  private branchFilter(actor: Actor, permission: Permission): string[] | undefined {
    if (actor.roles.some(({ role }) => hasScope(rolePermissions[role][permission], 'O')))
      return undefined;
    return actor.roles.flatMap(({ role, branchId }) =>
      branchId !== null && hasScope(rolePermissions[role][permission], 'B') ? [branchId] : [],
    );
  }

  private async record(
    actor: Actor,
    event: Omit<AuditEvent, 'organizationId' | 'actorUserId' | 'outcome' | 'actorRoles'> & {
      outcome?: AuditEvent['outcome'];
    },
    meta: Meta,
  ) {
    await this.audit.record(
      {
        outcome: 'success',
        ...event,
        organizationId: actor.orgId,
        actorUserId: actor.userId,
        actorRoles: [...new Set(actor.roles.map(({ role }) => role))],
        requestId: meta.requestId,
      },
      actor.tx,
    );
  }

  // ---------- service codes ----------

  async listServiceCodes({ tx, orgId }: Actor, includeInactive: boolean) {
    const rows = await tx
      .select()
      .from(serviceCodes)
      .where(
        and(
          eq(serviceCodes.organizationId, orgId),
          includeInactive ? undefined : eq(serviceCodes.isActive, true),
        ),
      )
      .orderBy(asc(serviceCodes.code));
    return rows.map(serviceCodeView);
  }

  async createServiceCode(actor: Actor, input: z.infer<typeof serviceCodeInput>, meta: Meta) {
    const [row] = await actor.tx
      .insert(serviceCodes)
      .values({ ...input, organizationId: actor.orgId })
      .returning()
      .catch(rethrowServiceCode);
    await this.record(
      actor,
      {
        action: 'service_code.created',
        resourceType: 'service_code',
        resourceId: row.id,
        metadata: { unitPriceMinor: row.unitPriceMinor },
      },
      meta,
    );
    return serviceCodeView(row);
  }

  async updateServiceCode(
    actor: Actor,
    id: string,
    patch: z.infer<typeof serviceCodePatch>,
    meta: Meta,
  ) {
    const [row] = await actor.tx
      .update(serviceCodes)
      .set(patch)
      .where(and(eq(serviceCodes.organizationId, actor.orgId), eq(serviceCodes.id, id)))
      .returning();
    if (!row) notFound();
    await this.record(
      actor,
      {
        action: 'service_code.updated',
        resourceType: 'service_code',
        resourceId: id,
        changedFields: Object.keys(patch),
        metadata: { isActive: row.isActive, unitPriceMinor: row.unitPriceMinor },
      },
      meta,
    );
    return serviceCodeView(row);
  }

  // ---------- invoices ----------

  private summarySelection(tx: TenantTransaction) {
    return tx
      .select({
        invoice: invoices,
        branch: branches.name,
        firstName: patients.firstName,
        lastName: patients.lastName,
        mrn: patients.mrn,
        cursorAt: cursorTimestamp(invoices.createdAt),
      })
      .from(invoices)
      .innerJoin(
        branches,
        and(
          eq(branches.organizationId, invoices.organizationId),
          eq(branches.id, invoices.branchId),
        ),
      )
      .innerJoin(
        patients,
        and(
          eq(patients.organizationId, invoices.organizationId),
          eq(patients.id, invoices.patientId),
        ),
      );
  }

  private summary(row: {
    invoice: Invoice;
    branch: string;
    firstName: string;
    lastName: string;
    mrn: string;
  }): InvoiceSummaryDto {
    const { invoice } = row;
    return {
      id: invoice.id,
      branchId: invoice.branchId,
      branch: row.branch,
      patientId: invoice.patientId,
      patientName: `${row.firstName} ${row.lastName}`,
      mrn: row.mrn,
      invoiceNumber: invoice.invoiceNumber,
      status: invoice.status,
      currency: 'INR',
      subtotalMinor: invoice.subtotalMinor,
      discountMinor: invoice.discountMinor,
      totalMinor: invoice.totalMinor,
      amountPaidMinor: invoice.amountPaidMinor,
      balanceMinor: invoice.status === 'void' ? 0 : balanceMinor(invoice),
      overpaidMinor: overpaidMinor(invoice),
      issuedAt: invoice.issuedAt,
      dueDate: invoice.dueDate,
      version: invoice.version,
      createdAt: invoice.createdAt,
    };
  }

  async listInvoices(actor: Actor, query: z.infer<typeof invoiceQuery>) {
    const { tx, orgId } = actor;
    const allowed = this.branchFilter(actor, 'invoice.read');
    if (allowed && allowed.length === 0) forbidden();
    if (query.branchId && allowed && !allowed.includes(query.branchId)) forbidden();
    const since = readCursor(query.cursor, invoiceCursorId);
    const rows = await this.summarySelection(tx)
      .where(
        and(
          eq(invoices.organizationId, orgId),
          allowed ? inArray(invoices.branchId, allowed) : undefined,
          query.branchId ? eq(invoices.branchId, query.branchId) : undefined,
          query.patientId ? eq(invoices.patientId, query.patientId) : undefined,
          query.status ? eq(invoices.status, query.status) : undefined,
          query.unpaid ? inArray(invoices.status, ['issued', 'partially_paid']) : undefined,
          since
            ? sql`(${invoices.createdAt}, ${invoices.id}) < (${since.at}::timestamptz, ${since.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(invoices.createdAt), desc(invoices.id))
      .limit(query.limit + 1);
    const page = cursorPageWithPosition(rows, query.limit, (row) => [row.cursorAt, row.invoice.id]);
    return { items: page.items.map((row) => this.summary(row)), nextCursor: page.nextCursor };
  }

  private async loadInvoice(
    actor: Actor,
    id: string,
    permission: Permission,
    lock?: 'update' | 'share',
  ): Promise<Invoice> {
    const query = actor.tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.organizationId, actor.orgId), eq(invoices.id, id)));
    const [row] = await (lock === 'update'
      ? query.for('update')
      : lock === 'share'
        ? query.for('share')
        : query);
    if (!row) notFound();
    this.requireBranch(actor, permission, row.branchId);
    return row;
  }

  async getInvoice(actor: Actor, id: string, permission: Permission = 'invoice.read') {
    const invoice = await this.loadInvoice(actor, id, permission);
    return this.invoiceView(actor, invoice);
  }

  private async invoiceView(actor: Actor, invoice: Invoice): Promise<InvoiceDto> {
    const { tx, orgId } = actor;
    const [summaryRow] = await this.summarySelection(tx).where(
      and(eq(invoices.organizationId, orgId), eq(invoices.id, invoice.id)),
    );
    // One transaction is one connection: queries run one after another.
    const items = await tx
      .select()
      .from(invoiceItems)
      .where(and(eq(invoiceItems.organizationId, orgId), eq(invoiceItems.invoiceId, invoice.id)))
      .orderBy(asc(invoiceItems.sortOrder), asc(invoiceItems.id));
    const paymentRows = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.organizationId, orgId), eq(payments.invoiceId, invoice.id)))
      .orderBy(asc(payments.createdAt), asc(payments.id));
    const claims = await this.claimSelection(tx).where(
      and(eq(insuranceClaims.organizationId, orgId), eq(insuranceClaims.invoiceId, invoice.id)),
    );
    return {
      ...this.summary({ ...summaryRow, invoice }),
      appointmentId: invoice.appointmentId,
      notes: invoice.notes,
      voidedAt: invoice.voidedAt,
      voidReason: invoice.voidReason,
      items: items.map((item) => ({
        id: item.id,
        serviceCodeId: item.serviceCodeId,
        description: item.description,
        quantity: item.quantity,
        unitPriceMinor: item.unitPriceMinor,
        lineSubtotalMinor: item.lineSubtotalMinor,
      })),
      payments: paymentRows.map(paymentView),
      claims: claims.map((row) => this.claimSummary(row)),
    };
  }

  /** Resolves catalogue lines to the code's current name and price (snapshot at billing time). */
  private async resolveItems({ tx, orgId }: Actor, items: readonly ItemInput[]) {
    const codeIds = [
      ...new Set(items.flatMap((item) => ('serviceCodeId' in item ? [item.serviceCodeId] : []))),
    ];
    const codes = codeIds.length
      ? await tx
          .select()
          .from(serviceCodes)
          .where(and(eq(serviceCodes.organizationId, orgId), inArray(serviceCodes.id, codeIds)))
      : [];
    const byId = new Map(codes.map((code) => [code.id, code]));
    return items.map((item, sortOrder) => {
      if ('serviceCodeId' in item) {
        const code = byId.get(item.serviceCodeId);
        if (!code) notFound();
        if (!code.isActive) unprocessable('SERVICE_CODE_INACTIVE');
        return {
          serviceCodeId: code.id,
          description: code.name.slice(0, 300),
          quantity: item.quantity,
          unitPriceMinor: code.unitPriceMinor,
          sortOrder,
        };
      }
      return {
        serviceCodeId: null,
        description: item.description,
        quantity: item.quantity,
        unitPriceMinor: item.unitPriceMinor,
        sortOrder,
      };
    });
  }

  private totals(items: readonly { quantity: number; unitPriceMinor: number }[], discount: number) {
    const totals = invoiceTotals(items, discount);
    if (totals === 'DISCOUNT_EXCEEDS_SUBTOTAL') unprocessable('DISCOUNT_EXCEEDS_SUBTOTAL');
    if (totals === 'INVALID_AMOUNT') unprocessable('INVALID_AMOUNT');
    return totals;
  }

  private async writeItems(
    { tx, orgId }: Actor,
    invoiceId: string,
    items: Awaited<ReturnType<BillingService['resolveItems']>>,
    lines: number[],
  ) {
    if (items.length === 0) return;
    await tx.insert(invoiceItems).values(
      items.map((item, index) => ({
        ...item,
        organizationId: orgId,
        invoiceId,
        lineSubtotalMinor: lines[index],
      })),
    );
  }

  async createInvoice(actor: Actor, input: z.infer<typeof invoiceInput>, meta: Meta) {
    const { tx, orgId, userId } = actor;
    const [branch] = await tx
      .select({ id: branches.id, status: branches.status })
      .from(branches)
      .where(and(eq(branches.organizationId, orgId), eq(branches.id, input.branchId)));
    if (!branch) notFound();
    this.requireBranch(actor, 'billing.front_desk', branch.id);
    if (branch.status !== 'active') unprocessable('BRANCH_INACTIVE');
    const [patient] = await tx
      .select({ status: patients.status, verification: patients.verificationStatus })
      .from(patients)
      .where(and(eq(patients.organizationId, orgId), eq(patients.id, input.patientId)));
    if (!patient) notFound();
    if (patient.verification !== 'verified') unprocessable('PATIENT_NOT_VERIFIED');
    if (patient.status !== 'active') unprocessable('PATIENT_INACTIVE');
    if (input.appointmentId) {
      const [appointment] = await tx
        .select({
          patientId: appointments.patientId,
          branchId: appointments.branchId,
          status: appointments.status,
        })
        .from(appointments)
        .where(
          and(eq(appointments.organizationId, orgId), eq(appointments.id, input.appointmentId)),
        )
        .for('share');
      if (!appointment) notFound();
      if (
        appointment.patientId !== input.patientId ||
        appointment.branchId !== input.branchId ||
        appointment.status === 'cancelled'
      )
        unprocessable('APPOINTMENT_MISMATCH');
    }
    const items = await this.resolveItems(actor, input.items);
    const totals = this.totals(items, input.discountMinor);
    const [invoice] = await tx
      .insert(invoices)
      .values({
        organizationId: orgId,
        branchId: input.branchId,
        patientId: input.patientId,
        appointmentId: input.appointmentId ?? null,
        dueDate: input.dueDate ?? null,
        notes: input.notes ?? null,
        subtotalMinor: totals.subtotalMinor,
        discountMinor: totals.discountMinor,
        totalMinor: totals.totalMinor,
        createdBy: userId,
      })
      .returning()
      .catch(rethrowInvoice);
    await this.writeItems(actor, invoice.id, items, totals.lines);
    await this.record(
      actor,
      {
        action: 'invoice.created',
        resourceType: 'invoice',
        resourceId: invoice.id,
        patientId: invoice.patientId,
        metadata: { status: 'draft', itemCount: items.length, totalMinor: totals.totalMinor },
      },
      meta,
    );
    return this.invoiceView(actor, invoice);
  }

  async updateDraft(
    actor: Actor,
    id: string,
    version: number,
    patch: z.infer<typeof invoicePatch>,
    meta: Meta,
  ) {
    const { tx, orgId } = actor;
    const invoice = await this.loadInvoice(actor, id, 'billing.front_desk', 'update');
    if (invoice.status !== 'draft') conflict('INVOICE_NOT_EDITABLE');
    if (invoice.version !== version) conflict('VERSION_CONFLICT');
    const items = patch.items
      ? await this.resolveItems(actor, patch.items)
      : await tx
          .select({ quantity: invoiceItems.quantity, unitPriceMinor: invoiceItems.unitPriceMinor })
          .from(invoiceItems)
          .where(and(eq(invoiceItems.organizationId, orgId), eq(invoiceItems.invoiceId, id)));
    const totals = this.totals(items, patch.discountMinor ?? invoice.discountMinor);
    if (patch.items) {
      await tx
        .delete(invoiceItems)
        .where(and(eq(invoiceItems.organizationId, orgId), eq(invoiceItems.invoiceId, id)));
      await this.writeItems(
        actor,
        id,
        items as Awaited<ReturnType<BillingService['resolveItems']>>,
        totals.lines,
      );
    }
    const [updated] = await tx
      .update(invoices)
      .set({
        ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
        ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
        subtotalMinor: totals.subtotalMinor,
        discountMinor: totals.discountMinor,
        totalMinor: totals.totalMinor,
        version: invoice.version + 1,
      })
      .where(and(eq(invoices.organizationId, orgId), eq(invoices.id, id)))
      .returning();
    await this.record(
      actor,
      {
        action: 'invoice.updated',
        resourceType: 'invoice',
        resourceId: id,
        patientId: invoice.patientId,
        changedFields: Object.keys(patch),
        metadata: { totalMinor: totals.totalMinor },
      },
      meta,
    );
    return this.invoiceView(actor, updated);
  }

  async deleteDraft(actor: Actor, id: string, meta: Meta) {
    const invoice = await this.loadInvoice(actor, id, 'billing.front_desk', 'update');
    if (invoice.status !== 'draft') conflict('INVOICE_NOT_EDITABLE');
    await actor.tx
      .delete(invoices)
      .where(and(eq(invoices.organizationId, actor.orgId), eq(invoices.id, id)));
    await this.record(
      actor,
      {
        action: 'invoice.deleted',
        resourceType: 'invoice',
        resourceId: id,
        patientId: invoice.patientId,
        metadata: { status: 'draft' },
      },
      meta,
    );
  }

  async issue(actor: Actor, id: string, meta: Meta) {
    const { tx, orgId } = actor;
    const invoice = await this.loadInvoice(actor, id, 'billing.front_desk', 'update');
    await preventSelfAction(actor, invoice.patientId, this.audit, 'invoice.issue');
    const [chart] = await tx
      .select({ status: patients.status })
      .from(patients)
      .where(and(eq(patients.organizationId, orgId), eq(patients.id, invoice.patientId)))
      .for('share');
    if (chart?.status !== 'active') unprocessable('PATIENT_INACTIVE');
    assertInvoiceTransition(invoice, 'issued');
    const [{ count }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(invoiceItems)
      .where(and(eq(invoiceItems.organizationId, orgId), eq(invoiceItems.invoiceId, id)));
    if (count === 0) unprocessable('INVOICE_EMPTY');
    if (invoice.totalMinor <= 0) unprocessable('INVOICE_TOTAL_ZERO');
    const [issued] = await tx
      .update(invoices)
      .set({
        status: 'issued',
        invoiceNumber: sequenceNumber('INV-', 'invoice_number_seq'),
        issuedAt: this.clock.now(),
        version: invoice.version + 1,
      })
      .where(and(eq(invoices.organizationId, orgId), eq(invoices.id, id)))
      .returning();
    await this.record(
      actor,
      {
        action: 'invoice.issued',
        resourceType: 'invoice',
        resourceId: id,
        patientId: invoice.patientId,
        metadata: { status: 'issued', totalMinor: issued.totalMinor },
      },
      meta,
    );
    return this.invoiceView(actor, issued);
  }

  async void(actor: Actor, id: string, reason: string, meta: Meta) {
    const { tx, orgId } = actor;
    const invoice = await this.loadInvoice(actor, id, 'billing.financial.manage', 'update');
    await preventSelfAction(actor, invoice.patientId, this.audit, 'invoice.void');
    assertInvoiceTransition(invoice, 'void');
    const [voided] = await tx
      .update(invoices)
      .set({
        status: 'void',
        voidedAt: this.clock.now(),
        voidReason: reason,
        version: invoice.version + 1,
      })
      .where(and(eq(invoices.organizationId, orgId), eq(invoices.id, id)))
      .returning();
    await this.record(
      actor,
      {
        action: 'invoice.voided',
        resourceType: 'invoice',
        resourceId: id,
        patientId: invoice.patientId,
        changedFields: ['status', 'void_reason'],
        metadata: { from: invoice.status, status: 'void' },
      },
      meta,
    );
    return this.invoiceView(actor, voided);
  }

  /**
   * Adds money to a locked invoice in the caller's transaction. The UPDATE also refuses to lower
   * `amount_paid_minor`, so a lost update can never reduce what was recorded.
   */
  async applyPayment(
    tx: TenantTransaction,
    invoice: Invoice,
    amountMinor: number,
    providerConfirmed = false,
  ) {
    const next = paymentState(invoice, amountMinor, { providerConfirmed });
    const [updated] = await tx
      .update(invoices)
      .set({
        status: next.status,
        amountPaidMinor: next.amountPaidMinor,
        version: invoice.version + 1,
      })
      .where(
        and(
          eq(invoices.organizationId, invoice.organizationId),
          eq(invoices.id, invoice.id),
          lte(invoices.amountPaidMinor, next.amountPaidMinor),
        ),
      )
      .returning();
    if (!updated) conflict('CONCURRENT_UPDATE');
    return { invoice: updated, ...next };
  }

  async recordPayment(
    actor: Actor,
    id: string,
    input: z.infer<typeof manualPaymentInput>,
    meta: Meta,
  ): Promise<PaymentResultDto> {
    const { tx, orgId, userId } = actor;
    const invoice = await this.loadInvoice(actor, id, 'billing.front_desk', 'update');
    await preventSelfAction(actor, invoice.patientId, this.audit, 'payment.record');
    const now = this.clock.now();
    const receivedAt = input.receivedAt ? new Date(input.receivedAt) : now;
    if (receivedAt.getTime() > now.getTime() + 60_000) unprocessable('INVALID_DATE');
    const applied = await this.applyPayment(tx, invoice, input.amountMinor);
    const [payment] = await tx
      .insert(payments)
      .values({
        organizationId: orgId,
        invoiceId: id,
        amountMinor: input.amountMinor,
        method: input.method,
        status: 'succeeded',
        recordedBy: userId,
        receivedAt,
      })
      .returning();
    await this.paymentAudits(actor, invoice, payment, applied, meta);
    return {
      payment: paymentView(payment),
      invoice: await this.invoiceView(actor, applied.invoice),
      overpayment: applied.overpaidMinor > 0,
    };
  }

  private async paymentAudits(
    actor: Actor,
    invoice: Invoice,
    payment: typeof payments.$inferSelect,
    applied: { status: string; overpaidMinor: number },
    meta: Meta,
  ) {
    await this.record(
      actor,
      {
        action: 'payment.recorded',
        resourceType: 'payment',
        resourceId: payment.id,
        patientId: invoice.patientId,
        metadata: {
          invoiceId: invoice.id,
          method: payment.method,
          amountMinor: payment.amountMinor,
          from: invoice.status,
          status: applied.status,
        },
      },
      meta,
    );
    if (applied.overpaidMinor > 0)
      await this.record(
        actor,
        {
          action: 'payment.overpayment',
          resourceType: 'invoice',
          resourceId: invoice.id,
          patientId: invoice.patientId,
          metadata: { paymentId: payment.id, overpaidMinor: applied.overpaidMinor },
        },
        meta,
      );
  }

  // ---------- insurance claims ----------

  private claimSelection(tx: TenantTransaction) {
    return (
      tx
        .select({
          claim: insuranceClaims,
          invoiceNumber: invoices.invoiceNumber,
          branchId: invoices.branchId,
          timezone: branches.timezone,
          firstName: patients.firstName,
          lastName: patients.lastName,
          payerName: insurancePolicies.payerName,
          paidMinor: payments.amountMinor,
        })
        .from(insuranceClaims)
        .innerJoin(
          invoices,
          and(
            eq(invoices.organizationId, insuranceClaims.organizationId),
            eq(invoices.id, insuranceClaims.invoiceId),
          ),
        )
        .innerJoin(
          branches,
          and(
            eq(branches.organizationId, invoices.organizationId),
            eq(branches.id, invoices.branchId),
          ),
        )
        .innerJoin(
          patients,
          and(
            eq(patients.organizationId, insuranceClaims.organizationId),
            eq(patients.id, insuranceClaims.patientId),
          ),
        )
        .innerJoin(
          insurancePolicies,
          and(
            eq(insurancePolicies.organizationId, insuranceClaims.organizationId),
            eq(insurancePolicies.id, insuranceClaims.insurancePolicyId),
          ),
        )
        // At most one row: a claim is paid once (`approved → paid` under the claim row lock).
        .leftJoin(
          payments,
          and(
            eq(payments.organizationId, insuranceClaims.organizationId),
            eq(payments.insuranceClaimId, insuranceClaims.id),
            eq(payments.status, 'succeeded'),
          ),
        )
    );
  }

  private claimSummary(row: {
    claim: Claim;
    invoiceNumber: string | null;
    firstName: string;
    lastName: string;
    payerName: string;
    paidMinor: number | null;
  }): ClaimSummaryDto {
    const { claim } = row;
    return {
      id: claim.id,
      claimNumber: claim.claimNumber,
      invoiceId: claim.invoiceId,
      invoiceNumber: row.invoiceNumber,
      patientId: claim.patientId,
      patientName: `${row.firstName} ${row.lastName}`,
      insurancePolicyId: claim.insurancePolicyId,
      payerName: row.payerName,
      payerReference: claim.payerReference,
      status: claim.status,
      amountClaimedMinor: claim.amountClaimedMinor,
      amountApprovedMinor: claim.amountApprovedMinor,
      overpaidMinor: Math.max(0, (row.paidMinor ?? 0) - (claim.amountApprovedMinor ?? 0)),
      submittedAt: claim.submittedAt,
      decidedAt: claim.decidedAt,
      rejectionReason: claim.rejectionReason,
      notes: claim.notes,
      createdAt: claim.createdAt,
    };
  }

  async listClaims(actor: Actor, query: z.infer<typeof claimQuery>) {
    const allowed = this.branchFilter(actor, 'claims.access');
    if (allowed && allowed.length === 0) forbidden();
    const rows = await this.claimSelection(actor.tx)
      .where(
        and(
          eq(insuranceClaims.organizationId, actor.orgId),
          allowed ? inArray(invoices.branchId, allowed) : undefined,
          query.status ? eq(insuranceClaims.status, query.status) : undefined,
          query.invoiceId ? eq(insuranceClaims.invoiceId, query.invoiceId) : undefined,
        ),
      )
      .orderBy(desc(insuranceClaims.createdAt), desc(insuranceClaims.id))
      .limit(200);
    return rows.map((row) => this.claimSummary(row));
  }

  private async loadClaim(actor: Actor, id: string, lock = false) {
    const query = this.claimSelection(actor.tx).where(
      and(eq(insuranceClaims.organizationId, actor.orgId), eq(insuranceClaims.id, id)),
    );
    const [row] = await (lock ? query.for('update', { of: insuranceClaims }) : query);
    if (!row) notFound();
    this.requireBranch(actor, 'claims.access', row.branchId);
    if (lock) await preventSelfAction(actor, row.claim.patientId, this.audit, 'claim.manage');
    return row;
  }

  async getClaim(actor: Actor, id: string): Promise<ClaimDto> {
    const row = await this.loadClaim(actor, id);
    return this.claimView(actor, row);
  }

  private async claimView(
    { tx, orgId }: Actor,
    row: Awaited<ReturnType<BillingService['loadClaim']>>,
  ): Promise<ClaimDto> {
    // The timeline is the claim's own audit trail: statuses and times only.
    const events = await tx
      .select({ at: auditLogs.occurredAt, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, orgId),
          eq(auditLogs.resourceType, 'insurance_claim'),
          eq(auditLogs.resourceId, row.claim.id),
          inArray(auditLogs.action, ['claim.created', 'claim.status_changed']),
        ),
      )
      .orderBy(asc(auditLogs.occurredAt), asc(auditLogs.id));
    const timeline = events.flatMap(({ at, metadata }) => {
      const status = (metadata as { status?: unknown }).status;
      return typeof status === 'string' && claimStatusSet.has(status)
        ? [{ status: status as ClaimStatus, at }]
        : [];
    });
    return { ...this.claimSummary(row), timezone: row.timezone, timeline };
  }

  async createClaim(actor: Actor, input: z.infer<typeof claimInput>, meta: Meta) {
    const { tx, orgId, userId } = actor;
    const invoice = await this.loadInvoice(actor, input.invoiceId, 'claims.access');
    await preventSelfAction(actor, invoice.patientId, this.audit, 'claim.create');
    if (!['issued', 'partially_paid', 'paid'].includes(invoice.status))
      conflict('INVOICE_NOT_CLAIMABLE');
    if (input.amountClaimedMinor > invoice.totalMinor) unprocessable('CLAIM_EXCEEDS_INVOICE');
    const [policy] = await tx
      .select({ id: insurancePolicies.id, status: insurancePolicies.status })
      .from(insurancePolicies)
      .where(
        and(
          eq(insurancePolicies.organizationId, orgId),
          eq(insurancePolicies.id, input.insurancePolicyId),
        ),
      );
    if (!policy) notFound();
    if (policy.status !== 'active') unprocessable('POLICY_INACTIVE');
    const [claim] = await tx
      .insert(insuranceClaims)
      .values({
        organizationId: orgId,
        // The invoice's patient. The composite FK rejects a policy of any other patient.
        patientId: invoice.patientId,
        invoiceId: invoice.id,
        insurancePolicyId: input.insurancePolicyId,
        claimNumber: sequenceNumber('CLM-', 'claim_number_seq'),
        amountClaimedMinor: input.amountClaimedMinor,
        payerReference: input.payerReference ?? null,
        notes: input.notes ?? null,
        createdBy: userId,
      })
      .returning()
      .catch(rethrowClaim);
    await this.claimAudit(actor, claim, 'claim.created', null, meta);
    return this.claimView(actor, await this.loadClaim(actor, claim.id));
  }

  private async claimAudit(
    actor: Actor,
    claim: Claim,
    action: 'claim.created' | 'claim.status_changed' | 'claim.updated',
    from: ClaimStatus | null,
    meta: Meta,
    changedFields?: string[],
  ) {
    await this.record(
      actor,
      {
        action,
        resourceType: 'insurance_claim',
        resourceId: claim.id,
        patientId: claim.patientId,
        changedFields,
        metadata: {
          invoiceId: claim.invoiceId,
          ...(from ? { from } : {}),
          status: claim.status,
          amountClaimedMinor: claim.amountClaimedMinor,
          ...(claim.amountApprovedMinor !== null
            ? { amountApprovedMinor: claim.amountApprovedMinor }
            : {}),
        },
      },
      meta,
    );
  }

  async updateClaim(actor: Actor, id: string, patch: z.infer<typeof claimPatch>, meta: Meta) {
    const { tx, orgId } = actor;
    const row = await this.loadClaim(actor, id, true);
    if (patch.amountClaimedMinor !== undefined) {
      if (row.claim.status !== 'draft') conflict('CLAIM_NOT_EDITABLE');
      const [invoice] = await tx
        .select({ totalMinor: invoices.totalMinor })
        .from(invoices)
        .where(and(eq(invoices.organizationId, orgId), eq(invoices.id, row.claim.invoiceId)));
      if (patch.amountClaimedMinor > invoice.totalMinor) unprocessable('CLAIM_EXCEEDS_INVOICE');
    }
    const [claim] = await tx
      .update(insuranceClaims)
      .set(patch)
      .where(and(eq(insuranceClaims.organizationId, orgId), eq(insuranceClaims.id, id)))
      .returning();
    await this.claimAudit(actor, claim, 'claim.updated', null, meta, Object.keys(patch));
    return this.claimView(actor, { ...row, claim });
  }

  async submitClaim(actor: Actor, id: string, meta: Meta) {
    const row = await this.loadClaim(actor, id, true);
    assertClaimTransition(row.claim.status, 'submitted');
    return this.transitionClaim(
      actor,
      row,
      { status: 'submitted', submittedAt: this.clock.now() },
      meta,
    );
  }

  async decideClaim(
    actor: Actor,
    id: string,
    input: z.infer<typeof claimDecisionInput>,
    meta: Meta,
  ) {
    const row = await this.loadClaim(actor, id, true);
    const { claim } = row;
    assertClaimTransition(claim.status, input.status);
    const now = this.clock.now();
    if (input.status === 'in_review')
      return this.transitionClaim(actor, row, { status: 'in_review' }, meta);
    if (input.status === 'rejected') {
      if (!input.rejectionReason) throw fieldError('rejectionReason', 'REASON_REQUIRED');
      return this.transitionClaim(
        actor,
        row,
        { status: 'rejected', rejectionReason: input.rejectionReason, decidedAt: now },
        meta,
      );
    }
    const approved =
      input.amountApprovedMinor ??
      (input.status === 'approved' ? claim.amountClaimedMinor : undefined);
    if (
      approved === undefined ||
      approved > claim.amountClaimedMinor ||
      (input.status === 'partially_approved' &&
        (approved <= 0 || approved >= claim.amountClaimedMinor))
    )
      throw fieldError('amountApprovedMinor', 'INVALID_AMOUNT');
    return this.transitionClaim(
      actor,
      row,
      { status: input.status, amountApprovedMinor: approved, decidedAt: now },
      meta,
    );
  }

  async recordClaimPayment(
    actor: Actor,
    id: string,
    input: z.infer<typeof claimPaymentInput>,
    meta: Meta,
  ) {
    const { tx, orgId, userId } = actor;
    const row = await this.loadClaim(actor, id, true);
    const { claim } = row;
    assertClaimTransition(claim.status, 'paid');
    const amountMinor = input.amountMinor ?? claim.amountApprovedMinor ?? 0;
    const invoice = await this.loadInvoice(actor, claim.invoiceId, 'billing.front_desk', 'update');
    const now = this.clock.now();
    const receivedAt = input.receivedAt ? new Date(input.receivedAt) : now;
    if (receivedAt.getTime() > now.getTime() + 60_000) unprocessable('INVALID_DATE');
    const applied = await this.applyPayment(tx, invoice, amountMinor, true);
    const [payment] = await tx
      .insert(payments)
      .values({
        organizationId: orgId,
        invoiceId: invoice.id,
        insuranceClaimId: claim.id,
        amountMinor,
        method: 'insurance',
        status: 'succeeded',
        recordedBy: userId,
        receivedAt,
      })
      .returning();
    await this.paymentAudits(actor, invoice, payment, applied, meta);
    // An insurer may pay more than it approved: record it and flag the difference.
    const overpaidMinor = amountMinor - (claim.amountApprovedMinor ?? 0);
    if (overpaidMinor > 0)
      await this.record(
        actor,
        {
          action: 'claim.overpayment',
          resourceType: 'insurance_claim',
          resourceId: claim.id,
          patientId: claim.patientId,
          metadata: {
            paymentId: payment.id,
            invoiceId: invoice.id,
            amountApprovedMinor: claim.amountApprovedMinor,
            amountMinor,
            overpaidMinor,
          },
        },
        meta,
      );
    return this.transitionClaim(
      actor,
      { ...row, paidMinor: amountMinor },
      { status: 'paid' },
      meta,
    );
  }

  private async transitionClaim(
    actor: Actor,
    row: Awaited<ReturnType<BillingService['loadClaim']>>,
    set: Partial<typeof insuranceClaims.$inferInsert> & { status: ClaimStatus },
    meta: Meta,
  ) {
    const [claim] = await actor.tx
      .update(insuranceClaims)
      .set(set)
      .where(
        and(eq(insuranceClaims.organizationId, actor.orgId), eq(insuranceClaims.id, row.claim.id)),
      )
      .returning();
    await this.claimAudit(actor, claim, 'claim.status_changed', row.claim.status, meta);
    return this.claimView(actor, { ...row, claim });
  }
}

const claimStatusSet = new Set<string>([
  'draft',
  'submitted',
  'in_review',
  'approved',
  'partially_approved',
  'rejected',
  'paid',
]);

const invoiceCursorId = z.string().regex(uuidPattern);

function fieldError(field: string, code: string) {
  return new InvalidFieldsException({ [field]: code });
}

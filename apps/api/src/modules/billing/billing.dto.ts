import {
  MAX_INVOICE_ITEMS,
  MAX_INVOICE_SUBTOTAL_MINOR,
  MAX_PAYMENT_MINOR,
  MAX_QUANTITY,
  MAX_UNIT_PRICE_MINOR,
} from '@clinik/shared';
import { ApiProperty } from '@nestjs/swagger';
import { z } from 'zod';
import { InvalidFieldsException } from '../../core/errors/http-validation';
import { pageLimit } from '../../core/pagination/cursor';
import {
  claimStatuses,
  invoiceStatuses,
  paymentMethods,
  paymentStatuses,
  serviceCodeCategories,
} from '../../core/db/schema/m5';

const id = z.guid().transform((value) => value.toLowerCase());
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes('\0'));
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((value) => !value.includes('\0'))
    .transform((value) => value || null)
    .nullable()
    .optional();
const minor = (max: number) => z.number().int().min(0).max(max);
const positiveMinor = (max: number) => z.number().int().min(1).max(max);
const isoDate = z.iso.date();

export const serviceCodeInput = z.strictObject({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{1,32}$/),
  name: text(200),
  description: optionalText(1000),
  category: z.enum(serviceCodeCategories).nullable().optional(),
  unitPriceMinor: minor(MAX_UNIT_PRICE_MINOR),
});

export const serviceCodePatch = z
  .strictObject({
    name: text(200).optional(),
    description: optionalText(1000),
    category: z.enum(serviceCodeCategories).nullable().optional(),
    unitPriceMinor: minor(MAX_UNIT_PRICE_MINOR).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0);

export const serviceCodeQuery = z.strictObject({
  includeInactive: z.enum(['true', 'false']).optional(),
});

const catalogueItem = z.strictObject({
  serviceCodeId: id,
  quantity: z.number().int().min(1).max(MAX_QUANTITY),
});
const customItem = z.strictObject({
  description: text(300),
  unitPriceMinor: minor(MAX_UNIT_PRICE_MINOR),
  quantity: z.number().int().min(1).max(MAX_QUANTITY),
});
export const invoiceItemInput = z.union([catalogueItem, customItem]);
const items = z.array(invoiceItemInput).max(MAX_INVOICE_ITEMS);

export const invoiceInput = z.strictObject({
  branchId: id,
  patientId: id,
  appointmentId: id.nullable().optional(),
  dueDate: isoDate.nullable().optional(),
  notes: optionalText(2000),
  discountMinor: minor(MAX_INVOICE_SUBTOTAL_MINOR).default(0),
  items: items.default([]),
});

export const invoicePatch = z
  .strictObject({
    dueDate: isoDate.nullable().optional(),
    notes: optionalText(2000),
    discountMinor: minor(MAX_INVOICE_SUBTOTAL_MINOR).optional(),
    items: items.optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0);

export const invoiceQuery = z.strictObject({
  status: z.enum(invoiceStatuses).optional(),
  unpaid: z.enum(['true']).optional(),
  branchId: id.optional(),
  patientId: id.optional(),
  cursor: z.unknown().optional(),
  limit: pageLimit,
});

export const voidInput = z.strictObject({ reason: text(500) });

export const manualPaymentMethods = ['cash', 'card_terminal', 'bank_transfer'] as const;
export const manualPaymentInput = z.strictObject({
  amountMinor: positiveMinor(MAX_PAYMENT_MINOR),
  method: z.enum(manualPaymentMethods),
  receivedAt: z.iso.datetime({ offset: true }).optional(),
});

export const claimInput = z.strictObject({
  invoiceId: id,
  insurancePolicyId: id,
  amountClaimedMinor: positiveMinor(MAX_INVOICE_SUBTOTAL_MINOR),
  payerReference: optionalText(100),
  notes: optionalText(2000),
});

export const claimPatch = z
  .strictObject({
    payerReference: optionalText(100),
    notes: optionalText(2000),
    amountClaimedMinor: positiveMinor(MAX_INVOICE_SUBTOTAL_MINOR).optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0);

export const claimDecisionInput = z.strictObject({
  status: z.enum(['in_review', 'approved', 'partially_approved', 'rejected']),
  amountApprovedMinor: minor(MAX_INVOICE_SUBTOTAL_MINOR).optional(),
  rejectionReason: optionalText(1000),
});

export const claimPaymentInput = z.strictObject({
  amountMinor: positiveMinor(MAX_PAYMENT_MINOR).optional(),
  receivedAt: z.iso.datetime({ offset: true }).optional(),
});

export const claimQuery = z.strictObject({
  status: z.enum(claimStatuses).optional(),
  invoiceId: id.optional(),
});

export const checkoutInput = z.strictObject({
  amountMinor: positiveMinor(MAX_INVOICE_SUBTOTAL_MINOR),
});

export const idempotencyKeyInput = z.string().regex(/^[\x21-\x7e]{8,128}$/);

/** Field names map to stable codes so forms can show a message next to the field. */
const fieldCodes: Readonly<Record<string, string>> = {
  code: 'INVALID_SERVICE_CODE',
  name: 'INVALID_NAME',
  description: 'INVALID_DESCRIPTION',
  unitPriceMinor: 'INVALID_AMOUNT',
  amountMinor: 'INVALID_AMOUNT',
  amountClaimedMinor: 'INVALID_AMOUNT',
  amountApprovedMinor: 'INVALID_AMOUNT',
  discountMinor: 'INVALID_AMOUNT',
  quantity: 'INVALID_QUANTITY',
  items: 'INVALID_ITEMS',
  dueDate: 'INVALID_DATE',
  receivedAt: 'INVALID_DATE',
  reason: 'REASON_REQUIRED',
  rejectionReason: 'REASON_REQUIRED',
  method: 'INVALID_METHOD',
};

/** Like parseInput, with per-field codes for the billing forms. */
export function parseBilling<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const fieldErrors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const field = [...issue.path]
      .reverse()
      .find((part): part is string => typeof part === 'string' && Object.hasOwn(fieldCodes, part));
    const top = issue.path[0];
    const key = top === 'items' && field && field !== 'items' ? field : (field ?? undefined);
    if (key && !fieldErrors[key]) fieldErrors[key] = fieldCodes[key];
  }
  throw new InvalidFieldsException(fieldErrors);
}

export class ServiceCodeDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
  @ApiProperty({ enum: serviceCodeCategories, nullable: true }) category!:
    (typeof serviceCodeCategories)[number] | null;
  @ApiProperty({ type: Number, description: 'Integer paise' }) unitPriceMinor!: number;
  @ApiProperty({ type: Boolean }) isActive!: boolean;
}

export class ServiceCodeInputDto {
  @ApiProperty({ type: String, pattern: '^[A-Za-z0-9._-]{1,32}$' }) code!: string;
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
  @ApiProperty({ type: String, maxLength: 1000, nullable: true, required: false })
  description?: string | null;
  @ApiProperty({ enum: serviceCodeCategories, nullable: true, required: false })
  category?: (typeof serviceCodeCategories)[number] | null;
  @ApiProperty({ type: Number, minimum: 0, maximum: MAX_UNIT_PRICE_MINOR }) unitPriceMinor!: number;
}

export class ServiceCodePatchDto {
  @ApiProperty({ type: String, maxLength: 200, required: false }) name?: string;
  @ApiProperty({ type: String, maxLength: 1000, nullable: true, required: false })
  description?: string | null;
  @ApiProperty({ enum: serviceCodeCategories, nullable: true, required: false })
  category?: (typeof serviceCodeCategories)[number] | null;
  @ApiProperty({ type: Number, minimum: 0, maximum: MAX_UNIT_PRICE_MINOR, required: false })
  unitPriceMinor?: number;
  @ApiProperty({ type: Boolean, required: false }) isActive?: boolean;
}

export class InvoiceItemInputDto {
  @ApiProperty({ type: String, format: 'uuid', required: false }) serviceCodeId?: string;
  @ApiProperty({ type: String, maxLength: 300, required: false }) description?: string;
  @ApiProperty({ type: Number, minimum: 0, maximum: MAX_UNIT_PRICE_MINOR, required: false })
  unitPriceMinor?: number;
  @ApiProperty({ type: Number, minimum: 1, maximum: MAX_QUANTITY }) quantity!: number;
}

export class InvoiceInputDto {
  @ApiProperty({ type: String, format: 'uuid' }) branchId!: string;
  @ApiProperty({ type: String, format: 'uuid' }) patientId!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true, required: false })
  appointmentId?: string | null;
  @ApiProperty({ type: String, format: 'date', nullable: true, required: false })
  dueDate?: string | null;
  @ApiProperty({ type: String, maxLength: 2000, nullable: true, required: false })
  notes?: string | null;
  @ApiProperty({ type: Number, minimum: 0, required: false }) discountMinor?: number;
  @ApiProperty({ type: [InvoiceItemInputDto], required: false, maxItems: MAX_INVOICE_ITEMS })
  items?: InvoiceItemInputDto[];
}

export class InvoicePatchDto {
  @ApiProperty({ type: String, format: 'date', nullable: true, required: false })
  dueDate?: string | null;
  @ApiProperty({ type: String, maxLength: 2000, nullable: true, required: false })
  notes?: string | null;
  @ApiProperty({ type: Number, minimum: 0, required: false }) discountMinor?: number;
  @ApiProperty({ type: [InvoiceItemInputDto], required: false, maxItems: MAX_INVOICE_ITEMS })
  items?: InvoiceItemInputDto[];
}

export class InvoiceItemDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) serviceCodeId!: string | null;
  @ApiProperty({ type: String }) description!: string;
  @ApiProperty({ type: Number }) quantity!: number;
  @ApiProperty({ type: Number }) unitPriceMinor!: number;
  @ApiProperty({ type: Number }) lineSubtotalMinor!: number;
}

export class InvoiceSummaryDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'uuid' }) branchId!: string;
  @ApiProperty({ type: String }) branch!: string;
  @ApiProperty({ type: String, format: 'uuid' }) patientId!: string;
  @ApiProperty({ type: String }) patientName!: string;
  @ApiProperty({ type: String }) mrn!: string;
  @ApiProperty({ type: String, nullable: true }) invoiceNumber!: string | null;
  @ApiProperty({ enum: invoiceStatuses }) status!: (typeof invoiceStatuses)[number];
  @ApiProperty({ type: String, enum: ['INR'] }) currency!: 'INR';
  @ApiProperty({ type: Number }) subtotalMinor!: number;
  @ApiProperty({ type: Number }) discountMinor!: number;
  @ApiProperty({ type: Number }) totalMinor!: number;
  @ApiProperty({ type: Number }) amountPaidMinor!: number;
  @ApiProperty({ type: Number }) balanceMinor!: number;
  @ApiProperty({ type: Number, description: 'Paid above the total, due for a manual refund' })
  overpaidMinor!: number;
  @ApiProperty({ type: Date, nullable: true }) issuedAt!: Date | null;
  @ApiProperty({ type: String, format: 'date', nullable: true }) dueDate!: string | null;
  @ApiProperty({ type: Number }) version!: number;
  @ApiProperty({ type: Date }) createdAt!: Date;
}

export class InvoicePageDto {
  @ApiProperty({ type: [InvoiceSummaryDto] }) items!: InvoiceSummaryDto[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

export class PaymentDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: Number }) amountMinor!: number;
  @ApiProperty({ enum: paymentMethods }) method!: (typeof paymentMethods)[number];
  @ApiProperty({ enum: paymentStatuses }) status!: (typeof paymentStatuses)[number];
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) insuranceClaimId!: string | null;
  @ApiProperty({ type: Date, nullable: true }) receivedAt!: Date | null;
  @ApiProperty({ type: String, nullable: true }) failureReason!: string | null;
  @ApiProperty({ type: Boolean, description: 'Stripe took money that staff must refund by hand' })
  needsRefund!: boolean;
  @ApiProperty({ type: Date }) createdAt!: Date;
}

export class ClaimSummaryDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String }) claimNumber!: string;
  @ApiProperty({ type: String, format: 'uuid' }) invoiceId!: string;
  @ApiProperty({ type: String, nullable: true }) invoiceNumber!: string | null;
  @ApiProperty({ type: String, format: 'uuid' }) patientId!: string;
  @ApiProperty({ type: String }) patientName!: string;
  @ApiProperty({ type: String, format: 'uuid' }) insurancePolicyId!: string;
  @ApiProperty({ type: String }) payerName!: string;
  @ApiProperty({ type: String, nullable: true }) payerReference!: string | null;
  @ApiProperty({ enum: claimStatuses }) status!: (typeof claimStatuses)[number];
  @ApiProperty({ type: Number }) amountClaimedMinor!: number;
  @ApiProperty({ type: Number, nullable: true }) amountApprovedMinor!: number | null;
  @ApiProperty({ type: Number, description: 'Insurer payment above the approved amount' })
  overpaidMinor!: number;
  @ApiProperty({ type: Date, nullable: true }) submittedAt!: Date | null;
  @ApiProperty({ type: Date, nullable: true }) decidedAt!: Date | null;
  @ApiProperty({ type: String, nullable: true }) rejectionReason!: string | null;
  @ApiProperty({ type: String, nullable: true }) notes!: string | null;
  @ApiProperty({ type: Date }) createdAt!: Date;
}

export class ClaimTimelineEntryDto {
  @ApiProperty({ enum: claimStatuses }) status!: (typeof claimStatuses)[number];
  @ApiProperty({ type: Date }) at!: Date;
}

export class ClaimDto extends ClaimSummaryDto {
  @ApiProperty({ type: String }) timezone!: string;
  @ApiProperty({ type: [ClaimTimelineEntryDto] }) timeline!: ClaimTimelineEntryDto[];
}

export class InvoiceDto extends InvoiceSummaryDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) appointmentId!: string | null;
  @ApiProperty({ type: String, nullable: true }) notes!: string | null;
  @ApiProperty({ type: Date, nullable: true }) voidedAt!: Date | null;
  @ApiProperty({ type: String, nullable: true }) voidReason!: string | null;
  @ApiProperty({ type: [InvoiceItemDto] }) items!: InvoiceItemDto[];
  @ApiProperty({ type: [PaymentDto] }) payments!: PaymentDto[];
  @ApiProperty({ type: [ClaimSummaryDto] }) claims!: ClaimSummaryDto[];
}

export class VoidInputDto {
  @ApiProperty({ type: String, minLength: 1, maxLength: 500 }) reason!: string;
}

export class ManualPaymentInputDto {
  @ApiProperty({ type: Number, minimum: 1, maximum: MAX_PAYMENT_MINOR }) amountMinor!: number;
  @ApiProperty({ enum: manualPaymentMethods, description: 'bank_transfer covers UPI' })
  method!: (typeof manualPaymentMethods)[number];
  @ApiProperty({ type: String, format: 'date-time', required: false }) receivedAt?: string;
}

export class PaymentResultDto {
  @ApiProperty({ type: PaymentDto }) payment!: PaymentDto;
  @ApiProperty({ type: InvoiceDto }) invoice!: InvoiceDto;
  @ApiProperty({ type: Boolean, description: 'The payment took the paid amount above the total' })
  overpayment!: boolean;
}

export class ClaimInputDto {
  @ApiProperty({ type: String, format: 'uuid' }) invoiceId!: string;
  @ApiProperty({ type: String, format: 'uuid' }) insurancePolicyId!: string;
  @ApiProperty({ type: Number, minimum: 1 }) amountClaimedMinor!: number;
  @ApiProperty({ type: String, maxLength: 100, nullable: true, required: false })
  payerReference?: string | null;
  @ApiProperty({ type: String, maxLength: 2000, nullable: true, required: false })
  notes?: string | null;
}

export class ClaimPatchDto {
  @ApiProperty({ type: String, maxLength: 100, nullable: true, required: false })
  payerReference?: string | null;
  @ApiProperty({ type: String, maxLength: 2000, nullable: true, required: false })
  notes?: string | null;
  @ApiProperty({ type: Number, minimum: 1, required: false }) amountClaimedMinor?: number;
}

export class ClaimDecisionInputDto {
  @ApiProperty({ enum: ['in_review', 'approved', 'partially_approved', 'rejected'] })
  status!: 'in_review' | 'approved' | 'partially_approved' | 'rejected';
  @ApiProperty({ type: Number, minimum: 0, required: false }) amountApprovedMinor?: number;
  @ApiProperty({ type: String, maxLength: 1000, nullable: true, required: false })
  rejectionReason?: string | null;
}

export class ClaimPaymentInputDto {
  @ApiProperty({ type: Number, minimum: 1, required: false }) amountMinor?: number;
  @ApiProperty({ type: String, format: 'date-time', required: false }) receivedAt?: string;
}

export class PortalInvoiceItemDto {
  @ApiProperty({ type: String }) description!: string;
  @ApiProperty({ type: Number }) quantity!: number;
  @ApiProperty({ type: Number }) unitPriceMinor!: number;
  @ApiProperty({ type: Number }) lineSubtotalMinor!: number;
}

export class PortalClaimDto {
  @ApiProperty({ type: String }) claimNumber!: string;
  @ApiProperty({ enum: claimStatuses }) status!: (typeof claimStatuses)[number];
}

class PortalPaymentDto {
  @ApiProperty({ type: String }) method!: string;
  @ApiProperty({ type: String }) status!: string;
  @ApiProperty({ type: Number }) amountMinor!: number;
  @ApiProperty({ type: Date }) date!: Date;
}
export class PortalInvoiceDto {
  @ApiProperty({ type: String }) timezone!: string;
  @ApiProperty({ type: [PortalPaymentDto] }) payments!: PortalPaymentDto[];
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'uuid' }) organizationId!: string;
  @ApiProperty({ type: String }) clinic!: string;
  @ApiProperty({ type: String }) invoiceNumber!: string;
  @ApiProperty({ enum: ['issued', 'partially_paid', 'paid', 'void'] })
  status!: 'issued' | 'partially_paid' | 'paid' | 'void';
  @ApiProperty({ type: Date }) issuedAt!: Date;
  @ApiProperty({ type: String, format: 'date', nullable: true }) dueDate!: string | null;
  @ApiProperty({ type: Number }) subtotalMinor!: number;
  @ApiProperty({ type: Number }) discountMinor!: number;
  @ApiProperty({ type: Number }) totalMinor!: number;
  @ApiProperty({ type: Number }) amountPaidMinor!: number;
  @ApiProperty({ type: Number }) balanceMinor!: number;
  @ApiProperty({ type: Boolean }) payable!: boolean;
  @ApiProperty({ type: [PortalInvoiceItemDto] }) items!: PortalInvoiceItemDto[];
  @ApiProperty({ type: [PortalClaimDto] }) claims!: PortalClaimDto[];
}

export class CheckoutInputDto {
  @ApiProperty({ type: Number, minimum: 1, description: 'The balance shown to the patient' })
  amountMinor!: number;
}

export class CheckoutDto {
  @ApiProperty({ type: String, description: 'Stripe-hosted Checkout page' }) checkoutUrl!: string;
}

export class WebhookAckDto {
  @ApiProperty({ type: Boolean }) received!: boolean;
}

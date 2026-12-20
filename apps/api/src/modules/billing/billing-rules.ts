import { HttpException } from '@nestjs/common';
import type { claimStatuses, invoiceStatuses } from '../../core/db/schema/m5';

export type InvoiceStatus = (typeof invoiceStatuses)[number];
export type ClaimStatus = (typeof claimStatuses)[number];

export function conflict(code: string): never {
  throw new HttpException({ code }, 409);
}

export function unprocessable(code: string): never {
  throw new HttpException({ code }, 422);
}

/** Statuses that accept money. A provider-confirmed payment may also land on a paid invoice. */
const payableStatuses: readonly InvoiceStatus[] = ['issued', 'partially_paid'];

export interface PaymentState {
  status: Extract<InvoiceStatus, 'partially_paid' | 'paid'>;
  amountPaidMinor: number;
  overpaidMinor: number;
}

/**
 * The service-layer rule for adding money to an invoice (DATABASE_DESIGN §8):
 * `issued → partially_paid → paid`, and `amount_paid` never decreases. Overpayment is allowed and
 * reported so the caller can flag it for a manual refund.
 */
export function paymentState(
  invoice: { status: InvoiceStatus; totalMinor: number; amountPaidMinor: number },
  amountMinor: number,
  { providerConfirmed = false }: { providerConfirmed?: boolean } = {},
): PaymentState {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) unprocessable('INVALID_AMOUNT');
  const payable =
    payableStatuses.includes(invoice.status) || (providerConfirmed && invoice.status === 'paid');
  if (!payable) conflict('INVOICE_NOT_PAYABLE');
  const amountPaidMinor = invoice.amountPaidMinor + amountMinor;
  if (!Number.isSafeInteger(amountPaidMinor) || amountPaidMinor <= invoice.amountPaidMinor)
    unprocessable('INVALID_AMOUNT');
  return {
    status: amountPaidMinor >= invoice.totalMinor ? 'paid' : 'partially_paid',
    amountPaidMinor,
    overpaidMinor: Math.max(0, amountPaidMinor - invoice.totalMinor),
  };
}

/** `draft → issued`, `issued → void` only with nothing paid. Everything else is refused. */
export function assertInvoiceTransition(
  invoice: { status: InvoiceStatus; amountPaidMinor: number },
  target: 'issued' | 'void',
) {
  if (target === 'issued') {
    if (invoice.status !== 'draft') conflict('INVALID_TRANSITION');
    return;
  }
  if (invoice.status === 'partially_paid' || invoice.status === 'paid')
    conflict('INVOICE_HAS_PAYMENTS');
  if (invoice.status !== 'issued') conflict('INVALID_TRANSITION');
  if (invoice.amountPaidMinor !== 0) conflict('INVOICE_HAS_PAYMENTS');
}

const claimTransitions: Readonly<Record<ClaimStatus, readonly ClaimStatus[]>> = {
  draft: ['submitted'],
  submitted: ['in_review', 'approved', 'partially_approved', 'rejected'],
  in_review: ['approved', 'partially_approved', 'rejected'],
  approved: ['paid'],
  partially_approved: ['paid'],
  rejected: [],
  paid: [],
};

export function assertClaimTransition(from: ClaimStatus, to: ClaimStatus) {
  if (!claimTransitions[from].includes(to)) conflict('INVALID_TRANSITION');
}

export const legalClaimTransitions = claimTransitions;

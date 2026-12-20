'use client';

import { formatInr, MAX_PAYMENT_MINOR, parseInr } from '@clinik/shared';
import { Badge } from '@/components/ui/badge';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { problemMessage } from '@/lib/api-client/problems';
import {
  claimStatusLabel,
  invoiceStatusLabel,
  type ClaimStatus,
  type InvoiceStatus,
} from './billing-data';

/** Paise as ₹1,234.50. Formatting works on digit strings, never on floats. */
export function Money({ minor }: { minor: number }) {
  return <span className="tabular-nums">{formatInr(minor)}</span>;
}

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  const tone = status === 'paid' ? 'positive' : status === 'void' ? 'negative' : 'neutral';
  return <Badge tone={tone}>{invoiceStatusLabel[status]}</Badge>;
}

export function ClaimStatusBadge({ status }: { status: ClaimStatus }) {
  const tone =
    status === 'paid' || status === 'approved' || status === 'partially_approved'
      ? 'positive'
      : status === 'rejected'
        ? 'negative'
        : 'neutral';
  return <Badge tone={tone}>{claimStatusLabel[status]}</Badge>;
}

/**
 * A rupee amount typed by staff. Returns paise or a field code. `allowZero` permits ₹0.00 (prices
 * and discounts); payments and claims must be positive.
 */
export function readAmount(
  value: FormDataEntryValue | null,
  { allowZero = false, max = MAX_PAYMENT_MINOR }: { allowZero?: boolean; max?: number } = {},
): { minor: number } | { error: 'INVALID_AMOUNT' } {
  const minor = typeof value === 'string' ? parseInr(value, max) : null;
  if (minor === null || (!allowZero && minor === 0)) return { error: 'INVALID_AMOUNT' };
  return { minor };
}

export function AmountField({
  name,
  label,
  error,
  defaultValue,
  hint,
  required = true,
  onValue,
}: {
  name: string;
  label: string;
  error?: string;
  defaultValue?: string;
  hint?: string;
  required?: boolean;
  onValue?: (value: string) => void;
}) {
  return (
    <FormField
      label={label}
      hint={hint ?? 'In rupees, for example 1234.50'}
      error={error ? problemMessage({ code: error }) : undefined}
    >
      {(props) => (
        <Input
          {...props}
          name={name}
          inputMode="decimal"
          autoComplete="off"
          required={required}
          maxLength={20}
          defaultValue={defaultValue}
          onChange={onValue ? (event) => onValue(event.currentTarget.value) : undefined}
        />
      )}
    </FormField>
  );
}

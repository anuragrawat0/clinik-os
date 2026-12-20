/**
 * Money is integer minor units (paise) in INR only (D61). The server and the web share these
 * functions so the invoice builder's live totals use the same integer maths as the server, which
 * stays authoritative. No value here is ever a float: every limit keeps sums far below
 * Number.MAX_SAFE_INTEGER, and formatting and parsing work on digit strings.
 */
export const BILLING_CURRENCY = 'INR' as const;
/** ₹1,00,00,000.00 per unit. */
export const MAX_UNIT_PRICE_MINOR = 1_000_000_000;
export const MAX_QUANTITY = 1000;
export const MAX_INVOICE_ITEMS = 100;
/** Largest possible subtotal: 100 items × 1000 × ₹1 crore = 1e14 paise. */
export const MAX_INVOICE_SUBTOTAL_MINOR = MAX_UNIT_PRICE_MINOR * MAX_QUANTITY * MAX_INVOICE_ITEMS;
/** Cap for a single manual payment, which may exceed the balance (overpayment is flagged). */
export const MAX_PAYMENT_MINOR = MAX_INVOICE_SUBTOTAL_MINOR;

export interface MoneyLine {
  quantity: number;
  unitPriceMinor: number;
}

export interface InvoiceTotals {
  lines: number[];
  subtotalMinor: number;
  discountMinor: number;
  totalMinor: number;
}

export type TotalsProblem = 'DISCOUNT_EXCEEDS_SUBTOTAL' | 'INVALID_AMOUNT';

function isMinor(value: number, max: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= max;
}

export function lineTotalMinor({ quantity, unitPriceMinor }: MoneyLine): number {
  return quantity * unitPriceMinor;
}

/** `line = qty × unit_price`, `subtotal = Σ lines`, `total = subtotal − discount` (no tax, D11r). */
export function invoiceTotals(
  items: readonly MoneyLine[],
  discountMinor: number,
): InvoiceTotals | TotalsProblem {
  if (items.length > MAX_INVOICE_ITEMS) return 'INVALID_AMOUNT';
  if (
    !isMinor(discountMinor, MAX_INVOICE_SUBTOTAL_MINOR) ||
    items.some(
      ({ quantity, unitPriceMinor }) =>
        !Number.isSafeInteger(quantity) ||
        quantity < 1 ||
        quantity > MAX_QUANTITY ||
        !isMinor(unitPriceMinor, MAX_UNIT_PRICE_MINOR),
    )
  )
    return 'INVALID_AMOUNT';
  const lines = items.map(lineTotalMinor);
  const subtotalMinor = lines.reduce((sum, line) => sum + line, 0);
  if (discountMinor > subtotalMinor) return 'DISCOUNT_EXCEEDS_SUBTOTAL';
  return { lines, subtotalMinor, discountMinor, totalMinor: subtotalMinor - discountMinor };
}

export function balanceMinor(invoice: { totalMinor: number; amountPaidMinor: number }): number {
  return Math.max(0, invoice.totalMinor - invoice.amountPaidMinor);
}

export function overpaidMinor(invoice: { totalMinor: number; amountPaidMinor: number }): number {
  return Math.max(0, invoice.amountPaidMinor - invoice.totalMinor);
}

/** Groups rupees in the Indian system (12,34,567) from a digit string. */
function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const head = digits.slice(0, -3);
  const tail = digits.slice(-3);
  return `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${tail}`;
}

/** `123450` → `₹1,234.50`. Works on the digit string, never on a float. */
export function formatInr(minor: number): string {
  if (!Number.isSafeInteger(minor)) return '—';
  const sign = minor < 0 ? '−' : '';
  const digits = String(Math.abs(minor)).padStart(3, '0');
  return `${sign}₹${groupIndian(digits.slice(0, -2))}.${digits.slice(-2)}`;
}

/**
 * Parses a rupee amount typed by staff (`1234`, `1,234.5`, `₹1234.50`) into paise. Returns null
 * for anything else, including more than two decimals, negatives and values above `max`.
 */
export function parseInr(input: string, max = MAX_PAYMENT_MINOR): number | null {
  const text = input.trim().replace(/^₹\s*/, '').replaceAll(',', '');
  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const minor = Number(`${match[1]}${(match[2] ?? '').padEnd(2, '0')}`);
  return Number.isSafeInteger(minor) && minor <= max ? minor : null;
}

/** Paise as an editable rupee string: `123450` → `1234.50`. */
export function minorToInput(minor: number): string {
  const digits = String(Math.abs(minor)).padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

export const labDecimal = /^-?\d{1,16}(?:\.\d{1,10})?$/;

function scaledDecimal(value: string) {
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  const sign = value.startsWith('-') ? '-' : '';
  return BigInt(`${sign}${whole}${fraction.padEnd(10, '0')}`);
}

/**
 * How a chosen interpretation contradicts the value and its reference range, or null. It is null
 * whenever the numbers cannot tell: text, an open side of the range, or an inverted range.
 */
export function labInterpretationConflict(
  value: string,
  low: string,
  high: string,
  interpretation: string,
): 'below' | 'within' | 'above' | null {
  if (!labDecimal.test(value) || labReferenceRangeInverted(low, high)) return null;
  const number = scaledDecimal(value);
  const lowest = labDecimal.test(low) ? scaledDecimal(low) : null;
  const highest = labDecimal.test(high) ? scaledDecimal(high) : null;
  if (lowest !== null && number < lowest)
    return ['normal', 'high'].includes(interpretation) ? 'below' : null;
  if (highest !== null && number > highest)
    return ['normal', 'low'].includes(interpretation) ? 'above' : null;
  // Within every known limit. Each label needs only the limits that could prove it right.
  const contradicted =
    (interpretation === 'low' && lowest !== null) ||
    (interpretation === 'high' && highest !== null) ||
    (['critical', 'abnormal'].includes(interpretation) && lowest !== null && highest !== null);
  return contradicted ? 'within' : null;
}

export function labReferenceRangeInverted(low?: string, high?: string) {
  return Boolean(
    low &&
    high &&
    labDecimal.test(low) &&
    labDecimal.test(high) &&
    scaledDecimal(low) > scaledDecimal(high),
  );
}

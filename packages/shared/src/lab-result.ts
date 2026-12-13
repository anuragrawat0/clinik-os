export const labDecimal = /^-?\d{1,16}(?:\.\d{1,10})?$/;

function scaledDecimal(value: string) {
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  const sign = value.startsWith('-') ? '-' : '';
  return BigInt(`${sign}${whole}${fraction.padEnd(10, '0')}`);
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

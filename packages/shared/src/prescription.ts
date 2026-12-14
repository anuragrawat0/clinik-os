export const prescriptionNumberLimits = {
  durationDays: { min: 1, max: 32_767, step: 1 },
  quantity: { min: 0.01, max: 99_999_999.99, step: 0.01 },
  refills: { min: 0, max: 12, step: 1 },
} as const;

export function isPrescriptionQuantity(value: string): boolean {
  return /^(?:0|[1-9][0-9]{0,7})(?:\.[0-9]{1,2})?$/.test(value) && Number(value) > 0;
}

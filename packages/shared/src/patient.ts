import { z } from 'zod';

export const sexAtBirthValues = ['female', 'male', 'intersex', 'unknown'] as const;
export const sexAtBirth = z.enum(sexAtBirthValues);
export const patientPhone = z.string().regex(/^\+[1-9]\d{6,14}$/);
export const patientEmail = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const patientMrn = z.string().regex(/^MRN-\d{6}$/);
export const patientReasonCode = z.enum([
  'duplicate_of_existing',
  'registered_in_error',
  'patient_request',
  'other',
]);
export const nonDuplicatePatientReasonCode = patientReasonCode.exclude(['duplicate_of_existing']);
const existingPatientId = z.guid().toLowerCase();
export const markDuplicateInput = z.strictObject({ existingPatientId });
export const deactivatePatientInput = z.discriminatedUnion('reasonCode', [
  z.strictObject({ reasonCode: nonDuplicatePatientReasonCode }),
  markDuplicateInput.extend({ reasonCode: z.literal('duplicate_of_existing') }),
]);
export type MarkDuplicateInput = z.infer<typeof markDuplicateInput>;
export type DeactivatePatientInput = z.infer<typeof deactivatePatientInput>;

export function patientDateOfBirth(today: string) {
  return z.iso.date().refine((value) => value >= '1900-01-01' && value <= today);
}

import {
  diagnosisCode,
  diagnosisCorrectionReasons,
  isPrescriptionQuantity,
  prescriptionNumberLimits,
} from '@clinik/shared';
import { z } from 'zod';
import {
  allergyCategories,
  allergyCriticalities,
  allergyStatuses,
  allergySystems,
  diagnosisClinicalStatuses,
  diagnosisVerificationStatuses,
  medicationSystems,
} from '../../core/db/schema/m3a';
import { InvalidFieldsException } from '../../core/errors/http-validation';

const requiredText = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().max(max).nullable().optional();
const soapText = () => z.string().max(20_000).nullable();

export const soapInput = z.strictObject({
  subjective: soapText(),
  objective: soapText(),
  assessment: soapText(),
  plan: soapText(),
});
export type SoapInput = z.infer<typeof soapInput>;

export const amendInput = z.strictObject({ reason: requiredText(1_000) });
export { diagnosisCode as diagnosisInput };

export const diagnosisUpdateInput = z
  .strictObject({
    clinicalStatus: z.enum(diagnosisClinicalStatuses).optional(),
    verificationStatus: z.enum(diagnosisVerificationStatuses).optional(),
    abatementDate: z.iso.date().optional(),
    reasonCode: z.enum(diagnosisCorrectionReasons).optional(),
  })
  .refine(
    ({ verificationStatus, reasonCode }) =>
      verificationStatus !== 'entered_in_error' || reasonCode !== undefined,
  );
export type DiagnosisUpdate = z.infer<typeof diagnosisUpdateInput>;

export const allergyInput = z.strictObject({
  substanceDisplay: requiredText(300),
  substanceCode: optionalText(32),
  substanceCodeSystem: z.enum(allergySystems).nullable().optional(),
  category: z.enum(allergyCategories).nullable().optional(),
  criticality: z.enum(allergyCriticalities).nullable().optional(),
  reaction: optionalText(1_000),
  status: z.enum(allergyStatuses).optional(),
});
export type AllergyInput = z.infer<typeof allergyInput>;

const { durationDays, refills } = prescriptionNumberLimits;
const prescriptionItem = z.strictObject({
  medicationDisplay: requiredText(300),
  medicationCode: optionalText(32),
  medicationCodeSystem: z.enum(medicationSystems).nullable().optional(),
  dose: optionalText(100),
  route: optionalText(50),
  frequency: optionalText(100),
  durationDays: z.number().int().min(durationDays.min).max(durationDays.max).nullable().optional(),
  quantity: z.string().refine(isPrescriptionQuantity).nullable().optional(),
  refills: z.number().int().min(refills.min).max(refills.max).optional(),
  instructions: optionalText(1_000),
});

const prescriptionInput = z.strictObject({
  notes: optionalText(2_000),
  items: z.array(prescriptionItem).min(1).max(50),
});
export type PrescriptionInput = z.infer<typeof prescriptionInput>;

const prescriptionFieldCodes: Readonly<
  Partial<Record<keyof PrescriptionInput['items'][number], string>>
> = {
  durationDays: 'INVALID_PRESCRIPTION_DURATION',
  quantity: 'INVALID_PRESCRIPTION_QUANTITY',
  refills: 'INVALID_PRESCRIPTION_REFILLS',
};

export function parsePrescriptionInput(value: unknown): PrescriptionInput {
  const parsed = prescriptionInput.safeParse(value);
  if (parsed.success) return parsed.data;
  const fieldErrors: Record<string, string> = {};
  for (const { path } of parsed.error.issues) {
    const [section, index, field] = path;
    if (section === 'notes') fieldErrors.notes = 'INVALID_PRESCRIPTION_FIELD';
    if (section !== 'items' || typeof index !== 'number' || typeof field !== 'string') continue;
    if (!Object.hasOwn(prescriptionItem.shape, field)) continue;
    fieldErrors[`items.${index}.${field}`] =
      prescriptionFieldCodes[field as keyof typeof prescriptionFieldCodes] ??
      'INVALID_PRESCRIPTION_FIELD';
  }
  throw new InvalidFieldsException(fieldErrors);
}

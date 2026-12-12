import { diagnosisCode, diagnosisCorrectionReasons } from '@clinik/shared';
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

export const prescriptionInput = z.strictObject({
  notes: optionalText(2_000),
  items: z
    .array(
      z.strictObject({
        medicationDisplay: requiredText(300),
        medicationCode: optionalText(32),
        medicationCodeSystem: z.enum(medicationSystems).nullable().optional(),
        dose: optionalText(100),
        route: optionalText(50),
        frequency: optionalText(100),
        durationDays: z.number().int().min(1).max(32_767).nullable().optional(),
        quantity: z
          .string()
          .regex(/^(?:0|[1-9][0-9]{0,7})(?:\.[0-9]{1,2})?$/)
          .refine((value) => Number(value) > 0)
          .nullable()
          .optional(),
        refills: z.number().int().min(0).max(12).optional(),
        instructions: optionalText(1_000),
      }),
    )
    .min(1)
    .max(50),
});
export type PrescriptionInput = z.infer<typeof prescriptionInput>;

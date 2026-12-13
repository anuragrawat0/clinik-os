import { z } from 'zod';
import { interpretations } from '../../core/db/schema/m3b';

const limited = (max: number) => z.string().trim().min(1).max(max);
const decimal = z
  .string()
  .trim()
  .regex(/^-?\d{1,16}(?:\.\d{1,10})?$/);

export const labOrderInput = z.strictObject({
  priority: z.enum(['routine', 'urgent']).default('routine'),
  clinicalNotes: limited(2000).optional(),
  tests: z
    .array(
      z.strictObject({
        loincCode: z.string().regex(/^\d{1,7}-\d$/),
        testName: limited(300),
      }),
    )
    .min(1)
    .max(30)
    .refine((tests) => new Set(tests.map((test) => test.loincCode)).size === tests.length),
});

const resultFields = z.strictObject({
  valueNumeric: decimal.optional(),
  valueText: limited(2000).optional(),
  unit: limited(32).optional(),
  referenceLow: decimal.optional(),
  referenceHigh: decimal.optional(),
  interpretation: z.enum(interpretations).optional(),
  fileId: z.guid().toLowerCase().optional(),
});

function validResult(input: z.infer<typeof resultFields>) {
  return (
    (input.valueNumeric !== undefined ||
      input.valueText !== undefined ||
      input.fileId !== undefined) &&
    (input.referenceLow === undefined ||
      input.referenceHigh === undefined ||
      Number(input.referenceLow) <= Number(input.referenceHigh))
  );
}

export const labResultInput = resultFields.refine(validResult);
export const correctionInput = resultFields.extend({ reason: limited(1000) }).refine(validResult);
export const summaryInput = z.strictObject({ text: z.string().trim().max(4000) });

export type LabOrderInput = z.infer<typeof labOrderInput>;
export type LabResultInput = z.infer<typeof labResultInput>;

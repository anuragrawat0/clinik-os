import { labDecimal, labReferenceRangeInverted } from '@clinik/shared';
import { z } from 'zod';
import { interpretations } from '../../core/db/schema/m3b';
import { InvalidFieldsException } from '../../core/errors/http-validation';

const limited = (max: number) => z.string().trim().min(1).max(max);
const decimal = z.string().trim().regex(labDecimal);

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

export const labResultInput = z
  .strictObject({
    valueNumeric: decimal.optional(),
    valueText: limited(2000).optional(),
    unit: limited(32).optional(),
    referenceLow: decimal.optional(),
    referenceHigh: decimal.optional(),
    interpretation: z.enum(interpretations).optional(),
    fileId: z.guid().toLowerCase().optional(),
  })
  .refine(
    ({ valueNumeric, valueText, fileId }) =>
      valueNumeric !== undefined || valueText !== undefined || fileId !== undefined,
    {
      path: ['valueNumeric'],
    },
  )
  .refine(
    ({ referenceLow, referenceHigh }) => !labReferenceRangeInverted(referenceLow, referenceHigh),
    {
      path: ['referenceHigh'],
    },
  );

export const correctionInput = labResultInput.safeExtend({ reason: limited(1000) });
export const summaryInput = z.strictObject({ text: z.string().trim().max(4000) });

const fieldCodes = {
  valueNumeric: 'INVALID_DECIMAL',
  valueText: 'INVALID_TEXT_RESULT',
  unit: 'INVALID_UNIT',
  referenceLow: 'INVALID_DECIMAL',
  referenceHigh: 'INVALID_DECIMAL',
  interpretation: 'INVALID_INTERPRETATION',
  fileId: 'INVALID_LAB_REPORT',
  reason: 'INVALID_CORRECTION_REASON',
};

export function parseLabResult<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const fieldErrors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const [field] = issue.path;
    if (typeof field !== 'string' || !Object.hasOwn(fieldCodes, field)) continue;
    fieldErrors[field] =
      issue.code === 'custom' && field === 'valueNumeric'
        ? 'RESULT_REQUIRED'
        : issue.code === 'custom' && field === 'referenceHigh'
          ? 'INVALID_REFERENCE_RANGE'
          : fieldCodes[field as keyof typeof fieldCodes];
  }
  throw new InvalidFieldsException(fieldErrors);
}

export type LabOrderInput = z.infer<typeof labOrderInput>;
export type LabResultInput = z.infer<typeof labResultInput>;

import { z } from 'zod';

export * from './rbac';

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  database: z.literal('ok'),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
export { displayName } from './display-name.js';
export {
  canonicalTimeZone,
  isValidTimeZone,
  normalizeTimeZone,
  timeZoneOptions,
} from './time-zone.js';
export * from './patient.js';
export * from './diagnosis.js';
export * from './loinc.js';
export * from './lab-result.js';
export * from './prescription.js';
export * from './storage-config.js';
export * from './storage-diagnostics.js';
export * from './money.js';

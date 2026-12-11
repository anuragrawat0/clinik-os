import { describe, expect, it } from 'vitest';
import { problemMessage } from '../../src/lib/api-client/problems';

// M2 audit probes (2026-12-07). Every problem code the M2 API can emit should map to a specific UI
// message rather than the generic fallback.
const fallback = '__fallback__';
const m2Codes = [
  'POSSIBLE_DUPLICATE',
  'PATIENT_STATE_CHANGED',
  'SAME_PATIENT',
  'EXISTING_PATIENT_INACTIVE',
  'PRIMARY_POLICY_EXISTS',
  'INVALID_POLICY_DATES',
  'BRANCH_INACTIVE',
  'DOCTOR_INACTIVE',
  'DOCTOR_NOT_AT_BRANCH',
  'DOCTOR_HAS_SCHEDULE',
  'AVAILABILITY_OVERLAP',
  'EFFECTIVE_DATE_IN_PAST',
  'SLOT_TAKEN',
  'PATIENT_DOUBLE_BOOKED',
  'OUTSIDE_AVAILABILITY',
  'APPOINTMENT_IN_PAST',
  'SERIES_CONFLICT',
  'INVALID_TRANSITION',
  'VERSION_CONFLICT',
  'IDEMPOTENCY_KEY_REUSED',
  'PATIENT_INACTIVE',
];

describe('M2 audit web probes', () => {
  it('M2-R9 maps every M2 domain problem code to a specific message', () => {
    expect(m2Codes.filter((code) => problemMessage({ code }, fallback) === fallback)).toEqual([]);
  });

  it('M2-R10 FINDING maps the M2 header problem codes to a specific message', () => {
    expect(
      ['IDEMPOTENCY_KEY_REQUIRED', 'VERSION_REQUIRED'].filter(
        (code) => problemMessage({ code }, fallback) === fallback,
      ),
    ).toEqual([]);
  });
});

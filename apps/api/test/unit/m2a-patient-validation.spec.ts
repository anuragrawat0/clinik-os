import {
  deactivatePatientInput,
  markDuplicateInput,
  patientDateOfBirth,
  patientEmail,
  patientMrn,
  patientPhone,
  patientReasonCode,
  sexAtBirth,
} from '@clinik/shared';
import { describe, expect, it } from 'vitest';

describe('shared patient validation', () => {
  it('validates calendar dates from 1900 through the current UTC date', () => {
    const dob = patientDateOfBirth('2026-11-29');
    for (const date of ['1900-01-01', '2000-02-29', '2026-11-29'])
      expect(dob.parse(date)).toBe(date);
    for (const date of ['1899-12-31', '1900-02-29', '2026-11-30', '2026-1-1'])
      expect(dob.safeParse(date).success).toBe(false);
  });

  it('uses the supplied UTC calendar date at the Kolkata day boundary', () => {
    // At 01:00 in Kolkata, an organization using UTC still supplies November 29.
    const istAfterMidnight = new Date('2026-11-29T19:30:00Z').toISOString().slice(0, 10);
    const istBound = patientDateOfBirth(istAfterMidnight);
    expect(istBound.safeParse('2026-11-29').success).toBe(true);
    expect(istBound.safeParse('2026-11-30').success).toBe(false);

    // The same input becomes valid only when the UTC date rolls over.
    const utcMidnight = new Date('2026-11-30T00:00:00Z').toISOString().slice(0, 10);
    expect(patientDateOfBirth(utcMidnight).safeParse('2026-11-30').success).toBe(true);
  });

  it('accepts the four patient reason codes and rejects free text', () => {
    for (const code of ['duplicate_of_existing', 'registered_in_error', 'patient_request', 'other'])
      expect(patientReasonCode.parse(code)).toBe(code);
    expect(patientReasonCode.safeParse('Duplicate intake').success).toBe(false);
  });

  it('uses an ID-only mark schema and requires a reference only for duplicate deactivation', () => {
    const existingPatientId = '60000000-0000-0000-0000-000000000001';
    expect(markDuplicateInput.parse({ existingPatientId })).toEqual({ existingPatientId });
    expect(
      markDuplicateInput.safeParse({ existingPatientId, reasonCode: 'duplicate_of_existing' })
        .success,
    ).toBe(false);
    expect(deactivatePatientInput.safeParse({ reasonCode: 'duplicate_of_existing' }).success).toBe(
      false,
    );
    expect(
      deactivatePatientInput.parse({ reasonCode: 'duplicate_of_existing', existingPatientId }),
    ).toEqual({
      reasonCode: 'duplicate_of_existing',
      existingPatientId,
    });
    expect(
      deactivatePatientInput.safeParse({ reasonCode: 'other', existingPatientId }).success,
    ).toBe(false);
  });

  it('requires E.164 and a six-digit MRN', () => {
    for (const phone of ['+1234567', '+919876543210', '+123456789012345'])
      expect(patientPhone.parse(phone)).toBe(phone);
    for (const phone of ['+0234567', '919876543210', '+12 34567', '+1234567890123456'])
      expect(patientPhone.safeParse(phone).success).toBe(false);
    expect(patientMrn.parse('MRN-000001')).toBe('MRN-000001');
    for (const mrn of ['MRN-00001', 'mrn-000001', 'MRN-0000001'])
      expect(patientMrn.safeParse(mrn).success).toBe(false);
  });

  it('normalizes email and validates the sex at birth enumeration', () => {
    expect(patientEmail.parse(' TEST@Example.Test ')).toBe('test@example.test');
    expect(patientEmail.safeParse('example.test').success).toBe(false);
    for (const value of ['female', 'male', 'intersex', 'unknown'])
      expect(sexAtBirth.parse(value)).toBe(value);
    expect(sexAtBirth.safeParse('other').success).toBe(false);
  });
});

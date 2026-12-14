import { expect, it } from 'vitest';
import { displayError, inputProblem } from '@/lib/api-client/problems';

it('explains the verification requirement for the specific patient action', () => {
  expect(displayError(inputProblem('PATIENT_PORTAL_INVITE_UNVERIFIED'))).toBe(
    'Verify the patient before inviting them to the portal.',
  );
  expect(displayError(inputProblem('PATIENT_NOT_VERIFIED'))).toBe(
    'Verify the patient before starting the visit.',
  );
});

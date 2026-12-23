// M7 problem mapping for staff reads and writes (D68). Synthetic data only.
import { describe, expect, it } from 'vitest';
import {
  displayError,
  isForbiddenResponse,
  isProblem,
  problemMessage,
  resourceData,
} from '../../src/lib/api-client/problems';

const forbidden = "You don't have permission for this action.";

function refused(status: number, error: unknown) {
  try {
    resourceData({ response: new Response(null, { status }), error });
  } catch (problem) {
    return problem;
  }
  throw new Error('resourceData accepted a failed response.');
}

describe('M7 resourceData keeps the API problem code', () => {
  it.each([
    ['no body', undefined],
    ['an empty body', ''],
    ['a FORBIDDEN problem', { code: 'FORBIDDEN', status: 403 }],
  ])('maps a 403 with %s to FORBIDDEN', (_, error) => {
    const problem = refused(403, error);
    expect(isProblem(problem, 'FORBIDDEN')).toBe(true);
    expect(isForbiddenResponse(problem)).toBe(true);
    expect(displayError(problem)).toBe(forbidden);
  });

  it.each([
    [
      'SELF_ACTION_FORBIDDEN',
      'Ask another authorized staff member to perform this action on your record.',
    ],
    ['CSRF_REJECTED', 'Reload the page before trying again.'],
  ])('shows the %s message for a 403 that names it', (code, message) => {
    const problem = refused(403, { code, status: 403 });
    expect(isProblem(problem, code)).toBe(true);
    expect(isProblem(problem, 'FORBIDDEN')).toBe(false);
    expect(displayError(problem)).toBe(message);
  });

  it('still maps any 404 to NOT_FOUND', () => {
    const problem = refused(404, { code: 'PATIENT_NOT_FOUND', status: 404 });
    expect(isProblem(problem, 'NOT_FOUND')).toBe(true);
    expect(displayError(problem)).toBe('Record not found.');
  });

  it('explains a reserved clinic URL', () => {
    expect(displayError(refused(422, { code: 'ORG_SLUG_RESERVED', status: 422 }))).toBe(
      'That clinic URL is reserved. Choose a different one.',
    );
  });

  it('maps the three M7 patient problem codes to their exact messages', () => {
    expect(problemMessage({ code: 'PATIENT_HAS_OPEN_ITEMS' })).toBe(
      'Finish open visits and settle or void outstanding invoices before deactivating this record.',
    );
    expect(problemMessage({ code: 'SELF_ACTION_FORBIDDEN' })).toBe(
      'Ask another authorized staff member to perform this action on your record.',
    );
    expect(problemMessage({ code: 'PATIENT_INACTIVE' })).toBe('This patient record is inactive.');
  });
});

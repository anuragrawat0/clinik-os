const messages: Readonly<Record<string, string>> = {
  FORBIDDEN: "You don't have permission for this action",
  NOT_FOUND: 'Record not found.',
  BRANCH_INACTIVE: 'This branch is inactive. Choose an active branch.',
  INVITATION_PENDING: 'An invitation for this email and role is already pending.',
  ALREADY_HAS_ROLE: 'This person already has that role.',
  OWNER_EXISTS: 'This clinic already has an owner.',
  ORG_SLUG_TAKEN: 'That clinic URL is already in use.',
  BRANCH_CODE_TAKEN: 'That branch code is already in use in this clinic.',
  INVALID_TIMEZONE: 'Choose a supported time zone.',
  INVALID_PASSWORD: 'The current password is incorrect.',
  INVALID_TOKEN: 'This link has expired or was already used. Request a new one.',
  INVALID_CREDENTIALS: 'Unable to sign in. Check your email and password.',
  SELF_GRANT_FORBIDDEN: 'You cannot change your own roles.',
  EMPTY_ROLES: 'Keep at least one role or use Remove to remove this member from the clinic.',
  RATE_LIMITED: 'Too many attempts. Wait a moment and try again.',
  UNAUTHENTICATED: 'Your session ended. Sign in again to continue.',
  VALIDATION_ERROR: 'Check the fields and try again.',
  INVALID_REQUEST: 'Check the fields and try again.',
  INVALID_CURSOR: 'This page is no longer available. Refresh and try again.',
  PASSWORD_TOO_SHORT: 'Use at least 12 characters.',
  PASSWORD_TOO_LONG: 'Use no more than 128 characters.',
  PASSWORD_TOO_COMMON: 'Choose a less common password.',
  PASSWORD_CONTAINS_EMAIL: 'Choose a password that does not contain your email.',
  POSSIBLE_DUPLICATE: 'Possible duplicate patients were found.',
  PATIENT_STATE_CHANGED: 'This record was already resolved',
  PRIMARY_POLICY_EXISTS: 'This patient already has an active primary policy.',
  INVALID_POLICY_DATES: 'The end date must be on or after the start date.',
  SAME_PATIENT: 'Choose a different patient as the existing record.',
  EXISTING_PATIENT_INACTIVE: 'Choose an active patient as the existing record.',
};

export const sessionEndedPath = '/login?reason=session-ended';
export const permissionDeniedMessage = messages.FORBIDDEN;

const fallbackMessages: Readonly<Partial<Record<number, string>>> = {
  401: messages.UNAUTHENTICATED,
  403: messages.FORBIDDEN,
  404: messages.NOT_FOUND,
};

class ApiProblem extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

function problemCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

export function isProblem(error: unknown, code: string): boolean {
  return error instanceof ApiProblem && error.code === code;
}

export function displayError(error: unknown): string {
  return error instanceof ApiProblem ? error.message : problemMessage(undefined);
}

export function problemMessage(
  error: unknown,
  fallback = 'Something went wrong. Please try again.',
): string {
  const code = problemCode(error);
  return code && Object.hasOwn(messages, code) ? messages[code] : fallback;
}

export function checkResponse(response: Response, error: unknown): void {
  if (!response.ok) {
    throw new ApiProblem(
      problemMessage(error, fallbackMessages[response.status]),
      problemCode(error),
    );
  }
}

type ApiResult<T> = {
  data?: T;
  response: Response;
  error?: unknown;
};

export function responseData<T>({ data, response, error }: ApiResult<T>): T {
  checkResponse(response, error);
  if (data === undefined) throw new ApiProblem('The server did not return the information needed.');
  return data;
}

export function resourceData<T>(result: ApiResult<T>): T {
  if (result.response.status === 403) throw new ApiProblem(messages.FORBIDDEN, 'FORBIDDEN');
  if (result.response.status === 404) throw new ApiProblem(messages.NOT_FOUND, 'NOT_FOUND');
  return responseData(result);
}

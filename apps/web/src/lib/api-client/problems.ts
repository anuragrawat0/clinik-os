const messages: Readonly<Record<string, string>> = {
  FORBIDDEN: "You don't have permission for this action.",
  NOT_FOUND: 'Record not found.',
  READ_UNAVAILABLE: 'This information is unavailable for your account.',
  BRANCH_INACTIVE: 'This branch is inactive. Choose an active branch.',
  EFFECTIVE_DATE_IN_PAST: 'Choose an effective date from today onward in the branch’s time zone.',
  DOCTOR_INACTIVE: 'This doctor is inactive.',
  DOCTOR_NOT_AT_BRANCH: 'This doctor is not assigned to the selected branch.',
  AVAILABILITY_OVERLAP:
    'These hours overlap existing hours for this doctor. Check the time blocks at each branch.',
  DOCTOR_HAS_SCHEDULE:
    'Resolve the doctor’s future, checked-in, or in-progress appointments, open weekly hours, and future exceptions before removing this role.',
  SLOT_TAKEN: 'This time was just booked. Pick another.',
  PATIENT_DOUBLE_BOOKED: 'An appointment is already booked for this time.',
  PENDING_BOOKING_LIMIT:
    'Up to three upcoming appointments are allowed before the clinic confirms your details. Contact the clinic for help.',
  OUTSIDE_AVAILABILITY: 'Pick a time from the doctor’s current availability.',
  APPOINTMENT_IN_PAST: 'Choose a start time in the future.',
  CANCELLATION_WINDOW_CLOSED: 'Online cancellation is closed. Contact the clinic for help.',
  SERIES_CONFLICT: 'The series could not be booked. Review the conflicting dates.',
  INVALID_TRANSITION: 'This record cannot move to the selected status.',
  SUMMARY_RELEASED: 'The released visit summary is read-only.',
  FILE_NOT_AVAILABLE: 'This file is unavailable.',
  FILE_UPLOAD_MISSING: 'The upload has not reached storage. Try uploading the file again.',
  STORAGE_UNAVAILABLE: 'File storage is unavailable. Try again later.',
  DAILY_UNAVAILABLE: 'The video provider is unavailable. Try joining again.',
  VIDEO_WINDOW_CLOSED: 'This action is available only during the video visit window.',
  VIDEO_SESSION_UNAVAILABLE: 'This video visit has ended or is unavailable.',
  PATIENT_EMAIL_REQUIRED:
    'Add an email address to the patient profile before sending an invitation.',
  PATIENT_ALREADY_LINKED: 'Portal access is already set up.',
  VERSION_REQUIRED: 'Reopen the record to load its current version, then try again.',
  VERSION_CONFLICT: 'This record changed. Review the current version before trying again.',
  ENCOUNTER_ALREADY_EXISTS: 'A visit is already open for this appointment.',
  ENCOUNTER_NOT_SIGNED: 'Start the visit and sign its SOAP note before completing it.',
  ENCOUNTER_CLOSED: 'Prescriptions can only be signed during an open visit.',
  PATIENT_NOT_VERIFIED: 'Verify the patient before starting the visit.',
  PATIENT_PORTAL_INVITE_UNVERIFIED: 'Verify the patient before inviting them to the portal.',
  NOTE_NOT_DRAFT: 'This SOAP note is signed. Start an amendment to make a correction.',
  IDEMPOTENCY_KEY_REUSED:
    'This booking was already submitted. Reopen the booking dialog to start a new one.',
  IDEMPOTENCY_KEY_REQUIRED: 'Reopen the booking dialog and submit the booking again.',
  PATIENT_INACTIVE: 'This patient record is inactive.',
  PATIENT_HAS_OPEN_ITEMS:
    'Finish open visits and settle or void outstanding invoices before deactivating this record.',
  SELF_ACTION_FORBIDDEN:
    'Ask another authorized staff member to perform this action on your record.',
  INVALID_AVAILABILITY_HOURS: 'Enter an end time after the start time for each block.',
  INVALID_EXCEPTION_LOCAL_TIME:
    'Both times must exist in the selected time zone and the end must be after the start.',
  INVITATION_PENDING: 'An invitation for this email and role is already pending.',
  ALREADY_HAS_ROLE: 'This person already has that role.',
  OWNER_EXISTS: 'This clinic already has an owner.',
  ORG_SLUG_TAKEN: 'That clinic URL is already in use.',
  ORG_SLUG_RESERVED: 'That clinic URL is reserved. Choose a different one.',
  BRANCH_CODE_TAKEN: 'That branch code is already in use in this clinic.',
  INVALID_TIMEZONE: 'Choose a supported time zone.',
  INVALID_PASSWORD: 'The current password is incorrect.',
  INVALID_TOKEN: 'This link has expired or was already used. Request a new one.',
  INVALID_CREDENTIALS: 'Unable to sign in. Check your email and password.',
  SELF_GRANT_FORBIDDEN: 'You cannot change your own roles.',
  LAST_ROLE: 'Assign another clinic role before revoking this role.',
  EMPTY_ROLES: 'Keep at least one role or use Remove to remove this member from the clinic.',
  CSRF_REJECTED: 'Reload the page before trying again.',
  REAUTH_IN_PROGRESS: 'Another security check is in progress. Wait a moment and try again.',
  REQUEST_FAILED: 'The request could not be completed. Try again.',
  SERVICE_UNAVAILABLE: 'The service is temporarily unavailable. Try again later.',
  // REQUEST_CLOSED is returned after the client disconnects, so there is no UI message.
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
  PATIENT_STATE_CHANGED: 'This record was already resolved.',
  PATIENT_NOT_REACTIVATABLE:
    'This record cannot be reactivated. It is a duplicate, the patient is deceased, or the reason for deactivating it is not clear.',
  PRIMARY_POLICY_EXISTS: 'This patient already has an active primary policy.',
  INVALID_POLICY_DATES: 'The end date must be on or after the start date.',
  SAME_PATIENT: 'Choose a different patient as the existing record.',
  EXISTING_PATIENT_INACTIVE: 'Choose an active patient as the existing record.',
  EMAIL_VERIFICATION_FAILED: 'Unable to verify your email. Check the link and try again.',
  EMAIL_VERIFICATION_UNAVAILABLE: 'This verification link is unavailable.',
  INVALID_PATIENT_SEARCH: 'Enter a valid name or medical record number.',
  INVALID_PATIENT_FIRST_NAME: 'Enter a valid first name.',
  INVALID_PATIENT_LAST_NAME: 'Enter a valid last name.',
  INVALID_PATIENT_BIRTH_DATE: 'Enter a valid date of birth between 1900 and today.',
  INVALID_PATIENT_EMAIL: 'Enter a valid email address.',
  INVALID_PATIENT_PHONE: 'Enter a phone number with its country code, such as +12025550101.',
  UNRECOGNIZED_STORED_PHONE: 'Re-enter the phone number using a listed dial code.',
  INVALID_PATIENT_COUNTRY: 'Choose a country from the list.',
  INVALID_SEX_AT_BIRTH: 'Choose a valid sex at birth.',
  PATIENT_TEXT_TOO_LONG: 'Use 200 characters or fewer.',
  PATIENT_GENDER_REQUIRED: 'Enter a gender.',
  INVALID_POLICY_MEMBER: 'Enter a valid payer and member ID.',
  // M5 billing, payments and claims
  SERVICE_CODE_TAKEN: 'That service code is already in use in this clinic.',
  SERVICE_CODE_INACTIVE: 'This service is inactive. Choose an active service or a custom line.',
  INVALID_SERVICE_CODE: 'Use 1–32 letters, digits, dots, dashes or underscores.',
  INVALID_NAME: 'Enter a name of 200 characters or fewer.',
  INVALID_DESCRIPTION: 'Enter a description within the length limit.',
  INVALID_AMOUNT: 'Enter an amount in rupees with at most two decimals, within the allowed range.',
  INVALID_QUANTITY: 'Enter a whole quantity from 1 to 1,000.',
  INVALID_ITEMS: 'Check the invoice lines and try again.',
  INVALID_METHOD: 'Choose a payment method from the list.',
  INVALID_DATE: 'Enter a valid date that is not in the future.',
  REASON_REQUIRED: 'Enter a reason.',
  DISCOUNT_EXCEEDS_SUBTOTAL: 'The discount cannot be more than the subtotal.',
  APPOINTMENT_ALREADY_INVOICED: 'This appointment already has an invoice.',
  APPOINTMENT_MISMATCH: 'The appointment does not belong to this patient and branch.',
  INVOICE_NOT_EDITABLE: 'Only draft invoices can be edited.',
  INVOICE_EMPTY: 'Add at least one line before issuing the invoice.',
  INVOICE_TOTAL_ZERO: 'An invoice with a zero total cannot be issued.',
  INVOICE_HAS_PAYMENTS: 'An invoice with payments cannot be voided.',
  INVOICE_NOT_PAYABLE: 'This invoice is not open for payment.',
  CONCURRENT_UPDATE: 'Someone else updated this invoice. Reload it and try again.',
  INVOICE_NOT_CLAIMABLE: 'Only issued invoices can have insurance claims.',
  CLAIM_EXCEEDS_INVOICE: 'The claimed amount cannot be more than the invoice total.',
  POLICY_NOT_FOR_PATIENT: "Choose one of this patient's own insurance policies.",
  POLICY_INACTIVE: 'This insurance policy is inactive.',
  CLAIM_NOT_EDITABLE: 'The claimed amount can only change while the claim is a draft.',
  BALANCE_CHANGED: 'The balance changed. Review the invoice and pay the current balance.',
  INVOICE_NOT_PAYABLE_ONLINE:
    'This balance is outside the online payment limits (₹0.50 to ₹99,99,999.99). Contact the clinic to pay another way.',
  PAYMENT_CONFIRMING:
    'We are confirming a payment you already made. Do not pay again. Check My invoices later.',
  PAYMENT_PROVIDER_UNAVAILABLE: 'Online payment is unavailable right now. Try again later.',
  STRIPE_SIGNATURE_INVALID: 'The payment notification could not be verified.',
  STRIPE_LIVEMODE_REJECTED: 'Live payments are not accepted.',
  WEBHOOK_RETRY: 'The payment is still being processed.',
};

export const sessionEndedPath = '/login?reason=session-ended';

const fallbackMessages: Readonly<Partial<Record<number, string>>> = {
  401: messages.UNAUTHENTICATED,
  403: messages.FORBIDDEN,
  404: messages.NOT_FOUND,
  503: messages.SERVICE_UNAVAILABLE,
};

type SeriesConflict = { startsAt: string; reason: string };

class ApiProblem extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly status?: number,
    readonly conflicts: SeriesConflict[] = [],
    readonly fieldErrors: Readonly<Record<string, string>> = {},
  ) {
    super(message);
  }
}

export function seriesConflicts(error: unknown) {
  return error instanceof ApiProblem && error.code === 'SERIES_CONFLICT' ? error.conflicts : [];
}

export function problemFieldErrors(error: unknown): Readonly<Record<string, string>> {
  return error instanceof ApiProblem ? error.fieldErrors : {};
}

function readFieldErrors(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || !value || !('fieldErrors' in value)) return {};
  const { fieldErrors } = value;
  if (typeof fieldErrors !== 'object' || !fieldErrors || Array.isArray(fieldErrors)) return {};
  return Object.fromEntries(
    Object.entries(fieldErrors).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

function readSeriesConflicts(value: unknown): SeriesConflict[] {
  if (
    problemCode(value) !== 'SERIES_CONFLICT' ||
    typeof value !== 'object' ||
    !value ||
    !('conflicts' in value) ||
    !Array.isArray(value.conflicts)
  )
    return [];
  return value.conflicts.flatMap((conflict: unknown) =>
    typeof conflict === 'object' &&
    conflict !== null &&
    'startsAt' in conflict &&
    typeof conflict.startsAt === 'string' &&
    Number.isFinite(Date.parse(conflict.startsAt)) &&
    'reason' in conflict &&
    typeof conflict.reason === 'string'
      ? [{ startsAt: conflict.startsAt, reason: conflict.reason }]
      : [],
  );
}

function problemCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

export function isProblem(error: unknown, code: string): boolean {
  return error instanceof ApiProblem && error.code === code;
}

export function isForbiddenResponse(error: unknown): boolean {
  return error instanceof ApiProblem && error.status === 403;
}

/** The session ended, or this account may no longer see the record. */
export function isAccessLost(error: unknown): boolean {
  return (
    error instanceof ApiProblem &&
    ([401, 403, 404].includes(error.status ?? 0) ||
      ['UNAUTHENTICATED', 'FORBIDDEN', 'NOT_FOUND'].includes(error.code ?? ''))
  );
}

export function displayError(error: unknown): string {
  return error instanceof ApiProblem ? error.message : problemMessage(undefined);
}

export function displayReadError(error: unknown): string {
  return isForbiddenResponse(error) ? messages.READ_UNAVAILABLE : displayError(error);
}

export function problemMessage(
  error: unknown,
  fallback = 'Something went wrong. Please try again.',
): string {
  const code = problemCode(error);
  return code && Object.hasOwn(messages, code) ? messages[code] : fallback;
}

export function inputProblem(code: string): Error {
  return new ApiProblem(problemMessage({ code }), code, 400);
}

export function unconfirmedPrescriptionSave(): Error {
  return new ApiProblem('The server did not confirm the prescription save.');
}

export function checkResponse(response: Response, error: unknown): void {
  if (!response.ok) {
    throw new ApiProblem(
      problemMessage(error, fallbackMessages[response.status]),
      problemCode(error) ?? (response.status === 403 ? 'FORBIDDEN' : undefined),
      response.status,
      readSeriesConflicts(error),
      response.status === 400 && problemCode(error) === 'INVALID_REQUEST'
        ? readFieldErrors(error)
        : {},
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
  if (result.response.status === 404) throw new ApiProblem(messages.NOT_FOUND, 'NOT_FOUND');
  return responseData(result);
}

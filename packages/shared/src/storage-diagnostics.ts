const systemCodes = new Set([
  'EACCES',
  'EADDRINUSE',
  'EADDRNOTAVAIL',
  'ECONNREFUSED',
  'ECONNRESET',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'ETIMEDOUT',
]);

const s3Errors = new Set([
  'AbortError',
  'AccessDenied',
  'AuthorizationHeaderMalformed',
  'BucketAlreadyExists',
  'BucketAlreadyOwnedByYou',
  'Forbidden',
  'InternalError',
  'InvalidAccessKeyId',
  'InvalidBucketName',
  'NoSuchBucket',
  'NoSuchKey',
  'NotFound',
  'PermanentRedirect',
  'RequestTimeout',
  'ServiceUnavailable',
  'SignatureDoesNotMatch',
  'SlowDown',
  'TimeoutError',
]);

export function knownSystemCode(value: unknown) {
  return typeof value === 'string' && systemCodes.has(value) ? value : undefined;
}

export function knownS3Error(value: unknown) {
  return typeof value === 'string' && s3Errors.has(value) ? value : undefined;
}

export function systemErrorCode(error: unknown) {
  return error instanceof Error && 'code' in error ? knownSystemCode(error.code) : undefined;
}

export function networkErrorClass(error: unknown): string {
  if (error instanceof TypeError) return 'TypeError';
  if (error instanceof SyntaxError) return 'SyntaxError';
  if (error instanceof Error) return 'Error';
  return 'UnknownError';
}

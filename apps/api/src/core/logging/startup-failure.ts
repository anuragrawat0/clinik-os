import { DatabaseError } from 'pg';
import type { Logger } from 'pino';
import { ZodError } from 'zod';

export type StartupStep =
  | 'config.load'
  | 'nest.create'
  | 'http.configure'
  | 'http.init'
  | 'db.role-self-check.query'
  | 'db.role-self-check.validate'
  | 'http.listen';

export class StartupFailure extends Error {
  constructor(
    readonly step: StartupStep,
    cause: unknown,
  ) {
    super('Startup step failed', { cause });
  }
}

type StorageStep =
  | 'storage.config'
  | 'storage.headBucket'
  | 'storage.createBucket'
  | 'storage.verifyBucket'
  | 'storage.upload'
  | 'storage.inspect'
  | 'storage.remove'
  | 'storage.download';

export class StorageFailure extends Error {
  constructor(
    readonly step: StorageStep,
    cause?: unknown,
  ) {
    super('File storage failed', { cause });
  }
}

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

function knownS3Error(value: unknown) {
  return typeof value === 'string' && s3Errors.has(value) ? value : undefined;
}

export function storageErrorName(error: unknown) {
  if (!(error instanceof Error)) return undefined;
  const { $response } = error as Error & { $response?: { headers?: Record<string, unknown> } };
  return (
    knownS3Error('Code' in error ? error.Code : undefined) ??
    knownS3Error($response?.headers?.['x-minio-error-code']) ??
    knownS3Error(error.name)
  );
}

export function storageHttpStatus(error: unknown) {
  if (!(error instanceof Error) || !('$metadata' in error)) return undefined;
  const metadata = error.$metadata;
  if (typeof metadata !== 'object' || !metadata || !('httpStatusCode' in metadata))
    return undefined;
  const status = metadata.httpStatusCode;
  return typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599
    ? status
    : undefined;
}

export function storageFailureDetails({ step, cause }: StorageFailure) {
  const systemCode =
    systemErrorCode(cause) ?? systemErrorCode(cause instanceof Error ? cause.cause : undefined);
  const s3ErrorName = storageErrorName(cause);
  const code =
    step === 'storage.config'
      ? cause instanceof ZodError
        ? 'STORAGE_CONFIG_INVALID'
        : 'STORAGE_NOT_CONFIGURED'
      : (systemCode ?? s3ErrorName ?? null);
  return {
    step,
    errorClass: errorClass(cause),
    code,
    systemCode: systemCode ?? null,
    httpStatus: storageHttpStatus(cause) ?? null,
    s3ErrorName: s3ErrorName ?? null,
  };
}

export function errorClass(error: unknown): string {
  if (error instanceof DatabaseError) return 'DatabaseError';
  if (error instanceof ZodError) return 'ZodError';
  if (error instanceof TypeError) return 'TypeError';
  if (error instanceof SyntaxError) return 'SyntaxError';
  if (error instanceof Error) return 'Error';
  return 'UnknownError';
}

export function errorCode(error: unknown): string | undefined {
  if (!(error instanceof Error) || !('code' in error) || typeof error.code !== 'string')
    return undefined;
  if (error instanceof DatabaseError)
    return /^[A-Z0-9]{5}$/.test(error.code) ? error.code : undefined;
  return /^[A-Z][A-Z0-9_]{1,31}$/.test(error.code) ? error.code : undefined;
}

export function systemErrorCode(error: unknown): string | undefined {
  const code = errorCode(error);
  return code && systemCodes.has(code) ? code : undefined;
}

export function errorConstraint(error: unknown): string | undefined {
  return error instanceof DatabaseError &&
    typeof error.constraint === 'string' &&
    /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(error.constraint)
    ? error.constraint
    : undefined;
}

export function logApiStartupFailure(
  logger: Pick<Logger, 'fatal'>,
  step: StartupStep,
  failure: unknown,
): void {
  if (failure instanceof StorageFailure) {
    logger.fatal(storageFailureDetails(failure), 'API startup failed');
    return;
  }
  const error = failure instanceof StartupFailure ? failure.cause : failure;
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  const connectionClosed =
    error instanceof Error && error.message === 'Connection terminated unexpectedly';

  logger.fatal(
    {
      step: failure instanceof StartupFailure ? failure.step : step,
      errorClass: errorClass(error),
      code:
        error instanceof DatabaseError && typeof code === 'string' && /^[A-Z0-9]{5}$/.test(code)
          ? code
          : null,
      ...(typeof code === 'string' && systemCodes.has(code) ? { systemCode: code } : {}),
      ...(connectionClosed ? { reason: 'database-connection-closed' } : {}),
    },
    'API startup failed',
  );
}

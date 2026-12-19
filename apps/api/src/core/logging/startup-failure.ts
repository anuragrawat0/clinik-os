import { knownS3Error, knownSystemCode, networkErrorClass, systemErrorCode } from '@clinik/shared';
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
  | 'http.listen'
  | 'notifications.start';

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

export { systemErrorCode };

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
  return networkErrorClass(error);
}

export function errorCode(error: unknown): string | undefined {
  if (!(error instanceof Error) || !('code' in error) || typeof error.code !== 'string')
    return undefined;
  if (error instanceof DatabaseError)
    return /^[A-Z0-9]{5}$/.test(error.code) ? error.code : undefined;
  return /^[A-Z][A-Z0-9_]{1,31}$/.test(error.code) ? error.code : undefined;
}

export function errorConstraint(error: unknown): string | undefined {
  return error instanceof DatabaseError &&
    typeof error.constraint === 'string' &&
    /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(error.constraint)
    ? error.constraint
    : undefined;
}

/** Provider configuration fields that startup diagnostics may name. Values are never logged. */
const namedConfigFields = new Set<string>([
  'DAILY_MODE',
  'DAILY_API_KEY',
  'DAILY_DOMAIN',
  'STRIPE_MODE',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_PUBLISHABLE_KEY',
  'STRIPE_SUCCESS_URL',
  'STRIPE_CANCEL_URL',
]);

function isConnectionClosed(error: unknown): boolean {
  return error instanceof Error && error.message === 'Connection terminated unexpectedly';
}

/** Logs safe diagnostics only: never the message, connection string or a configuration value. */
export function logWorkerStartupFailure(
  logger: Pick<Logger, 'fatal'>,
  step: StartupStep,
  failure: unknown,
): void {
  const error = failure instanceof StartupFailure ? failure.cause : failure;
  // Zod issue paths hold the variable names declared in the worker schema.
  const configFields =
    error instanceof ZodError ? [...new Set(error.issues.map(({ path }) => String(path[0])))] : [];
  logger.fatal(
    {
      step: failure instanceof StartupFailure ? failure.step : step,
      errorClass: errorClass(error),
      code: error instanceof DatabaseError ? (errorCode(error) ?? null) : null,
      systemCode: systemErrorCode(error) ?? null,
      configFields,
      ...(isConnectionClosed(error) ? { reason: 'database-connection-closed' } : {}),
    },
    'Worker startup failed',
  );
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
  const configFields =
    error instanceof ZodError
      ? [
          ...new Set(
            error.issues.flatMap(({ path: [field] }) =>
              typeof field === 'string' && namedConfigFields.has(field) ? [field] : [],
            ),
          ),
        ]
      : [];
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  const systemCode = knownSystemCode(code);
  const connectionClosed = isConnectionClosed(error);

  logger.fatal(
    {
      step: failure instanceof StartupFailure ? failure.step : step,
      errorClass: errorClass(error),
      code:
        error instanceof DatabaseError && typeof code === 'string' && /^[A-Z0-9]{5}$/.test(code)
          ? code
          : null,
      ...(systemCode ? { systemCode } : {}),
      ...(connectionClosed ? { reason: 'database-connection-closed' } : {}),
      ...(configFields.length ? { fields: configFields } : {}),
    },
    'API startup failed',
  );
}

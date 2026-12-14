import { isIP } from 'node:net';
import { z } from 'zod';

const timeoutMs = z.coerce.number().int().min(1).max(2_147_483_647);
const databaseTimeoutsSchema = z.object({
  DB_POOL_ACQUIRE_TIMEOUT_MS: timeoutMs.default(5_000),
  DB_STATEMENT_TIMEOUT_MS: timeoutMs.default(10_000),
  DB_IDLE_IN_TX_TIMEOUT_MS: timeoutMs.default(15_000),
});
const swaggerEnabled = z
  .stringbool({ truthy: ['true', '1'], falsy: ['false', '0'], case: 'insensitive' })
  .default(false);

const commonConfigSchema = databaseTimeoutsSchema.extend({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

function isCidrOrIp(value: string): boolean {
  const [address, prefix, ...rest] = value.split('/');
  const family = isIP(address ?? '');
  if (family === 0 || rest.length > 0) return false;
  if (prefix === undefined) return true;
  return /^\d{1,3}$/.test(prefix) && Number(prefix) <= (family === 4 ? 32 : 128);
}

/** Comma-separated list of CIDRs or single IPs of reverse proxies whose X-Forwarded-For is trusted. */
const trustedProxyCidrs = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0),
  )
  .refine((entries) => entries.every(isCidrOrIp), {
    message: 'TRUSTED_PROXY_CIDRS must be a comma-separated list of CIDRs or IP addresses.',
  });

const smtpConfig = {
  SMTP_HOST: z.string().trim().min(1).default('127.0.0.1'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(1025),
  MAIL_FROM: z.email().default('no-reply@clinik.test'),
};

const apiConfigSchema = commonConfigSchema
  .extend({
    ...smtpConfig,
    ENABLE_SWAGGER: swaggerEnabled,
    API_PORT: z.coerce.number().int().min(1).max(65_535).default(3001),
    DATABASE_URL: z.string().url(),
    DAILY_MODE: z.enum(['real', 'fake']).optional(),
    DAILY_API_KEY: z
      .string()
      .trim()
      .transform((value) => value || undefined)
      .optional(),
    DAILY_DOMAIN: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.daily\.co$/)
      .optional(),
    TRUSTED_PROXY_CIDRS: trustedProxyCidrs,
    APP_BASE_URL: z
      .url({ protocol: /^https?$/ })
      .refine((value) => {
        const url = new URL(value);
        return url.username === '' && url.password === '' && url.href === `${url.origin}/`;
      }, 'APP_BASE_URL must be an HTTP(S) origin.')
      .default('http://127.0.0.1:3000'),
  })
  .superRefine((config, context) => {
    if (config.NODE_ENV === 'production' && config.DAILY_MODE === 'fake') {
      context.addIssue({
        code: 'custom',
        path: ['DAILY_MODE'],
        message: 'Fake video is development or test only',
      });
      return;
    }
    const real =
      config.DAILY_MODE !== 'fake' &&
      (config.DAILY_MODE === 'real' || config.NODE_ENV === 'production' || !!config.DAILY_API_KEY);
    if (real && !config.DAILY_API_KEY)
      context.addIssue({
        code: 'custom',
        path: ['DAILY_API_KEY'],
        message: 'DAILY_API_KEY is required',
      });
    if (real && !config.DAILY_DOMAIN)
      context.addIssue({
        code: 'custom',
        path: ['DAILY_DOMAIN'],
        message: 'DAILY_DOMAIN is required',
      });
  });

const workerConfigSchema = commonConfigSchema.extend({
  ...smtpConfig,
  WORKER_DATABASE_URL: z.string().url(),
});

export type ApiConfig = z.infer<typeof apiConfigSchema>;
export type WorkerConfig = z.infer<typeof workerConfigSchema>;

export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const mode = env.DAILY_MODE?.trim() || undefined;
  return apiConfigSchema.parse({
    ...env,
    DAILY_MODE: mode,
    DAILY_API_KEY: mode === 'fake' ? undefined : env.DAILY_API_KEY,
    DAILY_DOMAIN: mode === 'fake' ? undefined : env.DAILY_DOMAIN?.trim() || undefined,
  });
}

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  return workerConfigSchema.parse(env);
}

export function loadDatabaseTimeouts(env: NodeJS.ProcessEnv = process.env) {
  return databaseTimeoutsSchema.parse(env);
}

export function loadSwaggerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return swaggerEnabled.parse(env.ENABLE_SWAGGER);
}

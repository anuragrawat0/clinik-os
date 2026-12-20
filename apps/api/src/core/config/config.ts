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

const optionalSecret = z
  .string()
  .trim()
  .transform((value) => value || undefined)
  .optional();
const checkoutReturnUrl = z.url({ protocol: /^https?$/ }).refine((value) => {
  // Zod runs this refine even when the URL check failed: report the field instead of throwing.
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.username === '' && url.password === '' && url.hash === '';
}, 'Checkout return URLs must be HTTP(S) without credentials or fragments.');

/**
 * Stripe runs in test mode only (ARCHITECTURE §7). The real client needs an `sk_test_` key and a
 * `whsec_` webhook secret. The fake is development and test only. Issues name fields, not values.
 */
function checkStripeConfig(
  config: {
    NODE_ENV: string;
    STRIPE_MODE?: 'real' | 'fake';
    STRIPE_SECRET_KEY?: string;
    STRIPE_WEBHOOK_SECRET?: string;
    STRIPE_PUBLISHABLE_KEY?: string;
  },
  context: z.RefinementCtx,
) {
  const issue = (field: string, message: string) =>
    context.addIssue({ code: 'custom', path: [field], message });
  if (config.NODE_ENV === 'production' && config.STRIPE_MODE === 'fake') {
    issue('STRIPE_MODE', 'Fake payments are development or test only');
    return;
  }
  if (config.STRIPE_PUBLISHABLE_KEY && !config.STRIPE_PUBLISHABLE_KEY.startsWith('pk_test_'))
    issue('STRIPE_PUBLISHABLE_KEY', 'Only Stripe test keys are allowed');
  if (config.STRIPE_WEBHOOK_SECRET && !config.STRIPE_WEBHOOK_SECRET.startsWith('whsec_'))
    issue('STRIPE_WEBHOOK_SECRET', 'STRIPE_WEBHOOK_SECRET must be a webhook signing secret');
  if (!stripeIsReal(config)) return;
  if (!config.STRIPE_SECRET_KEY) issue('STRIPE_SECRET_KEY', 'STRIPE_SECRET_KEY is required');
  else if (!config.STRIPE_SECRET_KEY.startsWith('sk_test_'))
    issue('STRIPE_SECRET_KEY', 'Only Stripe test keys are allowed');
  if (!config.STRIPE_WEBHOOK_SECRET)
    issue('STRIPE_WEBHOOK_SECRET', 'STRIPE_WEBHOOK_SECRET is required');
}

export function stripeIsReal(config: {
  NODE_ENV: string;
  STRIPE_MODE?: 'real' | 'fake';
  STRIPE_SECRET_KEY?: string;
}): boolean {
  return (
    config.STRIPE_MODE !== 'fake' &&
    (config.STRIPE_MODE === 'real' ||
      config.NODE_ENV === 'production' ||
      !!config.STRIPE_SECRET_KEY)
  );
}

export const stripeConfigFields = [
  'STRIPE_MODE',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_PUBLISHABLE_KEY',
  'STRIPE_SUCCESS_URL',
  'STRIPE_CANCEL_URL',
] as const;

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
    STRIPE_MODE: z.enum(['real', 'fake']).optional(),
    STRIPE_SECRET_KEY: optionalSecret,
    STRIPE_WEBHOOK_SECRET: optionalSecret,
    STRIPE_PUBLISHABLE_KEY: optionalSecret,
    // Compose passes `${VAR:-}` as an empty string: treat it as unset.
    STRIPE_SUCCESS_URL: z.preprocess((value) => value || undefined, checkoutReturnUrl.optional()),
    STRIPE_CANCEL_URL: z.preprocess((value) => value || undefined, checkoutReturnUrl.optional()),
    TRUSTED_PROXY_CIDRS: trustedProxyCidrs,
    APP_BASE_URL: z
      .url({ protocol: /^https?$/ })
      .refine((value) => {
        if (!URL.canParse(value)) return false;
        const url = new URL(value);
        return url.username === '' && url.password === '' && url.href === `${url.origin}/`;
      }, 'APP_BASE_URL must be an HTTP(S) origin.')
      .default('http://127.0.0.1:3000'),
  })
  .superRefine((config, context) => {
    checkStripeConfig(config, context);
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

/** Every variable the API configuration reads. */
export const apiConfigFields = Object.keys(apiConfigSchema.shape);

export type ApiConfig = z.infer<typeof apiConfigSchema>;
export type WorkerConfig = z.infer<typeof workerConfigSchema>;

export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const mode = env.DAILY_MODE?.trim() || undefined;
  const stripeMode = env.STRIPE_MODE?.trim() || undefined;
  return apiConfigSchema.parse({
    ...env,
    STRIPE_MODE: stripeMode,
    STRIPE_SECRET_KEY: stripeMode === 'fake' ? undefined : env.STRIPE_SECRET_KEY,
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

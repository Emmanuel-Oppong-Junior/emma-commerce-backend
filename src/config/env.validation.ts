import * as Joi from 'joi';
import { DATABASE_URL_SCHEMES } from '../prisma/dialects/database-dialect';
import { PROCESS_ROLES } from '../process-role';
import { DEFAULT_TRUST_PROXY, parseTrustProxy } from './trust-proxy';
import { STATE_BACKENDS } from './state-backend';

const PRODUCTION_SECRET_KEYS = [
  'JWT_SECRET',
  'JWT_REFRESH_SECRET',
  'JWT_RESET_SECRET',
  'GOOGLE_CLIENT_SECRET',
  'FACEBOOK_APP_SECRET',
  'PAYSTACK_SECRET_KEY',
  'CLOUDINARY_API_SECRET',
  'REDIS_PASSWORD',
  'RESEND_API_KEY',
  'HUBTEL_CLIENT_SECRET',
  'MFA_ENCRYPTION_KEY',
  'PAYMENT_CONFIG_ENCRYPTION_KEY',
] as const;

const ENCRYPTION_KEYS = ['MFA_ENCRYPTION_KEY', 'PAYMENT_CONFIG_ENCRYPTION_KEY'] as const;

const JWT_SECRET_KEYS = ['JWT_SECRET', 'JWT_REFRESH_SECRET', 'JWT_RESET_SECRET'] as const;

// Matches values copied from examples and docs. "xxx" must be its own segment (as in "sk_live_xxx")
// so random base64 secrets that happen to contain those letters are not rejected.
const PLACEHOLDER_SECRET_PATTERN =
  /change[-_]?me|replace[-_]?me|placeholder|^your[-_]|^(secret|password|test|example)$|(^|[-_])x{3,}($|[-_])|^(.)\4*$/i;

export function isPlaceholderValue(value: string): boolean {
  return PLACEHOLDER_SECRET_PATTERN.test(value);
}

// A hex key that is one short unit repeated (abab..., 0123456789abcdef...) was typed or copied, not generated.
const REPEATED_UNIT_PATTERN = /^(.{1,16})\1+$/;

const requiredInProduction = (schema: Joi.StringSchema) =>
  schema.when('NODE_ENV', { is: 'production', then: Joi.required(), otherwise: Joi.optional() });

function rejectUnsafeProductionSecrets(env: Record<string, unknown>, helpers: Joi.CustomHelpers) {
  if (env.NODE_ENV !== 'production') return env;

  const placeholderKeys = PRODUCTION_SECRET_KEYS.filter(
    (key) =>
      typeof env[key] === 'string' &&
      (isPlaceholderValue(env[key] as string) ||
        ((ENCRYPTION_KEYS as readonly string[]).includes(key) && REPEATED_UNIT_PATTERN.test(env[key] as string))),
  );
  if (placeholderKeys.length > 0) {
    return helpers.message({
      custom: `Placeholder secret values are not allowed in production: ${placeholderKeys.join(', ')}`,
    });
  }

  if (new Set(JWT_SECRET_KEYS.map((key) => env[key])).size !== JWT_SECRET_KEYS.length) {
    return helpers.message({ custom: `${JWT_SECRET_KEYS.join(', ')} must all be different in production` });
  }

  if (String(env.MFA_ENCRYPTION_KEY).toLowerCase() === String(env.PAYMENT_CONFIG_ENCRYPTION_KEY).toLowerCase()) {
    return helpers.message({ custom: `${ENCRYPTION_KEYS.join(' and ')} must be different in production` });
  }

  return env;
}

export const envValidationSchema = Joi.object({
  // Database
  // The message must not echo the value: the URL holds the database password.
  DATABASE_URL: Joi.string()
    .pattern(new RegExp(`^(${DATABASE_URL_SCHEMES.join('|')})://`, 'i'))
    .message(`"DATABASE_URL" must start with ${DATABASE_URL_SCHEMES.map((scheme) => `${scheme}://`).join(', ')}`)
    .required(),

  // Server
  PORT: Joi.number().default(3000),
  // No default: an unset NODE_ENV used to boot as development (introspection on, errors unmasked, no CSP/HSTS).
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .required()
    .messages({ 'any.required': 'NODE_ENV is required: set it to development, test or production' }),
  ALLOWED_ORIGINS: requiredInProduction(Joi.string()),
  // main.ts picks the process from ROLE before config loads (src/process-role.ts); this keeps the value documented.
  ROLE: Joi.string()
    .valid(...PROCESS_ROLES)
    .default('api'),
  // Express `trust proxy` (main.ts): the hops or addresses of the proxies in front that set X-Forwarded-For. Every per-IP
  // limit keys on the address it yields, so it must match the deployment (default: a proxy on the same host only).
  TRUST_PROXY: Joi.string()
    .default(DEFAULT_TRUST_PROXY)
    .custom((value: string, helpers) =>
      parseTrustProxy(value) === null
        ? helpers.message({
            custom: `TRUST_PROXY must be a hop count (0-10) or a comma-separated list of IPs, CIDRs, loopback, linklocal or uniquelocal; got "${value}"`,
          })
        : value,
    ),

  // JWT
  JWT_SECRET: Joi.string().min(32).required(),
  JWT_REFRESH_SECRET: Joi.string().min(32).required(),
  JWT_TOKEN_AUDIENCE: Joi.string().required(),
  JWT_TOKEN_ISSUER: Joi.string().required(),
  JWT_ACCESS_TOKEN_TTL: Joi.number().default(3600),
  JWT_REFRESH_TOKEN_TTL: Joi.number().default(86400),

  // Google OAuth
  GOOGLE_CLIENT_ID: Joi.string().required(),
  GOOGLE_CLIENT_SECRET: Joi.string().required(),

  // Facebook OAuth
  FACEBOOK_APP_ID: Joi.string().required(),
  FACEBOOK_APP_SECRET: Joi.string().required(),

  // Paystack fallback: used only while the store has no Paystack config in the database (setPaystackConfig). Without
  // either, online payment is unavailable and Paystack webhooks are refused.
  PAYSTACK_SECRET_KEY: Joi.string().optional(),
  PAYSTACK_CALLBACK_URL: Joi.string().uri().optional(),

  // Cloudinary, all three or none; required in production. Elsewhere, without them, uploads are checked but not stored
  // and return a placeholder URL (CloudinaryService), so a developer machine needs no account.
  CLOUDINARY_CLOUD_NAME: requiredInProduction(Joi.string()),
  CLOUDINARY_API_KEY: requiredInProduction(Joi.string()),
  CLOUDINARY_API_SECRET: requiredInProduction(Joi.string()),

  // Where background jobs, the shared short-lived state, rate limits and caches live: Redis, or the database and each
  // process's memory for hosts without Redis (ADR-0019 rule 4). The modules read it once at startup
  // (src/config/state-backend.ts); this keeps the value checked and documented.
  STATE_BACKEND: Joi.string()
    .valid(...STATE_BACKENDS)
    .default('redis'),

  // Redis backs the job queues, shared state, rate limits and caches with STATE_BACKEND=redis; with database the
  // process opens no Redis connection, so it needs none of these.
  REDIS_HOST: Joi.string().when('STATE_BACKEND', { is: 'database', then: Joi.optional(), otherwise: Joi.required() }),
  REDIS_PORT: Joi.number().port().default(6379),
  REDIS_PASSWORD: Joi.string().optional(),
  // Logical database index, so test runs and local stacks sharing one Redis server stay apart.
  REDIS_DB: Joi.number().integer().min(0).max(15).default(0),

  // Email (Resend). Required in production, so it cannot boot without sending email; elsewhere emails are skipped
  // (Notification rows SKIPPED with NOT_CONFIGURED) and kept in the dev outbox. A key needs its sender address: there
  // is no default sender.
  RESEND_API_KEY: requiredInProduction(Joi.string()),
  RESEND_FROM_EMAIL: requiredInProduction(Joi.string().email()),

  // Where the customer-facing site lives: password-reset, cart and unsubscribe links in emails and SMS are built on it.
  // Short, because SMS links count against the message length.
  FRONTEND_URL: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .max(100)
    .when('NODE_ENV', {
      is: 'production',
      then: Joi.string()
        .uri({ scheme: ['https'] })
        .required(),
      otherwise: Joi.optional().default('http://localhost:3001'),
    }),

  // Password reset JWT
  JWT_RESET_SECRET: Joi.string().min(32).required(),
  JWT_RESET_TOKEN_TTL: Joi.number().default(900),

  // SMS (Hubtel), all three or none. Without them SMS is skipped (logged with the masked number) and kept in the dev
  // outbox outside production, and phone verification is refused in production.
  HUBTEL_CLIENT_ID: Joi.string().optional(),
  HUBTEL_CLIENT_SECRET: Joi.string().optional(),
  HUBTEL_SENDER_ID: Joi.string()
    .pattern(/^[A-Za-z0-9 ]{1,11}$/)
    .optional()
    .messages({ 'string.pattern.base': 'HUBTEL_SENDER_ID must be 1 to 11 letters, digits or spaces' }),

  // AES-256-GCM key for TOTP secrets at rest: 32 random bytes as hex (`openssl rand -hex 32`).
  MFA_ENCRYPTION_KEY: Joi.string()
    .pattern(/^[0-9a-fA-F]{64}$/)
    .required()
    .messages({ 'string.pattern.base': 'MFA_ENCRYPTION_KEY must be 64 hexadecimal characters (32 bytes)' }),

  // AES-256-GCM key for payment provider secrets stored in the database: 32 random bytes as hex (`openssl rand -hex 32`).
  PAYMENT_CONFIG_ENCRYPTION_KEY: Joi.string()
    .pattern(/^[0-9a-fA-F]{64}$/)
    .required()
    .messages({ 'string.pattern.base': 'PAYMENT_CONFIG_ENCRYPTION_KEY must be 64 hexadecimal characters (32 bytes)' }),

  // Logging
  LOG_LEVEL: Joi.string().valid('error', 'warn', 'info', 'debug').default('info'),

  // Tracing: tracing.ts enables only on the exact string 'true', so other spellings are rejected.
  OTEL_ENABLED: Joi.string().valid('true', 'false').optional(),
  OTEL_SERVICE_NAME: Joi.string().optional(),
  OTEL_EXPORTER_OTLP_ENDPOINT: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .optional(),

  // Metrics: src/telemetry.ts serves Prometheus on METRICS_PORT unless METRICS_ENABLED is exactly 'false'. The API and
  // the worker each need their own port when they share a network namespace.
  METRICS_ENABLED: Joi.string().valid('true', 'false').default('true'),
  METRICS_PORT: Joi.number().port().default(9464),

  // Error tracking: Sentry is on only when SENTRY_DSN is set (src/observability/sentry.ts reads these before this
  // validation runs, so a bad value still stops startup here).
  SENTRY_DSN: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .optional(),
  SENTRY_ENVIRONMENT: Joi.string().optional(),
  SENTRY_RELEASE: Joi.string().optional(),
  SENTRY_TRACES_SAMPLE_RATE: Joi.number().min(0).max(1).default(0),
})
  .and('HUBTEL_CLIENT_ID', 'HUBTEL_CLIENT_SECRET', 'HUBTEL_SENDER_ID')
  .and('CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET')
  .with('RESEND_API_KEY', 'RESEND_FROM_EMAIL')
  .custom(rejectUnsafeProductionSecrets);

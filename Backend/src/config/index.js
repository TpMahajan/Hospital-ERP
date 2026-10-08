import { z } from 'zod';

/**
 * Environment configuration. Every setting is documented in docs/ENVIRONMENT.md.
 *
 * - All values come from process.env; nothing here holds a secret.
 * - Parsing fails fast with a readable message listing every problem.
 * - staging/production additionally run hardening checks (see `hardeningProblems`).
 */

const bool = (def) =>
  z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => (v === undefined ? def : v === 'true' || v === '1'));

const int = (def, { min, max } = {}) => {
  let s = z.coerce.number().int();
  if (min !== undefined) s = s.min(min);
  if (max !== undefined) s = s.max(max);
  return s.default(def);
};

const csv = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const DEFAULT_ALLOWED_MIME = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/dicom',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

const schema = z.object({
  APP_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  SERVICE_NAME: z.string().default('hospital-erp-api'),
  APP_VERSION: z.string().default('0.1.0'),
  PORT: int(4000, { min: 0, max: 65535 }),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  LOG_PRETTY: bool(false),
  TRUST_PROXY: int(0, { min: 0, max: 10 }),
  SHUTDOWN_TIMEOUT_MS: int(15000, { min: 1000 }),
  API_DOCS_ENABLED: bool(false),

  CORS_ALLOWED_ORIGINS: csv,
  JSON_BODY_LIMIT: z.string().default('100kb'),

  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  MONGODB_MAX_POOL_SIZE: int(20, { min: 1 }),
  MONGODB_SERVER_SELECTION_TIMEOUT_MS: int(5000, { min: 500 }),
  MONGODB_TRANSACTIONS_ENABLED: bool(true),
  MONGODB_AUTO_INDEX: bool(false),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_ISSUER: z.string().default('hospital-erp'),
  JWT_AUDIENCE: z.string().default('hospital-erp-clients'),
  ACCESS_TOKEN_TTL_SECONDS: int(900, { min: 60, max: 3600 }),
  REFRESH_TOKEN_IDLE_TTL_DAYS: int(7, { min: 1, max: 90 }),
  REFRESH_TOKEN_ABSOLUTE_TTL_DAYS: int(30, { min: 1, max: 365 }),
  REFRESH_REUSE_GRACE_SECONDS: int(10, { min: 0, max: 120 }),
  REFRESH_COOKIE_NAME: z.string().default('hms_rt'),
  COOKIE_SECURE: bool(true),
  COOKIE_DOMAIN: z.string().optional(),

  PASSWORD_SCRYPT_N: int(131072, { min: 1024 }),
  PASSWORD_SCRYPT_R: int(8, { min: 1 }),
  PASSWORD_SCRYPT_P: int(1, { min: 1 }),
  PASSWORD_MIN_LENGTH: int(12, { min: 8, max: 64 }),
  LOGIN_MAX_FAILED_ATTEMPTS: int(5, { min: 3, max: 20 }),
  LOGIN_LOCKOUT_MINUTES: int(15, { min: 1, max: 1440 }),

  REDIS_ENABLED: bool(false),
  REDIS_URL: z.string().optional(),
  CACHE_ENABLED: bool(false),
  CACHE_DEFAULT_TTL_SECONDS: int(60, { min: 1 }),
  CACHE_NAMESPACES: csv,
  RATE_LIMIT_ENABLED: bool(true),
  RATE_LIMIT_WINDOW_SECONDS: int(60, { min: 1 }),
  RATE_LIMIT_MAX: int(300, { min: 1 }),
  RATE_LIMIT_AUTH_MAX: int(10, { min: 1 }),
  QUEUE_ENABLED: bool(false),

  STORAGE_PROVIDER: z.enum(['s3', 'memory']).default('s3'),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default('ap-south-1'),
  S3_ENDPOINT: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool(false),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_SSE: z.enum(['AES256', 'aws:kms']).default('AES256'),
  S3_KMS_KEY_ID: z.string().optional(),
  STORAGE_MAX_FILE_BYTES: int(10 * 1024 * 1024, { min: 1 }),
  STORAGE_ALLOWED_MIME: csv,
  STORAGE_SIGNED_URL_TTL_SECONDS: int(300, { min: 30, max: 3600 }),

  REALTIME_ENABLED: bool(true),
  AUDIT_ENABLED: bool(true),
});

/** Every environment variable the API reads (used by the docs-drift test). */
export const ENV_VARIABLES = Object.freeze(Object.keys(schema.shape));

const PLACEHOLDER = /change[-_ ]?me|example|placeholder|secret|password|dev[-_]?only/i;

function hardeningProblems(c) {
  const problems = [];
  if (PLACEHOLDER.test(c.JWT_ACCESS_SECRET)) {
    problems.push('JWT_ACCESS_SECRET looks like a placeholder; generate a random value');
  }
  if (c.CORS_ALLOWED_ORIGINS.length === 0) {
    problems.push('CORS_ALLOWED_ORIGINS must list the web origin(s) explicitly');
  }
  if (c.CORS_ALLOWED_ORIGINS.includes('*')) {
    problems.push('CORS_ALLOWED_ORIGINS must not contain "*" (credentials are used)');
  }
  if (c.CORS_ALLOWED_ORIGINS.some((o) => !o.startsWith('https://'))) {
    problems.push('CORS_ALLOWED_ORIGINS must be https:// origins');
  }
  if (!c.COOKIE_SECURE) problems.push('COOKIE_SECURE must be true');
  if (!c.MONGODB_TRANSACTIONS_ENABLED) problems.push('MONGODB_TRANSACTIONS_ENABLED must be true');
  if (!c.RATE_LIMIT_ENABLED) problems.push('RATE_LIMIT_ENABLED must be true');
  if (!c.AUDIT_ENABLED) problems.push('AUDIT_ENABLED must be true');
  if (c.STORAGE_PROVIDER !== 's3') problems.push('STORAGE_PROVIDER must be s3');
  if (c.LOG_PRETTY) problems.push('LOG_PRETTY must be false (structured JSON logs)');
  if (c.PASSWORD_SCRYPT_N < 131072) problems.push('PASSWORD_SCRYPT_N must be >= 131072');
  if (c.APP_ENV === 'production' && c.API_DOCS_ENABLED) {
    problems.push('API_DOCS_ENABLED must be false in production');
  }
  if (/^mongodb(\+srv)?:\/\/[^@/]*@?(localhost|127\.0\.0\.1)/.test(c.MONGODB_URI)) {
    problems.push('MONGODB_URI points at localhost');
  }
  return problems;
}

function consistencyProblems(c) {
  const problems = [];
  if (c.REDIS_ENABLED && !c.REDIS_URL) problems.push('REDIS_ENABLED=true requires REDIS_URL');
  if (c.STORAGE_PROVIDER === 's3' && !c.S3_BUCKET && c.APP_ENV !== 'test') {
    problems.push('STORAGE_PROVIDER=s3 requires S3_BUCKET');
  }
  if (c.S3_SSE === 'aws:kms' && !c.S3_KMS_KEY_ID)
    problems.push('S3_SSE=aws:kms requires S3_KMS_KEY_ID');
  if (Boolean(c.S3_ACCESS_KEY_ID) !== Boolean(c.S3_SECRET_ACCESS_KEY)) {
    problems.push('S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be set together');
  }
  if (c.REFRESH_TOKEN_IDLE_TTL_DAYS > c.REFRESH_TOKEN_ABSOLUTE_TTL_DAYS) {
    problems.push('REFRESH_TOKEN_IDLE_TTL_DAYS must not exceed REFRESH_TOKEN_ABSOLUTE_TTL_DAYS');
  }
  return problems;
}

/** Non-fatal inconsistencies: the app boots (business continuity) but says so loudly. */
function warnings(c) {
  const out = [];
  if (c.CACHE_ENABLED && !c.REDIS_ENABLED) {
    out.push('CACHE_ENABLED=true ignored because REDIS_ENABLED=false (cache disabled)');
  }
  if (c.QUEUE_ENABLED && !c.REDIS_ENABLED) {
    out.push('QUEUE_ENABLED=true ignored because REDIS_ENABLED=false (no queue backend)');
  }
  return out;
}

export class ConfigError extends Error {
  constructor(problems) {
    super(`Invalid configuration:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

export function loadConfig(env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  }
  const raw = parsed.data;
  const problems = consistencyProblems(raw);
  const hardened = raw.APP_ENV === 'staging' || raw.APP_ENV === 'production';
  if (hardened) problems.push(...hardeningProblems(raw));
  if (problems.length) throw new ConfigError(problems);

  const isProd = raw.APP_ENV === 'production';
  return Object.freeze({
    env: raw.APP_ENV,
    isProduction: isProd,
    isHardened: hardened,
    isTest: raw.APP_ENV === 'test',
    warnings: Object.freeze(warnings(raw)),
    service: { name: raw.SERVICE_NAME, version: raw.APP_VERSION },
    server: {
      port: raw.PORT,
      host: raw.HOST,
      trustProxy: raw.TRUST_PROXY,
      shutdownTimeoutMs: raw.SHUTDOWN_TIMEOUT_MS,
      docsEnabled: raw.API_DOCS_ENABLED,
      jsonBodyLimit: raw.JSON_BODY_LIMIT,
    },
    log: { level: raw.LOG_LEVEL, pretty: raw.LOG_PRETTY },
    cors: { allowedOrigins: Object.freeze([...raw.CORS_ALLOWED_ORIGINS]) },
    mongo: {
      uri: raw.MONGODB_URI,
      maxPoolSize: raw.MONGODB_MAX_POOL_SIZE,
      serverSelectionTimeoutMs: raw.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
      transactionsEnabled: raw.MONGODB_TRANSACTIONS_ENABLED,
      autoIndex: raw.MONGODB_AUTO_INDEX,
    },
    auth: {
      jwtSecret: raw.JWT_ACCESS_SECRET,
      issuer: raw.JWT_ISSUER,
      audience: raw.JWT_AUDIENCE,
      accessTokenTtlSeconds: raw.ACCESS_TOKEN_TTL_SECONDS,
      refreshIdleTtlDays: raw.REFRESH_TOKEN_IDLE_TTL_DAYS,
      refreshAbsoluteTtlDays: raw.REFRESH_TOKEN_ABSOLUTE_TTL_DAYS,
      refreshReuseGraceSeconds: raw.REFRESH_REUSE_GRACE_SECONDS,
      cookieName: raw.REFRESH_COOKIE_NAME,
      cookieSecure: raw.COOKIE_SECURE,
      cookieDomain: raw.COOKIE_DOMAIN,
      password: {
        scrypt: { N: raw.PASSWORD_SCRYPT_N, r: raw.PASSWORD_SCRYPT_R, p: raw.PASSWORD_SCRYPT_P },
        minLength: raw.PASSWORD_MIN_LENGTH,
      },
      lockout: {
        maxFailedAttempts: raw.LOGIN_MAX_FAILED_ATTEMPTS,
        durationMinutes: raw.LOGIN_LOCKOUT_MINUTES,
      },
    },
    redis: { enabled: raw.REDIS_ENABLED, url: raw.REDIS_URL },
    cache: {
      enabled: raw.REDIS_ENABLED && raw.CACHE_ENABLED,
      defaultTtlSeconds: raw.CACHE_DEFAULT_TTL_SECONDS,
      enabledNamespaces: Object.freeze([...raw.CACHE_NAMESPACES]),
    },
    rateLimit: {
      enabled: raw.RATE_LIMIT_ENABLED,
      store: raw.REDIS_ENABLED ? 'redis' : 'memory',
      windowSeconds: raw.RATE_LIMIT_WINDOW_SECONDS,
      max: raw.RATE_LIMIT_MAX,
      authMax: raw.RATE_LIMIT_AUTH_MAX,
    },
    queue: { enabled: raw.REDIS_ENABLED && raw.QUEUE_ENABLED },
    storage: {
      provider: raw.STORAGE_PROVIDER,
      maxFileBytes: raw.STORAGE_MAX_FILE_BYTES,
      allowedMime: Object.freeze(
        raw.STORAGE_ALLOWED_MIME.length ? [...raw.STORAGE_ALLOWED_MIME] : DEFAULT_ALLOWED_MIME,
      ),
      signedUrlTtlSeconds: raw.STORAGE_SIGNED_URL_TTL_SECONDS,
      s3: {
        bucket: raw.S3_BUCKET,
        region: raw.S3_REGION,
        endpoint: raw.S3_ENDPOINT,
        forcePathStyle: raw.S3_FORCE_PATH_STYLE,
        accessKeyId: raw.S3_ACCESS_KEY_ID,
        secretAccessKey: raw.S3_SECRET_ACCESS_KEY,
        sse: raw.S3_SSE,
        kmsKeyId: raw.S3_KMS_KEY_ID,
      },
    },
    realtime: { enabled: raw.REALTIME_ENABLED },
    audit: { enabled: raw.AUDIT_ENABLED },
  });
}

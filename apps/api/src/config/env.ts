import dotenv from 'dotenv';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

// Load .env configuration
dotenv.config();

const rawNodeEnv = process.env.NODE_ENV || 'development';

/**
 * Local PostgreSQL role used for development/test defaults. Derived from the OS account
 * (never hard-coded) so the project works on any workstation. Production never uses these.
 */
const localDbUser = (() => {
  try {
    return os.userInfo().username;
  } catch {
    return 'postgres';
  }
})();

const DEV_DATABASE_URL = `postgresql://${localDbUser}@localhost:5432/journal_db?schema=public`;
const TEST_DATABASE_URL_DEFAULT = `postgresql://${localDbUser}@localhost:5432/journal_test_db?schema=public`;

/** Development-only signing secret. Production MUST provide its own (see superRefine below). */
export const DEV_JWT_ACCESS_SECRET = 'dev_jwt_access_secret_super_secure_32_characters_minimum!#';

/**
 * Strict boolean env parser. `z.coerce.boolean()` is unsafe for env vars because
 * `Boolean('false') === true`.
 */
const envBoolean = (fallback: boolean) =>
  z.preprocess((value) => {
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
      if (['false', '0', 'no', 'off', ''].includes(normalized)) return false;
    }
    return value;
  }, z.boolean().default(fallback));

/** Express `trust proxy` setting: "false" | hop count | named/CIDR list. */
const parseTrustProxy = (raw: string): boolean | number | string => {
  const value = raw.trim();
  if (value === '' || value.toLowerCase() === 'false' || value === '0') return false;
  if (value.toLowerCase() === 'true') return true;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
};

const envSchema = z
  .object({
    PORT: z.coerce.number().default(5001),
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    CORS_ORIGIN: z.string().default('http://localhost:5173'),
    DATABASE_URL: z.string().optional(),
    TEST_DATABASE_URL: z.string().optional(),
    STORAGE_DIR: z.string().optional(),
    UPLOAD_BASE_DIR: z.string().optional(),

    // Reverse-proxy awareness (required for correct client IPs / rate limiting behind a proxy)
    TRUST_PROXY: z.string().default('false'),
    JSON_BODY_LIMIT: z.string().default('1mb'),
    // Failed sign-in attempts allowed per IP per 15 minutes on the author/evaluator portals (default 10; 5 in tests).
    // The administrator portal has its own fixed, stricter limit.
    // Session refresh calls allowed per IP per 15 minutes (every page load makes one). Default 60 (100 in tests).
    REFRESH_RATE_LIMIT_MAX: z.coerce.number().int().min(10).max(100000).optional(),
    LOGIN_MAX_FAILED_ATTEMPTS: z.coerce.number().int().min(3).max(1000).optional(),

    // Authentication Secrets & Configurations
    JWT_ACCESS_SECRET: z
      .string()
      .min(32, 'JWT_ACCESS_SECRET must contain at least 32 characters of high-entropy secret')
      .optional(),
    RECOVERY_ENVELOPE_SECRET: z
      .string()
      .min(32, 'RECOVERY_ENVELOPE_SECRET must contain at least 32 characters')
      .optional(),
    // Administrator two-factor authentication (TOTP). The encryption secret protects the stored TOTP secrets.
    TOTP_ENCRYPTION_SECRET: z
      .string()
      .min(32, 'TOTP_ENCRYPTION_SECRET must contain at least 32 characters')
      .optional(),
    // 30 s is what authenticator apps use; tests may shorten it, production may not (see superRefine).
    TOTP_STEP_SECONDS: z.coerce.number().int().min(1).max(60).default(30),
    // Most rows one audit-log CSV export will contain (the newest rows win; the response says when it was cut).
    AUDIT_EXPORT_MAX_ROWS: z.coerce.number().int().min(100).max(1_000_000).default(50_000),
    // Failed second-step requests allowed per IP per 15 minutes (the per-account lockout is separate and fixed at 5).
    ADMIN_2FA_MAX_FAILED_PER_IP: z.coerce.number().int().min(5).max(1000).default(10),
    // Failed step-up attempts allowed per ADMIN USER per 15 minutes (polish batch 1, item 1), on top of the
    // per-IP cap above: a single targeted account must not be brute-forced from many different source IPs.
    ADMIN_STEP_UP_MAX_FAILED_PER_USER: z.coerce.number().int().min(5).max(1000).default(10),
    JWT_ISSUER: z.string().default('journal-management-system'),
    JWT_AUDIENCE: z.string().default('journal-web-client'),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(7),
    ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().default(15),

    // Email & Verification Configuration
    EMAIL_PROVIDER: z
      .enum(['console', 'memory', 'smtp', 'file'])
      .default(rawNodeEnv === 'test' ? 'memory' : 'console'),
    EMAIL_OUTBOX_DIR: z.string().optional(),
    EMAIL_FROM_NAME: z.string().default('Journal Editorial Office'),
    EMAIL_FROM_ADDRESS: z.string().email().default('noreply@journal.org'),
    JOURNAL_NAME: z.string().default('Journal of Advanced Academic Research'),
    SUPPORT_EMAIL: z.string().email().default('support@journal.org'),
    FRONTEND_URL: z.string().url().default('http://localhost:5173'),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().default(587),
    SMTP_SECURE: envBoolean(false),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),

    // Peer-review workflow configuration
    REVIEW_INVITATION_TTL_DAYS: z.coerce.number().int().min(1).max(60).default(7),
    DEFAULT_REVIEW_DEADLINE_DAYS: z.coerce.number().int().min(3).max(120).default(21),

    // Background reminder scheduler (idempotent sweeps; disabled by default)
    ENABLE_SCHEDULER: envBoolean(false),
    REMINDER_SWEEP_INTERVAL_MINUTES: z.coerce.number().int().min(1).max(1440).default(60),
    REMINDER_LEAD_DAYS: z.coerce.number().int().min(1).max(30).default(3),

    // Scheduled release of journal issues (a small in-process job; safe with several instances). On by default;
    // off in tests, which run it with their own clock.
    ENABLE_RELEASE_SCHEDULER: envBoolean(rawNodeEnv !== 'test'),
    RELEASE_SWEEP_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(3600).default(60),

    // Public evaluator applications: submissions per IP per hour, and a ceiling on the open review queue
    APPLICATION_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1000).default(3),
    MAX_PENDING_APPLICATIONS: z.coerce.number().int().min(1).max(100000).default(500),

    // Optional integrations. They stay OFF unless real credentials are supplied AND a verified adapter is installed in
    // the build; anything else is rejected at start-up (see superRefine) rather than half-enabled.
    ORCID_CLIENT_ID: z.string().optional(),
    ORCID_CLIENT_SECRET: z.string().optional(),
    ORCID_REDIRECT_URI: z.string().url().optional(),
    SIMILARITY_PROVIDER: z.string().trim().default('none'),

    // Publication fees (Razorpay). Unlike the integrations above, half a pair only leaves online payment off: a typing
    // mistake in the hosting panel must not take the whole site down. A journal fee cannot be set until both are here.
    RAZORPAY_KEY_ID: z.string().trim().optional(),
    RAZORPAY_KEY_SECRET: z.string().trim().optional(),

    // Blinded-manuscript anonymisation: the scrub must finish within this time or the upload is refused (fail closed)
    BLIND_SCRUB_TIMEOUT_MS: z.coerce.number().int().min(500).max(120000).default(20000),
    // It runs in a worker thread pool (never the request-handling thread), so one heavy or hostile file cannot
    // stall other requests. A small, fixed number of workers, with jobs beyond it queued.
    BLIND_SCRUB_WORKER_POOL_SIZE: z.coerce.number().int().min(1).max(16).default(2),
    BLIND_SCRUB_WORKER_MAX_OLD_GEN_MB: z.coerce.number().int().min(64).max(4096).default(512),

    // Upload malware scanning (pluggable)
    FILE_SCANNER: z.enum(['none', 'clamav']).default('none'),
    CLAMAV_HOST: z.string().default('127.0.0.1'),
    CLAMAV_PORT: z.coerce.number().default(3310),
  })
  .superRefine((data, ctx) => {
    // Optional integrations fail closed in every environment.
    const orcid = [data.ORCID_CLIENT_ID, data.ORCID_CLIENT_SECRET, data.ORCID_REDIRECT_URI];
    if (orcid.some(Boolean) && !orcid.every(Boolean)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ORCID_CLIENT_ID'],
        message:
          'ORCID sign-in needs ORCID_CLIENT_ID, ORCID_CLIENT_SECRET and ORCID_REDIRECT_URI together; set all three or none.',
      });
    } else if (orcid.every(Boolean)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ORCID_CLIENT_ID'],
        message:
          'ORCID credentials were supplied, but this build contains no verified ORCID adapter. Remove them, or install the adapter first (see docs/INTEGRATIONS.md).',
      });
    }
    if (data.SIMILARITY_PROVIDER.toLowerCase() !== 'none') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['SIMILARITY_PROVIDER'],
        message: `No similarity-check adapter is installed for "${data.SIMILARITY_PROVIDER}"; only "none" is supported (see docs/INTEGRATIONS.md).`,
      });
    }

    if (data.NODE_ENV !== 'production') return;

    // Production must never fall back to development defaults.
    if (!data.JWT_ACCESS_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_ACCESS_SECRET'],
        message: 'JWT_ACCESS_SECRET is required in production (no default is permitted).',
      });
    } else if (data.JWT_ACCESS_SECRET === DEV_JWT_ACCESS_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_ACCESS_SECRET'],
        message: 'JWT_ACCESS_SECRET must not be the published development secret in production.',
      });
    }
    if (!data.RECOVERY_ENVELOPE_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['RECOVERY_ENVELOPE_SECRET'],
        message:
          'RECOVERY_ENVELOPE_SECRET is required in production (it must not fall back to the JWT secret).',
      });
    } else if (data.RECOVERY_ENVELOPE_SECRET === data.JWT_ACCESS_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['RECOVERY_ENVELOPE_SECRET'],
        message:
          'RECOVERY_ENVELOPE_SECRET must differ from JWT_ACCESS_SECRET (one key must never serve two purposes).',
      });
    }
    if (!data.TOTP_ENCRYPTION_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TOTP_ENCRYPTION_SECRET'],
        message:
          'TOTP_ENCRYPTION_SECRET is required in production (it protects the stored two-factor secrets).',
      });
    } else if (
      data.TOTP_ENCRYPTION_SECRET === data.JWT_ACCESS_SECRET ||
      data.TOTP_ENCRYPTION_SECRET === data.RECOVERY_ENVELOPE_SECRET
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TOTP_ENCRYPTION_SECRET'],
        message:
          'TOTP_ENCRYPTION_SECRET must differ from the JWT and recovery secrets (one key, one purpose).',
      });
    }
    if (data.TOTP_STEP_SECONDS !== 30) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TOTP_STEP_SECONDS'],
        message:
          'TOTP_STEP_SECONDS must be 30 in production (authenticator apps use 30-second codes).',
      });
    }
    if (!data.DATABASE_URL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DATABASE_URL'],
        message: 'DATABASE_URL is required in production.',
      });
    }
    if (!data.CORS_ORIGIN.startsWith('https://')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['CORS_ORIGIN'],
        message:
          'CORS_ORIGIN must be set to the public https:// origin of the web app in production (the development default is not allowed).',
      });
    }
    if (data.TRUST_PROXY.trim().toLowerCase() === 'true') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TRUST_PROXY'],
        message:
          'TRUST_PROXY=true trusts any client-supplied X-Forwarded-For header (IP spoofing defeats rate limiting and audit IPs). Use the exact proxy hop count or a CIDR/name list.',
      });
    }
    if (!data.STORAGE_DIR && !data.UPLOAD_BASE_DIR) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['STORAGE_DIR'],
        message: 'STORAGE_DIR (absolute path to private storage) is required in production.',
      });
    } else if (!path.isAbsolute((data.UPLOAD_BASE_DIR || data.STORAGE_DIR) as string)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['STORAGE_DIR'],
        message: 'STORAGE_DIR must be an absolute path in production.',
      });
    }
    if (data.EMAIL_PROVIDER !== 'smtp') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['EMAIL_PROVIDER'],
        message: 'EMAIL_PROVIDER must be "smtp" in production environment.',
      });
    }
    if (!data.FRONTEND_URL.startsWith('https://')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['FRONTEND_URL'],
        message: 'FRONTEND_URL must use HTTPS protocol in production.',
      });
    }
    if (!data.SMTP_HOST) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['SMTP_HOST'],
        message: 'SMTP_HOST is required in production.',
      });
    }
  })
  .transform((data) => {
    const isTest = data.NODE_ENV === 'test';

    let databaseUrl: string;
    if (isTest) {
      const candidate =
        data.TEST_DATABASE_URL ||
        (data.DATABASE_URL && /test/i.test(databaseNameOf(data.DATABASE_URL))
          ? data.DATABASE_URL
          : TEST_DATABASE_URL_DEFAULT);
      if (!/test/i.test(databaseNameOf(candidate))) {
        throw new Error(
          `Safety violation: test runs must target a database whose name contains "test". Got: ${databaseNameOf(candidate)}`,
        );
      }
      databaseUrl = candidate;
    } else {
      databaseUrl = data.DATABASE_URL || DEV_DATABASE_URL;
    }

    return {
      ...data,
      DATABASE_URL: databaseUrl,
      JWT_ACCESS_SECRET: data.JWT_ACCESS_SECRET || DEV_JWT_ACCESS_SECRET,
      RECOVERY_ENVELOPE_SECRET:
        data.RECOVERY_ENVELOPE_SECRET || data.JWT_ACCESS_SECRET || DEV_JWT_ACCESS_SECRET,
      TOTP_ENCRYPTION_SECRET:
        data.TOTP_ENCRYPTION_SECRET || data.JWT_ACCESS_SECRET || DEV_JWT_ACCESS_SECRET,
      STORAGE_DIR: path.resolve(
        data.UPLOAD_BASE_DIR || data.STORAGE_DIR || path.resolve(process.cwd(), '../../storage'),
      ),
      EMAIL_OUTBOX_DIR: path.resolve(
        data.EMAIL_OUTBOX_DIR ||
          path.join(
            data.UPLOAD_BASE_DIR ||
              data.STORAGE_DIR ||
              path.resolve(process.cwd(), '../../storage'),
            'outbox',
          ),
      ),
      TRUST_PROXY: parseTrustProxy(data.TRUST_PROXY),
    };
  });

function databaseNameOf(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  } catch {
    return url;
  }
}

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid backend environment configuration:', parsed.error.format());
  throw new Error('Invalid backend environment configuration');
}

export const env = parsed.data;
export type Env = typeof env;

if (env.NODE_ENV === 'production' && env.TRUST_PROXY === false) {
  // Not an error (a directly exposed server is legitimate) but almost always a mistake behind nginx / a load balancer:
  // every client would share the proxy's IP, collapsing per-IP rate limits and audit IP addresses.
  console.warn(
    '[config] TRUST_PROXY is not set. If this server runs behind a reverse proxy or load balancer, set TRUST_PROXY to the hop count (e.g. 1).',
  );
}

import pino, { type Logger } from 'pino';
import { env } from './config/env.js';

/**
 * Structured JSON logging (docs/HOSTINGER_DEPLOY.md): Hostinger's single process has no log-shipping agent
 * of its own, so stdout IS the log — it must be one JSON object per line, never a secret.
 *
 * REDACT_PATHS is exported (not just used) so apps/api/tests/logger.test.ts can prove, by actually
 * disabling it, that the test would fail without it (the task's required "mutation" check) — and so any
 * future call site that logs a differently-shaped object can see exactly what is already covered.
 */
export const REDACT_PATHS: string[] = [
  // pino-http's request/response serializers nest the raw headers here.
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-refresh-recovery-proof-hash"]',
  'res.headers["set-cookie"]',
  // Ad-hoc objects logged directly, one level deep and nested one level under any key (e.g. `{ user: { password } }`).
  'password',
  '*.password',
  'token',
  '*.token',
  'accessToken',
  '*.accessToken',
  'refreshToken',
  '*.refreshToken',
  'keySecret',
  '*.keySecret',
  'webhookSecret',
  '*.webhookSecret',
  'totpCode',
  '*.totpCode',
  'code',
  '*.code',
  'authorization',
  '*.authorization',
  'cookie',
  '*.cookie',
];

export function createLogger(redactPaths: string[] = REDACT_PATHS): Logger {
  return pino({
    level: env.NODE_ENV === 'test' ? 'silent' : 'info',
    redact: { paths: redactPaths, censor: '[REDACTED]' },
  });
}

export const logger: Logger = createLogger();

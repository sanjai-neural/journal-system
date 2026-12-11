import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import pino from 'pino';
import { REDACT_PATHS } from '../src/logger.js';

/**
 * Structured JSON logging (docs/HOSTINGER_DEPLOY.md): stdout IS the log on a single-process host, so a
 * secret that ever reaches `logger.info(...)`/`logger.error(...)` is a secret leaked to disk/aggregator.
 * This proves the real REDACT_PATHS the app logger uses (not a copy) actually scrubs every field the task
 * named: authorization headers, cookies, passwords, tokens and 2FA codes.
 *
 * pino always writes to a destination stream chosen at construction (stdout by default); there is no way
 * to intercept an already-built instance's output, so each test builds its own instance with REDACT_PATHS
 * (or, for the mutation guard, without it) pointed at an in-memory stream — the standard way to unit test
 * pino, and exactly src/logger.ts's createLogger() construction, just with a capturable destination.
 */
function instanceWritingTo(lines: string[], redactPaths?: string[]): pino.Logger {
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  return pino(
    redactPaths
      ? { level: 'info', redact: { paths: redactPaths, censor: '[REDACTED]' } }
      : { level: 'info' },
    stream,
  );
}

describe('logger redaction (REDACT_PATHS, the config src/logger.ts actually uses)', () => {
  it('redacts an authorization header, a cookie, a password, a token and a 2FA code', () => {
    const lines: string[] = [];
    const logger = instanceWritingTo(lines, REDACT_PATHS);

    logger.info({
      req: { headers: { authorization: 'Bearer super-secret-jwt', cookie: 'session=abc123' } },
      password: 'hunter2',
      token: 'raw-reset-token-value',
      totpCode: '654321',
    });

    const output = lines.join('');
    for (const secret of [
      'super-secret-jwt',
      'session=abc123',
      'hunter2',
      'raw-reset-token-value',
      '654321',
    ]) {
      expect(output, `"${secret}" must not appear in the log line`).not.toContain(secret);
    }
    expect(output).toContain('[REDACTED]');
  });

  it('a nested password (one level under any key) is also redacted', () => {
    const lines: string[] = [];
    const logger = instanceWritingTo(lines, REDACT_PATHS);

    logger.info({ user: { email: 'a@example.test', password: 'hunter2' } });

    expect(lines.join('')).not.toContain('hunter2');
  });

  it('mutation guard: with redaction disabled, the same secret DOES appear (proves the test is real)', () => {
    const lines: string[] = [];
    const logger = instanceWritingTo(lines); // no redact config at all

    logger.info({ password: 'hunter2' });

    expect(lines.join('')).toContain('hunter2');
  });
});

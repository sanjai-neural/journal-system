import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';

/**
 * Structured logging (docs/HOSTINGER_DEPLOY.md): every response carries X-Request-Id, so one request's
 * line in the JSON log can be found again from a client bug report or a proxy's own access log. Request
 * logging (and so this header) is skipped in the normal test environment to keep test output quiet, same
 * as morgan was before it — so this test builds a fresh app with NODE_ENV temporarily switched, as
 * web-static.test.ts already does for the same reason.
 */
describe('X-Request-Id response header', () => {
  const originalNodeEnv = env.NODE_ENV;

  afterEach(() => {
    (env as { NODE_ENV: string }).NODE_ENV = originalNodeEnv;
  });

  it('is set on every response when request logging is active', async () => {
    (env as { NODE_ENV: string }).NODE_ENV = 'production';
    const res = await request(createApp()).get('/healthz');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('reuses an incoming X-Request-Id instead of generating a new one', async () => {
    (env as { NODE_ENV: string }).NODE_ENV = 'production';
    const res = await request(createApp())
      .get('/healthz')
      .set('X-Request-Id', 'client-supplied-id-123');
    expect(res.headers['x-request-id']).toBe('client-supplied-id-123');
  });
});

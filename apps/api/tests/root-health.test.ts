import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app.js';
import { prisma } from '../src/db/client.js';
import { HealthService } from '../src/services/health.service.js';

/**
 * Standard platform probes at the site root (docs/HOSTINGER_DEPLOY.md): /healthz is a pure liveness check
 * (no dependency, never fails because of the database), /readyz checks the database only, and neither
 * leaks a config value or error detail — only { status } (and, on /healthz, the resolved client IP, which
 * is not a secret — see root-health.routes.ts — and is how the TRUST_PROXY hop-count check works).
 */
describe('GET /healthz', () => {
  it('reports ok without touching the database at all', async () => {
    const probe = vi.spyOn(prisma, '$queryRaw');
    const res = await request(app).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(probe).not.toHaveBeenCalled();
  });

  it("echoes Express's resolved client IP, for the TRUST_PROXY hop-count check", async () => {
    const res = await request(app).get('/healthz');
    expect(typeof res.body.clientIp).toBe('string');
    expect(res.body.clientIp.length).toBeGreaterThan(0);
  });
});

describe('GET /readyz', () => {
  const originalTimeout = HealthService.dbTimeoutMs;

  afterEach(() => {
    vi.restoreAllMocks();
    HealthService.dbTimeoutMs = originalTimeout;
  });

  it('reports ok (200) after a real database round-trip', async () => {
    const probe = vi.spyOn(prisma, '$queryRaw');
    const res = await request(app).get('/readyz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('reports error (503) when the database rejects, without leaking why', async () => {
    const SECRET = 'connect ECONNREFUSED db.internal.example:5432 password=hunter2';
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(prisma, '$queryRaw').mockRejectedValueOnce(new Error(SECRET) as never);

    const res = await request(app).get('/readyz');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'error' });
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
  });

  it('reports error (503) when the database does not answer in time, instead of hanging', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    HealthService.dbTimeoutMs = 50;
    vi.spyOn(prisma, '$queryRaw').mockReturnValueOnce(new Promise(() => undefined) as never);

    const started = Date.now();
    const res = await request(app).get('/readyz');
    expect(res.status).toBe(503);
    expect(Date.now() - started).toBeLessThan(1500);
  });
});

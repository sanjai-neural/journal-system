import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/db/client.js';
import { HealthService } from '../src/services/health.service.js';

/**
 * The health endpoint must tell the truth: a real database round-trip, a writable storage directory, 200 only when
 * both work and 503 (with the same body shape) otherwise — and it must never leak why in a way that helps an attacker.
 */
const SECRET = 'connect ECONNREFUSED db.internal.example:5432 password=hunter2';

describe('GET /api/v1/health', () => {
  const originalDir = process.env.UPLOAD_BASE_DIR;
  const originalEnv = env.NODE_ENV;
  const originalTimeout = HealthService.dbTimeoutMs;

  afterEach(() => {
    vi.restoreAllMocks();
    process.env.UPLOAD_BASE_DIR = originalDir;
    (env as { NODE_ENV: string }).NODE_ENV = originalEnv;
    HealthService.dbTimeoutMs = originalTimeout;
  });

  it('reports healthy (200) after a real database round-trip, without authentication', async () => {
    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, message: 'Journal API is running' });
    expect(res.body.data).toMatchObject({
      status: 'healthy',
      services: { database: 'connected', storage: 'available' },
    });
    expect(res.body.data.databaseLatencyMs).toBeGreaterThanOrEqual(0);
    expect(typeof res.body.data.uptimeSeconds).toBe('number');
    expect(typeof res.body.data.timestamp).toBe('string');
  });

  it('actually queries the database (it is not just reading configuration)', async () => {
    const probe = vi.spyOn(prisma, '$queryRaw');
    await request(app).get('/api/v1/health');
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('reports degraded with 503 when the database rejects, and does not leak the reason', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(prisma, '$queryRaw').mockRejectedValueOnce(new Error(SECRET) as never);

    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ success: false, message: 'Journal API is degraded' });
    expect(res.body.data).toMatchObject({
      status: 'degraded',
      services: { database: 'disconnected', storage: 'available' },
      databaseLatencyMs: null,
    });
    const body = JSON.stringify(res.body);
    expect(body).not.toContain('hunter2');
    expect(body).not.toContain('db.internal.example');
    expect(body).not.toContain(env.DATABASE_URL);
  });

  it('reports degraded (503) when the database does not answer in time, instead of hanging', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    HealthService.dbTimeoutMs = 50;
    vi.spyOn(prisma, '$queryRaw').mockReturnValueOnce(new Promise(() => undefined) as never);

    const started = Date.now();
    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(503);
    expect(res.body.data.services.database).toBe('disconnected');
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it('reports degraded (503) when storage is missing or is not a directory, while the database is fine', async () => {
    const missing = path.join(os.tmpdir(), `journal-health-missing-${Date.now()}`);
    process.env.UPLOAD_BASE_DIR = missing;
    const a = await request(app).get('/api/v1/health');
    expect(a.status).toBe(503);
    expect(a.body.data.services).toEqual({ database: 'connected', storage: 'unavailable' });

    const file = path.join(os.tmpdir(), `journal-health-file-${Date.now()}`);
    fs.writeFileSync(file, 'not a directory');
    try {
      process.env.UPLOAD_BASE_DIR = file;
      const b = await request(app).get('/api/v1/health');
      expect(b.status).toBe(503);
      expect(b.body.data.services.storage).toBe('unavailable');
    } finally {
      fs.unlinkSync(file);
    }
  });

  it('recovers: a later request is healthy again once the dependency is back (no sticky state)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(prisma, '$queryRaw').mockRejectedValueOnce(new Error(SECRET) as never);
    expect((await request(app).get('/api/v1/health')).status).toBe(503);
    expect((await request(app).get('/api/v1/health')).status).toBe(200);
  });

  it('shows runtime details outside production only', async () => {
    const dev = await request(app).get('/api/v1/health');
    expect(dev.body.data.system).toMatchObject({ nodeVersion: process.version });

    (env as { NODE_ENV: string }).NODE_ENV = 'production';
    const prod = await request(app).get('/api/v1/health');
    expect(prod.body.data).not.toHaveProperty('system');
    expect(JSON.stringify(prod.body)).not.toContain(process.version);
  });

  it('should return 404 for unknown endpoints in standardized JSON error format', async () => {
    const res = await request(app).get('/api/v1/unknown-endpoint');

    expect(res.status).toBe(404);
    expect(res.body).toHaveProperty('success', false);
    expect(res.body).toHaveProperty('error');
    expect(res.body.error).toHaveProperty('code', 'NOT_FOUND');
    expect(typeof res.body.timestamp).toBe('string');
  });
});

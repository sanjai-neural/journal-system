import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `env.ts` parses process.env at import time, so each case stubs the environment, resets the module
 * registry and re-imports it. Production configuration must fail CLOSED: no development defaults.
 */
async function loadEnv(overrides: Record<string, string | undefined>) {
  vi.resetModules();
  // The vitest config points UPLOAD_BASE_DIR at a temp dir; neutralise it so STORAGE_DIR cases are real.
  vi.stubEnv('UPLOAD_BASE_DIR', '');
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) vi.stubEnv(key, '');
    else vi.stubEnv(key, value);
  }
  return import('../src/config/env.js');
}

const productionBase = {
  NODE_ENV: 'production',
  JWT_ACCESS_SECRET: 'p'.repeat(48),
  DATABASE_URL: 'postgresql://app:secret@db.internal:5432/journal?schema=public',
  STORAGE_DIR: '/var/lib/journal/storage',
  EMAIL_PROVIDER: 'smtp',
  SMTP_HOST: 'smtp.internal',
  FRONTEND_URL: 'https://journal.example.org',
};

describe('environment configuration', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    errorSpy.mockRestore();
  });

  it('accepts a complete production configuration', async () => {
    const { env } = await loadEnv({ ...productionBase, TRUST_PROXY: '1' });
    expect(env.NODE_ENV).toBe('production');
    expect(env.TRUST_PROXY).toBe(1);
    expect(env.STORAGE_DIR).toBe('/var/lib/journal/storage');
  });

  it('refuses to start in production without JWT_ACCESS_SECRET', async () => {
    await expect(loadEnv({ ...productionBase, JWT_ACCESS_SECRET: undefined })).rejects.toThrow(
      /Invalid backend environment configuration/,
    );
  });

  it('refuses the published development secret in production', async () => {
    const { DEV_JWT_ACCESS_SECRET } = await import('../src/config/env.js');
    await expect(
      loadEnv({ ...productionBase, JWT_ACCESS_SECRET: DEV_JWT_ACCESS_SECRET }),
    ).rejects.toThrow(/Invalid backend environment configuration/);
  });

  it('requires an explicit DATABASE_URL and an absolute STORAGE_DIR in production', async () => {
    await expect(loadEnv({ ...productionBase, DATABASE_URL: undefined })).rejects.toThrow();
    await expect(loadEnv({ ...productionBase, STORAGE_DIR: './storage' })).rejects.toThrow();
    await expect(loadEnv({ ...productionBase, STORAGE_DIR: undefined })).rejects.toThrow();
  });

  it('forbids console/memory/file email providers in production', async () => {
    for (const provider of ['console', 'memory', 'file']) {
      await expect(loadEnv({ ...productionBase, EMAIL_PROVIDER: provider })).rejects.toThrow();
    }
  });

  it('requires HTTPS for FRONTEND_URL in production', async () => {
    await expect(
      loadEnv({ ...productionBase, FRONTEND_URL: 'http://journal.example.org' }),
    ).rejects.toThrow();
  });

  it('parses SMTP_SECURE strictly ("false" must not become true)', async () => {
    expect((await loadEnv({ SMTP_SECURE: 'false' })).env.SMTP_SECURE).toBe(false);
    expect((await loadEnv({ SMTP_SECURE: 'true' })).env.SMTP_SECURE).toBe(true);
    expect((await loadEnv({ SMTP_SECURE: '0' })).env.SMTP_SECURE).toBe(false);
  });

  it('parses TRUST_PROXY into false | hop count | named list', async () => {
    expect((await loadEnv({ TRUST_PROXY: 'false' })).env.TRUST_PROXY).toBe(false);
    expect((await loadEnv({ TRUST_PROXY: '2' })).env.TRUST_PROXY).toBe(2);
    expect((await loadEnv({ TRUST_PROXY: 'loopback' })).env.TRUST_PROXY).toBe('loopback');
  });

  it('never lets test runs target a non-test database', async () => {
    const bad = loadEnv({
      NODE_ENV: 'test',
      TEST_DATABASE_URL: 'postgresql://app@localhost:5432/journal_production?schema=public',
    });
    await expect(bad).rejects.toThrow(/Safety violation/);
    const ok = await loadEnv({ NODE_ENV: 'test', TEST_DATABASE_URL: undefined });
    expect(new URL(ok.env.DATABASE_URL).pathname).toMatch(/test/);
  });
});

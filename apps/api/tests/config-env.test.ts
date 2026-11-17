import os from 'node:os';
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
  RECOVERY_ENVELOPE_SECRET: 'r'.repeat(48),
  TOTP_ENCRYPTION_SECRET: 't'.repeat(48),
  DATABASE_URL: 'postgresql://app:secret@db.internal:5432/journal?schema=public',
  STORAGE_DIR: '/var/lib/journal/storage',
  EMAIL_PROVIDER: 'smtp',
  SMTP_HOST: 'smtp.internal',
  FRONTEND_URL: 'https://journal.example.org',
  CORS_ORIGIN: 'https://journal.example.org',
};

describe('environment configuration', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  /**
   * Asserts the configuration is rejected AND that exactly the expected variable is the reason,
   * so a guard can never appear to work merely because some unrelated variable is missing.
   */
  async function expectRejectedFor(overrides: Record<string, string | undefined>, field: string) {
    errorSpy.mockClear();
    await expect(loadEnv(overrides)).rejects.toThrow(/Invalid backend environment configuration/);
    const formatted = errorSpy.mock.calls.at(-1)?.[1] as Record<string, { _errors?: string[] }>;
    const failing = Object.keys(formatted).filter(
      (k) => k !== '_errors' && (formatted[k]._errors?.length ?? 0) > 0,
    );
    expect(failing, `rejected for ${failing.join(', ')}`).toEqual([field]);
  }

  describe('optional integrations fail closed (ORCID sign-in, similarity check)', () => {
    it('are off by default', async () => {
      const { env } = await loadEnv({});
      expect(env.ORCID_CLIENT_ID).toBeUndefined();
      expect(env.SIMILARITY_PROVIDER).toBe('none');
    });

    it('accept "none" in any letter case', async () => {
      expect((await loadEnv({ SIMILARITY_PROVIDER: 'NONE' })).env.SIMILARITY_PROVIDER).toBe('NONE');
    });

    it('refuse partial ORCID credentials', async () => {
      await expectRejectedFor({ ORCID_CLIENT_ID: 'APP-XXXXXXXXXXXXXXXX' }, 'ORCID_CLIENT_ID');
      await expectRejectedFor(
        { ORCID_CLIENT_ID: 'APP-XXXXXXXXXXXXXXXX', ORCID_CLIENT_SECRET: 'shh' },
        'ORCID_CLIENT_ID',
      );
    });

    it('refuse complete ORCID credentials while no verified adapter is installed', async () => {
      await expectRejectedFor(
        {
          ORCID_CLIENT_ID: 'APP-XXXXXXXXXXXXXXXX',
          ORCID_CLIENT_SECRET: 'shh',
          ORCID_REDIRECT_URI: 'https://journal.example.org/orcid/callback',
        },
        'ORCID_CLIENT_ID',
      );
      expect(JSON.stringify(errorSpy.mock.calls.at(-1))).toMatch(/no verified ORCID adapter/);
    });

    it('refuse a similarity provider this build has no adapter for', async () => {
      await expectRejectedFor({ SIMILARITY_PROVIDER: 'turnitin' }, 'SIMILARITY_PROVIDER');
    });
  });

  it('accepts a complete production configuration', async () => {
    const { env } = await loadEnv({ ...productionBase, TRUST_PROXY: '1' });
    expect(env.NODE_ENV).toBe('production');
    expect(env.TRUST_PROXY).toBe(1);
    expect(env.STORAGE_DIR).toBe('/var/lib/journal/storage');
    expect(env.RECOVERY_ENVELOPE_SECRET).toBe('r'.repeat(48));
    expect(warnSpy).not.toHaveBeenCalled();
  });

  describe('administrator two-factor configuration', () => {
    it('requires a dedicated TOTP_ENCRYPTION_SECRET in production, never reused from another key', async () => {
      await expectRejectedFor(
        { ...productionBase, TOTP_ENCRYPTION_SECRET: undefined },
        'TOTP_ENCRYPTION_SECRET',
      );
      await expectRejectedFor(
        { ...productionBase, TOTP_ENCRYPTION_SECRET: 'too-short' },
        'TOTP_ENCRYPTION_SECRET',
      );
      await expectRejectedFor(
        { ...productionBase, TOTP_ENCRYPTION_SECRET: productionBase.JWT_ACCESS_SECRET },
        'TOTP_ENCRYPTION_SECRET',
      );
      await expectRejectedFor(
        { ...productionBase, TOTP_ENCRYPTION_SECRET: productionBase.RECOVERY_ENVELOPE_SECRET },
        'TOTP_ENCRYPTION_SECRET',
      );
    });

    it('allows a shorter step outside production (tests), but production must use the standard 30 seconds', async () => {
      expect((await loadEnv({ TOTP_STEP_SECONDS: '1' })).env.TOTP_STEP_SECONDS).toBe(1);
      await expectRejectedFor({ ...productionBase, TOTP_STEP_SECONDS: '1' }, 'TOTP_STEP_SECONDS');
      expect(
        (await loadEnv({ ...productionBase, TRUST_PROXY: '1', TOTP_STEP_SECONDS: '30' })).env
          .TOTP_STEP_SECONDS,
      ).toBe(30);
    });
  });

  it('refuses to start in production without JWT_ACCESS_SECRET', async () => {
    await expectRejectedFor(
      { ...productionBase, JWT_ACCESS_SECRET: undefined },
      'JWT_ACCESS_SECRET',
    );
  });

  it('refuses the published development secret in production', async () => {
    const { DEV_JWT_ACCESS_SECRET } = await import('../src/config/env.js');
    await expectRejectedFor(
      { ...productionBase, JWT_ACCESS_SECRET: DEV_JWT_ACCESS_SECRET },
      'JWT_ACCESS_SECRET',
    );
  });

  it('requires a dedicated RECOVERY_ENVELOPE_SECRET in production — never the JWT secret reused', async () => {
    await expectRejectedFor(
      { ...productionBase, RECOVERY_ENVELOPE_SECRET: undefined },
      'RECOVERY_ENVELOPE_SECRET',
    );
    await expectRejectedFor(
      { ...productionBase, RECOVERY_ENVELOPE_SECRET: productionBase.JWT_ACCESS_SECRET },
      'RECOVERY_ENVELOPE_SECRET',
    );
    await expectRejectedFor(
      { ...productionBase, RECOVERY_ENVELOPE_SECRET: 'too-short' },
      'RECOVERY_ENVELOPE_SECRET',
    );
  });

  it('requires an explicit DATABASE_URL and an absolute STORAGE_DIR in production', async () => {
    await expectRejectedFor({ ...productionBase, DATABASE_URL: undefined }, 'DATABASE_URL');
    await expectRejectedFor({ ...productionBase, STORAGE_DIR: './storage' }, 'STORAGE_DIR');
    await expectRejectedFor({ ...productionBase, STORAGE_DIR: undefined }, 'STORAGE_DIR');
  });

  it('forbids console/memory/file email providers in production', async () => {
    for (const provider of ['console', 'memory', 'file']) {
      await expectRejectedFor({ ...productionBase, EMAIL_PROVIDER: provider }, 'EMAIL_PROVIDER');
    }
  });

  it('requires SMTP_HOST in production', async () => {
    await expectRejectedFor({ ...productionBase, SMTP_HOST: undefined }, 'SMTP_HOST');
  });

  it('requires HTTPS for FRONTEND_URL in production', async () => {
    await expectRejectedFor(
      { ...productionBase, FRONTEND_URL: 'http://journal.example.org' },
      'FRONTEND_URL',
    );
  });

  it('requires an explicit https CORS_ORIGIN in production (the localhost default is rejected)', async () => {
    await expectRejectedFor({ ...productionBase, CORS_ORIGIN: undefined }, 'CORS_ORIGIN');
    await expectRejectedFor(
      { ...productionBase, CORS_ORIGIN: 'http://localhost:5173' },
      'CORS_ORIGIN',
    );
    await expectRejectedFor(
      { ...productionBase, CORS_ORIGIN: 'http://journal.example.org' },
      'CORS_ORIGIN',
    );
  });

  it('rejects TRUST_PROXY=true in production (blind trust of X-Forwarded-For) but accepts hop counts and lists', async () => {
    await expectRejectedFor({ ...productionBase, TRUST_PROXY: 'true' }, 'TRUST_PROXY');
    expect((await loadEnv({ ...productionBase, TRUST_PROXY: '1' })).env.TRUST_PROXY).toBe(1);
    expect(
      (await loadEnv({ ...productionBase, TRUST_PROXY: 'loopback, 10.0.0.0/8' })).env.TRUST_PROXY,
    ).toBe('loopback, 10.0.0.0/8');
  });

  it('warns (but starts) when production runs without TRUST_PROXY', async () => {
    const { env } = await loadEnv({ ...productionBase, TRUST_PROXY: undefined });
    expect(env.TRUST_PROXY).toBe(false);
    expect(warnSpy.mock.calls.flat().join(' ')).toMatch(/TRUST_PROXY is not set/);
  });

  it('never applies production-only guards, or warns, outside production', async () => {
    const { env } = await loadEnv({
      NODE_ENV: 'development',
      CORS_ORIGIN: undefined,
      TRUST_PROXY: 'true',
    });
    expect(env.NODE_ENV).toBe('development');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('derives the local database role from the OS account and never hard-codes a person', async () => {
    const { env } = await loadEnv({ NODE_ENV: 'development', DATABASE_URL: undefined });
    expect(new URL(env.DATABASE_URL).username).toBe(os.userInfo().username);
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

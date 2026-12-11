import { defineConfig, devices } from '@playwright/test';
import { PROD_SMOKE } from './env';

/**
 * Runs the compiled production server (`node apps/api/dist/server.js`, NODE_ENV=production) — the exact
 * entry point docs/HOSTINGER_DEPLOY.md documents — and drives a real browser against it, to prove the
 * single-process deploy actually works: the built frontend loads under the real (strict) CSP with zero
 * console errors and zero external requests, hashed assets are cached immutably, index.html is not cached,
 * an unknown client route still gets the SPA shell, and an unknown /api/* path still gets the JSON 404.
 *
 * Requires `npm run bootstrap && npm run build` to have already produced apps/api/dist and apps/web/dist.
 * Run with `npm run e2e:prod-smoke` (runs prepare.ts first, exactly like the main e2e suite's prepare-env.ts).
 */
export default defineConfig({
  testDir: __dirname,
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PROD_SMOKE.port}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome' } }],
  webServer: {
    command: `node "${PROD_SMOKE.serverEntry}"`,
    url: `http://localhost:${PROD_SMOKE.port}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      NODE_ENV: 'production',
      PORT: String(PROD_SMOKE.port),
      DATABASE_URL: PROD_SMOKE.databaseUrl,
      // Smoke-only secrets: 32+ chars, all distinct, never the published dev default.
      JWT_ACCESS_SECRET: 'prod-smoke-only-jwt-access-secret-not-for-real-use-32+',
      RECOVERY_ENVELOPE_SECRET: 'prod-smoke-only-recovery-envelope-secret-not-real-32+',
      TOTP_ENCRYPTION_SECRET: 'prod-smoke-only-totp-encryption-secret-not-real-3200+',
      // Hostinger's own proxy terminates TLS; this smoke serves plain HTTP on localhost, so these only
      // satisfy the startup validator's scheme check — no request here is actually made over HTTPS.
      CORS_ORIGIN: `https://localhost:${PROD_SMOKE.port}`,
      FRONTEND_URL: `https://localhost:${PROD_SMOKE.port}`,
      EMAIL_PROVIDER: 'smtp',
      SMTP_HOST: 'localhost', // never actually connected to: no action in this smoke sends e-mail
      STORAGE_DIR: PROD_SMOKE.storageDir,
      TRUST_PROXY: '0',
    },
  },
});

import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end configuration.
 *
 * The suite runs against an ISOLATED stack so it can never touch development data:
 *   - PostgreSQL database `journal_e2e_test_db` (created/migrated/truncated by tests/e2e/prepare-env.ts)
 *   - API on :5101 (NODE_ENV=test, file-based e-mail outbox so tests can read real e-mails)
 *   - Vite dev server on :5174 proxying /api/v1 to the E2E API
 * Google Chrome (already installed) is used via `channel: 'chrome'`, so no browser download is required.
 */
const ROOT = __dirname;
const E2E_DIR = path.join(ROOT, 'tests', 'e2e');
const dbUser = os.userInfo().username;

export const E2E = {
  apiPort: 5101,
  webPort: 5174,
  database: 'journal_e2e_test_db',
  // TEST_DATABASE_URL (same convention as apps/api/vitest.config.ts) lets a manual run point the API at a
  // throwaway copy of another database instead — e.g. to verify this suite against realistic, non-empty
  // data. prepare-env.ts's own truncate step is guarded by `database`, not this URL, and is never run
  // against such a copy: that script is skipped entirely for a TEST_DATABASE_URL run.
  databaseUrl:
    process.env.TEST_DATABASE_URL ||
    `postgresql://${dbUser}@localhost:5432/journal_e2e_test_db?schema=public`,
  outboxDir: path.join(E2E_DIR, '.outbox'),
  storageDir: path.join(E2E_DIR, '.storage'),
  fixturesDir: path.join(E2E_DIR, '.fixtures'),
  adminEmail: 'e2e-admin@editorial.example.test',
  adminPassword: 'E2eAdmin!Passw0rd#2026',
  /** The bootstrap administrator is pre-enrolled with this authenticator secret (BOOTSTRAP_ADMIN_TOTP_SECRET). */
  adminTotpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
  /**
   * The E2E API uses short TOTP steps (refused in production) so many sign-ins stay fast. Not 1 second: the server
   * accepts a code for at most three steps, and a slow browser can take longer than that to type and send it.
   */
  totpStepSeconds: 3,
};

export default defineConfig({
  testDir: E2E_DIR,
  testMatch: /.*\.spec\.ts/,
  // production-smoke/ runs only the real production build (node apps/api/dist/server.js) under its own
  // dedicated config (npm run e2e:prod-smoke) — it makes assertions (e.g. no-store on index.html) that are
  // only true under NODE_ENV=production with a build present, never under this suite's Vite dev server.
  testIgnore: /production-smoke\//,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${E2E.webPort}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    { name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome' } },
    // Representative cross-browser check (Stage 8 item 4), not the full suite: golden-path,
    // accessibility and layout specs most likely to show a real engine difference.
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
      testMatch: [
        '00-smoke.spec.ts',
        '01-peer-review-lifecycle.spec.ts',
        '04-accessibility.spec.ts',
        '26-no-horizontal-overflow.spec.ts',
        '27-text-size.spec.ts',
      ],
    },
    {
      name: 'webkit',
      use: {
        ...devices['Desktop Safari'],
        // The trace's film strip makes WebKit take seconds over every action; its DOM snapshots do not.
        trace: { mode: 'retain-on-failure', screenshots: false },
      },
      testMatch: [
        '00-smoke.spec.ts',
        '01-peer-review-lifecycle.spec.ts',
        '04-accessibility.spec.ts',
        '26-no-horizontal-overflow.spec.ts',
        '27-text-size.spec.ts',
      ],
    },
  ],
  webServer: [
    {
      command: 'node tests/e2e/helpers/fake-razorpay.mjs',
      url: 'http://localhost:5102/ready',
      reuseExistingServer: false,
    },
    {
      command: 'npm run dev:e2e --workspace=@journal/api',
      url: `http://localhost:${E2E.apiPort}/api/v1/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        NODE_ENV: 'test',
        PORT: String(E2E.apiPort),
        TEST_DATABASE_URL: E2E.databaseUrl,
        EMAIL_PROVIDER: 'file',
        APPLICATION_RATE_LIMIT_MAX: '100', // several scenarios submit public applications from one address
        REFRESH_RATE_LIMIT_MAX: '5000', // every full page load refreshes the session; a long run exceeds the default
        LOGIN_MAX_FAILED_ATTEMPTS: '100', // many scenarios sign in (and fail) from one address
        EMAIL_OUTBOX_DIR: E2E.outboxDir,
        UPLOAD_BASE_DIR: E2E.storageDir,
        CORS_ORIGIN: `http://localhost:${E2E.webPort}`,
        FRONTEND_URL: `http://localhost:${E2E.webPort}`,
        JOURNAL_NAME: 'Journal of Advanced Academic Research',
        TOTP_STEP_SECONDS: String(E2E.totpStepSeconds),
        ADMIN_2FA_MAX_FAILED_PER_IP: '200', // the 2FA scenarios fail on purpose from one address
        PAYMENT_ENCRYPTION_SECRET: 'e2e-payment-encryption-secret-0123456789',
        // sends the API's Razorpay calls to the pretend server above
        NODE_OPTIONS: `--import ${pathToFileURL(path.join(E2E_DIR, 'helpers', 'fake-razorpay.mjs')).href}`,
      },
    },
    {
      command: `npm run dev --workspace=@journal/web -- --port ${E2E.webPort} --strictPort`,
      url: `http://localhost:${E2E.webPort}`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { VITE_PROXY_TARGET: `http://localhost:${E2E.apiPort}` },
    },
  ],
});

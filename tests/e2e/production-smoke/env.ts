import os from 'node:os';
import path from 'node:path';

/**
 * Shared constants for the production-build smoke test (docs/HOSTINGER_DEPLOY.md, step 1): proves that
 * `node apps/api/dist/server.js` — the exact command Hostinger runs — actually serves the built frontend,
 * under the real production CSP, with zero console errors and zero external requests. Deliberately separate
 * from playwright.config.ts / tests/e2e/prepare-env.ts: that harness always starts the Vite DEV server, never
 * the compiled build, so it cannot prove this on its own.
 */
const dbUser = os.userInfo().username;
const ROOT = path.resolve(__dirname, '..', '..', '..');

export const PROD_SMOKE = {
  port: 5102,
  database: 'journal_prod_smoke_test_db',
  databaseUrl:
    process.env.PROD_SMOKE_DATABASE_URL ||
    `postgresql://${dbUser}@localhost:5432/journal_prod_smoke_test_db?schema=public`,
  storageDir: path.join(__dirname, '.storage'),
  serverEntry: path.join(ROOT, 'apps', 'api', 'dist', 'server.js'),
  apiDir: path.join(ROOT, 'apps', 'api'),
};

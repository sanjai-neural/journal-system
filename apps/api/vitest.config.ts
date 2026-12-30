import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

const localDbUser = os.userInfo().username;

export default defineConfig({
  test: {
    globals: true,
    clearMocks: true, // vitest 4: restoreAllMocks() no longer resets vi.fn() call counts
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      // small cap so the export tests can prove truncation with a few hundred rows
      AUDIT_EXPORT_MAX_ROWS: '200',
      // short, so the "scrub never finishes" tests are quick; real scrubs of test files take milliseconds
      BLIND_SCRUB_TIMEOUT_MS: '2000',
      DATABASE_URL:
        process.env.TEST_DATABASE_URL ||
        `postgresql://${localDbUser}@localhost:5432/journal_test_db?schema=public`,
      // Integration tests never write into the repository's private storage directory.
      UPLOAD_BASE_DIR: path.join(os.tmpdir(), 'journal-test-storage'),
    },
  },
});

import { app } from './app.js';
import { env } from './config/env.js';
import { logger } from './logger.js';
import { startScheduler, stopScheduler } from './jobs/scheduler.js';
import { startReleaseScheduler, stopReleaseScheduler } from './jobs/release-scheduler.js';
import { ensureStorageWritable } from './storage-check.js';
import { describeTrustProxy } from './trust-proxy.js';

// Refuse to start if private storage cannot actually be written to — a server that started anyway would
// accept submissions it then cannot save. Creates the directory if it does not exist yet.
// UPLOAD_BASE_DIR, when set, overrides STORAGE_DIR at runtime (the same override FileStorageService and
// HealthService read — tests and the E2E harness use it to point at an isolated directory).
const storageDir = process.env.UPLOAD_BASE_DIR || env.STORAGE_DIR;
try {
  ensureStorageWritable(storageDir);
} catch (error) {
  console.error(
    `Storage directory "${storageDir}" is not writable; refusing to start.`,
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
}

const server = app.listen(env.PORT, () => {
  console.log(`====================================================`);
  console.log(`🚀 Journal Management System API`);
  console.log(`📡 Listening on http://localhost:${env.PORT}`);
  console.log(`🌍 Environment: ${env.NODE_ENV}`);
  console.log(`🏥 Health Check: http://localhost:${env.PORT}/api/v1/health`);
  console.log(`====================================================`);
  // Client-IP source (docs/HOSTINGER_DEPLOY.md §verifying TRUST_PROXY): visible at start-up so a wrong hop
  // count — which silently collapses rate limits and audit IPs to the proxy's own address — is caught here,
  // not from a bug report.
  logger.info(
    { trustProxy: env.TRUST_PROXY, clientIpSource: describeTrustProxy(env.TRUST_PROXY) },
    'Client IP source configured',
  );
  startScheduler();
  void startReleaseScheduler();
});

// Graceful Process Teardown
const handleGracefulShutdown = (signal: string): void => {
  console.log(`\nReceived ${signal}. Shutting down gracefully...`);
  stopScheduler();
  stopReleaseScheduler();
  server.close(() => {
    console.log('HTTP server closed.');
    process.exit(0);
  });

  // Force close after 10s timeout
  setTimeout(() => {
    console.error('Could not close connections in time, forcefully shutting down');
    process.exit(1);
  }, 10000);
};

process.on('SIGTERM', () => handleGracefulShutdown('SIGTERM'));
process.on('SIGINT', () => handleGracefulShutdown('SIGINT'));

export { server };

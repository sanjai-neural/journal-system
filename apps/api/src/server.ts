import { app } from './app.js';
import { env } from './config/env.js';
import { startScheduler, stopScheduler } from './jobs/scheduler.js';
import { startReleaseScheduler, stopReleaseScheduler } from './jobs/release-scheduler.js';

const server = app.listen(env.PORT, () => {
  console.log(`====================================================`);
  console.log(`🚀 Journal Management System API`);
  console.log(`📡 Listening on http://localhost:${env.PORT}`);
  console.log(`🌍 Environment: ${env.NODE_ENV}`);
  console.log(`🏥 Health Check: http://localhost:${env.PORT}/api/v1/health`);
  console.log(`====================================================`);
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

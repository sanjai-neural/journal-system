import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import { errorHandler } from './middlewares/error.middleware.js';
import { notFoundHandler } from './middlewares/not-found.middleware.js';
import { apiRouter } from './routes/index.js';
import { discoveryRouter } from './modules/archive/discovery.routes.js';
import { apiRateLimiter } from './middlewares/rate-limit.middleware.js';
import { mountWebApp } from './web-static.middleware.js';
import { rootHealthRouter } from './routes/root-health.routes.js';

export const createApp = (): Express => {
  const app = express();

  // Honour reverse-proxy headers ONLY when explicitly configured (TRUST_PROXY). Required for correct
  // client IPs in rate limiting and audit logs when deployed behind a load balancer / nginx.
  app.set('trust proxy', env.TRUST_PROXY);

  // Security HTTP Headers
  app.use(helmet());

  // Cross-Origin Resource Sharing
  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-Requested-With',
        'X-Refresh-Recovery-Proof-Hash',
      ],
      exposedHeaders: ['Content-Disposition'],
    }),
  );

  // Request Logging (skip in test environment)
  if (env.NODE_ENV !== 'test') {
    app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));
  }

  // Cookie and Body Parsers
  app.use(cookieParser());
  app.use(express.json({ limit: env.JSON_BODY_LIMIT }));
  app.use(express.urlencoded({ extended: true, limit: '100kb' }));

  // Platform liveness/readiness probes, at the site root (unauthenticated, unthrottled: an orchestrator
  // polling these must never be rate-limited or blocked behind a slow dependency check of its own).
  app.use(rootHealthRouter);

  // Mount API Router under /api/v1 (global per-IP ceiling first)
  app.use('/api/v1', apiRateLimiter, apiRouter);

  // Crawler pages, sitemap, feed and robots.txt live at the site root
  app.use(discoveryRouter);

  // Single-process deploy: serve the built frontend from this same server (production + build present only).
  mountWebApp(app);

  // 404 Route Catch-All
  app.use(notFoundHandler);

  // Centralized Global Error Handler
  app.use(errorHandler);

  return app;
};

export const app = createApp();

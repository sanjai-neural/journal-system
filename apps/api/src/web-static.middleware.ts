import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import { env } from './config/env.js';

/**
 * Serves the built frontend (apps/web/dist) from this same process, for a single-process deploy (e.g.
 * Hostinger) with no separate static host. Only active when NODE_ENV=production AND the build actually
 * exists — in development and test, the frontend is served by Vite (or not at all), never by this server.
 *
 * Must be mounted AFTER the /api/v1 router and the discovery routes (robots.txt, sitemap.xml, rss.xml,
 * /articles/:id — see discovery.routes.ts) and BEFORE the global 404 handler: a request those already
 * answered never reaches this middleware, and a GET that matches none of them falls through to the SPA
 * shell so client-side routing (React Router) can take it — except under /api, which must still reach the
 * JSON 404 below, never the SPA shell.
 */
export function mountWebApp(app: Express): void {
  if (env.NODE_ENV !== 'production') return;

  const distDir = path.resolve(process.env.WEB_DIST_DIR || path.join(__dirname, '../../web/dist'));
  const indexHtml = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexHtml)) return;

  app.use(
    express.static(distDir, {
      index: false, // index.html is served explicitly below, never implicitly for a directory request
      setHeaders(res, filePath) {
        const relative = path.relative(distDir, filePath);
        if (relative.startsWith(`assets${path.sep}`)) {
          // Vite content-hashes everything under assets/: a given URL's bytes never change.
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          // Anything else (e.g. a public/ passthrough file) has no hash in its name; revalidate each time.
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }),
  );

  app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(indexHtml);
  });
}

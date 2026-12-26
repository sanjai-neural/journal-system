import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type Response } from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { homeHead, HOME_LINK_HEADER } from './home-head.js';

const webDistDir = (): string =>
  path.resolve(process.env.WEB_DIST_DIR || path.join(__dirname, '../../web/dist'));

/** When the web app was built, or null when there is no build (development, tests). Dates the sitemap's fixed pages. */
export function webBuiltAt(): Date | null {
  try {
    return fs.statSync(path.join(webDistDir(), 'index.html')).mtime;
  } catch {
    return null;
  }
}

const RAZORPAY_ORIGINS = ['https://*.razorpay.com'];

/**
 * First path segment of every page in apps/web/src/App.tsx (tests/web-static.test.ts compares the two). Any other
 * address still gets the app, which shows its "Page not found" page, but with a real 404 status.
 */
export const WEB_APP_SECTIONS: ReadonlySet<string> = new Set([
  '',
  'about',
  'accept-invitation',
  'account-security',
  'admin',
  'archive',
  'author',
  'become-an-evaluator',
  'conferences',
  'confirm-email-change',
  'contact',
  'evaluator',
  'forgot-password',
  'guidelines',
  'journals',
  'login',
  'notifications',
  'privacy',
  'register',
  'reset-password',
  'unauthorized',
  'verify-email',
]);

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

  const distDir = webDistDir();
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

  // A page chunk from an earlier release: a plain 404, so the browser reports a failed load (which the web app answers
  // by reloading once) instead of receiving an HTML page where it expects a script.
  app.get('/assets/*', (_req, res) => {
    res.status(404).setHeader('Cache-Control', 'no-store');
    res.type('text/plain').send('Not found');
  });

  // The homepage, already rendered (apps/web/scripts/prerender-home.mjs). Read once: a new build restarts the process.
  const homeHtml = path.join(distDir, 'home.html');
  if (fs.existsSync(homeHtml)) {
    const home = fs.readFileSync(homeHtml, 'utf8').replace('</head>', () => `${homeHead()}</head>`);
    app.get('/', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Link', HOME_LINK_HEADER);
      res.vary('Accept'); // the same address also answers with Markdown (discovery.routes.ts)
      res.type('html').send(home);
    });
  }

  const sendShell = (res: Response, status: number) => {
    res.status(status).setHeader('Cache-Control', 'no-store');
    res.sendFile(indexHtml);
  };
  // Razorpay's payment window is allowed on the payment page only. The page is always opened with a full page load, so
  // every other page keeps the strict policy.
  app.get(
    '/author/papers/:paperId/pay',
    helmet.contentSecurityPolicy({
      directives: {
        'script-src': ["'self'", ...RAZORPAY_ORIGINS],
        'frame-src': RAZORPAY_ORIGINS,
        'connect-src': ["'self'", ...RAZORPAY_ORIGINS],
        'img-src': ["'self'", 'data:', ...RAZORPAY_ORIGINS],
        'form-action': ["'self'", ...RAZORPAY_ORIGINS],
      },
    }),
    // a bank's pop-up window must be able to report back to the payment window
    helmet.crossOriginOpenerPolicy({ policy: 'same-origin-allow-popups' }),
    // Razorpay checks which website opened its window; it gets the site's address, never the paper's
    helmet.referrerPolicy({ policy: 'strict-origin-when-cross-origin' }),
    (_req, res) => sendShell(res, 200),
  );

  app.get(/^(?!\/api(?:\/|$)).*/, (req, res) => {
    sendShell(res, WEB_APP_SECTIONS.has(req.path.split('/')[1] ?? '') ? 200 : 404);
  });
}

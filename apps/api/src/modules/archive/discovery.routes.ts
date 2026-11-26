import { Router, type Request, type Response } from 'express';
import { publicArchiveRateLimiter } from '../../middlewares/rate-limit.middleware.js';
import { asyncHandler } from '../../utils/async-handler.js';
import { identifierParams } from '../publications/publications.validation.js';
import { PublicArchiveService } from '../publications/public-archive.service.js';
import { DiscoveryService } from './discovery.service.js';

/**
 * Pages for crawlers and feed readers, served at the SITE ROOT (not under /api/v1). In production the web server must
 * forward these four paths to the API; the Vite dev server already does.
 */
export const discoveryRouter = Router();

const send = (res: Response, type: string, body: string, status = 200) => {
  res
    .status(status)
    .setHeader('Content-Type', `${type}; charset=utf-8`)
    // a "not found" is never remembered: the address starts working when the article is released
    .setHeader('Cache-Control', status === 200 ? 'public, max-age=300' : 'no-store');
  res.send(body);
};

discoveryRouter.get('/robots.txt', publicArchiveRateLimiter, (_req: Request, res: Response) =>
  send(res, 'text/plain', DiscoveryService.robots()),
);
discoveryRouter.get(
  '/sitemap.xml',
  publicArchiveRateLimiter,
  asyncHandler(async (_req, res) => {
    send(res, 'application/xml', await DiscoveryService.sitemap());
  }),
);
discoveryRouter.get(
  '/rss.xml',
  publicArchiveRateLimiter,
  asyncHandler(async (_req, res) => {
    send(res, 'application/rss+xml', await DiscoveryService.feed());
  }),
);
discoveryRouter.get(
  '/articles/:identifier',
  publicArchiveRateLimiter,
  asyncHandler(async (req, res) => {
    const parsed = identifierParams.safeParse(req.params);
    // resolve() applies the visibility rule: hidden work is indistinguishable from work that does not exist
    const article = parsed.success
      ? await PublicArchiveService.resolve(parsed.data.identifier).catch(() => null)
      : null;
    if (!article) {
      send(
        res,
        'text/html',
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Article not found</title></head><body><main><h1>Article not found</h1></main></body></html>',
        404,
      );
      return;
    }
    send(res, 'text/html', await DiscoveryService.landingPage(article));
  }),
);

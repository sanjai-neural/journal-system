import { Router, type NextFunction, type Request, type Response } from 'express';
import { publicArchiveRateLimiter } from '../../middlewares/rate-limit.middleware.js';
import { asyncHandler } from '../../utils/async-handler.js';
import { identifierParams } from '../publications/publications.validation.js';
import { PublicArchiveService } from '../publications/public-archive.service.js';
import { DiscoveryService } from './discovery.service.js';
import {
  attachDefaultJournal,
  attachJournalFromSlug,
  requireJournal,
} from '../journals/journal-context.middleware.js';

/**
 * Pages for crawlers and feed readers, served at the SITE ROOT (not under /api/v1). In production the web server must
 * forward these paths to the API; the Vite dev server already does. Multi-journal support (AGENTS.md §3.6, chunk 2):
 * the bare paths are the default journal's alias (so no bookmarked/e-mailed link breaks); every other journal gets its
 * own /journals/:journalSlug/... namespace. These never collide with the web app's own client-side /journals routes,
 * the same way /articles/:identifier never collided with the SPA's own /archive/:identifier.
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

const notFoundHtml =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Article not found</title></head><body><main><h1>Article not found</h1></main></body></html>';

const sitemapHandler = asyncHandler(async (req: Request, res: Response) => {
  send(res, 'application/xml', await DiscoveryService.sitemap(requireJournal(req)));
});
const feedHandler = asyncHandler(async (req: Request, res: Response) => {
  send(res, 'application/rss+xml', await DiscoveryService.feed(requireJournal(req)));
});
const articleHandler = asyncHandler(async (req: Request, res: Response) => {
  const journal = requireJournal(req);
  const parsed = identifierParams.safeParse(req.params);
  // resolve() applies the visibility rule, scoped to this journal: hidden work, and any other journal's
  // work, are both indistinguishable from work that does not exist.
  const article = parsed.success
    ? await PublicArchiveService.resolve(parsed.data.identifier, journal.id).catch(() => null)
    : null;
  if (!article) {
    send(res, 'text/html', notFoundHtml, 404);
    return;
  }
  send(res, 'text/html', await DiscoveryService.landingPage(article));
});

discoveryRouter.get('/robots.txt', publicArchiveRateLimiter, (_req: Request, res: Response) =>
  send(res, 'text/plain', DiscoveryService.robots()),
);
discoveryRouter.get(
  '/llms.txt',
  publicArchiveRateLimiter,
  attachDefaultJournal,
  asyncHandler(async (req: Request, res: Response) => {
    send(res, 'text/plain', await DiscoveryService.llmsTxt(requireJournal(req)));
  }),
);
// The homepage as Markdown, only for a client that prefers it; a browser falls through to the web app.
discoveryRouter.get(
  '/',
  (req: Request, _res: Response, next: NextFunction) =>
    next(req.accepts(['text/html', 'text/markdown']) === 'text/markdown' ? undefined : 'route'),
  publicArchiveRateLimiter,
  attachDefaultJournal,
  asyncHandler(async (req: Request, res: Response) => {
    res.vary('Accept');
    send(res, 'text/markdown', await DiscoveryService.llmsTxt(requireJournal(req)));
  }),
);
discoveryRouter.get('/sitemap.xml', publicArchiveRateLimiter, attachDefaultJournal, sitemapHandler);
discoveryRouter.get('/rss.xml', publicArchiveRateLimiter, attachDefaultJournal, feedHandler);
discoveryRouter.get(
  '/articles/:identifier',
  publicArchiveRateLimiter,
  attachDefaultJournal,
  articleHandler,
);

// Per-journal equivalents (design §7; never collide with the SPA's own /journals client routes, which never
// name sitemap.xml/rss.xml/articles explicitly).
discoveryRouter.get(
  '/journals/:journalSlug/sitemap.xml',
  publicArchiveRateLimiter,
  attachJournalFromSlug(),
  sitemapHandler,
);
discoveryRouter.get(
  '/journals/:journalSlug/rss.xml',
  publicArchiveRateLimiter,
  attachJournalFromSlug(),
  feedHandler,
);
discoveryRouter.get(
  '/journals/:journalSlug/articles/:identifier',
  publicArchiveRateLimiter,
  attachJournalFromSlug(),
  articleHandler,
);

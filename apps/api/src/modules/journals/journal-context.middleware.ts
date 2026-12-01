import { Request, Response, NextFunction } from 'express';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { DEFAULT_JOURNAL_SLUG } from './default-journal.js';

/** The journal a public request is scoped to — resolved once, by the router, never guessed by a controller. */
export interface PublicJournalContext {
  id: string;
  slug: string;
}

declare global {
  namespace Express {
    interface Request {
      journal?: PublicJournalContext;
    }
  }
}

/**
 * Returns the journal attached by `attachDefaultJournal`/`attachJournalFromSlug`, or fails loudly. Every
 * public controller uses this instead of assuming `req.journal` exists, so a route mounted without either
 * middleware cannot silently query across every journal at once (AGENTS.md §3.6, chunk 2).
 */
export function requireJournal(req: Request): PublicJournalContext {
  if (!req.journal) {
    throw new AppError(
      'Journal context missing.',
      HttpStatus.INTERNAL_SERVER_ERROR,
      ErrorCode.INTERNAL_SERVER_ERROR,
    );
  }
  return req.journal;
}

const notFound = () =>
  new AppError('Journal not found.', HttpStatus.NOT_FOUND, ErrorCode.JOURNAL_NOT_FOUND);

/** The bare, unparameterised public routes (`/archive`, `/sitemap.xml`, …): always the default journal. */
export async function attachDefaultJournal(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const journal = await prisma.journal.findUniqueOrThrow({
      where: { slug: DEFAULT_JOURNAL_SLUG },
      select: { id: true, slug: true },
    });
    res.req.journal = journal;
    next();
  } catch (error) {
    next(error);
  }
}

/** The new `/journals/:journalSlug/...` routes: any journal, found by its slug param. */
export function attachJournalFromSlug(paramName = 'journalSlug') {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const journal = await prisma.journal.findUnique({
        where: { slug: req.params[paramName] },
        select: { id: true, slug: true },
      });
      if (!journal) {
        next(notFound());
        return;
      }
      req.journal = journal;
      next();
    } catch (error) {
      next(error);
    }
  };
}

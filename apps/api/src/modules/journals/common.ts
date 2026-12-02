import type { Journal, Prisma } from '@prisma/client';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';

export interface Actor {
  id: string;
}

export const conflict = (message: string, code: string) =>
  new AppError(message, HttpStatus.CONFLICT, code);
export const missing = (message: string, code: string) =>
  new AppError(message, HttpStatus.NOT_FOUND, code);

export const journalNotFound = () => missing('Journal not found', ErrorCode.JOURNAL_NOT_FOUND);
export const subjectCategoryNotFound = () =>
  missing('Subject category not found', ErrorCode.JOURNAL_SUBJECT_CATEGORY_NOT_FOUND);

export function assertVersion(actual: number, expected: number): void {
  if (actual !== expected) {
    throw conflict(
      'This was changed by someone else since you opened it. Reload and try again.',
      ErrorCode.STALE_VERSION,
    );
  }
}

/**
 * Locks the journal row for the rest of the transaction. Lock-order rule (design §11, "children before
 * parent"): every caller that also touches Paper rows in the same transaction must read/lock those FIRST,
 * then call this — never the reverse.
 */
export async function lockJournal(
  tx: Prisma.TransactionClient,
  journalId: string,
): Promise<Journal> {
  await tx.$executeRaw`SELECT 1 FROM "Journal" WHERE "id" = ${journalId} FOR UPDATE`;
  const journal = await tx.journal.findUnique({ where: { id: journalId } });
  if (!journal) throw journalNotFound();
  return journal;
}

import { IssueStatus, type Issue, type Prisma, type Volume } from '@prisma/client';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';

export interface Actor {
  id: string;
}

export const conflict = (message: string, code: string) =>
  new AppError(message, HttpStatus.CONFLICT, code);
export const missing = (message: string, code: string) =>
  new AppError(message, HttpStatus.NOT_FOUND, code);

export const issueNotFound = () => missing('Issue not found', ErrorCode.ISSUE_NOT_FOUND);
export const volumeNotFound = () => missing('Volume not found', ErrorCode.VOLUME_NOT_FOUND);

/** Refuses a change made from an out-of-date view. */
export function assertVersion(actual: number, expected: number): void {
  if (actual !== expected) {
    throw conflict(
      'This was changed by someone else since you opened it. Reload and try again.',
      ErrorCode.STALE_VERSION,
    );
  }
}

/** Contents (which articles, their order and pages) change only while the issue is a draft or open. */
export const CONTENT_EDITABLE: IssueStatus[] = [IssueStatus.DRAFT, IssueStatus.OPEN];

export function assertContentsEditable(issue: { status: IssueStatus }): void {
  if (!CONTENT_EDITABLE.includes(issue.status)) {
    throw conflict(
      issue.status === IssueStatus.SCHEDULED
        ? 'A scheduled issue is locked, so that what was scheduled is what gets released. Unschedule it first.'
        : 'The contents of a released or closed issue cannot change.',
      ErrorCode.ISSUE_STATE_CONFLICT,
    );
  }
}

export type LockedIssue = Issue & { volume: Volume };

/**
 * Locks the issue row for the rest of the transaction. Every change to an issue or its contents takes this lock first
 * (and any paper locks after it), so concurrent edits are serialised and cannot deadlock each other.
 */
export async function lockIssue(
  tx: Prisma.TransactionClient,
  issueId: string,
): Promise<LockedIssue> {
  await tx.$executeRaw`SELECT 1 FROM "Issue" WHERE "id" = ${issueId} FOR UPDATE`;
  const issue = await tx.issue.findUnique({ where: { id: issueId }, include: { volume: true } });
  if (!issue) throw issueNotFound();
  return issue;
}

export const bumpIssue = (tx: Prisma.TransactionClient, issueId: string) =>
  tx.issue.update({ where: { id: issueId }, data: { version: { increment: 1 } } });

export async function lockVolume(tx: Prisma.TransactionClient, volumeId: string): Promise<Volume> {
  await tx.$executeRaw`SELECT 1 FROM "Volume" WHERE "id" = ${volumeId} FOR UPDATE`;
  const volume = await tx.volume.findUnique({ where: { id: volumeId } });
  if (!volume) throw volumeNotFound();
  return volume;
}

/** Positions 1..n in the given order. The unique constraint is checked at commit, so positions may swap freely. */
export async function writePositions(
  tx: Prisma.TransactionClient,
  orderedPublicationIds: string[],
): Promise<void> {
  await tx.$executeRaw`SET CONSTRAINTS "uq_publication_issue_order" DEFERRED`;
  for (const [index, id] of orderedPublicationIds.entries()) {
    await tx.publication.update({ where: { id }, data: { orderInIssue: index + 1 } });
  }
}

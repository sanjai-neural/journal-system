import { IssueStatus, NotificationType, PaperStatus, Prisma, UserRole } from '@prisma/client';
import type { ReleaseBlockerDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import { PaperStatusService } from '../papers/paper-status.service.js';
import { assertVersion, lockIssue, type LockedIssue } from './common.js';
import { gateSnapshot, loadAdminIssue } from './issue-records.js';
import { queueReleaseEmails, sendPendingReleaseEmails } from './release-email.service.js';
import { releaseBlockers } from './release-gate.js';

/** Who released: an administrator, or the scheduler ("SYSTEM"). */
export interface ReleaseActor {
  id: string | null;
  role: 'ADMIN' | 'SYSTEM';
}

export class ReleaseBlockedError extends AppError {
  constructor(public readonly blockers: ReleaseBlockerDTO[]) {
    super(
      'This issue cannot be released yet.',
      HttpStatus.CONFLICT,
      ErrorCode.RELEASE_BLOCKED,
      blockers.map((b) => ({ field: b.code, message: b.message })),
    );
  }
}

/**
 * Runs the release gate under locks (volume shared, papers exclusive, taken after the caller's issue lock) and returns
 * the records it judged. Throws ReleaseBlockedError with every reason.
 */
export async function passReleaseGate(tx: Prisma.TransactionClient, issue: LockedIssue) {
  await tx.$executeRaw`SELECT 1 FROM "Volume" WHERE "id" = ${issue.volumeId} FOR SHARE`;
  await tx.$executeRaw`
    SELECT 1 FROM "Paper"
    WHERE "id" IN (SELECT "paperId" FROM "Publication" WHERE "issueId" = ${issue.id})
    ORDER BY "id" FOR UPDATE`;
  const record = await loadAdminIssue(tx, issue.id);
  const blockers = releaseBlockers(gateSnapshot(record));
  if (blockers.length > 0) throw new ReleaseBlockedError(blockers);
  return record;
}

/**
 * Releases a locked issue: every article not yet public is published at `now`, in one transaction. An Online First
 * article keeps the date it was first published.
 */
export async function releaseLockedIssue(
  tx: Prisma.TransactionClient,
  issue: LockedIssue,
  actor: ReleaseActor,
  now: Date,
  meta: RequestMeta = {},
): Promise<{ published: number; articles: number }> {
  const record = await passReleaseGate(tx, issue);
  const role = actor.role === 'ADMIN' ? UserRole.ADMIN : 'SYSTEM';
  const label = `Volume ${record.volume.number}, Issue ${record.number}`;
  const newlyPublished = new Set<string>();

  for (const publication of record.publications) {
    if (publication.publishedAt) continue;
    const paper = await PaperStatusService.transition(
      tx,
      publication.paperId,
      PaperStatus.PUBLISHED,
      { userId: actor.id, role, reason: `Released in ${label}`, meta },
    );
    await tx.publication.update({ where: { id: publication.id }, data: { publishedAt: now } });
    await AuditService.record(tx, {
      userId: actor.id,
      userRole: role,
      action: 'PUBLICATION_PUBLISHED',
      entityType: 'Publication',
      entityId: publication.id,
      details: {
        paperId: paper.id,
        paperCode: paper.paperCode,
        doi: publication.doi,
        via: 'ISSUE_RELEASE',
        issueId: issue.id,
      },
      ...meta,
    });
    await NotificationService.notify(tx, paper.submittingUserId, {
      type: NotificationType.PAPER_PUBLISHED,
      title: 'Your article has been published',
      message: `"${paper.title}" is now available in ${label}.`,
      actionUrl: `/archive/${publication.id}`,
    });
    newlyPublished.add(publication.id);
  }
  const published = newlyPublished.size;
  await queueReleaseEmails(tx, record, newlyPublished);

  await tx.issue.update({
    where: { id: issue.id },
    data: {
      status: IssueStatus.RELEASED,
      releasedAt: now,
      releasedById: actor.id,
      releaseFailureReason: null,
      releaseFailedAt: null,
      releaseAttempts: 0,
      version: { increment: 1 },
    },
  });
  await AuditService.record(tx, {
    userId: actor.id,
    userRole: role,
    action: 'ISSUE_RELEASED',
    entityType: 'Issue',
    entityId: issue.id,
    details: {
      volume: record.volume.number,
      issue: record.number,
      from: issue.status,
      articles: record.publications.length,
      newlyPublished: published,
      automatic: actor.role === 'SYSTEM',
    },
    ...meta,
  });
  return { published, articles: record.publications.length };
}

/** Sends what the release queued. A mail problem is logged and recorded per row; it never undoes the release. */
export async function deliverReleaseEmails(issueId?: string, now: Date = new Date()) {
  try {
    return await sendPendingReleaseEmails(issueId, now);
  } catch (error) {
    // unclaimed rows stay queued and are picked up by the next sweep
    console.error('Release e-mails could not be processed:', error);
    return { sent: 0, failed: 0 };
  }
}

/** "Release now" by an editor. */
export async function releaseNow(
  issueId: string,
  expectedVersion: number,
  admin: { id: string },
  meta: RequestMeta = {},
  now: Date = new Date(),
) {
  const outcome = await prisma.$transaction(
    async (tx) => {
      const issue = await lockIssue(tx, issueId);
      assertVersion(issue.version, expectedVersion);
      return releaseLockedIssue(tx, issue, { id: admin.id, role: 'ADMIN' }, now, meta);
    },
    { timeout: 60_000 },
  );
  await deliverReleaseEmails(issueId, now);
  return outcome;
}

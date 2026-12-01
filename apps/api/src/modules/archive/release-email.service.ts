import { NotificationType, ReleaseEmailStatus, UserRole, type Prisma } from '@prisma/client';
import { prisma } from '../../db/client.js';
import { env } from '../../config/env.js';
import { errorMessage } from '../../utils/error-message.js';
import { notificationEmails } from '../../services/email/notification-emails.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import type { AdminIssueRecord } from './issue-records.js';
import { publicJournalDetailsFor } from './settings.service.js';
import { DEFAULT_JOURNAL_SLUG } from '../journals/default-journal.js';

/**
 * Release e-mails to the corresponding author of each article of a released issue.
 *
 * AT MOST ONCE: the release transaction writes one outbox row per article (unique per issue and article); a sender
 * claims a row before sending and a claimed row is never sent again. So an e-mail can be lost (the process dies between
 * claim and send: the row stays visibly pending) but never doubled. A restart sends whatever nobody had claimed. A
 * failed send is recorded and never touches the release.
 */

/** Writes the outbox rows (and the in-app notice) inside the release transaction. */
export async function queueReleaseEmails(
  tx: Prisma.TransactionClient,
  record: AdminIssueRecord,
  newlyPublished: Set<string>,
): Promise<number> {
  const label = `Volume ${record.volume.number}, Issue ${record.number}`;
  // The in-app notice's link must resolve to this issue's own journal too, not always the default one.
  const journalRow = await tx.journal.findUniqueOrThrow({
    where: { id: record.journalId },
    select: { slug: true },
  });
  const actionPrefix =
    journalRow.slug === DEFAULT_JOURNAL_SLUG ? '' : `/journals/${journalRow.slug}`;
  const articles = record.publications.filter((p) => !p.isUnpublished);
  const papers = await tx.paper.findMany({
    where: { id: { in: articles.map((p) => p.paperId) } },
    select: {
      id: true,
      title: true,
      submittingUserId: true,
      authors: {
        where: { isCorresponding: true },
        select: { userId: true, email: true, firstName: true, lastName: true },
      },
    },
  });
  let queued = 0;
  for (const publication of articles) {
    const paper = papers.find((p) => p.id === publication.paperId)!;
    const corresponding = paper.authors[0];
    if (!corresponding) continue; // submission rules require one; never guess another recipient
    await tx.releaseEmail.createMany({
      data: [
        {
          issueId: record.id,
          publicationId: publication.id,
          recipient: corresponding.email,
          recipientName: `${corresponding.firstName} ${corresponding.lastName}`.trim(),
        },
      ],
      skipDuplicates: true,
    });
    queued += 1;

    // the corresponding author's own account, if they have one; the submitter was told about a new publication already
    const account = await tx.user.findFirst({
      where: corresponding.userId
        ? { id: corresponding.userId }
        : { email: { equals: corresponding.email, mode: 'insensitive' }, role: UserRole.AUTHOR },
      select: { id: true },
    });
    const alreadyTold =
      account?.id === paper.submittingUserId && newlyPublished.has(publication.id);
    if (account && !alreadyTold) {
      await NotificationService.notify(tx, account.id, {
        type: NotificationType.PAPER_PUBLISHED,
        title: 'An article of yours is in a released issue',
        message: `"${paper.title}" appears in ${label}.`,
        actionUrl: `${actionPrefix}/archive/${publication.id}`,
      });
    }
  }
  return queued;
}

/**
 * Sends every unclaimed release e-mail (of one issue, or all). Safe to run from several processes at once: each row is
 * claimed with a conditional update that only one of them can win.
 */
export async function sendPendingReleaseEmails(
  issueId?: string,
  now: Date = new Date(),
): Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 };
  const pending = await prisma.releaseEmail.findMany({
    where: { claimedAt: null, status: ReleaseEmailStatus.PENDING, ...(issueId ? { issueId } : {}) },
    orderBy: { createdAt: 'asc' },
    take: 500,
    select: { id: true },
  });
  if (pending.length === 0) return result;

  for (const { id } of pending) {
    const claim = await prisma.releaseEmail.updateMany({
      where: { id, claimedAt: null },
      data: { claimedAt: now },
    });
    if (claim.count !== 1) continue; // another sender took it

    const row = await prisma.releaseEmail.findUniqueOrThrow({
      where: { id },
      include: {
        issue: {
          select: {
            number: true,
            journalId: true,
            journal: { select: { slug: true } },
            volume: { select: { number: true } },
          },
        },
        publication: {
          select: {
            id: true,
            doi: true,
            isUnpublished: true,
            paper: { select: { title: true, paperCode: true } },
          },
        },
      },
    });
    let failure: string | null = null;
    if (row.publication.isUnpublished) {
      failure = 'Not sent: the article was retracted before the e-mail went out.';
    } else {
      try {
        // The released issue's own journal, never the global singleton — a release e-mail for journal B's
        // issue must name journal B, even while journal A's own e-mails are also in flight.
        const journal = await publicJournalDetailsFor(row.issue.journalId);
        const prefix =
          row.issue.journal.slug === DEFAULT_JOURNAL_SLUG
            ? ''
            : `/journals/${row.issue.journal.slug}`;
        const answer = await notificationEmails.issueReleased(row.recipient, row.recipientName, {
          title: row.publication.paper.title,
          journalName: journal.journalName,
          volume: row.issue.volume.number,
          issue: row.issue.number,
          doi: row.publication.doi,
          articleUrl: `${env.FRONTEND_URL}${prefix}/archive/${row.publication.id}`,
        });
        if (!answer.success) failure = answer.error ?? 'The e-mail provider refused the message.';
      } catch (error) {
        failure = errorMessage(error);
      }
    }
    await prisma.$transaction(async (tx) => {
      await tx.releaseEmail.update({
        where: { id },
        data: failure
          ? { status: ReleaseEmailStatus.FAILED, error: failure.slice(0, 1000) }
          : { status: ReleaseEmailStatus.SENT, sentAt: now },
      });
      await AuditService.record(tx, {
        userId: null,
        userRole: 'SYSTEM',
        action: failure ? 'ISSUE_RELEASE_EMAIL_FAILED' : 'ISSUE_RELEASE_EMAIL_SENT',
        entityType: 'Publication',
        entityId: row.publicationId,
        details: {
          issueId: row.issueId,
          paperCode: row.publication.paper.paperCode,
          ...(failure ? { error: failure.slice(0, 500) } : {}),
        },
      });
    });
    if (failure) result.failed += 1;
    else result.sent += 1;
  }
  return result;
}

import { ReleaseEmailStatus } from '@prisma/client';
import type { ConferenceDecisionEmailDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { errorMessage } from '../../utils/error-message.js';
import { notificationEmails } from '../../services/email/notification-emails.js';
import { AuditService } from '../audit/audit.service.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import type { Actor } from './common.js';

/**
 * The outbox of release e-mails for a conference's batch decision release (C3c). Same at-most-once
 * guarantee as `release-email.service.ts` (claim-before-send: a row is attempted once per claim and never
 * re-sent once SENT) — but (amendment f) a FAILED row stays visible by name on the release screen and is
 * retried explicitly through `retryFailedConferenceDecisionEmails`, instead of only being logged.
 */
export async function sendPendingConferenceDecisionEmails(
  conferenceId?: string,
  now: Date = new Date(),
): Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 };
  const pending = await prisma.conferenceDecisionEmail.findMany({
    where: {
      claimedAt: null,
      status: ReleaseEmailStatus.PENDING,
      ...(conferenceId ? { conferenceId } : {}),
    },
    orderBy: { createdAt: 'asc' },
    take: 500,
    select: { id: true },
  });
  if (pending.length === 0) return result;

  for (const { id } of pending) {
    const claim = await prisma.conferenceDecisionEmail.updateMany({
      where: { id, claimedAt: null },
      data: { claimedAt: now },
    });
    if (claim.count !== 1) continue; // another sender took it

    const row = await prisma.conferenceDecisionEmail.findUniqueOrThrow({
      where: { id },
      include: {
        conference: { select: { name: true } },
        paper: { select: { title: true, paperCode: true } },
        conferenceDecision: { select: { outcome: true, decisionLetter: true } },
      },
    });
    let failure: string | null = null;
    try {
      const answer = await notificationEmails.conferenceDecision(row.recipient, row.recipientName, {
        paperCode: row.paper.paperCode,
        title: row.paper.title,
        conferenceName: row.conference.name,
        outcome: row.conferenceDecision.outcome,
        letter: row.conferenceDecision.decisionLetter,
        paperId: row.paperId,
      });
      if (!answer.success) failure = answer.error ?? 'The e-mail provider refused the message.';
    } catch (error) {
      failure = errorMessage(error);
    }
    await prisma.$transaction(async (tx) => {
      await tx.conferenceDecisionEmail.update({
        where: { id },
        data: failure
          ? {
              status: ReleaseEmailStatus.FAILED,
              lastError: failure.slice(0, 1000),
              attempts: { increment: 1 },
            }
          : { status: ReleaseEmailStatus.SENT, sentAt: now, attempts: { increment: 1 } },
      });
      await AuditService.record(tx, {
        userId: null,
        userRole: 'SYSTEM',
        action: failure ? 'CONFERENCE_DECISION_EMAIL_FAILED' : 'CONFERENCE_DECISION_EMAIL_SENT',
        entityType: 'ConferenceDecisionEmail',
        entityId: row.id,
        details: {
          conferenceId: row.conferenceId,
          paperCode: row.paper.paperCode,
          ...(failure ? { error: failure.slice(0, 500) } : {}),
        },
      });
    });
    if (failure) result.failed += 1;
    else result.sent += 1;
  }
  return result;
}

/** Every FAILED row of this conference, by paper and recipient, for the release screen's failed-e-mail panel. */
export async function listFailedConferenceDecisionEmails(
  conferenceId: string,
): Promise<ConferenceDecisionEmailDTO[]> {
  const rows = await prisma.conferenceDecisionEmail.findMany({
    where: { conferenceId, status: ReleaseEmailStatus.FAILED },
    orderBy: { createdAt: 'asc' },
    include: { paper: { select: { paperCode: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    paperId: r.paperId,
    paperCode: r.paper.paperCode,
    recipient: r.recipient,
    recipientName: r.recipientName,
    status: r.status,
    attempts: r.attempts,
    lastError: r.lastError,
    sentAt: r.sentAt?.toISOString() ?? null,
  }));
}

/** Re-claims and resends exactly the FAILED rows of this conference — nothing is ever silently lost
 * (amendment f). Routine, no step-up. Idempotent: no FAILED rows is a safe no-op; a SENT row is never
 * touched, so a retry can never double-send. */
export async function retryFailedConferenceDecisionEmails(
  conferenceId: string,
  admin: Actor,
  meta: RequestMeta = {},
): Promise<{ retried: number; sent: number; failed: number }> {
  const retried = await prisma.$transaction(async (tx) => {
    const failedRows = await tx.conferenceDecisionEmail.findMany({
      where: { conferenceId, status: ReleaseEmailStatus.FAILED },
      select: { id: true },
    });
    if (failedRows.length === 0) return 0;
    await tx.conferenceDecisionEmail.updateMany({
      where: { id: { in: failedRows.map((r) => r.id) } },
      data: { status: ReleaseEmailStatus.PENDING, claimedAt: null },
    });
    await AuditService.record(tx, {
      userId: admin.id,
      userRole: 'ADMIN',
      action: 'CONFERENCE_DECISION_EMAIL_RETRY_REQUESTED',
      entityType: 'Conference',
      entityId: conferenceId,
      details: { count: failedRows.length },
      ...meta,
    });
    return failedRows.length;
  });
  if (retried === 0) return { retried: 0, sent: 0, failed: 0 };
  const outcome = await sendPendingConferenceDecisionEmails(conferenceId);
  return { retried, ...outcome };
}

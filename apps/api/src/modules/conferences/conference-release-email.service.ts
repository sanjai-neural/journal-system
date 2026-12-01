import { Prisma, ReleaseEmailStatus } from '@prisma/client';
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
 *
 * C3c close-out item 2 — "stuck" rows: a row claimed by a sender that then crashed before recording SENT
 * or FAILED, or a row that has sat PENDING and unclaimed far longer than any sweep should ever take to
 * reach it, must never be invisible. Both are surfaced as `stuck: true` on the same list the FAILED rows
 * use, and both are swept back into a claimable state by the same retry action. This is the ONE place the
 * outbox's otherwise-at-most-once guarantee does not hold: the crashed sender may have actually sent the
 * e-mail a moment before dying, so recovering a stuck-claimed row and resending is at-least-once for that
 * row specifically — an accepted, documented trade against ever leaving a row silently lost.
 */
const STUCK_AFTER_MS = 10 * 60 * 1000;

/** PENDING and either claimed long enough ago that the claimer must have crashed, or never claimed at all
 * despite having had far longer than any sweep should take to reach it. */
function stuckWhere(threshold: Date): Prisma.ConferenceDecisionEmailWhereInput {
  return {
    status: ReleaseEmailStatus.PENDING,
    OR: [
      { claimedAt: { not: null, lt: threshold } },
      { claimedAt: null, createdAt: { lt: threshold } },
    ],
  };
}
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

/** Every FAILED or stuck row of this conference, by paper and recipient, for the release screen's
 * failed/stuck-e-mail panel. */
export async function listFailedConferenceDecisionEmails(
  conferenceId: string,
  now: Date = new Date(),
): Promise<ConferenceDecisionEmailDTO[]> {
  const threshold = new Date(now.getTime() - STUCK_AFTER_MS);
  const rows = await prisma.conferenceDecisionEmail.findMany({
    where: { conferenceId, OR: [{ status: ReleaseEmailStatus.FAILED }, stuckWhere(threshold)] },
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
    stuck: r.status === ReleaseEmailStatus.PENDING,
  }));
}

/** Re-claims and resends every FAILED or stuck row of this conference — nothing is ever silently lost
 * (amendment f, extended by close-out item 2). Routine, no step-up. Idempotent for FAILED and
 * stuck-unclaimed rows; a stuck-claimed row is the one documented at-least-once case (see the module
 * comment). A SENT row is never touched, so a healthy retry can never double-send. */
export async function retryFailedConferenceDecisionEmails(
  conferenceId: string,
  admin: Actor,
  meta: RequestMeta = {},
  now: Date = new Date(),
): Promise<{ retried: number; sent: number; failed: number }> {
  const threshold = new Date(now.getTime() - STUCK_AFTER_MS);
  const retried = await prisma.$transaction(async (tx) => {
    const problemRows = await tx.conferenceDecisionEmail.findMany({
      where: { conferenceId, OR: [{ status: ReleaseEmailStatus.FAILED }, stuckWhere(threshold)] },
      select: { id: true },
    });
    if (problemRows.length === 0) return 0;
    // Uniformly resets every matched row to a fresh, claimable PENDING: a no-op for a stuck-unclaimed
    // row (already in that state), clears the stale claim for a stuck-claimed one, and is the existing
    // behaviour for a genuine FAILED row.
    await tx.conferenceDecisionEmail.updateMany({
      where: { id: { in: problemRows.map((r) => r.id) } },
      data: { status: ReleaseEmailStatus.PENDING, claimedAt: null },
    });
    await AuditService.record(tx, {
      userId: admin.id,
      userRole: 'ADMIN',
      action: 'CONFERENCE_DECISION_EMAIL_RETRY_REQUESTED',
      entityType: 'Conference',
      entityId: conferenceId,
      details: { count: problemRows.length },
      ...meta,
    });
    return problemRows.length;
  });
  if (retried === 0) return { retried: 0, sent: 0, failed: 0 };
  const outcome = await sendPendingConferenceDecisionEmails(conferenceId, now);
  return { retried, ...outcome };
}

/** Called from the existing issue-release scheduler sweep (release-scheduler.ts), on its own timer — no
 * new scheduler. Clears a stuck-claimed row's stale claim, then attempts every PENDING row across every
 * conference (stuck-unclaimed ones already qualify), so a row nobody explicitly retries is still
 * eventually picked up. */
export async function recoverStuckConferenceDecisionEmails(
  now: Date = new Date(),
): Promise<{ recovered: number; sent: number; failed: number }> {
  const threshold = new Date(now.getTime() - STUCK_AFTER_MS);
  const recovered = await prisma.conferenceDecisionEmail.updateMany({
    where: { status: ReleaseEmailStatus.PENDING, claimedAt: { not: null, lt: threshold } },
    data: { claimedAt: null },
  });
  const outcome = await sendPendingConferenceDecisionEmails(undefined, now);
  return { recovered: recovered.count, ...outcome };
}

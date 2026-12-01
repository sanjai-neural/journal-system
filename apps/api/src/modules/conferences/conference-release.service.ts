import { ConferenceStatus, NotificationType, PaperStatus, Prisma, UserRole } from '@prisma/client';
import type {
  ConferenceReleaseBlockerDTO,
  ConferenceReleasePreviewDTO,
  ConferenceReleaseResultDTO,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import { PaperStatusService } from '../papers/paper-status.service.js';
import {
  assertVersion,
  conferenceNotFound,
  conflict,
  lockConference,
  type Actor,
} from './common.js';
import { assertConferenceTransition } from './conference-status.machine.js';
import { conferenceReleaseBlockers, type ReleaseGatePaper } from './conference-release-gate.js';
import { sendPendingConferenceDecisionEmails } from './conference-release-email.service.js';

/** Batch decision release (C3c, docs/CONFERENCE_REVIEW_DESIGN.md §5). Direct precedent: the issue release
 * gate-then-transaction-then-outbox shape in `release.service.ts`, reused structurally, not by import. */
export class ConferenceReleaseBlockedError extends AppError {
  constructor(public readonly blockers: ConferenceReleaseBlockerDTO[]) {
    super(
      'This conference cannot be released yet.',
      HttpStatus.CONFLICT,
      ErrorCode.CONFERENCE_RELEASE_BLOCKED,
      blockers.map((b) => ({ field: b.paperId, message: `${b.paperCode}: ${b.reason}` })),
    );
  }
}

const candidateSelect = {
  id: true,
  paperCode: true,
  submittingUserId: true,
  status: true,
  trackId: true,
  track: { select: { name: true } },
  conferenceDecisions: {
    where: { isCurrent: true },
    select: { id: true, outcome: true, releasedAt: true },
  },
  authors: {
    where: { isCorresponding: true },
    select: { email: true, firstName: true, lastName: true },
  },
} satisfies Prisma.PaperSelect;

type Candidate = Prisma.PaperGetPayload<{ select: typeof candidateSelect }>;

function toGatePaper(p: Candidate): ReleaseGatePaper {
  return {
    id: p.id,
    paperCode: p.paperCode,
    status: p.status,
    hasCurrentDecision: p.conferenceDecisions.length > 0,
  };
}

function summarize(papers: Candidate[]) {
  const counts = { accept: 0, reject: 0 };
  const byTrack = new Map<
    string,
    { trackId: string | null; trackName: string; accept: number; reject: number }
  >();
  for (const p of papers) {
    const decision = p.conferenceDecisions[0];
    if (!decision) continue;
    const key = decision.outcome === 'ACCEPT' ? 'accept' : 'reject';
    counts[key] += 1;
    const trackKey = p.trackId ?? 'none';
    if (!byTrack.has(trackKey)) {
      byTrack.set(trackKey, {
        trackId: p.trackId,
        trackName: p.track?.name ?? 'No track',
        accept: 0,
        reject: 0,
      });
    }
    byTrack.get(trackKey)![key] += 1;
  }
  return { counts, byTrack: [...byTrack.values()] };
}

export class ConferenceReleaseService {
  /** Read-only: the blocking checklist and per-outcome/per-track counts, for the release screen. */
  public static async getPreview(conferenceId: string): Promise<ConferenceReleasePreviewDTO> {
    const conference = await prisma.conference.findUnique({ where: { id: conferenceId } });
    if (!conference) throw conferenceNotFound();
    const papers = await prisma.paper.findMany({
      where: { conferenceId },
      select: candidateSelect,
    });
    const blockers = conferenceReleaseBlockers(papers.map(toGatePaper));
    const { counts, byTrack } = summarize(papers);
    return {
      conferenceStatus: conference.status,
      version: conference.version,
      canRelease: conference.status === ConferenceStatus.IN_REVIEW && blockers.length === 0,
      blockers,
      counts,
      byTrack,
    };
  }

  /**
   * Releases every recorded, un-released decision of this conference together, in one transaction.
   * All-or-nothing: any failure (a late blocker, a trigger refusal) rolls back everything — releasedAt
   * stays null and every paper's status is untouched. Idempotent: a conference already DECISIONS_RELEASED
   * 409s immediately with no side effect; the conference-status machine (DECISIONS_RELEASED has no outgoing
   * transition) backstops this even if this explicit check were ever removed.
   */
  public static async release(
    conferenceId: string,
    expectedVersion: number,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<ConferenceReleaseResultDTO> {
    const result = await prisma.$transaction(
      async (tx) => {
        // Lock every paper of this conference BEFORE the conference row itself, in that order — the
        // same order ConferenceDecisionsService.record/clear acquires locks in (it locks a paper, then
        // its INSERT's foreign key to Conference takes an implicit share lock on the conference row).
        // Locking the conference first here, as an earlier version of this code did, let a concurrent
        // release and a concurrent decision-replace deadlock for real (reproduced in
        // conference-release-concurrency.test.ts: Postgres detected it and aborted one side with
        // error 40P01). Every transaction that can touch both a conference and its papers must acquire
        // them in this same order, papers first, or the deadlock returns.
        await tx.$executeRaw`SELECT 1 FROM "Paper" WHERE "conferenceId" = ${conferenceId} ORDER BY "id" FOR UPDATE`;

        const conference = await lockConference(tx, conferenceId);
        if (conference.status === ConferenceStatus.DECISIONS_RELEASED) {
          throw conflict(
            "This conference's decisions have already been released.",
            ErrorCode.CONFERENCE_DECISIONS_ALREADY_RELEASED,
          );
        }
        assertVersion(conference.version, expectedVersion);
        assertConferenceTransition(conference.status, ConferenceStatus.DECISIONS_RELEASED);

        const papers = await tx.paper.findMany({
          where: { conferenceId },
          select: candidateSelect,
        });
        const blockers = conferenceReleaseBlockers(papers.map(toGatePaper));
        if (blockers.length > 0) throw new ConferenceReleaseBlockedError(blockers);

        const now = new Date();
        let accepted = 0;
        let rejected = 0;
        for (const paper of papers) {
          const decision = paper.conferenceDecisions[0];
          if (!decision || decision.releasedAt) continue; // exempt status, or (race-proofed by the lock above) already released

          // Amendment d: releasedAt is stamped BEFORE the status transition, in this order — the DB
          // trigger requires a released, matching decision to already exist before it admits ACCEPTED/REJECTED.
          await tx.conferenceDecision.update({
            where: { id: decision.id },
            data: { releasedAt: now },
          });
          const to = decision.outcome === 'ACCEPT' ? PaperStatus.ACCEPTED : PaperStatus.REJECTED;
          await PaperStatusService.transition(tx, paper.id, to, {
            userId: admin.id,
            role: UserRole.ADMIN,
            reason: 'Conference decisions released',
            details: { conferenceId, decisionId: decision.id },
            meta,
          });
          if (to === PaperStatus.ACCEPTED) accepted += 1;
          else rejected += 1;

          // Amendment f: the in-app notice is sent inside this transaction, matching how a journal
          // editorial decision notifies immediately; only the e-mail is deferred to the outbox.
          await NotificationService.notify(tx, paper.submittingUserId, {
            type: NotificationType.EDITORIAL_DECISION,
            title: 'Editorial decision received',
            message: `${paper.paperCode}: ${to === PaperStatus.ACCEPTED ? 'Accepted' : 'Rejected'}.`,
            actionUrl: `/author/papers/${paper.id}`,
          });
          await AuditService.record(tx, {
            userId: admin.id,
            userRole: 'ADMIN',
            action: 'CONFERENCE_DECISION_RELEASED',
            entityType: 'ConferenceDecision',
            entityId: decision.id,
            details: {
              paperId: paper.id,
              paperCode: paper.paperCode,
              outcome: decision.outcome,
              conferenceId,
            },
            ...meta,
          });

          const corresponding = paper.authors[0];
          if (corresponding) {
            await tx.conferenceDecisionEmail.create({
              data: {
                conferenceId,
                paperId: paper.id,
                conferenceDecisionId: decision.id,
                recipient: corresponding.email,
                recipientName: `${corresponding.firstName} ${corresponding.lastName}`.trim(),
              },
            });
          }
        }

        await tx.conference.update({
          where: { id: conferenceId },
          data: { status: ConferenceStatus.DECISIONS_RELEASED, version: { increment: 1 } },
        });
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: 'ADMIN',
          action: 'CONFERENCE_DECISIONS_RELEASED',
          entityType: 'Conference',
          entityId: conferenceId,
          details: { released: accepted + rejected, accepted, rejected },
          ...meta,
        });

        return { released: accepted + rejected, accepted, rejected };
      },
      { timeout: 60_000 },
    );
    await sendPendingConferenceDecisionEmails(conferenceId).catch((error: unknown) => {
      // unclaimed rows stay queued, visible as PENDING, and are picked up by the next retry/sweep
      console.error('Conference decision e-mails could not be processed:', error);
    });
    return result;
  }
}

import type {
  AuthorFeedbackDTO,
  AuthorFeedbackRoundDTO,
  PaperTimelineEventDTO,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';

/** Author-safe wording for lifecycle events; nothing here can reveal an evaluator. */
const STATUS_EVENT_LABELS: Record<string, string> = {
  ADMIN_SCREENING: 'Editorial screening started',
  AWAITING_REVIEWER_ASSIGNMENT: 'Passed editorial screening',
  DESK_REJECTED: 'Not selected for peer review',
  UNDER_REVIEW: 'Peer review started',
  DECISION_PENDING: 'Peer review complete — awaiting editorial decision',
  REVISION_REQUIRED: 'Revision requested',
  REVISION_SUBMITTED: 'Revision submitted',
  ACCEPTED: 'Accepted for publication',
  REJECTED: 'Rejected',
  IN_PRODUCTION: 'Moved to production',
  PUBLISHED: 'Published',
  WITHDRAWAL_REQUESTED: 'Withdrawal requested',
  WITHDRAWN: 'Withdrawn',
};

export class AuthorFeedbackService {
  private static async ownedPaper(paperId: string, userId: string) {
    const paper = await prisma.paper.findUnique({
      where: { id: paperId },
      select: { id: true, status: true, submittingUserId: true, screeningNotes: true },
    });
    if (!paper)
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    if (paper.submittingUserId !== userId) {
      throw new AppError(
        'Access denied: You do not own this manuscript.',
        HttpStatus.FORBIDDEN,
        ErrorCode.PAPER_ACCESS_DENIED,
      );
    }
    return paper;
  }

  /**
   * Reviewer feedback visible to the submitting author — ONLY for rounds that already carry an editorial
   * decision (Rules 8–10). Evaluators are anonymised by slot ("Reviewer 1/2"); the evaluator's
   * recommendation and confidential comments are never included.
   */
  public static async getFeedback(paperId: string, userId: string): Promise<AuthorFeedbackDTO> {
    const paper = await this.ownedPaper(paperId, userId);

    const rounds = await prisma.reviewRound.findMany({
      where: { paperId, decisions: { some: { isCurrent: true } } },
      orderBy: { roundNumber: 'asc' },
      include: {
        paperVersion: { select: { versionNumber: true } },
        decisions: { where: { isCurrent: true } },
        assignments: {
          where: { review: { isNot: null } },
          orderBy: { slotNumber: 'asc' },
          select: {
            slotNumber: true,
            review: {
              select: {
                commentsForAuthor: true,
                submittedAt: true,
                scores: { select: { criterion: true, score: true, remarks: true } },
              },
            },
          },
        },
      },
    });

    const feedback: AuthorFeedbackRoundDTO[] = rounds.map((round) => {
      const decision = round.decisions[0];
      return {
        roundNumber: round.roundNumber,
        versionNumber: round.paperVersion.versionNumber,
        decision: decision
          ? {
              decisionType: decision.decisionType,
              decisionLetter: decision.decisionLetter,
              revisionDeadline: decision.revisionDeadline?.toISOString() ?? null,
              isOverride: decision.isOverride,
              renderedAt: decision.renderedAt.toISOString(),
            }
          : null,
        reviews: round.assignments.map((a) => ({
          label: `Reviewer ${a.slotNumber}`,
          scores: a.review!.scores.map((s) => ({
            criterion: s.criterion,
            score: s.score,
            remarks: s.remarks,
          })),
          commentsForAuthor: a.review!.commentsForAuthor,
          submittedAt: a.review!.submittedAt.toISOString(),
        })),
      };
    });

    return { paperStatus: paper.status, screeningNotes: paper.screeningNotes, rounds: feedback };
  }

  public static async getTimeline(
    paperId: string,
    userId: string,
  ): Promise<PaperTimelineEventDTO[]> {
    await this.ownedPaper(paperId, userId);
    const entries = await prisma.auditLog.findMany({
      where: {
        entityType: 'Paper',
        entityId: paperId,
        action: { in: ['PAPER_SUBMITTED', 'PAPER_STATUS_CHANGED'] },
      },
      orderBy: { createdAt: 'asc' },
    });

    const events: PaperTimelineEventDTO[] = [];
    for (const entry of entries) {
      if (entry.action === 'PAPER_SUBMITTED') {
        events.push({
          id: entry.id,
          label: 'Manuscript submitted',
          occurredAt: entry.createdAt.toISOString(),
        });
        continue;
      }
      const details = entry.details as { to?: string; override?: boolean; directPublish?: boolean };
      const label =
        details.directPublish && details.to === 'ACCEPTED'
          ? 'Accepted by editorial decision'
          : details.to
            ? STATUS_EVENT_LABELS[details.to]
            : undefined;
      if (!label) continue;
      events.push({
        id: entry.id,
        label: details.override ? 'Editorial decision revised' : label,
        occurredAt: entry.createdAt.toISOString(),
      });
    }
    return events;
  }
}

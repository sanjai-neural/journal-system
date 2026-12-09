import { prisma } from '../../db/client.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthorFeedbackService } from './author-feedback.service.js';
import { renderDecisionLetter } from './decision-letter.pdf.js';
import { resolvePaperBrandName } from './paper-brand-name.js';

const DECISION_LABEL: Record<string, string> = {
  ACCEPT: 'Accept',
  MINOR_REVISION: 'Minor revision',
  MAJOR_REVISION: 'Major revision',
  REJECT: 'Reject',
};

/**
 * PDF of an editorial decision for the owning author. It is built from AuthorFeedbackService, the same projection the
 * author already sees on screen, so it can contain no more than that: the letter and the anonymised comments.
 */
export class DecisionLetterService {
  public static async build(
    paperId: string,
    userId: string,
    round: number | undefined,
    meta: RequestMeta,
  ): Promise<{ fileName: string; buffer: Buffer }> {
    // ownership is enforced inside getFeedback (404 / 403 exactly as for GET /papers/:id/feedback)
    const feedback = await AuthorFeedbackService.getFeedback(paperId, userId);
    const decided = feedback.rounds.filter((r) => r.decision);
    const chosen = round
      ? decided.find((r) => r.roundNumber === round)
      : decided[decided.length - 1];
    if (!chosen || !chosen.decision) {
      throw new AppError(
        round
          ? `There is no decision letter for review round ${round}.`
          : 'No decision has been issued for this manuscript yet.',
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
      );
    }

    const paper = await prisma.paper.findUniqueOrThrow({
      where: { id: paperId },
      select: {
        paperCode: true,
        title: true,
        submissionTarget: true,
        journalId: true,
        conferenceId: true,
      },
    });
    const decision = chosen.decision;
    const buffer = await renderDecisionLetter({
      journalName: await resolvePaperBrandName(paper),
      paperCode: paper.paperCode,
      title: paper.title,
      roundNumber: chosen.roundNumber,
      versionNumber: chosen.versionNumber,
      decisionLabel: DECISION_LABEL[decision.decisionType] ?? decision.decisionType,
      decidedAt: new Date(decision.renderedAt),
      revisionDeadline: decision.revisionDeadline ? new Date(decision.revisionDeadline) : null,
      isRevisedDecision: decision.isOverride,
      letter: decision.decisionLetter,
      reviews: chosen.reviews.map((r) => ({ label: r.label, comments: r.commentsForAuthor })),
    });

    await AuditService.record(prisma, {
      userId,
      userRole: 'AUTHOR',
      action: 'DECISION_LETTER_DOWNLOADED',
      entityType: 'Paper',
      entityId: paperId,
      details: { paperCode: paper.paperCode, roundNumber: chosen.roundNumber },
      ...meta,
    });
    return {
      fileName: `decision-letter-${paper.paperCode}-round-${chosen.roundNumber}.pdf`,
      buffer,
    };
  }

  /**
   * For each given paper: the decided round numbers strictly earlier than this evaluator's own latest
   * round there, for which `buildForEvaluator` will actually succeed — the exact same rule, kept in sync
   * by construction (one DB round trip for the whole page instead of one request per row). Empty for a
   * paper this evaluator is no longer an active panel member of (docs/EVALUATOR_CONTINUITY_DESIGN.md §6.2).
   */
  public static async earlierRoundsForEvaluator(
    evaluatorId: string,
    paperIds: string[],
  ): Promise<Map<string, number[]>> {
    const result = new Map<string, number[]>();
    if (paperIds.length === 0) return result;

    const activePanelPaperIds = new Set(
      (
        await prisma.reviewPanelMember.findMany({
          where: { evaluatorId, replacedAt: null, paperId: { in: paperIds } },
          select: { paperId: true },
        })
      ).map((m) => m.paperId),
    );
    if (activePanelPaperIds.size === 0) return result;

    const [latestRounds, decidedRounds] = await Promise.all([
      prisma.reviewAssignment.findMany({
        where: { evaluatorId, reviewRound: { paperId: { in: [...activePanelPaperIds] } } },
        select: { reviewRound: { select: { paperId: true, roundNumber: true } } },
      }),
      prisma.editorialDecision.findMany({
        where: { isCurrent: true, reviewRound: { paperId: { in: [...activePanelPaperIds] } } },
        select: { reviewRound: { select: { paperId: true, roundNumber: true } } },
      }),
    ]);

    const latestOwnRound = new Map<string, number>();
    for (const row of latestRounds) {
      const paperId = row.reviewRound.paperId;
      latestOwnRound.set(
        paperId,
        Math.max(latestOwnRound.get(paperId) ?? 0, row.reviewRound.roundNumber),
      );
    }
    const decidedByPaper = new Map<string, number[]>();
    for (const d of decidedRounds) {
      if (!d.reviewRound) continue;
      const paperId = d.reviewRound.paperId;
      decidedByPaper.set(paperId, [
        ...(decidedByPaper.get(paperId) ?? []),
        d.reviewRound.roundNumber,
      ]);
    }

    for (const paperId of activePanelPaperIds) {
      const latest = latestOwnRound.get(paperId) ?? 0;
      const rounds = (decidedByPaper.get(paperId) ?? [])
        .filter((r) => r < latest)
        .sort((a, b) => a - b);
      result.set(paperId, rounds);
    }
    return result;
  }

  /**
   * Evaluator-facing decision letter (docs/EVALUATOR_CONTINUITY_DESIGN.md §6.2, chunk 2). Deliberately NOT
   * built from AuthorFeedbackService — that projection carries every reviewer's comments, which would leak
   * a peer's commentsForAuthor to a continuing or replacement evaluator. This is its own query, scoped to
   * exactly one evaluator's own ReviewAssignment, never the peer's.
   */
  public static async buildForEvaluator(
    assignmentId: string,
    evaluatorId: string,
    round: number,
    meta: RequestMeta,
  ): Promise<{ fileName: string; buffer: Buffer }> {
    const assignment = await prisma.reviewAssignment.findUnique({
      where: { id: assignmentId },
      select: { evaluatorId: true, reviewRound: { select: { paperId: true } } },
    });
    if (!assignment) {
      throw new AppError(
        'Assignment not found',
        HttpStatus.NOT_FOUND,
        ErrorCode.ASSIGNMENT_NOT_FOUND,
      );
    }
    if (assignment.evaluatorId !== evaluatorId) {
      throw new AppError(
        'This assignment does not belong to you.',
        HttpStatus.FORBIDDEN,
        ErrorCode.ASSIGNMENT_ACCESS_DENIED,
      );
    }
    const paperId = assignment.reviewRound.paperId;

    const activePanelMember = await prisma.reviewPanelMember.findFirst({
      where: { paperId, evaluatorId, replacedAt: null },
      select: { id: true },
    });
    if (!activePanelMember) {
      throw new AppError(
        'Access denied: you are not an active reviewer for this manuscript.',
        HttpStatus.FORBIDDEN,
        ErrorCode.ASSIGNMENT_ACCESS_DENIED,
      );
    }

    const currentAssignment = await prisma.reviewAssignment.findFirst({
      where: { evaluatorId, reviewRound: { paperId } },
      orderBy: { reviewRound: { roundNumber: 'desc' } },
      select: { reviewRound: { select: { roundNumber: true } } },
    });
    if (!currentAssignment || round >= currentAssignment.reviewRound.roundNumber) {
      throw new AppError(
        'There is no decision letter available for that round yet.',
        HttpStatus.FORBIDDEN,
        ErrorCode.ASSIGNMENT_ACCESS_DENIED,
      );
    }

    const targetRound = await prisma.reviewRound.findFirst({
      where: { paperId, roundNumber: round },
      include: {
        paperVersion: { select: { versionNumber: true } },
        decisions: { where: { isCurrent: true } },
        assignments: {
          where: { evaluatorId, review: { isNot: null } },
          select: { review: { select: { commentsForAuthor: true } } },
        },
      },
    });
    const decision = targetRound?.decisions[0];
    if (!targetRound || !decision) {
      throw new AppError(
        `There is no decision letter for review round ${round}.`,
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
      );
    }

    const paper = await prisma.paper.findUniqueOrThrow({
      where: { id: paperId },
      select: {
        paperCode: true,
        title: true,
        submissionTarget: true,
        journalId: true,
        conferenceId: true,
      },
    });
    const ownReview = targetRound.assignments[0]?.review;
    const buffer = await renderDecisionLetter({
      journalName: await resolvePaperBrandName(paper),
      paperCode: paper.paperCode,
      title: paper.title,
      roundNumber: targetRound.roundNumber,
      versionNumber: targetRound.paperVersion.versionNumber,
      decisionLabel: DECISION_LABEL[decision.decisionType] ?? decision.decisionType,
      decidedAt: new Date(decision.renderedAt),
      revisionDeadline: decision.revisionDeadline ? new Date(decision.revisionDeadline) : null,
      isRevisedDecision: decision.isOverride,
      letter: decision.decisionLetter,
      reviews: ownReview ? [{ label: 'Your comments', comments: ownReview.commentsForAuthor }] : [],
      perspective: 'EVALUATOR',
    });

    await AuditService.record(prisma, {
      userId: evaluatorId,
      userRole: 'EVALUATOR',
      action: 'DECISION_LETTER_DOWNLOADED',
      entityType: 'Paper',
      entityId: paperId,
      details: { paperCode: paper.paperCode, roundNumber: round },
      ...meta,
    });

    return { fileName: `decision-letter-${paper.paperCode}-round-${round}.pdf`, buffer };
  }
}

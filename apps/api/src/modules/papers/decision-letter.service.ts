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
}

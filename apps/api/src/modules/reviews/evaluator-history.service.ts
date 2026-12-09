import { AssignmentStatus } from '@prisma/client';
import type {
  EvaluatorReviewHistoryDTO,
  EvaluatorReviewHistoryItemDTO,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { personName } from '../assignments/review-round.service.js';
import { resolvePaperBrandName } from '../papers/paper-brand-name.js';
import { DecisionLetterService } from '../papers/decision-letter.service.js';
import { renderReviewCertificate } from './review-certificate.pdf.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Everything selected here is already visible to the evaluator in their own queue. No authors, no other evaluator. */
const historyInclude = {
  review: { select: { id: true, recommendation: true, submittedAt: true } },
  reviewRound: {
    select: {
      roundNumber: true,
      paperVersion: { select: { versionNumber: true } },
      paper: {
        select: {
          id: true,
          paperCode: true,
          title: true,
          submissionTarget: true,
          journalId: true,
          conferenceId: true,
        },
      },
    },
  },
} as const;

export class EvaluatorHistoryService {
  public static async getHistory(evaluatorId: string): Promise<EvaluatorReviewHistoryDTO> {
    const rows = await prisma.reviewAssignment.findMany({
      where: { evaluatorId, status: AssignmentStatus.SUBMITTED, review: { isNot: null } },
      include: historyInclude,
      orderBy: { review: { submittedAt: 'desc' } },
    });

    const letterRoundsByPaper = await DecisionLetterService.earlierRoundsForEvaluator(evaluatorId, [
      ...new Set(rows.map((a) => a.reviewRound.paper.id)),
    ]);

    const items: EvaluatorReviewHistoryItemDTO[] = rows.flatMap((a) => {
      if (!a.review) return [];
      return [
        {
          assignmentId: a.id,
          paperCode: a.reviewRound.paper.paperCode,
          paperTitle: a.reviewRound.paper.title,
          roundNumber: a.reviewRound.roundNumber,
          versionNumber: a.reviewRound.paperVersion.versionNumber,
          recommendation: a.review.recommendation,
          invitedAt: a.invitedAt.toISOString(),
          submittedAt: a.review.submittedAt.toISOString(),
          turnaroundDays: Math.max(
            0,
            Math.round((a.review.submittedAt.getTime() - a.invitedAt.getTime()) / DAY_MS),
          ),
          submittedOnTime: a.review.submittedAt <= a.deadlineAt,
          certificateAvailable: true as const,
          earlierDecisionLetterRounds: letterRoundsByPaper.get(a.reviewRound.paper.id) ?? [],
        },
      ];
    });

    const total = items.length;
    return {
      totalSubmitted: total,
      onTimeCount: items.filter((i) => i.submittedOnTime).length,
      averageTurnaroundDays:
        total === 0
          ? null
          : Math.round((items.reduce((s, i) => s + i.turnaroundDays, 0) / total) * 10) / 10,
      items,
    };
  }

  /** PDF certificate for one SUBMITTED review of the signed-in evaluator. Audited. */
  public static async buildCertificate(
    assignmentId: string,
    evaluatorId: string,
    meta: RequestMeta,
  ): Promise<{ fileName: string; buffer: Buffer }> {
    const assignment = await prisma.reviewAssignment.findUnique({
      where: { id: assignmentId },
      include: {
        ...historyInclude,
        evaluator: {
          select: { email: true, authorProfile: { select: { firstName: true, lastName: true } } },
        },
      },
    });
    // Someone else's assignment is indistinguishable from a missing one.
    if (!assignment || assignment.evaluatorId !== evaluatorId) {
      throw new AppError(
        'Assignment not found',
        HttpStatus.NOT_FOUND,
        ErrorCode.ASSIGNMENT_NOT_FOUND,
      );
    }
    if (assignment.status !== AssignmentStatus.SUBMITTED || !assignment.review) {
      throw new AppError(
        'A certificate is available once you have submitted your review.',
        HttpStatus.CONFLICT,
        ErrorCode.ASSIGNMENT_STATUS_CONFLICT,
      );
    }

    const paperCode = assignment.reviewRound.paper.paperCode;
    const buffer = await renderReviewCertificate({
      journalName: await resolvePaperBrandName(assignment.reviewRound.paper),
      evaluatorName: personName(assignment.evaluator.authorProfile, assignment.evaluator.email),
      paperCode,
      roundNumber: assignment.reviewRound.roundNumber,
      submittedAt: assignment.review.submittedAt,
      issuedAt: new Date(),
      reference: `CERT-${assignment.review.id.slice(0, 8).toUpperCase()}`,
    });

    await AuditService.record(prisma, {
      userId: evaluatorId,
      userRole: 'EVALUATOR',
      action: 'REVIEW_CERTIFICATE_DOWNLOADED',
      entityType: 'ReviewAssignment',
      entityId: assignmentId,
      details: { paperCode },
      ...meta,
    });
    return { fileName: `review-certificate-${paperCode}.pdf`, buffer };
  }
}

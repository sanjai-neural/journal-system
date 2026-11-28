import {
  DecisionBasis,
  EditorialDecisionType,
  NotificationType,
  PaperStatus,
  ReviewPath,
  RoundStatus,
  UserRole,
  type ArticleType,
  type Prisma,
} from '@prisma/client';
import type { DirectPublishResultDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { notificationEmails } from '../../services/email/notification-emails.js';
import { AssignmentsService } from '../assignments/assignments.service.js';
import { ConflictService } from '../assignments/conflict.service.js';
import {
  OPEN_ROUND_STATUSES,
  WORKLOAD_ASSIGNMENT_STATUSES,
  personName,
} from '../assignments/review-round.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import { PaperStatusService } from '../papers/paper-status.service.js';
import { assertJournalWorkflow } from '../papers/conference-guard.js';
import { createPublicationRecord } from '../publications/publication-records.js';
import { directPublishState } from './direct-publish.rules.js';

/** The author-visible text of an editorial-direct decision. The editor's reason is stored apart, for editors only. */
export const DIRECT_DECISION_LETTER = 'Accepted by editorial decision.';

export interface DirectPublishInput {
  reason: string;
  expectedUpdatedAt: string;
  confirmCancelOpenReviews?: boolean;
  articleType?: ArticleType;
}

const conflict = (message: string, code: string) =>
  new AppError(message, HttpStatus.CONFLICT, code);
const normalize = (email: string) => email.trim().toLowerCase();

/**
 * Editorial direct publication (AGENTS.md Rule 14 (b)): an administrator accepts a paper without peer review and moves
 * it into production. Everything happens in one transaction under the paper lock; publishing itself stays the ordinary
 * production step.
 */
export class DirectPublishService {
  /** An editor never decides on their own work: not as submitter, not as any author, nor with a declared conflict. */
  private static async assertNoConflict(
    tx: Prisma.TransactionClient,
    paperId: string,
    adminId: string,
  ): Promise<void> {
    const admin = await tx.user.findUniqueOrThrow({
      where: { id: adminId },
      select: { id: true, email: true },
    });
    const context = await ConflictService.buildContext(tx, paperId);
    const found = ConflictService.evaluate(context, { ...admin, affiliation: null }).conflicts;
    const submitterByEmail =
      context.submitterEmail !== null &&
      normalize(context.submitterEmail) === normalize(admin.email);
    const reason =
      found.includes('IS_AUTHOR') || submitterByEmail
        ? 'you are the submitter or an author of this manuscript'
        : found.includes('DECLARED_CONFLICT')
          ? 'a conflict of interest between you and this manuscript or its authors is on record'
          : null;
    if (reason) {
      throw new AppError(
        `You cannot publish this paper directly: ${reason}. Another administrator has to handle it.`,
        HttpStatus.FORBIDDEN,
        ErrorCode.EDITOR_CONFLICT_OF_INTEREST,
      );
    }
  }

  public static async publishDirectly(
    paperId: string,
    admin: { id: string },
    input: DirectPublishInput,
    meta: RequestMeta = {},
  ): Promise<DirectPublishResultDTO> {
    const outcome = await prisma.$transaction(
      async (tx) => {
        const paper = await PaperStatusService.lock(tx, paperId);
        if (paper.status === PaperStatus.DRAFT) {
          // drafts are invisible to editors everywhere
          throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
        }
        assertJournalWorkflow(paper);
        await this.assertNoConflict(tx, paperId, admin.id);

        const open = await tx.reviewAssignment.findMany({
          where: { reviewRound: { paperId }, status: { in: WORKLOAD_ASSIGNMENT_STATUSES } },
          orderBy: { id: 'asc' },
          select: { id: true },
        });
        const state = directPublishState(paper.status, open.length);
        if (!state.available) {
          throw conflict(
            `A paper in status ${paper.status} cannot be published directly.`,
            ErrorCode.DIRECT_PUBLISH_NOT_ALLOWED,
          );
        }
        if (paper.updatedAt.toISOString() !== input.expectedUpdatedAt) {
          throw conflict(
            'This paper changed since you opened it. Reload and try again.',
            ErrorCode.STALE_VERSION,
          );
        }
        if (state.needsCancelConfirmation && input.confirmCancelOpenReviews !== true) {
          throw conflict(
            `Peer review of this paper is under way or finished (${open.length} open assignment(s)). Confirm that open assignments are cancelled and the reviews are set aside.`,
            ErrorCode.OPEN_REVIEWS_NOT_CONFIRMED,
          );
        }

        // 1. End the review: cancel what is open (submitted reviews stay untouched), then close open rounds
        const cancellations = [];
        for (const assignment of open) {
          cancellations.push(
            await AssignmentsService.cancelInTransaction(
              tx,
              assignment.id,
              admin,
              'Closed by the editorial office',
              meta,
            ),
          );
        }
        const rounds = await tx.reviewRound.findMany({
          where: { paperId, status: { in: OPEN_ROUND_STATUSES } },
          select: { id: true, roundNumber: true },
        });
        for (const round of rounds) {
          await tx.reviewRound.update({
            where: { id: round.id },
            data: { status: RoundStatus.CANCELLED },
          });
          await AuditService.record(tx, {
            userId: admin.id,
            userRole: UserRole.ADMIN,
            action: 'REVIEW_ROUND_CANCELLED',
            entityType: 'ReviewRound',
            entityId: round.id,
            details: { paperId, paperCode: paper.paperCode, roundNumber: round.roundNumber },
            ...meta,
          });
        }

        // 2. The decision, the permanent review path, then the two lifecycle moves
        const decision = await tx.editorialDecision.create({
          data: {
            paperId,
            reviewRoundId: null,
            editorId: admin.id,
            decisionType: EditorialDecisionType.ACCEPT,
            basis: DecisionBasis.EDITORIAL_DIRECT,
            directReason: input.reason,
            decisionLetter: DIRECT_DECISION_LETTER,
          },
        });
        await tx.paper.update({
          where: { id: paperId },
          data: {
            reviewPath: ReviewPath.EDITORIAL_DIRECT,
            ...(input.articleType ? { articleType: input.articleType } : {}),
          },
        });
        const accepted = await PaperStatusService.transition(tx, paperId, PaperStatus.ACCEPTED, {
          userId: admin.id,
          role: UserRole.ADMIN,
          reason: DIRECT_DECISION_LETTER,
          directPublish: true,
          data: { revisionDeadline: null },
          details: { decisionId: decision.id, directPublish: true },
          meta,
        });
        const publication = await createPublicationRecord(tx, accepted, {}, admin, meta);

        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'PAPER_DIRECT_PUBLISH',
          entityType: 'Paper',
          entityId: paperId,
          details: {
            paperCode: paper.paperCode,
            previousStatus: paper.status,
            reason: input.reason,
            cancelledAssignments: cancellations.length,
            closedRounds: rounds.length,
            decisionId: decision.id,
            publicationId: publication.id,
            articleType: input.articleType ?? paper.articleType,
          },
          ...meta,
        });
        await NotificationService.notify(tx, paper.submittingUserId, {
          type: NotificationType.EDITORIAL_DECISION,
          title: 'Editorial decision received',
          message: `${paper.paperCode}: ${DIRECT_DECISION_LETTER}`,
          actionUrl: `/author/papers/${paperId}`,
        });
        const author = await tx.user.findUniqueOrThrow({
          where: { id: paper.submittingUserId },
          select: { email: true, authorProfile: { select: { firstName: true, lastName: true } } },
        });

        return {
          paper,
          author: { to: author.email, name: personName(author.authorProfile, author.email) },
          cancellations,
          result: {
            paperId,
            paperStatus: PaperStatus.IN_PRODUCTION,
            reviewPath: ReviewPath.EDITORIAL_DIRECT,
            publicationId: publication.id,
            decisionId: decision.id,
            cancelledAssignments: cancellations.length,
          },
        };
      },
      { timeout: 30_000 },
    );

    // e-mails only after the commit; a failed e-mail never undoes the decision
    for (const cancellation of outcome.cancellations) {
      await AssignmentsService.sendCancellationEmail(cancellation);
    }
    try {
      await notificationEmails.editorialDecision(outcome.author.to, outcome.author.name, {
        paperCode: outcome.paper.paperCode,
        title: outcome.paper.title,
        decisionLabel: 'Accepted',
        letter: DIRECT_DECISION_LETTER,
        paperId: outcome.paper.id,
        withoutReview: true,
      });
    } catch (error) {
      console.error('Direct publication email failed:', error);
    }
    return outcome.result;
  }
}

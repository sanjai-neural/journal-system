import { AssignmentStatus } from '@prisma/client';
import type { ReviewQualityRatingDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';

export interface QualitySummary {
  average: number | null;
  count: number;
}

/**
 * Editors' private quality rating of a submitted review.
 *
 * ADMIN-ONLY BY CONSTRUCTION: the data lives in its own table (ReviewQualityRating) that no author-, evaluator-,
 * public- or notification-facing query selects, and the only readers are the admin services that call this class.
 * Nothing here is ever e-mailed or turned into a notification.
 */
export class ReviewQualityService {
  public static toDTO(row: {
    rating: number;
    note: string | null;
    updatedAt: Date;
  }): ReviewQualityRatingDTO {
    return { rating: row.rating, note: row.note, ratedAt: row.updatedAt.toISOString() };
  }

  /** Creates or replaces the editors' rating of one SUBMITTED review. The previous value is kept in the audit trail. */
  public static async rate(
    assignmentId: string,
    admin: { id: string },
    input: { rating: number; note?: string | null },
    meta: RequestMeta,
  ): Promise<ReviewQualityRatingDTO> {
    return prisma.$transaction(async (tx) => {
      const assignment = await tx.reviewAssignment.findUnique({
        where: { id: assignmentId },
        select: {
          status: true,
          reviewRound: { select: { paper: { select: { paperCode: true } } } },
          qualityRating: { select: { rating: true } },
        },
      });
      if (!assignment) {
        throw new AppError(
          'Assignment not found',
          HttpStatus.NOT_FOUND,
          ErrorCode.ASSIGNMENT_NOT_FOUND,
        );
      }
      if (assignment.status !== AssignmentStatus.SUBMITTED) {
        throw new AppError(
          'Only a submitted review can be rated.',
          HttpStatus.CONFLICT,
          ErrorCode.ASSIGNMENT_STATUS_CONFLICT,
        );
      }

      const note = input.note && input.note.length > 0 ? input.note : null;
      const saved = await tx.reviewQualityRating.upsert({
        where: { assignmentId },
        create: { assignmentId, ratedById: admin.id, rating: input.rating, note },
        update: { ratedById: admin.id, rating: input.rating, note },
      });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: 'ADMIN',
        action: 'REVIEW_QUALITY_RATED',
        entityType: 'ReviewAssignment',
        entityId: assignmentId,
        // The note stays in the rating table; the audit trail records only that one was given.
        details: {
          paperCode: assignment.reviewRound.paper.paperCode,
          rating: input.rating,
          previousRating: assignment.qualityRating?.rating ?? null,
          hasNote: note !== null,
        },
        ...meta,
      });
      return this.toDTO(saved);
    });
  }

  /** Average rating and count per evaluator, for the admin directory and candidate lists. */
  public static async summaries(evaluatorIds: string[]): Promise<Map<string, QualitySummary>> {
    const result = new Map<string, QualitySummary>();
    if (evaluatorIds.length === 0) return result;
    const rows = await prisma.reviewQualityRating.findMany({
      where: { assignment: { evaluatorId: { in: evaluatorIds } } },
      select: { rating: true, assignment: { select: { evaluatorId: true } } },
    });
    const sums = new Map<string, { total: number; count: number }>();
    for (const row of rows) {
      const entry = sums.get(row.assignment.evaluatorId) ?? { total: 0, count: 0 };
      entry.total += row.rating;
      entry.count += 1;
      sums.set(row.assignment.evaluatorId, entry);
    }
    for (const [id, { total, count }] of sums) {
      result.set(id, { average: Math.round((total / count) * 100) / 100, count });
    }
    return result;
  }
}

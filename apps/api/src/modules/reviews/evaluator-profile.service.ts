import { AssignmentStatus } from '@prisma/client';
import type {
  EvaluatorProfileDTO,
  EvaluatorWorkloadDTO,
  UpdateEvaluatorProfilePayload,
} from '@journal/shared-types';
import { env } from '../../config/env.js';
import { prisma } from '../../db/client.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { FileStorageService } from '../papers/file-storage.service.js';
import { WORKLOAD_ASSIGNMENT_STATUSES } from '../assignments/review-round.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Evaluator self-service. Nothing here touches or returns anything about the authors of a manuscript: the workload
 * view exposes only what the evaluator already sees in their queue (code, title, round, deadline).
 */
export class EvaluatorProfileService {
  private static async loadOwn(evaluatorId: string) {
    const user = await prisma.user.findUnique({
      where: { id: evaluatorId },
      include: { authorProfile: true, evaluatorExpertise: true },
    });
    if (!user || !user.authorProfile || !user.evaluatorExpertise) {
      throw new AppError(
        'Reviewer profile not found',
        HttpStatus.NOT_FOUND,
        ErrorCode.EVALUATOR_NOT_FOUND,
      );
    }
    return { user, profile: user.authorProfile, expertise: user.evaluatorExpertise };
  }

  private static toDTO(
    loaded: Awaited<ReturnType<typeof EvaluatorProfileService.loadOwn>>,
  ): EvaluatorProfileDTO {
    const { user, profile, expertise } = loaded;
    return {
      email: user.email,
      salutation: profile.salutation,
      firstName: profile.firstName,
      lastName: profile.lastName,
      affiliation: profile.affiliation,
      department: profile.department,
      country: profile.country,
      orcid: profile.orcid,
      discipline: expertise.discipline,
      specializations: expertise.specializations,
      isAvailable: expertise.isAvailable,
      maxActiveReviews: expertise.maxActiveReviews,
      reminderLeadDays: expertise.reminderLeadDays,
      effectiveReminderLeadDays: expertise.reminderLeadDays ?? env.REMINDER_LEAD_DAYS,
      hasPhoto: expertise.photoFileKey !== null,
    };
  }

  public static async getProfile(evaluatorId: string): Promise<EvaluatorProfileDTO> {
    return this.toDTO(await this.loadOwn(evaluatorId));
  }

  public static async updateProfile(
    evaluatorId: string,
    patch: UpdateEvaluatorProfilePayload,
    meta: RequestMeta,
  ): Promise<EvaluatorProfileDTO> {
    await this.loadOwn(evaluatorId);

    // case-insensitive de-duplication that keeps the first spelling the evaluator typed
    const specializations = patch.specializations
      ? patch.specializations.filter(
          (s, index, all) => all.findIndex((o) => o.toLowerCase() === s.toLowerCase()) === index,
        )
      : undefined;

    await prisma.$transaction(async (tx) => {
      const profileData = {
        ...(patch.affiliation !== undefined ? { affiliation: patch.affiliation } : {}),
        ...(patch.department !== undefined ? { department: patch.department } : {}),
        ...(patch.country !== undefined ? { country: patch.country } : {}),
        ...(patch.orcid !== undefined ? { orcid: patch.orcid } : {}),
      };
      if (Object.keys(profileData).length > 0) {
        await tx.authorProfile.update({ where: { userId: evaluatorId }, data: profileData });
      }
      const expertiseData = {
        ...(patch.discipline !== undefined ? { discipline: patch.discipline } : {}),
        ...(specializations !== undefined ? { specializations } : {}),
        ...(patch.isAvailable !== undefined ? { isAvailable: patch.isAvailable } : {}),
        ...(patch.reminderLeadDays !== undefined
          ? { reminderLeadDays: patch.reminderLeadDays }
          : {}),
      };
      if (Object.keys(expertiseData).length > 0) {
        await tx.evaluatorExpertise.update({ where: { userId: evaluatorId }, data: expertiseData });
      }
      await AuditService.record(tx, {
        userId: evaluatorId,
        userRole: 'EVALUATOR',
        action: 'EVALUATOR_PROFILE_UPDATED',
        entityType: 'User',
        entityId: evaluatorId,
        details: {
          fields: Object.keys(patch),
          ...(patch.isAvailable !== undefined ? { isAvailable: patch.isAvailable } : {}),
        },
        ...meta,
      });
    });

    return this.getProfile(evaluatorId);
  }

  public static async replacePhoto(
    evaluatorId: string,
    photo: Buffer,
    meta: RequestMeta,
  ): Promise<EvaluatorProfileDTO> {
    const { expertise } = await this.loadOwn(evaluatorId);
    const photoFileKey = await FileStorageService.saveReviewerPhoto(photo);
    try {
      await prisma.$transaction(async (tx) => {
        await tx.evaluatorExpertise.update({
          where: { userId: evaluatorId },
          data: { photoFileKey },
        });
        await AuditService.record(tx, {
          userId: evaluatorId,
          userRole: 'EVALUATOR',
          action: 'EVALUATOR_PHOTO_UPDATED',
          entityType: 'User',
          entityId: evaluatorId,
          details: { sizeBytes: photo.length },
          ...meta,
        });
      });
    } catch (err) {
      await FileStorageService.cleanupFiles(photoFileKey);
      throw err;
    }
    await FileStorageService.cleanupFiles(expertise.photoFileKey);
    return this.getProfile(evaluatorId);
  }

  public static async getWorkload(evaluatorId: string): Promise<EvaluatorWorkloadDTO> {
    const { expertise } = await this.loadOwn(evaluatorId);
    const now = Date.now();
    const rows = await prisma.reviewAssignment.findMany({
      where: { evaluatorId, status: { in: WORKLOAD_ASSIGNMENT_STATUSES } },
      select: {
        id: true,
        status: true,
        deadlineAt: true,
        reviewRound: {
          select: { roundNumber: true, paper: { select: { paperCode: true, title: true } } },
        },
      },
      orderBy: { deadlineAt: 'asc' },
    });

    const used = rows.length;
    return {
      isAvailable: expertise.isAvailable,
      capacity: {
        max: expertise.maxActiveReviews,
        used,
        remaining: Math.max(0, expertise.maxActiveReviews - used),
      },
      effectiveReminderLeadDays: expertise.reminderLeadDays ?? env.REMINDER_LEAD_DAYS,
      assignments: rows.map((a) => {
        const running =
          a.status === AssignmentStatus.ACCEPTED || a.status === AssignmentStatus.IN_PROGRESS;
        return {
          assignmentId: a.id,
          paperCode: a.reviewRound.paper.paperCode,
          paperTitle: a.reviewRound.paper.title,
          assignmentStatus: a.status,
          roundNumber: a.reviewRound.roundNumber,
          deadlineAt: a.deadlineAt.toISOString(),
          daysLeft: Math.ceil((a.deadlineAt.getTime() - now) / DAY_MS),
          isOverdue: running && a.deadlineAt.getTime() < now,
        };
      }),
    };
  }
}

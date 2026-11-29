import { UserRole } from '@prisma/client';
import type { ConferenceDeadlineExtensionDTO, CreateExtensionPayload } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { ErrorCode } from '../../constants/http.constants.js';
import { badRequest, conflict, lockConference, missing, type Actor } from './common.js';
import { personName } from '../assignments/review-round.service.js';

/**
 * A new deadline must be strictly later than the base deadline, and no later than the nearest later
 * configured deadline (reviewDeadline if set, else notificationDate if set) — docs/CONFERENCE_DESIGN.md §0.E.
 */
function assertExtensionBounds(
  conference: {
    submissionDeadline: Date;
    reviewDeadline: Date | null;
    notificationDate: Date | null;
  },
  newDeadline: Date,
): void {
  if (newDeadline <= conference.submissionDeadline) {
    throw badRequest(
      'The new deadline must be later than the conference submission deadline.',
      ErrorCode.EXTENSION_DEADLINE_INVALID,
    );
  }
  const upperBound = conference.reviewDeadline ?? conference.notificationDate ?? null;
  if (upperBound && newDeadline > upperBound) {
    throw badRequest(
      "The new deadline cannot be later than the conference's review deadline or notification date.",
      ErrorCode.EXTENSION_DEADLINE_INVALID,
    );
  }
}

const toDTO = (
  e: {
    id: string;
    authorUserId: string | null;
    newSubmissionDeadline: Date;
    reason: string;
    revokedAt: Date | null;
    createdAt: Date;
  },
  authorName: string | null,
): ConferenceDeadlineExtensionDTO => ({
  id: e.id,
  authorUserId: e.authorUserId,
  authorName,
  newSubmissionDeadline: e.newSubmissionDeadline.toISOString(),
  reason: e.reason,
  revokedAt: e.revokedAt?.toISOString() ?? null,
  createdAt: e.createdAt.toISOString(),
});

export class DeadlineExtensionsService {
  public static async list(conferenceId: string): Promise<ConferenceDeadlineExtensionDTO[]> {
    const rows = await prisma.conferenceDeadlineExtension.findMany({
      where: { conferenceId },
      orderBy: { createdAt: 'desc' },
      include: {
        authorUser: {
          select: { email: true, authorProfile: { select: { firstName: true, lastName: true } } },
        },
      },
    });
    return rows.map((r) =>
      toDTO(r, r.authorUser ? personName(r.authorUser.authorProfile, r.authorUser.email) : null),
    );
  }

  public static async create(
    conferenceId: string,
    payload: CreateExtensionPayload,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<ConferenceDeadlineExtensionDTO> {
    const row = await prisma.$transaction(async (tx) => {
      const conference = await lockConference(tx, conferenceId);
      const newDeadline = new Date(payload.newSubmissionDeadline);
      assertExtensionBounds(conference, newDeadline);
      const created = await tx.conferenceDeadlineExtension.create({
        data: {
          conferenceId,
          authorUserId: payload.authorUserId ?? null,
          newSubmissionDeadline: newDeadline,
          reason: payload.reason,
          createdById: admin.id,
        },
      });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'CONFERENCE_DEADLINE_EXTENSION_CREATED',
        entityType: 'ConferenceDeadlineExtension',
        entityId: created.id,
        details: {
          conferenceId,
          authorUserId: payload.authorUserId ?? null,
          newSubmissionDeadline: created.newSubmissionDeadline,
        },
        ...meta,
      });
      return created;
    });
    return toDTO(row, null);
  }

  public static async revoke(
    conferenceId: string,
    extensionId: string,
    reason: string | undefined,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await lockConference(tx, conferenceId);
      const extension = await tx.conferenceDeadlineExtension.findUnique({
        where: { id: extensionId },
      });
      if (!extension || extension.conferenceId !== conferenceId) {
        throw missing('Extension not found', ErrorCode.EXTENSION_NOT_FOUND);
      }
      if (extension.revokedAt) {
        throw conflict('This extension was already revoked.', ErrorCode.EXTENSION_ALREADY_REVOKED);
      }
      await tx.conferenceDeadlineExtension.update({
        where: { id: extensionId },
        data: { revokedAt: new Date(), revokedById: admin.id, revokedReason: reason ?? null },
      });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'CONFERENCE_DEADLINE_EXTENSION_REVOKED',
        entityType: 'ConferenceDeadlineExtension',
        entityId: extensionId,
        details: { conferenceId, reason: reason ?? null },
        ...meta,
      });
    });
  }
}

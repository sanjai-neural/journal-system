import { NotificationType, UserRole, type Prisma } from '@prisma/client';
import type {
  CommitteeInvitationDetailsDTO,
  ConferenceCommitteeMemberDTO,
  InviteCommitteeMemberPayload,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { env } from '../../config/env.js';
import { addDays } from '../../utils/dates.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import { TokenRepository } from '../auth/token.repository.js';
import { notificationEmails } from '../../services/email/notification-emails.js';
import { personName } from '../assignments/review-round.service.js';
import { conferenceNotFound, missing, type Actor } from './common.js';

interface ResponseInput {
  action: 'ACCEPT' | 'DECLINE';
  declineReason?: string;
}

const INVALID_INVITATION = () =>
  new AppError(
    'This invitation link is invalid, has expired, or has been withdrawn.',
    HttpStatus.NOT_FOUND,
    ErrorCode.INVITATION_INVALID,
  );
const memberNotFound = () =>
  missing('Committee member not found', ErrorCode.COMMITTEE_MEMBER_NOT_FOUND);

const memberInclude = {
  evaluator: {
    select: {
      email: true,
      authorProfile: { select: { firstName: true, lastName: true } },
    },
  },
} satisfies Prisma.ConferenceCommitteeMemberInclude;

type MemberRow = Prisma.ConferenceCommitteeMemberGetPayload<{ include: typeof memberInclude }>;

function toDTO(m: MemberRow): ConferenceCommitteeMemberDTO {
  return {
    id: m.id,
    evaluatorId: m.evaluatorId,
    name: personName(m.evaluator.authorProfile, m.evaluator.email),
    email: m.evaluator.email,
    status: m.status,
    trackInterests: m.trackInterests,
    invitedAt: m.invitedAt.toISOString(),
    respondedAt: m.respondedAt?.toISOString() ?? null,
    declineReason: m.declineReason,
    cancelledAt: m.cancelledAt?.toISOString() ?? null,
  };
}

const invitationUrl = (rawToken: string): string =>
  `${env.FRONTEND_URL}/evaluator/pc-invitations/${rawToken}`;

/**
 * A conference's Program Committee (C3, AGENTS.md §3.5): per-conference reviewer roster, invited and
 * accepted/declined through the same token/session shape as a review invitation (AssignmentResponseService),
 * just linked to a ConferenceCommitteeMember instead of a ReviewAssignment.
 */
export class ConferenceCommitteeService {
  public static async list(conferenceId: string): Promise<ConferenceCommitteeMemberDTO[]> {
    const rows = await prisma.conferenceCommitteeMember.findMany({
      where: { conferenceId },
      include: memberInclude,
      orderBy: { invitedAt: 'asc' },
    });
    return rows.map(toDTO);
  }

  public static async invite(
    conferenceId: string,
    payload: InviteCommitteeMemberPayload,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<ConferenceCommitteeMemberDTO> {
    const email = payload.email.trim().toLowerCase();
    const conference = await prisma.conference.findUnique({ where: { id: conferenceId } });
    if (!conference) throw conferenceNotFound();

    const evaluator = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        role: true,
        isActive: true,
        authorProfile: { select: { firstName: true, lastName: true } },
      },
    });
    if (!evaluator || evaluator.role !== UserRole.EVALUATOR || !evaluator.isActive) {
      throw missing(
        'No active evaluator account exists with this e-mail address.',
        ErrorCode.EVALUATOR_NOT_FOUND,
      );
    }

    const outcome = await prisma.$transaction(async (tx) => {
      const existing = await tx.conferenceCommitteeMember.findUnique({
        where: { conferenceId_evaluatorId: { conferenceId, evaluatorId: evaluator.id } },
      });
      if (existing && existing.status !== 'DECLINED' && existing.cancelledAt === null) {
        throw new AppError(
          'This evaluator is already invited to this committee.',
          HttpStatus.CONFLICT,
          ErrorCode.COMMITTEE_MEMBER_ALREADY_INVITED,
        );
      }
      const member = existing
        ? await tx.conferenceCommitteeMember.update({
            where: { id: existing.id },
            data: {
              status: 'INVITED',
              trackInterests: payload.trackInterests ?? [],
              invitedAt: new Date(),
              respondedAt: null,
              declineReason: null,
              cancelledAt: null,
            },
          })
        : await tx.conferenceCommitteeMember.create({
            data: {
              conferenceId,
              evaluatorId: evaluator.id,
              trackInterests: payload.trackInterests ?? [],
            },
          });

      const { rawToken, tokenHash } = TokenRepository.generateSecureToken();
      await tx.invitationToken.create({
        data: {
          email,
          tokenHash,
          purpose: 'CONFERENCE_PC_INVITATION',
          committeeMemberId: member.id,
          expiresAt: addDays(new Date(), env.REVIEW_INVITATION_TTL_DAYS),
        },
      });

      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'CONFERENCE_COMMITTEE_MEMBER_INVITED',
        entityType: 'ConferenceCommitteeMember',
        entityId: member.id,
        details: { conferenceId, conferenceAcronym: conference.acronym, evaluatorId: evaluator.id },
        ...meta,
      });

      await NotificationService.notify(tx, evaluator.id, {
        type: NotificationType.ASSIGNMENT_UPDATE,
        title: 'Program Committee invitation',
        message: `You have been invited to join the ${conference.acronym} Program Committee.`,
        actionUrl: `/evaluator/pc-invitations/${rawToken}`,
      });

      return { memberId: member.id, rawToken };
    });

    try {
      const sent = await notificationEmails.conferenceCommitteeInvitation(
        email,
        personName(evaluator.authorProfile, email),
        {
          conferenceName: conference.name,
          conferenceAcronym: conference.acronym,
          responseUrl: invitationUrl(outcome.rawToken),
          invitationExpiryDays: env.REVIEW_INVITATION_TTL_DAYS,
        },
      );
      if (!sent.success) console.error('Committee invitation email failed:', sent.error);
    } catch (error) {
      console.error('Committee invitation email failed unexpectedly:', error);
    }

    const [dto] = await prisma.conferenceCommitteeMember
      .findMany({ where: { id: outcome.memberId }, include: memberInclude })
      .then((rows) => rows.map(toDTO));
    return dto;
  }

  public static async cancel(
    conferenceId: string,
    memberId: string,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      const member = await tx.conferenceCommitteeMember.findUnique({ where: { id: memberId } });
      if (!member || member.conferenceId !== conferenceId) throw memberNotFound();
      if (member.cancelledAt) {
        throw new AppError(
          'This membership was already cancelled.',
          HttpStatus.CONFLICT,
          ErrorCode.CONFERENCE_STATE_CONFLICT,
        );
      }
      await tx.conferenceCommitteeMember.update({
        where: { id: memberId },
        data: { cancelledAt: new Date() },
      });
      await tx.invitationToken.updateMany({
        where: { committeeMemberId: memberId, usedAt: null },
        data: { usedAt: new Date() },
      });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'CONFERENCE_COMMITTEE_MEMBER_CANCELLED',
        entityType: 'ConferenceCommitteeMember',
        entityId: memberId,
        details: { conferenceId, previousStatus: member.status },
        ...meta,
      });
    });
  }

  // ------------------------------------------------------------------------------------------
  // Token flow (public) — mirrors AssignmentResponseService
  // ------------------------------------------------------------------------------------------
  private static async findInvitation(rawToken: string) {
    const invitation = await prisma.invitationToken.findUnique({
      where: { tokenHash: TokenRepository.hashToken(rawToken) },
      include: {
        committeeMember: {
          include: { conference: true, evaluator: { select: { isActive: true } } },
        },
      },
    });
    if (
      !invitation ||
      invitation.purpose !== 'CONFERENCE_PC_INVITATION' ||
      !invitation.committeeMember
    ) {
      throw INVALID_INVITATION();
    }
    if (!invitation.committeeMember.evaluator.isActive) throw INVALID_INVITATION();
    return { ...invitation, committeeMember: invitation.committeeMember };
  }

  public static async getInvitationDetails(
    rawToken: string,
  ): Promise<CommitteeInvitationDetailsDTO> {
    const invitation = await this.findInvitation(rawToken);
    const { committeeMember } = invitation;
    const canRespond =
      invitation.usedAt === null &&
      invitation.expiresAt > new Date() &&
      committeeMember.status === 'INVITED';

    return {
      memberId: committeeMember.id,
      conferenceName: committeeMember.conference.name,
      conferenceAcronym: committeeMember.conference.acronym,
      status: committeeMember.status,
      invitationExpiresAt: invitation.expiresAt.toISOString(),
      canRespond,
    };
  }

  public static async respondByToken(
    rawToken: string,
    input: ResponseInput,
    meta: RequestMeta = {},
  ) {
    const invitation = await this.findInvitation(rawToken);
    if (invitation.usedAt !== null || invitation.expiresAt <= new Date()) {
      throw INVALID_INVITATION();
    }
    return this.applyResponse(
      invitation.committeeMember.id,
      invitation.committeeMember.evaluatorId,
      input,
      meta,
    );
  }

  public static async respondAsEvaluator(
    memberId: string,
    evaluatorId: string,
    input: ResponseInput,
    meta: RequestMeta = {},
  ) {
    return this.applyResponse(memberId, evaluatorId, input, meta);
  }

  private static async applyResponse(
    memberId: string,
    evaluatorId: string,
    input: ResponseInput,
    meta: RequestMeta,
  ) {
    return prisma.$transaction(async (tx) => {
      const member = await tx.conferenceCommitteeMember.findUnique({
        where: { id: memberId },
        include: { conference: { select: { id: true, acronym: true } } },
      });
      if (!member) throw memberNotFound();
      if (member.evaluatorId !== evaluatorId) {
        throw new AppError(
          'This invitation does not belong to you.',
          HttpStatus.FORBIDDEN,
          ErrorCode.ASSIGNMENT_ACCESS_DENIED,
        );
      }
      if (member.status !== 'INVITED') {
        throw new AppError(
          `This invitation was already answered (status: ${member.status}).`,
          HttpStatus.CONFLICT,
          ErrorCode.ASSIGNMENT_STATUS_CONFLICT,
        );
      }

      const now = new Date();
      const accepted = input.action === 'ACCEPT';
      await tx.conferenceCommitteeMember.update({
        where: { id: memberId },
        data: accepted
          ? { status: 'ACCEPTED', respondedAt: now }
          : { status: 'DECLINED', respondedAt: now, declineReason: input.declineReason ?? null },
      });
      await tx.invitationToken.updateMany({
        where: { committeeMemberId: memberId, usedAt: null },
        data: { usedAt: now },
      });

      await AuditService.record(tx, {
        userId: evaluatorId,
        userRole: UserRole.EVALUATOR,
        action: accepted
          ? 'CONFERENCE_COMMITTEE_INVITATION_ACCEPTED'
          : 'CONFERENCE_COMMITTEE_INVITATION_DECLINED',
        entityType: 'ConferenceCommitteeMember',
        entityId: memberId,
        details: {
          conferenceId: member.conferenceId,
          conferenceAcronym: member.conference.acronym,
          declineReason: input.declineReason ?? null,
        },
        ...meta,
      });

      await NotificationService.notifyAdmins(tx, {
        type: NotificationType.ASSIGNMENT_UPDATE,
        title: accepted
          ? 'Evaluator joined the Program Committee'
          : 'Evaluator declined Program Committee',
        message: accepted
          ? `An evaluator accepted the ${member.conference.acronym} Program Committee invitation.`
          : `An evaluator declined the ${member.conference.acronym} Program Committee invitation.`,
        actionUrl: `/admin/conferences/${member.conferenceId}`,
      });

      return { status: accepted ? 'ACCEPTED' : 'DECLINED' };
    });
  }
}

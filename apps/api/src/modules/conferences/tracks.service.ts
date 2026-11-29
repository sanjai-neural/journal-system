import { PaperStatus, Prisma, UserRole } from '@prisma/client';
import type { ConferenceTrackDTO, CreateTrackPayload } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { ErrorCode } from '../../constants/http.constants.js';
import { conflict, lockConference, trackNotFound, type Actor } from './common.js';

const toDTO = (
  t: Prisma.ConferenceTrackGetPayload<{ include: { _count: { select: { papers: true } } } }>,
): ConferenceTrackDTO => ({
  id: t.id,
  name: t.name,
  description: t.description,
  topics: t.topics,
  displayOrder: t.displayOrder,
  isActive: t.isActive,
  paperCount: t._count.papers,
});

/** Statuses that count as "in use": the editor should see a track is not free to deactivate/delete. */
const IN_USE_STATUSES: PaperStatus[] = [
  PaperStatus.DRAFT,
  PaperStatus.SUBMITTED,
  PaperStatus.ADMIN_SCREENING,
  PaperStatus.AWAITING_REVIEWER_ASSIGNMENT,
];

export class TracksService {
  public static async list(conferenceId: string): Promise<ConferenceTrackDTO[]> {
    const rows = await prisma.conferenceTrack.findMany({
      where: { conferenceId },
      orderBy: { displayOrder: 'asc' },
      include: { _count: { select: { papers: true } } },
    });
    return rows.map(toDTO);
  }

  public static async create(
    conferenceId: string,
    payload: CreateTrackPayload,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<ConferenceTrackDTO> {
    const row = await prisma.$transaction(async (tx) => {
      await lockConference(tx, conferenceId);
      const maxOrder = await tx.conferenceTrack.aggregate({
        where: { conferenceId },
        _max: { displayOrder: true },
      });
      try {
        const created = await tx.conferenceTrack.create({
          data: {
            conferenceId,
            name: payload.name,
            description: payload.description ?? null,
            topics: payload.topics ?? [],
            isActive: payload.isActive ?? true,
            displayOrder: (maxOrder._max.displayOrder ?? 0) + 1,
          },
          include: { _count: { select: { papers: true } } },
        });
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'CONFERENCE_TRACK_CREATED',
          entityType: 'ConferenceTrack',
          entityId: created.id,
          details: { conferenceId, name: created.name },
          ...meta,
        });
        return created;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw conflict(
            'A track with this name already exists for this conference.',
            ErrorCode.TRACK_NAME_TAKEN,
          );
        }
        throw error;
      }
    });
    return toDTO(row);
  }

  public static async update(
    conferenceId: string,
    trackId: string,
    payload: Partial<CreateTrackPayload>,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<ConferenceTrackDTO> {
    const row = await prisma.$transaction(async (tx) => {
      await lockConference(tx, conferenceId);
      const track = await tx.conferenceTrack.findUnique({ where: { id: trackId } });
      if (!track || track.conferenceId !== conferenceId) throw trackNotFound();
      if (payload.isActive === false) {
        await this.assertNotInUse(tx, trackId);
      }
      const updated = await tx.conferenceTrack.update({
        where: { id: trackId },
        data: {
          name: payload.name,
          description: payload.description,
          topics: payload.topics,
          isActive: payload.isActive,
        },
        include: { _count: { select: { papers: true } } },
      });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'CONFERENCE_TRACK_UPDATED',
        entityType: 'ConferenceTrack',
        entityId: trackId,
        details: { conferenceId, fields: Object.keys(payload) },
        ...meta,
      });
      return updated;
    });
    return toDTO(row);
  }

  public static async reorder(
    conferenceId: string,
    trackIds: string[],
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<ConferenceTrackDTO[]> {
    await prisma.$transaction(async (tx) => {
      await lockConference(tx, conferenceId);
      const existing = await tx.conferenceTrack.findMany({
        where: { conferenceId },
        select: { id: true },
      });
      const existingIds = new Set(existing.map((t) => t.id));
      if (trackIds.length !== existing.length || !trackIds.every((id) => existingIds.has(id))) {
        throw conflict(
          "The track order must list exactly this conference's tracks.",
          ErrorCode.ORDER_MISMATCH,
        );
      }
      for (const [index, id] of trackIds.entries()) {
        await tx.conferenceTrack.update({ where: { id }, data: { displayOrder: index + 1 } });
      }
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'CONFERENCE_TRACKS_REORDERED',
        entityType: 'Conference',
        entityId: conferenceId,
        details: { trackIds },
        ...meta,
      });
    });
    return this.list(conferenceId);
  }

  public static async remove(
    conferenceId: string,
    trackId: string,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await lockConference(tx, conferenceId);
      const track = await tx.conferenceTrack.findUnique({ where: { id: trackId } });
      if (!track || track.conferenceId !== conferenceId) throw trackNotFound();
      const used = await tx.paper.count({ where: { trackId } });
      if (used > 0) {
        throw conflict('A track with submissions cannot be deleted.', ErrorCode.TRACK_IN_USE);
      }
      await tx.conferenceTrack.delete({ where: { id: trackId } });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'CONFERENCE_TRACK_DELETED',
        entityType: 'ConferenceTrack',
        entityId: trackId,
        details: { conferenceId, name: track.name },
        ...meta,
      });
    });
  }

  private static async assertNotInUse(
    tx: Prisma.TransactionClient,
    trackId: string,
  ): Promise<void> {
    const used = await tx.paper.count({ where: { trackId, status: { in: IN_USE_STATUSES } } });
    if (used > 0) {
      throw conflict(
        'This track cannot be deactivated while a draft or submitted paper still uses it.',
        ErrorCode.TRACK_IN_USE,
      );
    }
  }
}

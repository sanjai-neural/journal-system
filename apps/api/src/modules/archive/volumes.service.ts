import { IssueStatus, Prisma, UserRole, VolumeStatus } from '@prisma/client';
import type { VolumeDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { ErrorCode } from '../../constants/http.constants.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { assertVersion, conflict, lockVolume, volumeNotFound, type Actor } from './common.js';
import { getDefaultJournalId } from '../journals/default-journal.js';

const volumeInclude = {
  issues: { select: { releasedAt: true, _count: { select: { publications: true } } } },
} satisfies Prisma.VolumeInclude;
type VolumeRow = Prisma.VolumeGetPayload<{ include: typeof volumeInclude }>;

const toDTO = (v: VolumeRow): VolumeDTO => ({
  id: v.id,
  number: v.number,
  year: v.year,
  title: v.title,
  status: v.status,
  version: v.version,
  issueCount: v.issues.length,
  articleCount: v.issues.reduce((sum, i) => sum + i._count.publications, 0),
  hasReleasedIssue: v.issues.some((i) => i.releasedAt !== null),
});

const numberTaken = () =>
  conflict('A volume with this number already exists.', ErrorCode.VOLUME_NUMBER_TAKEN);

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export interface VolumeInput {
  number?: number;
  year?: number;
  title?: string | null;
  status?: VolumeStatus;
}

export class VolumesService {
  public static async list(): Promise<VolumeDTO[]> {
    const rows = await prisma.volume.findMany({
      orderBy: { number: 'desc' },
      include: volumeInclude,
    });
    return rows.map(toDTO);
  }

  public static async get(volumeId: string): Promise<VolumeDTO> {
    const row = await prisma.volume.findUnique({ where: { id: volumeId }, include: volumeInclude });
    if (!row) throw volumeNotFound();
    return toDTO(row);
  }

  public static async create(
    input: Required<Pick<VolumeInput, 'number' | 'year'>> & VolumeInput,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<VolumeDTO> {
    try {
      const id = await prisma.$transaction(async (tx) => {
        const volume = await tx.volume.create({
          data: {
            journalId: await getDefaultJournalId(tx),
            number: input.number,
            year: input.year,
            title: input.title ?? null,
            status: input.status ?? VolumeStatus.DRAFT,
          },
        });
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'VOLUME_CREATED',
          entityType: 'Volume',
          entityId: volume.id,
          details: { number: volume.number, year: volume.year, status: volume.status },
          ...meta,
        });
        return volume.id;
      });
      return this.get(id);
    } catch (error) {
      if (isUniqueViolation(error)) throw numberTaken();
      throw error;
    }
  }

  public static async update(
    volumeId: string,
    input: VolumeInput & { expectedVersion: number },
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<VolumeDTO> {
    const { expectedVersion, ...changes } = input;
    try {
      await prisma.$transaction(async (tx) => {
        const volume = await lockVolume(tx, volumeId);
        assertVersion(volume.version, expectedVersion);
        if (
          volume.status === VolumeStatus.CLOSED &&
          (changes.status || changes.number || changes.year)
        ) {
          throw conflict(
            'A closed volume can only have its title corrected.',
            ErrorCode.VOLUME_STATE_CONFLICT,
          );
        }
        if (changes.status === VolumeStatus.DRAFT && volume.status !== VolumeStatus.DRAFT) {
          throw conflict(
            'An opened volume cannot go back to draft.',
            ErrorCode.VOLUME_STATE_CONFLICT,
          );
        }
        const identityChanges =
          (changes.number !== undefined && changes.number !== volume.number) ||
          (changes.year !== undefined && changes.year !== volume.year);
        if (
          identityChanges &&
          (await tx.issue.count({ where: { volumeId, releasedAt: { not: null } } })) > 0
        ) {
          throw conflict(
            'This volume has released issues: its number and year are part of their citations.',
            ErrorCode.VOLUME_STATE_CONFLICT,
          );
        }
        await tx.volume.update({
          where: { id: volumeId },
          data: { ...changes, version: { increment: 1 } },
        });
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'VOLUME_UPDATED',
          entityType: 'Volume',
          entityId: volumeId,
          details: {
            before: {
              number: volume.number,
              year: volume.year,
              title: volume.title,
              status: volume.status,
            },
            changes,
          } as Prisma.InputJsonValue,
          ...meta,
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw numberTaken();
      throw error;
    }
    return this.get(volumeId);
  }

  public static async close(
    volumeId: string,
    expectedVersion: number,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<VolumeDTO> {
    await prisma.$transaction(async (tx) => {
      const volume = await lockVolume(tx, volumeId);
      assertVersion(volume.version, expectedVersion);
      if (volume.status === VolumeStatus.CLOSED) {
        throw conflict('The volume is already closed.', ErrorCode.VOLUME_STATE_CONFLICT);
      }
      const scheduled = await tx.issue.count({
        where: { volumeId, status: IssueStatus.SCHEDULED },
      });
      if (scheduled > 0) {
        throw conflict(
          'This volume has a scheduled issue. Unschedule it first; a closed volume cannot release anything.',
          ErrorCode.VOLUME_STATE_CONFLICT,
        );
      }
      await tx.volume.update({
        where: { id: volumeId },
        data: { status: VolumeStatus.CLOSED, version: { increment: 1 } },
      });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'VOLUME_CLOSED',
        entityType: 'Volume',
        entityId: volumeId,
        details: { number: volume.number },
        ...meta,
      });
    });
    return this.get(volumeId);
  }

  public static async remove(
    volumeId: string,
    expectedVersion: number,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<{ id: string }> {
    await prisma.$transaction(async (tx) => {
      const volume = await lockVolume(tx, volumeId);
      assertVersion(volume.version, expectedVersion);
      if ((await tx.issue.count({ where: { volumeId } })) > 0) {
        throw conflict('Only an empty volume can be deleted.', ErrorCode.VOLUME_NOT_EMPTY);
      }
      await tx.volume.delete({ where: { id: volumeId } });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'VOLUME_DELETED',
        entityType: 'Volume',
        entityId: volumeId,
        details: { number: volume.number, year: volume.year },
        ...meta,
      });
    });
    return { id: volumeId };
  }
}

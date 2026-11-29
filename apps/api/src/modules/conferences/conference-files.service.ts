import { ConferenceFileKind, UserRole } from '@prisma/client';
import type { ConferenceFileDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { FileStorageService } from '../papers/file-storage.service.js';
import { ErrorCode } from '../../constants/http.constants.js';
import { lockConference, missing, type Actor } from './common.js';

const toDTO = (f: {
  id: string;
  kind: ConferenceFileKind;
  title: string;
  fileName: string;
  sizeBytes: number;
  contentType: string;
  createdAt: Date;
}): ConferenceFileDTO => ({
  id: f.id,
  kind: f.kind,
  title: f.title,
  fileName: f.fileName,
  sizeBytes: f.sizeBytes,
  contentType: f.contentType,
  createdAt: f.createdAt.toISOString(),
});

export class ConferenceFilesService {
  public static async list(conferenceId: string): Promise<ConferenceFileDTO[]> {
    const rows = await prisma.conferenceFile.findMany({
      where: { conferenceId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toDTO);
  }

  public static async upload(
    conferenceId: string,
    kind: ConferenceFileKind,
    title: string,
    file: { buffer: Buffer; originalName: string },
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<ConferenceFileDTO> {
    const stored = await FileStorageService.saveConferenceFile(
      conferenceId,
      kind,
      file.buffer,
      file.originalName,
    );
    const row = await prisma.$transaction(async (tx) => {
      await lockConference(tx, conferenceId);
      const created = await tx.conferenceFile.create({
        data: {
          conferenceId,
          kind,
          title,
          fileKey: stored.fileKey,
          fileName: file.originalName,
          sizeBytes: stored.sizeBytes,
          contentType: stored.contentType,
          uploadedById: admin.id,
        },
      });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'CONFERENCE_FILE_UPLOADED',
        entityType: 'ConferenceFile',
        entityId: created.id,
        details: { conferenceId, kind, title },
        ...meta,
      });
      return created;
    });
    return toDTO(row);
  }

  public static async remove(
    conferenceId: string,
    fileId: string,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<void> {
    const fileKey = await prisma.$transaction(async (tx) => {
      await lockConference(tx, conferenceId);
      const file = await tx.conferenceFile.findUnique({ where: { id: fileId } });
      if (!file || file.conferenceId !== conferenceId) {
        throw missing('File not found', ErrorCode.CONFERENCE_FILE_NOT_FOUND);
      }
      await tx.conferenceFile.delete({ where: { id: fileId } });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'CONFERENCE_FILE_DELETED',
        entityType: 'ConferenceFile',
        entityId: fileId,
        details: { conferenceId, kind: file.kind, title: file.title },
        ...meta,
      });
      return file.fileKey;
    });
    await FileStorageService.cleanupFiles(fileKey);
  }

  /** Streams a file's bytes and content type; the route decides who may call this. */
  public static async read(
    conferenceId: string,
    fileId: string,
  ): Promise<{ absolutePath: string; fileName: string; contentType: string }> {
    const file = await prisma.conferenceFile.findUnique({ where: { id: fileId } });
    if (!file || file.conferenceId !== conferenceId) {
      throw missing('File not found', ErrorCode.CONFERENCE_FILE_NOT_FOUND);
    }
    return {
      absolutePath: FileStorageService.getAbsolutePath(file.fileKey),
      fileName: file.fileName,
      contentType: file.contentType,
    };
  }
}

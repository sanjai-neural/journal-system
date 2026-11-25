import { PaperVersion } from '@prisma/client';
import { prisma } from '../../db/client.js';
import { PrismaTransactionClient } from './paper-code.service.js';

export class PaperVersionsRepository {
  static async listByPaperId(paperId: string): Promise<PaperVersion[]> {
    return prisma.paperVersion.findMany({
      where: { paperId },
      orderBy: { versionNumber: 'desc' },
    });
  }

  static async findById(id: string, paperId: string): Promise<PaperVersion | null> {
    return prisma.paperVersion.findFirst({
      where: { id, paperId },
    });
  }

  static async findLatestVersion(paperId: string): Promise<PaperVersion | null> {
    return prisma.paperVersion.findFirst({
      where: { paperId },
      orderBy: { versionNumber: 'desc' },
    });
  }

  static async createVersion(
    paperId: string,
    data: {
      id?: string;
      versionNumber: number;
      manuscriptFileKey: string;
      blindedFileKey: string;
      blindedScrubVerifiedAt?: Date | null;
      rebuttalFileKey?: string | null;
      changeSummary?: string | null;
      fileSizeBytes: bigint;
      fileChecksum: string;
      isLocked?: boolean;
    },
    tx?: PrismaTransactionClient,
  ): Promise<PaperVersion> {
    const client = tx || prisma;
    return client.paperVersion.create({
      data: {
        id: data.id,
        paperId,
        versionNumber: data.versionNumber,
        manuscriptFileKey: data.manuscriptFileKey,
        blindedFileKey: data.blindedFileKey,
        blindedScrubVerifiedAt: data.blindedScrubVerifiedAt ?? null,
        rebuttalFileKey: data.rebuttalFileKey || null,
        changeSummary: data.changeSummary || null,
        fileSizeBytes: data.fileSizeBytes,
        fileChecksum: data.fileChecksum,
        isLocked: data.isLocked !== undefined ? data.isLocked : true,
      },
    });
  }
}

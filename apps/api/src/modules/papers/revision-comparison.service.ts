import type { RevisionComparisonDTO, RevisionVersionSummaryDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AuthorFeedbackService } from './author-feedback.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

type VersionRow = {
  id: string;
  versionNumber: number;
  createdAt: Date;
  fileSizeBytes: bigint;
  fileChecksum: string;
  changeSummary: string | null;
  rebuttalFileKey: string | null;
  blindedFileKey: string;
};

const summarise = (v: VersionRow): RevisionVersionSummaryDTO => ({
  versionId: v.id,
  versionNumber: v.versionNumber,
  submittedAt: v.createdAt.toISOString(),
  fileSizeBytes: Number(v.fileSizeBytes),
  changeSummary: v.changeSummary,
  hasResponseLetter: Boolean(v.rebuttalFileKey),
  hasBlindedManuscript: Boolean(v.blindedFileKey),
});

/**
 * Author-facing comparison of two of their own manuscript versions. It reports only what the system recorded about the
 * author's own uploads, and attaches the decision and anonymised feedback the revision responds to by reusing
 * AuthorFeedbackService, so it cannot expose more than GET /papers/:id/feedback already does.
 * Storage keys and checksums are used internally and never returned.
 */
export class RevisionComparisonService {
  public static async compare(
    paperId: string,
    userId: string,
    query: { from?: number; to?: number },
  ): Promise<RevisionComparisonDTO> {
    const paper = await prisma.paper.findUnique({
      where: { id: paperId },
      select: {
        id: true,
        paperCode: true,
        submittingUserId: true,
        versions: {
          orderBy: { versionNumber: 'asc' },
          select: {
            id: true,
            versionNumber: true,
            createdAt: true,
            fileSizeBytes: true,
            fileChecksum: true,
            changeSummary: true,
            rebuttalFileKey: true,
            blindedFileKey: true,
          },
        },
      },
    });
    if (!paper) {
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    }
    if (paper.submittingUserId !== userId) {
      throw new AppError(
        'Access denied: You do not own this manuscript.',
        HttpStatus.FORBIDDEN,
        ErrorCode.PAPER_ACCESS_DENIED,
      );
    }

    const versions = paper.versions;
    if (versions.length < 2) {
      throw new AppError(
        'There is only one version of this manuscript, so there is nothing to compare yet.',
        HttpStatus.NOT_FOUND,
        ErrorCode.VERSION_NOT_FOUND,
      );
    }
    const latest = versions[versions.length - 1].versionNumber;
    const toNumber = query.to ?? latest;
    const fromNumber = query.from ?? versions[versions.length - 2].versionNumber;
    const from = versions.find((v) => v.versionNumber === fromNumber);
    const to = versions.find((v) => v.versionNumber === toNumber);
    if (!from || !to) {
      throw new AppError(
        'One of the requested versions does not exist.',
        HttpStatus.NOT_FOUND,
        ErrorCode.VERSION_NOT_FOUND,
      );
    }
    if (from.versionNumber >= to.versionNumber) {
      throw new AppError(
        '"from" must be an earlier version than "to".',
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
      );
    }

    const feedback = await AuthorFeedbackService.getFeedback(paperId, userId);
    // the latest decided round that evaluated the earlier version
    const respondsTo =
      [...feedback.rounds].reverse().find((r) => r.versionNumber === from.versionNumber) ?? null;

    return {
      paperId,
      paperCode: paper.paperCode,
      availableVersions: versions.map((v) => v.versionNumber),
      from: summarise(from),
      to: summarise(to),
      differences: {
        fileSizeDeltaBytes: Number(to.fileSizeBytes) - Number(from.fileSizeBytes),
        fileChanged: to.fileChecksum !== from.fileChecksum,
        daysBetween: Math.max(
          0,
          Math.round((to.createdAt.getTime() - from.createdAt.getTime()) / DAY_MS),
        ),
        responseLetterAdded: Boolean(to.rebuttalFileKey) && !from.rebuttalFileKey,
      },
      respondsTo,
    };
  }
}

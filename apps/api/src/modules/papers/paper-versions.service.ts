import {
  AssignmentStatus,
  PaperStatus,
  ReviewPath,
  RoundStatus,
  UserRole,
  type PaperVersion,
} from '@prisma/client';
import { prisma } from '../../db/client.js';
import { PapersRepository } from './papers.repository.js';
import { PaperVersionsRepository } from './paper-versions.repository.js';
import { FileStorageService, type StoredFileResult } from './file-storage.service.js';
import type { PaperVersionDTO } from '@journal/shared-types';
import { AppError } from '../../middlewares/error.middleware.js';
import { HttpStatus, ErrorCode } from '../../constants/http.constants.js';
import type { UploadedFileData } from '../../middlewares/file-upload.middleware.js';
import { AuditService } from '../audit/audit.service.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { BlindedFileRejectedError } from './file-sanitizer.service.js';

export type DownloadVariant = 'original' | 'blinded' | 'rebuttal';

export interface DownloadFileResult {
  filePath: string;
  mimeType: string;
  fileName: string;
}

export interface DraftUploadInput {
  manuscript: UploadedFileData;
  blinded?: UploadedFileData;
  blindedConfirmed: boolean;
  changeSummary?: string;
}

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

/**
 * Audit entry for an upload refused because the blinded copy could not be anonymised (Rule 15). It carries only the
 * paper and a coarse reason: never a file name, size, checksum or any text produced by the parser.
 */
export async function recordBlindedRejection(
  error: BlindedFileRejectedError,
  userId: string,
  paperId: string,
  paperCode: string | undefined,
  context: 'DRAFT_UPLOAD' | 'REVISION_UPLOAD',
  meta: RequestMeta,
): Promise<void> {
  try {
    await AuditService.record(prisma, {
      userId,
      userRole: UserRole.AUTHOR,
      action: 'BLINDED_MANUSCRIPT_REJECTED',
      entityType: 'Paper',
      entityId: paperId,
      details: { paperId, ...(paperCode ? { paperCode } : {}), reason: error.reason, context },
      ...meta,
    });
  } catch {
    // The refusal itself must still reach the author; the missing audit row is reported in the server log.
    console.error('Could not record a rejected blinded upload in the audit log.');
  }
}

export function toVersionDTO(v: PaperVersion, warnings?: string[]): PaperVersionDTO {
  return {
    id: v.id,
    paperId: v.paperId,
    versionNumber: v.versionNumber,
    fileSizeBytes: v.fileSizeBytes.toString(),
    fileChecksum: v.fileChecksum,
    isLocked: v.isLocked,
    changeSummary: v.changeSummary,
    createdAt: v.createdAt.toISOString(),
    hasBlindedManuscript: Boolean(v.blindedFileKey),
    hasRebuttalLetter: Boolean(v.rebuttalFileKey),
    ...(warnings && warnings.length > 0 ? { warnings } : {}),
  };
}

export class PaperVersionsService {
  static async uploadManuscript(
    paperId: string,
    userId: string,
    input: DraftUploadInput,
    meta: RequestMeta = {},
  ): Promise<PaperVersionDTO> {
    const paper = await PapersRepository.findById(paperId);
    if (!paper) {
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    }
    if (paper.submittingUserId !== userId) {
      throw new AppError('Access denied', HttpStatus.FORBIDDEN, ErrorCode.PAPER_ACCESS_DENIED);
    }
    if (paper.status !== PaperStatus.DRAFT) {
      throw new AppError(
        `Cannot upload manuscript: Paper is in status ${paper.status}`,
        HttpStatus.CONFLICT,
        ErrorCode.PAPER_STATUS_CONFLICT,
      );
    }

    // Backend enforcement of blinded manuscript confirmation (DEF-P4-015B)
    if (input.blinded && input.blindedConfirmed !== true) {
      throw new AppError(
        'Author confirmation of double-blind review preparation is required when uploading a blinded manuscript.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
      );
    }

    const versionId = crypto.randomUUID();
    let storedFiles: StoredFileResult | null = null;

    try {
      // 1. Validate, scan, scrub and write files to private storage
      storedFiles = await FileStorageService.saveManuscript(
        paperId,
        versionId,
        input.manuscript.buffer,
        input.manuscript.originalName,
        input.blinded?.buffer,
        input.blinded?.originalName,
      );
      const stored = storedFiles;

      // 2. Transactionally save or replace the unlocked draft PaperVersion
      const result = await prisma.$transaction(async (tx) => {
        // Acquire row-level exclusive lock on parent Paper, then re-verify state under the lock
        await tx.$executeRaw`SELECT 1 FROM "Paper" WHERE id = ${paperId} FOR UPDATE`;
        const locked = await tx.paper.findUnique({
          where: { id: paperId },
          select: { status: true },
        });
        if (!locked || locked.status !== PaperStatus.DRAFT) {
          throw new AppError(
            `Cannot upload manuscript: Paper is in status ${locked?.status ?? 'UNKNOWN'}`,
            HttpStatus.CONFLICT,
            ErrorCode.PAPER_STATUS_CONFLICT,
          );
        }

        const existingDraftVersion = await tx.paperVersion.findFirst({
          where: { paperId, isLocked: false },
        });

        const oldFilesToClean: string[] = [];
        let targetVersion: PaperVersion;

        if (existingDraftVersion) {
          // Track old physical file paths for post-commit cleanup
          if (
            existingDraftVersion.manuscriptFileKey &&
            existingDraftVersion.manuscriptFileKey !== stored.manuscriptFileKey
          ) {
            oldFilesToClean.push(existingDraftVersion.manuscriptFileKey);
          }
          if (
            existingDraftVersion.blindedFileKey &&
            existingDraftVersion.blindedFileKey !== stored.blindedFileKey
          ) {
            oldFilesToClean.push(existingDraftVersion.blindedFileKey);
          }

          // Replace current draft version metadata without incrementing versionNumber
          targetVersion = await tx.paperVersion.update({
            where: { id: existingDraftVersion.id },
            data: {
              manuscriptFileKey: stored.manuscriptFileKey,
              blindedFileKey: stored.blindedFileKey,
              blindedScrubVerifiedAt: stored.blindedScrubVerifiedAt ?? null,
              fileSizeBytes: stored.fileSizeBytes,
              fileChecksum: stored.fileChecksum,
              changeSummary: input.changeSummary || null,
              isLocked: false, // Remains unlocked while paper is in DRAFT (DEF-P4-013)
            },
          });
        } else {
          targetVersion = await tx.paperVersion.create({
            data: {
              id: versionId,
              paperId,
              versionNumber: 1,
              manuscriptFileKey: stored.manuscriptFileKey,
              blindedFileKey: stored.blindedFileKey,
              blindedScrubVerifiedAt: stored.blindedScrubVerifiedAt ?? null,
              fileSizeBytes: stored.fileSizeBytes,
              fileChecksum: stored.fileChecksum,
              changeSummary: input.changeSummary || null,
              isLocked: false, // Initially unlocked for draft (DEF-P4-013)
            },
          });
        }

        await tx.paper.update({
          where: { id: paperId },
          data: { currentVersion: targetVersion.versionNumber, updatedAt: new Date() },
        });

        await AuditService.record(tx, {
          userId,
          userRole: UserRole.AUTHOR,
          action: 'MANUSCRIPT_UPLOADED',
          entityType: 'PaperVersion',
          entityId: targetVersion.id,
          details: {
            paperId,
            paperCode: paper.paperCode,
            versionNumber: targetVersion.versionNumber,
            fileSizeBytes: stored.fileSizeBytes.toString(),
            fileChecksum: stored.fileChecksum,
            isReplacement: Boolean(existingDraftVersion),
            blindedAttached: Boolean(input.blinded),
            blindedConfirmed: Boolean(input.blinded),
            blindedMetadataScrubbed: stored.blindedScrubVerifiedAt ? true : null,
          },
          ...meta,
        });

        // Dedicated audit record for the author's anonymisation attestation (DEF-P4-015B)
        if (input.blinded) {
          await AuditService.record(tx, {
            userId,
            userRole: UserRole.AUTHOR,
            action: 'BLINDED_MANUSCRIPT_CONFIRMED',
            entityType: 'Paper',
            entityId: paperId,
            details: {
              paperId,
              paperCode: paper.paperCode,
              versionNumber: targetVersion.versionNumber,
              versionId: targetVersion.id,
              confirmationEvent: 'AUTHOR_CONFIRMED_ANONYMOUS_REVIEW_PREPARATION',
              confirmationText:
                'Author affirmatively confirmed that identifying author, affiliation, and institutional details were removed from the blinded manuscript.',
              confirmedAt: new Date().toISOString(),
            },
            ...meta,
          });
        }

        return { targetVersion, oldFilesToClean };
      });

      // Cleanup replaced files from disk only after the transaction commits successfully
      if (result.oldFilesToClean.length > 0) {
        await FileStorageService.cleanupFiles(...result.oldFilesToClean);
      }

      return toVersionDTO(result.targetVersion, stored.warnings);
    } catch (err) {
      // Remove freshly written files if validation or the DB transaction failed
      if (storedFiles) {
        await FileStorageService.cleanupFiles(
          storedFiles.manuscriptFileKey,
          storedFiles.blindedFileKey,
        );
      }
      if (err instanceof BlindedFileRejectedError) {
        await recordBlindedRejection(err, userId, paper.id, paper.paperCode, 'DRAFT_UPLOAD', meta);
      }
      if (err instanceof AppError) throw err;
      console.error('Unexpected failure while storing manuscript upload:', err);
      throw new AppError(
        'The manuscript could not be stored. Please try again.',
        HttpStatus.INTERNAL_SERVER_ERROR,
        ErrorCode.INTERNAL_SERVER_ERROR,
      );
    }
  }

  static async listVersions(paperId: string, userId: string): Promise<PaperVersionDTO[]> {
    const paper = await PapersRepository.findById(paperId);
    if (!paper) {
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    }
    if (paper.submittingUserId !== userId) {
      throw new AppError('Access denied', HttpStatus.FORBIDDEN, ErrorCode.PAPER_ACCESS_DENIED);
    }

    const versions = await PaperVersionsRepository.listByPaperId(paperId);
    return versions.map((v) => toVersionDTO(v));
  }

  /**
   * Authorises and resolves a manuscript download.
   *
   *  - ADMIN: any version; original, blinded or response letter.
   *  - AUTHOR: own papers only; original, blinded or response letter.
   *  - EVALUATOR: ONLY the blinded file of the exact version under review, and only through an
   *    ACCEPTED / IN_PROGRESS / SUBMITTED assignment whose review round evaluates that version (Rule 13).
   */
  static async downloadManuscript(
    paperId: string,
    versionId: string,
    requestUser: { id: string; role: UserRole },
    variant?: DownloadVariant,
    meta: RequestMeta = {},
  ): Promise<DownloadFileResult> {
    const paper = await prisma.paper.findUnique({
      where: { id: paperId },
      select: { id: true, paperCode: true, submittingUserId: true },
    });
    if (!paper) {
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    }

    const version = await PaperVersionsRepository.findById(versionId, paperId);
    if (!version) {
      throw new AppError(
        'Manuscript version not found',
        HttpStatus.NOT_FOUND,
        ErrorCode.VERSION_NOT_FOUND,
      );
    }

    let effectiveVariant: DownloadVariant;

    if (requestUser.role === UserRole.ADMIN) {
      effectiveVariant = variant ?? 'original';
    } else if (requestUser.role === UserRole.AUTHOR) {
      if (paper.submittingUserId !== requestUser.id) {
        throw new AppError(
          'Access denied: You are not authorized to download this manuscript.',
          HttpStatus.FORBIDDEN,
          ErrorCode.DOWNLOAD_ACCESS_DENIED,
        );
      }
      effectiveVariant = variant ?? 'original';
    } else if (requestUser.role === UserRole.EVALUATOR) {
      if (variant && variant !== 'blinded') {
        throw new AppError(
          'Access denied: Evaluators may only download the blinded manuscript.',
          HttpStatus.FORBIDDEN,
          ErrorCode.DOWNLOAD_ACCESS_DENIED,
        );
      }
      const activeAssignment = await prisma.reviewAssignment.findFirst({
        where: {
          evaluatorId: requestUser.id,
          status: {
            in: [
              AssignmentStatus.ACCEPTED,
              AssignmentStatus.IN_PROGRESS,
              AssignmentStatus.SUBMITTED,
            ],
          },
          // direct publication ends all evaluator access, a submitted review included
          reviewRound: {
            paperId,
            paperVersionId: versionId,
            status: { not: RoundStatus.CANCELLED },
            paper: { reviewPath: ReviewPath.PEER_REVIEWED },
          },
        },
        select: { id: true },
      });
      if (!activeAssignment) {
        throw new AppError(
          'Access denied: No active review assignment for this manuscript version.',
          HttpStatus.FORBIDDEN,
          ErrorCode.DOWNLOAD_ACCESS_DENIED,
        );
      }
      // Rule 8: an evaluator is only ever served a blinded file that passed the anonymisation check.
      if (!version.blindedFileKey || !version.blindedScrubVerifiedAt) {
        throw new AppError(
          'Access denied: Blinded manuscript is not available for this version.',
          HttpStatus.FORBIDDEN,
          ErrorCode.DOWNLOAD_ACCESS_DENIED,
        );
      }
      effectiveVariant = 'blinded';
    } else {
      throw new AppError('Access denied', HttpStatus.FORBIDDEN, ErrorCode.DOWNLOAD_ACCESS_DENIED);
    }

    const fileKey =
      effectiveVariant === 'blinded'
        ? version.blindedFileKey
        : effectiveVariant === 'rebuttal'
          ? version.rebuttalFileKey
          : version.manuscriptFileKey;

    if (!fileKey) {
      throw new AppError(
        effectiveVariant === 'blinded'
          ? 'Access denied: Blinded manuscript is not available for this version.'
          : 'The requested document is not available for this version.',
        effectiveVariant === 'blinded' ? HttpStatus.FORBIDDEN : HttpStatus.NOT_FOUND,
        effectiveVariant === 'blinded'
          ? ErrorCode.DOWNLOAD_ACCESS_DENIED
          : ErrorCode.VERSION_NOT_FOUND,
      );
    }

    // Structural guarantee, independent of the branches above: an evaluator can only ever be handed the blinded key.
    if (requestUser.role === UserRole.EVALUATOR && fileKey !== version.blindedFileKey) {
      throw new AppError('Access denied', HttpStatus.FORBIDDEN, ErrorCode.DOWNLOAD_ACCESS_DENIED);
    }

    const ext = fileKey.endsWith('.docx') ? 'docx' : 'pdf';
    const label = effectiveVariant === 'original' ? '' : `-${effectiveVariant}`;
    const displayName = `${paper.paperCode}-v${version.versionNumber}${label}.${ext}`;

    await AuditService.record(prisma, {
      userId: requestUser.id,
      userRole: requestUser.role,
      action: 'MANUSCRIPT_DOWNLOADED',
      entityType: 'PaperVersion',
      entityId: version.id,
      details: {
        paperId,
        paperCode: paper.paperCode,
        versionNumber: version.versionNumber,
        variant: effectiveVariant,
        isBlinded: effectiveVariant === 'blinded',
      },
      ...meta,
    });

    return {
      filePath: FileStorageService.getAbsolutePath(fileKey),
      mimeType: MIME_BY_EXTENSION[ext],
      fileName: displayName,
    };
  }

  /**
   * Optional supplementary file on the current draft version (PDF or ZIP; docs/CONFERENCE_DESIGN.md §0.I).
   * Never shown to an evaluator; admin and the owning author only.
   */
  static async uploadSupplementary(
    paperId: string,
    userId: string,
    file: UploadedFileData,
    meta: RequestMeta = {},
  ): Promise<{ fileName: string; sizeBytes: number }> {
    const paper = await PapersRepository.findById(paperId);
    if (!paper)
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    if (paper.submittingUserId !== userId) {
      throw new AppError('Access denied', HttpStatus.FORBIDDEN, ErrorCode.PAPER_ACCESS_DENIED);
    }
    if (paper.status !== PaperStatus.DRAFT) {
      throw new AppError(
        `Cannot upload a supplementary file: paper is in status ${paper.status}`,
        HttpStatus.CONFLICT,
        ErrorCode.PAPER_STATUS_CONFLICT,
      );
    }
    const draftVersion = await prisma.paperVersion.findFirst({
      where: { paperId, isLocked: false },
    });
    if (!draftVersion) {
      throw new AppError(
        'Upload the manuscript before adding a supplementary file.',
        HttpStatus.CONFLICT,
        ErrorCode.NO_MANUSCRIPT_UPLOADED,
      );
    }
    const stored = await FileStorageService.saveSupplementaryFile(
      paperId,
      draftVersion.id,
      file.buffer,
      file.originalName,
    );
    const oldKey = draftVersion.supplementaryFileKey;
    await prisma.paperVersion.update({
      where: { id: draftVersion.id },
      data: {
        supplementaryFileKey: stored.fileKey,
        supplementaryFileName: file.originalName,
        supplementarySizeBytes: stored.sizeBytes,
      },
    });
    if (oldKey) await FileStorageService.cleanupFiles(oldKey);
    await AuditService.record(prisma, {
      userId,
      userRole: UserRole.AUTHOR,
      action: 'SUPPLEMENTARY_FILE_UPLOADED',
      entityType: 'PaperVersion',
      entityId: draftVersion.id,
      details: { paperId, paperCode: paper.paperCode },
      ...meta,
    });
    return { fileName: file.originalName, sizeBytes: stored.sizeBytes };
  }

  /** Admin and the owning author only — never an evaluator (docs/CONFERENCE_DESIGN.md §0.I). */
  static async downloadSupplementary(
    paperId: string,
    versionId: string,
    requestUser: { id: string; role: UserRole },
  ): Promise<DownloadFileResult> {
    const paper = await PapersRepository.findById(paperId);
    if (!paper)
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    const isOwner = paper.submittingUserId === requestUser.id;
    const isAdmin = requestUser.role === UserRole.ADMIN;
    if (!isOwner && !isAdmin) {
      throw new AppError('Access denied', HttpStatus.FORBIDDEN, ErrorCode.DOWNLOAD_ACCESS_DENIED);
    }
    const version = await prisma.paperVersion.findUnique({ where: { id: versionId } });
    if (!version || version.paperId !== paperId || !version.supplementaryFileKey) {
      throw new AppError('Version not found', HttpStatus.NOT_FOUND, ErrorCode.VERSION_NOT_FOUND);
    }
    await AuditService.record(prisma, {
      userId: requestUser.id,
      userRole: requestUser.role,
      action: 'SUPPLEMENTARY_FILE_DOWNLOADED',
      entityType: 'PaperVersion',
      entityId: version.id,
      details: { paperId, paperCode: paper.paperCode },
    });
    return {
      filePath: FileStorageService.getAbsolutePath(version.supplementaryFileKey),
      mimeType: version.supplementaryFileKey.endsWith('.zip')
        ? 'application/zip'
        : 'application/pdf',
      fileName: version.supplementaryFileName ?? 'supplementary',
    };
  }
}

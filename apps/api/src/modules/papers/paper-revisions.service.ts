import { NotificationType, PaperStatus, UserRole } from '@prisma/client';
import type { PaperVersionDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import type { ParsedUpload } from '../../middlewares/file-upload.middleware.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { sanitizeText } from '../../utils/sanitize.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import { FileStorageService, type StoredFileResult } from './file-storage.service.js';
import { PaperStatusService } from './paper-status.service.js';
import { recordBlindedRejection, toVersionDTO } from './paper-versions.service.js';
import { BlindedFileRejectedError } from './file-sanitizer.service.js';
import { personName } from '../assignments/review-round.service.js';
import { notificationEmails } from '../../services/email/notification-emails.js';

const MIN_CHANGE_SUMMARY = 50;

export class PaperRevisionsService {
  /**
   * Author submits a revision: creates an immutable PaperVersion v(n+1) with its own files and
   * response letter and moves the paper REVISION_REQUIRED → REVISION_SUBMITTED (Rule 12).
   */
  public static async submitRevision(
    paperId: string,
    userId: string,
    upload: ParsedUpload,
    meta: RequestMeta = {},
  ): Promise<PaperVersionDTO & { paperStatus: PaperStatus; submittedAt: string }> {
    const paper = await prisma.paper.findUnique({ where: { id: paperId } });
    if (!paper)
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    if (paper.submittingUserId !== userId) {
      throw new AppError('Access denied', HttpStatus.FORBIDDEN, ErrorCode.PAPER_ACCESS_DENIED);
    }
    if (paper.status !== PaperStatus.REVISION_REQUIRED) {
      throw new AppError(
        `A revision can only be submitted after the editors request one (current status: ${paper.status}).`,
        HttpStatus.CONFLICT,
        ErrorCode.REVISION_NOT_REQUESTED,
      );
    }

    const manuscript = upload.files.manuscript;
    const blinded = upload.files.blindedManuscript;
    const rebuttal = upload.files.rebuttalLetter;
    const changeSummary = sanitizeText(upload.fields.changeSummary ?? '');

    const fail = (message: string, code: string = ErrorCode.VALIDATION_ERROR) =>
      new AppError(message, HttpStatus.BAD_REQUEST, code);
    if (!manuscript)
      throw fail('The revised manuscript file is required.', ErrorCode.NO_MANUSCRIPT_UPLOADED);
    if (!blinded)
      throw fail(
        'A revised blinded manuscript is required for double-blind re-review.',
        ErrorCode.NO_MANUSCRIPT_UPLOADED,
      );
    if (upload.fields.blindedConfirmed !== 'true') {
      throw fail(
        'Author confirmation that the blinded manuscript has been prepared for anonymous review is required.',
      );
    }
    if (!rebuttal)
      throw fail('A point-by-point response letter is required.', ErrorCode.NO_MANUSCRIPT_UPLOADED);
    if (changeSummary.length < MIN_CHANGE_SUMMARY) {
      throw fail(`The change summary must be at least ${MIN_CHANGE_SUMMARY} characters long.`);
    }

    const versionId = crypto.randomUUID();
    let stored: StoredFileResult | null = null;

    try {
      stored = await FileStorageService.saveManuscript(
        paperId,
        versionId,
        manuscript.buffer,
        manuscript.originalName,
        blinded.buffer,
        blinded.originalName,
        { buffer: rebuttal.buffer, originalName: rebuttal.originalName },
      );
      const files = stored;

      const result = await prisma.$transaction(async (tx) => {
        const locked = await PaperStatusService.lock(tx, paperId);
        if (locked.status !== PaperStatus.REVISION_REQUIRED) {
          throw new AppError(
            `A revision can only be submitted after the editors request one (current status: ${locked.status}).`,
            HttpStatus.CONFLICT,
            ErrorCode.REVISION_NOT_REQUESTED,
          );
        }

        const latest = await tx.paperVersion.findFirstOrThrow({
          where: { paperId },
          orderBy: { versionNumber: 'desc' },
        });
        const version = await tx.paperVersion.create({
          data: {
            id: versionId,
            paperId,
            versionNumber: latest.versionNumber + 1,
            manuscriptFileKey: files.manuscriptFileKey,
            blindedFileKey: files.blindedFileKey,
            blindedScrubVerifiedAt: files.blindedScrubVerifiedAt ?? null,
            rebuttalFileKey: files.rebuttalFileKey ?? null,
            changeSummary,
            fileSizeBytes: files.fileSizeBytes,
            fileChecksum: files.fileChecksum,
            isLocked: true, // immutable from the moment it exists
          },
        });

        const submittedAt = new Date();
        const isLate = locked.revisionDeadline ? submittedAt > locked.revisionDeadline : false;
        await PaperStatusService.transition(tx, paperId, PaperStatus.REVISION_SUBMITTED, {
          userId,
          role: UserRole.AUTHOR,
          reason: `Version ${version.versionNumber} submitted`,
          data: { currentVersion: version.versionNumber, revisionDeadline: null },
          details: { versionNumber: version.versionNumber, isLate },
          meta,
        });

        await AuditService.record(tx, {
          userId,
          userRole: UserRole.AUTHOR,
          action: 'REVISION_SUBMITTED',
          entityType: 'PaperVersion',
          entityId: version.id,
          details: {
            paperId,
            paperCode: locked.paperCode,
            versionNumber: version.versionNumber,
            fileChecksum: files.fileChecksum,
            isLate,
            blindedMetadataScrubbed: files.blindedScrubVerifiedAt ? true : null,
          },
          ...meta,
        });
        await AuditService.record(tx, {
          userId,
          userRole: UserRole.AUTHOR,
          action: 'BLINDED_MANUSCRIPT_CONFIRMED',
          entityType: 'Paper',
          entityId: paperId,
          details: {
            versionNumber: version.versionNumber,
            versionId: version.id,
            confirmedAt: submittedAt.toISOString(),
          },
          ...meta,
        });

        await NotificationService.notifyAdmins(tx, {
          type: NotificationType.REVISION_SUBMITTED,
          title: 'Revision submitted',
          message: `${locked.paperCode} — version ${version.versionNumber} was submitted${isLate ? ' after the revision deadline' : ''}. Choose a re-review or decide directly.`,
          actionUrl: `/admin/papers/${paperId}`,
        });

        const author = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: { email: true, authorProfile: { select: { firstName: true, lastName: true } } },
        });
        return {
          version,
          submittedAt,
          mail: {
            to: author.email,
            name: personName(author.authorProfile, author.email),
            paperCode: locked.paperCode,
            title: locked.title,
            versionNumber: version.versionNumber,
            paperId,
          },
        };
      });

      try {
        await notificationEmails.revisionReceived(result.mail.to, result.mail.name, result.mail);
      } catch (error) {
        console.error('Revision confirmation email failed:', error);
      }

      return {
        ...toVersionDTO(result.version, files.warnings),
        paperStatus: PaperStatus.REVISION_SUBMITTED,
        submittedAt: result.submittedAt.toISOString(),
      };
    } catch (error) {
      if (stored) {
        await FileStorageService.cleanupFiles(
          stored.manuscriptFileKey,
          stored.blindedFileKey,
          stored.rebuttalFileKey,
        );
      }
      if (error instanceof BlindedFileRejectedError) {
        await recordBlindedRejection(
          error,
          userId,
          paperId,
          paper.paperCode,
          'REVISION_UPLOAD',
          meta,
        );
      }
      if (error instanceof AppError) throw error;
      console.error('Unexpected failure while submitting a revision:', error);
      throw new AppError(
        'The revision could not be stored. Please try again.',
        HttpStatus.INTERNAL_SERVER_ERROR,
        ErrorCode.INTERNAL_SERVER_ERROR,
      );
    }
  }
}

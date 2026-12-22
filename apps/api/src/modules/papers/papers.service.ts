import {
  NotificationType,
  Paper,
  PaperStatus,
  SubmissionTarget,
  UserRole,
  type Prisma,
} from '@prisma/client';
import { prisma } from '../../db/client.js';
import { PapersRepository, ListPapersParams, PaperWithRelations } from './papers.repository.js';
import { FileStorageService } from './file-storage.service.js';
import {
  CreatePaperPayload,
  PaperDTO,
  SubmissionValidationResult,
  UpdatePaperPayload,
} from '@journal/shared-types';
import { AppError } from '../../middlewares/error.middleware.js';
import { HttpStatus, ErrorCode } from '../../constants/http.constants.js';
import { notificationEmails } from '../../services/email/notification-emails.js';
import { AuditService } from '../audit/audit.service.js';
import { buildChecklist } from './submission-checklist.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { ConferenceCodeService } from '../conferences/conference-code.service.js';
import { assertConferenceSubmittable } from '../conferences/conference-submission-guard.js';
import { conferenceNotFound } from '../conferences/common.js';
import { DEFAULT_JOURNAL_SLUG } from '../journals/default-journal.js';
import { JournalCodeService } from '../journals/journal-code.service.js';
import { journalNotFound } from '../journals/common.js';
import {
  assertJournalSubmittable,
  assertJournalSubmittableAtSubmit,
} from '../journals/journal-submission-guard.js';

/** Resolved target of a CONFERENCE submission, looked up once and reused by createDraft and submitPaper. */
interface ResolvedConferenceTarget {
  conferenceId: string;
  trackId: string;
  conferenceSequence: number;
  paperCode: string;
}

export class PapersService {
  /** Looks up and validates the conference+track named in a CONFERENCE draft payload, under the conference lock. */
  private static async resolveConferenceTarget(
    tx: Prisma.TransactionClient,
    payload: { conferenceSlug?: string; trackId?: string },
    userId: string,
  ): Promise<ResolvedConferenceTarget> {
    if (!payload.conferenceSlug || !payload.trackId) {
      throw new AppError(
        'A conference and track are required for a conference submission.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
      );
    }
    const conference = await tx.conference.findUnique({ where: { slug: payload.conferenceSlug } });
    if (!conference) throw conferenceNotFound();
    const track = await tx.conferenceTrack.findUnique({ where: { id: payload.trackId } });
    await assertConferenceSubmittable(tx, conference, track, userId);
    const { paperCode, sequence } = await ConferenceCodeService.generateCode(tx, conference);
    return {
      conferenceId: conference.id,
      trackId: track!.id,
      conferenceSequence: sequence,
      paperCode,
    };
  }

  static async createDraft(userId: string, payload: CreatePaperPayload): Promise<PaperDTO> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { isEmailVerified: true },
    });

    if (!user?.isEmailVerified) {
      throw new AppError(
        'Email verification is required before initiating manuscript submissions.',
        HttpStatus.FORBIDDEN,
        ErrorCode.EMAIL_VERIFICATION_REQUIRED,
      );
    }

    const target = payload.submissionTarget ?? SubmissionTarget.JOURNAL;
    if (
      target === SubmissionTarget.JOURNAL &&
      !payload.subjectCategory &&
      !payload.subjectCategoryId
    ) {
      throw new AppError(
        'Subject category is required.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
      );
    }

    const paper = await prisma.$transaction(async (tx) => {
      let paperCode: string;
      let journalId: string | undefined;
      let conferenceId: string | undefined;
      let trackId: string | undefined;
      let conferenceSequence: number | undefined;

      if (target === SubmissionTarget.CONFERENCE) {
        const resolved = await this.resolveConferenceTarget(tx, payload, userId);
        paperCode = resolved.paperCode;
        conferenceId = resolved.conferenceId;
        trackId = resolved.trackId;
        conferenceSequence = resolved.conferenceSequence;
      } else {
        const journal = payload.journalId
          ? await tx.journal.findUnique({ where: { id: payload.journalId } })
          : await tx.journal.findUnique({ where: { slug: DEFAULT_JOURNAL_SLUG } });
        if (!journal) throw journalNotFound();
        await assertJournalSubmittable(tx, journal, {
          requestedIssueId: payload.requestedIssueId,
          subjectCategoryId: payload.subjectCategoryId,
        });
        paperCode = await JournalCodeService.generateCode(tx, journal);
        journalId = journal.id;
      }

      // Insert Paper draft
      const created = await PapersRepository.createPaper(
        userId,
        {
          title: payload.title,
          abstract: payload.abstract,
          subjectCategory: target === SubmissionTarget.JOURNAL ? payload.subjectCategory : null,
          keywords: payload.keywords,
          submissionTarget: target,
          journalId,
          requestedIssueId:
            target === SubmissionTarget.JOURNAL ? payload.requestedIssueId : undefined,
          subjectCategoryId:
            target === SubmissionTarget.JOURNAL ? payload.subjectCategoryId : undefined,
          conferenceId,
          trackId,
          conferenceSequence,
        },
        paperCode,
        tx,
      );

      // Write AuditLog
      await tx.auditLog.create({
        data: {
          userId,
          userRole: UserRole.AUTHOR,
          action: 'PAPER_DRAFT_CREATED',
          entityType: 'Paper',
          entityId: created.id,
          details: {
            paperCode,
            title: created.title,
            submissionTarget: target,
          },
        },
      });

      return created;
    });

    return this.toDTO(paper);
  }

  static async getPaper(paperId: string, userId: string): Promise<PaperDTO> {
    const paper = await PapersRepository.findById(paperId);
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
    return this.toDTO(paper);
  }

  static async listPapers(params: ListPapersParams) {
    return PapersRepository.listByOwner(params);
  }

  static async updateDraft(
    paperId: string,
    userId: string,
    payload: UpdatePaperPayload,
  ): Promise<PaperDTO> {
    const paper = await PapersRepository.findById(paperId);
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
    if (paper.status !== PaperStatus.DRAFT) {
      throw new AppError(
        `Cannot edit manuscript: Paper is in status ${paper.status}`,
        HttpStatus.CONFLICT,
        ErrorCode.PAPER_STATUS_CONFLICT,
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      // Row lock
      await tx.$executeRaw`SELECT 1 FROM "Paper" WHERE id = ${paperId} FOR UPDATE`;

      const data: Prisma.PaperUncheckedUpdateInput = {
        title: payload.title,
        abstract: payload.abstract,
        subjectCategory: payload.subjectCategory,
        keywords: payload.keywords,
      };
      // JOURNAL only (AGENTS.md §3.6, chunk 4): re-check the journal is still active on every save, and
      // validate a changed issue/category before writing it — the same soft check createDraft runs.
      if (paper.submissionTarget === SubmissionTarget.JOURNAL && paper.journalId) {
        const journal = await tx.journal.findUniqueOrThrow({ where: { id: paper.journalId } });
        await assertJournalSubmittable(tx, journal, {
          requestedIssueId: payload.requestedIssueId ?? undefined,
          subjectCategoryId: payload.subjectCategoryId,
        });
        if (payload.requestedIssueId !== undefined)
          data.requestedIssueId = payload.requestedIssueId;
        if (payload.subjectCategoryId !== undefined)
          data.subjectCategoryId = payload.subjectCategoryId;
      }

      const p = await PapersRepository.updatePaper(paperId, data, tx);

      await tx.auditLog.create({
        data: {
          userId,
          userRole: UserRole.AUTHOR,
          action: 'PAPER_METADATA_UPDATED',
          entityType: 'Paper',
          entityId: paperId,
          details: {
            paperCode: p.paperCode,
            updatedFields: Object.keys(payload),
          },
        },
      });

      return p;
    });

    return this.toDTO(updated);
  }

  static async deleteDraft(paperId: string, userId: string): Promise<void> {
    const paper = await PapersRepository.findById(paperId);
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
    if (paper.status !== PaperStatus.DRAFT) {
      throw new AppError(
        `Cannot delete manuscript: Only DRAFT manuscripts can be deleted. Current status: ${paper.status}`,
        HttpStatus.CONFLICT,
        ErrorCode.PAPER_STATUS_CONFLICT,
      );
    }

    // Ensure no locked versions exist
    const hasLockedVersions = paper.versions.some((v) => v.isLocked);
    if (hasLockedVersions) {
      throw new AppError(
        'Cannot delete draft containing locked versions.',
        HttpStatus.CONFLICT,
        ErrorCode.PAPER_STATUS_CONFLICT,
      );
    }

    // Collect keys to cleanup after transaction commits
    const filesToCleanup: { manuscriptFileKey?: string | null; blindedFileKey?: string | null }[] =
      paper.versions.map((v) => ({
        manuscriptFileKey: v.manuscriptFileKey,
        blindedFileKey: v.blindedFileKey,
      }));

    await prisma.$transaction(async (tx) => {
      // 1. Acquire row lock on Paper
      await tx.$executeRaw`SELECT 1 FROM "Paper" WHERE id = ${paperId} FOR UPDATE`;

      // 2. Delete unlocked PaperVersion records first to satisfy foreign key (Restrict)
      await tx.paperVersion.deleteMany({
        where: { paperId, isLocked: false },
      });

      // 3. Delete Paper record (authors cascade)
      await PapersRepository.deletePaper(paperId, tx);

      // 4. Audit Log
      await tx.auditLog.create({
        data: {
          userId,
          userRole: UserRole.AUTHOR,
          action: 'PAPER_DRAFT_DELETED',
          entityType: 'Paper',
          entityId: paperId,
          details: {
            paperCode: paper.paperCode,
            title: paper.title,
          },
        },
      });
    });

    // 5. Cleanup physical files safely post-commit
    for (const f of filesToCleanup) {
      await FileStorageService.cleanupFiles(f.manuscriptFileKey, f.blindedFileKey);
    }
  }

  static async validateSubmission(
    paperId: string,
    userId: string,
  ): Promise<SubmissionValidationResult> {
    const paper = await PapersRepository.findById(paperId);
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

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { isEmailVerified: true, email: true },
    });

    const isConference = paper.submissionTarget === SubmissionTarget.CONFERENCE;
    const hasTitle = Boolean(paper.title && paper.title.trim().length >= 10);
    const hasAbstract = Boolean(paper.abstract && paper.abstract.trim().length >= 50);
    // JOURNAL only; a CONFERENCE paper uses its track instead (hasTrack), never blocking on subjectCategory.
    // Either the legacy free text or the structured subjectCategoryId satisfies this, never both required.
    const hasSubjectCategory = isConference
      ? true
      : Boolean(
          (paper.subjectCategory && paper.subjectCategory.trim().length >= 2) ||
          paper.subjectCategoryId,
        );
    // CONFERENCE only; a JOURNAL paper has no track, never blocking on it.
    const hasTrack = isConference ? Boolean(paper.trackId) : true;
    const hasKeywords = Boolean(paper.keywords && paper.keywords.length >= 1);
    const hasAtLeastOneAuthor = Boolean(paper.authors && paper.authors.length >= 1);
    const hasCorrespondingAuthor = Boolean(
      paper.authors && paper.authors.some((a) => a.isCorresponding),
    );
    const latestVersion = paper.versions && paper.versions.length >= 1 ? paper.versions[0] : null;
    // Rule 8: the blinded copy only counts once it has passed the anonymisation check.
    const hasManuscriptFile = Boolean(
      latestVersion &&
      latestVersion.manuscriptFileKey &&
      latestVersion.blindedFileKey &&
      latestVersion.blindedScrubVerifiedAt,
    );
    const emailVerified = Boolean(user?.isEmailVerified);
    const isDraft = paper.status === PaperStatus.DRAFT;

    const blockers: string[] = [];
    if (!hasTitle) blockers.push('Title must be at least 10 characters long.');
    if (!hasAbstract) blockers.push('Abstract must be at least 50 characters long.');
    if (!hasSubjectCategory) blockers.push('Subject category is required.');
    if (!hasTrack) blockers.push('A conference track is required.');
    if (!hasKeywords) blockers.push('At least one keyword is required.');
    if (!hasAtLeastOneAuthor)
      blockers.push('At least one author must be added to the author roster.');
    if (!hasCorrespondingAuthor)
      blockers.push('Exactly one author must be designated as the Corresponding Author.');
    if (!hasManuscriptFile)
      blockers.push(
        latestVersion?.blindedFileKey && !latestVersion.blindedScrubVerifiedAt
          ? 'The blinded manuscript has not passed the anonymity check. Upload the blinded file again.'
          : 'Both original and blinded manuscript documents (PDF or DOCX) must be uploaded.',
      );
    if (!emailVerified) blockers.push('Your email address must be verified before submitting.');
    if (!isDraft) blockers.push(`Manuscript is already submitted (Status: ${paper.status}).`);

    const isReadyToSubmit = blockers.length === 0;
    const checks = {
      hasTitle,
      hasAbstract,
      hasSubjectCategory,
      hasTrack,
      hasKeywords,
      hasAtLeastOneAuthor,
      hasCorrespondingAuthor,
      hasManuscriptFile,
      emailVerified,
      isDraft,
    };
    const { items, advisories } = buildChecklist({
      checks,
      abstract: paper.abstract ?? '',
      keywords: paper.keywords ?? [],
      roster: (paper.authors ?? []).map((a) => ({ userId: a.userId, email: a.email })),
      submitter: { id: userId, email: user?.email ?? '' },
      isConference,
    });

    // Warn, never block (docs/CONFERENCE_DESIGN.md §3.8): the same author's manuscript checksum already used
    // in another of their own submissions. Never reveals the other paper beyond "you have submitted this before".
    if (latestVersion?.fileChecksum) {
      const duplicate = await prisma.paperVersion.findFirst({
        where: {
          fileChecksum: latestVersion.fileChecksum,
          paper: { submittingUserId: userId, id: { not: paperId } },
        },
        select: { id: true },
      });
      if (duplicate) {
        advisories.push({
          id: 'DUPLICATE_MANUSCRIPT_HASH',
          label: 'Duplicate manuscript file',
          detail: 'You have submitted this exact file before, in another submission of yours.',
          fixStep: 3,
        });
      }
    }

    return { isReadyToSubmit, checks, blockers, items, advisories };
  }

  static async submitPaper(paperId: string, userId: string, meta: RequestMeta = {}) {
    const outcome = await prisma.$transaction(async (tx) => {
      // 1. Row-level lock on paper
      const paper = await PapersRepository.findByIdForUpdate(paperId, tx);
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
      if (paper.status !== PaperStatus.DRAFT) {
        throw new AppError(
          `Manuscript has already been submitted. Current status: ${paper.status}`,
          HttpStatus.CONFLICT,
          ErrorCode.SUBMISSION_ALREADY_SUBMITTED,
        );
      }

      // Check author user email verification
      const submittingUser = await tx.user.findUnique({
        where: { id: userId },
        select: {
          isEmailVerified: true,
          email: true,
          authorProfile: { select: { firstName: true, lastName: true } },
        },
      });
      if (!submittingUser?.isEmailVerified) {
        throw new AppError(
          'Email verification is required before manuscript submission.',
          HttpStatus.FORBIDDEN,
          ErrorCode.EMAIL_VERIFICATION_REQUIRED,
        );
      }

      // Full 9-point submission pre-validation inside transaction
      if (!paper.title || paper.title.trim().length < 10) {
        throw new AppError(
          'Title must be at least 10 characters long.',
          HttpStatus.UNPROCESSABLE_ENTITY,
          ErrorCode.UNPROCESSABLE_ENTITY,
        );
      }
      if (!paper.abstract || paper.abstract.trim().length < 50) {
        throw new AppError(
          'Abstract must be at least 50 characters long.',
          HttpStatus.UNPROCESSABLE_ENTITY,
          ErrorCode.UNPROCESSABLE_ENTITY,
        );
      }
      const isConference = paper.submissionTarget === SubmissionTarget.CONFERENCE;
      const hasSubjectCategory =
        (paper.subjectCategory && paper.subjectCategory.trim().length >= 2) ||
        paper.subjectCategoryId;
      if (!isConference && !hasSubjectCategory) {
        throw new AppError(
          'Subject category is required.',
          HttpStatus.UNPROCESSABLE_ENTITY,
          ErrorCode.UNPROCESSABLE_ENTITY,
        );
      }
      let conferenceName: string | undefined;
      if (isConference) {
        // Re-checked at submit time, not only at draft creation (docs/CONFERENCE_DESIGN.md §0.E): the
        // conference may have closed, the track been deactivated, or the deadline passed since the draft began.
        const conference = await tx.conference.findUnique({ where: { id: paper.conferenceId! } });
        if (!conference) throw conferenceNotFound();
        const track = await tx.conferenceTrack.findUnique({ where: { id: paper.trackId! } });
        await assertConferenceSubmittable(tx, conference, track, userId);
        conferenceName = conference.name;
      } else if (paper.journalId) {
        // Re-checked authoritatively at submit time, not only at draft save (design §4.5): the journal may
        // have been archived, or the requested issue released, since the draft was last saved.
        const journal = await tx.journal.findUniqueOrThrow({ where: { id: paper.journalId } });
        await assertJournalSubmittableAtSubmit(tx, journal, {
          requestedIssueId: paper.requestedIssueId,
          subjectCategoryId: paper.subjectCategoryId,
        });
      }
      if (!paper.keywords || paper.keywords.length < 1) {
        throw new AppError(
          'At least one keyword is required.',
          HttpStatus.UNPROCESSABLE_ENTITY,
          ErrorCode.UNPROCESSABLE_ENTITY,
        );
      }
      if (!paper.authors || paper.authors.length === 0) {
        throw new AppError(
          'At least one author must be added to the author roster.',
          HttpStatus.UNPROCESSABLE_ENTITY,
          ErrorCode.UNPROCESSABLE_ENTITY,
        );
      }
      const correspondingAuthors = paper.authors.filter((a) => a.isCorresponding);
      if (correspondingAuthors.length !== 1) {
        throw new AppError(
          'Exactly one designated corresponding author is required before submission.',
          HttpStatus.UNPROCESSABLE_ENTITY,
          ErrorCode.NO_CORRESPONDING_AUTHOR,
        );
      }
      const corresponding = correspondingAuthors[0];

      if (!paper.versions || paper.versions.length === 0) {
        throw new AppError(
          'A manuscript file must be uploaded before submission.',
          HttpStatus.UNPROCESSABLE_ENTITY,
          ErrorCode.NO_MANUSCRIPT_UPLOADED,
        );
      }

      const latestVersion = paper.versions[0];
      if (!latestVersion.manuscriptFileKey || !latestVersion.blindedFileKey) {
        throw new AppError(
          'Both original and blinded manuscript files must be uploaded before submission.',
          HttpStatus.UNPROCESSABLE_ENTITY,
          ErrorCode.NO_MANUSCRIPT_UPLOADED,
        );
      }
      if (!latestVersion.blindedScrubVerifiedAt) {
        throw new AppError(
          'The blinded manuscript has not passed the anonymity check, so the paper cannot be submitted. Upload the blinded file again.',
          HttpStatus.UNPROCESSABLE_ENTITY,
          ErrorCode.BLINDED_FILE_NOT_ANONYMISABLE,
        );
      }
      if (isConference) {
        // Block: the same author cannot submit the same manuscript file twice to the same conference.
        const duplicate = await tx.paperVersion.findFirst({
          where: {
            fileChecksum: latestVersion.fileChecksum,
            paper: {
              submittingUserId: userId,
              conferenceId: paper.conferenceId,
              id: { not: paperId },
            },
          },
          select: { id: true },
        });
        if (duplicate) {
          throw new AppError(
            'You have already submitted this exact manuscript file to this conference.',
            HttpStatus.CONFLICT,
            ErrorCode.CONFERENCE_DUPLICATE_SUBMISSION,
          );
        }
      }

      const submittedAt = new Date();

      // 2. Update Paper status
      const updated = await tx.paper.update({
        where: { id: paperId },
        data: {
          status: PaperStatus.SUBMITTED,
          submittedAt,
        },
      });

      // 3. Lock only UNLOCKED versions (avoids trg_guard_paper_version trigger violation on already-locked records)
      await tx.paperVersion.updateMany({
        where: { paperId, isLocked: false },
        data: { isLocked: true },
      });

      // 4. System Audit Log
      await tx.auditLog.create({
        data: {
          userId,
          userRole: UserRole.AUTHOR,
          action: 'PAPER_SUBMITTED',
          entityType: 'Paper',
          entityId: paperId,
          details: {
            paperCode: paper.paperCode,
            title: paper.title,
            authorsCount: paper.authors.length,
            correspondingAuthor: corresponding.email,
            versionCount: paper.versions.length,
          },
        },
      });

      // 5. In-App Notifications
      // For author:
      await tx.notification.create({
        data: {
          userId,
          type: NotificationType.PAPER_SUBMITTED,
          title: 'Manuscript Submitted Successfully',
          message: `Your manuscript "${paper.title}" (${paper.paperCode}) has been received for editorial screening.`,
          actionUrl: `/author/papers/${paperId}`,
        },
      });

      // For all administrators:
      const adminUsers = await tx.user.findMany({
        where: { role: UserRole.ADMIN, isActive: true },
        select: { id: true },
      });

      for (const admin of adminUsers) {
        await tx.notification.create({
          data: {
            userId: admin.id,
            type: NotificationType.PAPER_SUBMITTED,
            title: 'New Manuscript Submitted',
            message: `Manuscript ${paper.paperCode} "${paper.title}" submitted by ${corresponding.firstName} ${corresponding.lastName}.`,
            actionUrl: `/admin/papers/${paperId}`,
          },
        });
      }

      return {
        result: {
          paperCode: updated.paperCode,
          status: updated.status,
          submittedAt: submittedAt.toISOString(),
        },
        mail: {
          to: submittingUser.email,
          name:
            [submittingUser.authorProfile?.firstName, submittingUser.authorProfile?.lastName]
              .filter(Boolean)
              .join(' ') || submittingUser.email,
          paperCode: updated.paperCode,
          title: paper.title,
          paperId,
          conferenceName,
        },
      };
    });

    await this.dispatchSubmissionConfirmation(outcome.mail, userId, meta);
    return outcome.result;
  }

  /**
   * Sends the submission confirmation AFTER the transaction has committed. A transport failure never
   * rolls back a valid submission; it is recorded in the audit trail instead.
   */
  private static async dispatchSubmissionConfirmation(
    mail: {
      to: string;
      name: string;
      paperCode: string;
      title: string;
      paperId: string;
      conferenceName?: string;
    },
    userId: string,
    meta: RequestMeta,
  ): Promise<void> {
    try {
      const sent = await notificationEmails.submissionReceived(mail.to, mail.name, {
        paperCode: mail.paperCode,
        title: mail.title,
        paperId: mail.paperId,
        conferenceName: mail.conferenceName,
      });
      if (sent.success) return;
      await AuditService.record(prisma, {
        userId,
        userRole: UserRole.AUTHOR,
        action: 'SUBMISSION_EMAIL_DELIVERY_FAILED',
        entityType: 'Paper',
        entityId: mail.paperId,
        details: {
          paperCode: mail.paperCode,
          reason: sent.error ?? 'Email transport rejected message',
        },
        ...meta,
      });
    } catch (error) {
      console.error('Submission confirmation email failed unexpectedly:', error);
    }
  }

  static async getDashboardMetrics(userId: string) {
    return PapersRepository.getDashboardMetrics(userId);
  }

  private static toDTO(
    p: Paper &
      Partial<
        Pick<
          PaperWithRelations,
          'authors' | 'versions' | 'conference' | 'track' | 'journal' | 'subjectCategoryRef'
        >
      >,
  ): PaperDTO {
    return {
      id: p.id,
      paperNumber: p.paperNumber,
      paperCode: p.paperCode,
      submittingUserId: p.submittingUserId,
      title: p.title,
      abstract: p.abstract,
      subjectCategory: p.subjectCategoryRef?.name ?? p.subjectCategory,
      keywords: p.keywords,
      status: p.status,
      reviewPath: p.reviewPath,
      submissionTarget: p.submissionTarget,
      conference: p.conference ?? null,
      track: p.track ?? null,
      journal: p.journal ?? null,
      requestedIssueId: p.requestedIssueId ?? null,
      subjectCategoryId: p.subjectCategoryId ?? null,
      currentVersion: p.currentVersion,
      submittedAt: p.submittedAt ? new Date(p.submittedAt).toISOString() : null,
      createdAt: new Date(p.createdAt).toISOString(),
      updatedAt: new Date(p.updatedAt).toISOString(),
      screeningNotes: p.screeningNotes ?? null,
      revisionDeadline: p.revisionDeadline ? new Date(p.revisionDeadline).toISOString() : null,
      withdrawalReason: p.withdrawalReason ?? null,
      withdrawalRequestedAt: p.withdrawalRequestedAt
        ? new Date(p.withdrawalRequestedAt).toISOString()
        : null,
      authors: p.authors?.map((a) => ({
        id: a.id,
        paperId: a.paperId,
        userId: a.userId,
        authorOrder: a.authorOrder,
        firstName: a.firstName,
        lastName: a.lastName,
        email: a.email,
        affiliation: a.affiliation,
        country: a.country,
        orcid: a.orcid,
        isCorresponding: a.isCorresponding,
      })),
      versions: p.versions?.map((v) => ({
        id: v.id,
        paperId: v.paperId,
        versionNumber: v.versionNumber,
        fileSizeBytes: v.fileSizeBytes.toString(),
        fileChecksum: v.fileChecksum,
        isLocked: v.isLocked,
        changeSummary: v.changeSummary,
        createdAt: new Date(v.createdAt).toISOString(),
        hasBlindedManuscript: Boolean(v.blindedFileKey),
        hasRebuttalLetter: Boolean(v.rebuttalFileKey),
      })),
    };
  }
}

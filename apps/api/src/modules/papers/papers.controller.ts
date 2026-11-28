import { Request, Response, NextFunction } from 'express';
import { requireUser } from '../../middlewares/authenticate.js';
import { PapersService } from './papers.service.js';
import { PaperAuthorsService } from './paper-authors.service.js';
import { PaperVersionsService } from './paper-versions.service.js';
import {
  createPaperSchema,
  updatePaperSchema,
  createPaperAuthorSchema,
  updatePaperAuthorSchema,
  listPapersQuerySchema,
} from './validations/paper.validation.js';
import { HttpStatus, ErrorCode } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { UploadRequest } from '../../middlewares/file-upload.middleware.js';
import { getRequestMeta } from '../../utils/request-meta.js';
import { sanitizeText } from '../../utils/sanitize.js';
import { streamFile } from '../../utils/stream-file.js';
import type { DownloadVariant } from './paper-versions.service.js';
import { PaperRevisionsService } from './paper-revisions.service.js';
import { PaperWithdrawalService } from './paper-withdrawal.service.js';
import { AuthorFeedbackService } from './author-feedback.service.js';
import { RevisionComparisonService } from './revision-comparison.service.js';
import { DecisionLetterService } from './decision-letter.service.js';

export class PapersController {
  // ==================== Paper Core ====================

  public static async createDraft(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = requireUser(req).id;
      const validated = createPaperSchema.parse(req.body);
      const paper = await PapersService.createDraft(userId, validated);

      res.status(HttpStatus.CREATED).json({
        success: true,
        message: 'Draft manuscript created successfully.',
        data: paper,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async listPapers(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = requireUser(req).id;
      const query = listPapersQuerySchema.parse(req.query);
      const result = await PapersService.listPapers({
        userId,
        status: query.status,
        submissionTarget: query.submissionTarget,
        page: query.page,
        pageSize: query.pageSize,
        sortBy: query.sortBy,
        sortOrder: query.sortOrder,
      });

      res.status(HttpStatus.OK).json({
        success: true,
        data: result.papers,
        meta: {
          page: result.page,
          pageSize: result.pageSize,
          totalCount: result.totalCount,
          totalPages: result.totalPages,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  public static async getPaper(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = requireUser(req).id;
      const paper = await PapersService.getPaper(req.params.paperId, userId);

      res.status(HttpStatus.OK).json({
        success: true,
        data: paper,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async updateDraft(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = requireUser(req).id;
      const validated = updatePaperSchema.parse(req.body);
      const updated = await PapersService.updateDraft(req.params.paperId, userId, validated);

      res.status(HttpStatus.OK).json({
        success: true,
        message: 'Draft manuscript updated successfully.',
        data: updated,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async deleteDraft(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = requireUser(req).id;
      await PapersService.deleteDraft(req.params.paperId, userId);

      res.status(HttpStatus.OK).json({
        success: true,
        message: 'Draft manuscript deleted successfully.',
      });
    } catch (error) {
      next(error);
    }
  }

  public static async getDashboardMetrics(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const userId = requireUser(req).id;
      const metrics = await PapersService.getDashboardMetrics(userId);

      res.status(HttpStatus.OK).json({
        success: true,
        data: metrics,
      });
    } catch (error) {
      next(error);
    }
  }

  // ==================== Co-Author Roster ====================

  public static async listAuthors(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = requireUser(req).id;
      const authors = await PaperAuthorsService.listAuthors(req.params.paperId, userId);

      res.status(HttpStatus.OK).json({
        success: true,
        data: authors,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async addAuthor(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = requireUser(req).id;
      const validated = createPaperAuthorSchema.parse(req.body);
      const author = await PaperAuthorsService.addAuthor(req.params.paperId, userId, validated);

      res.status(HttpStatus.CREATED).json({
        success: true,
        message: 'Co-author added successfully.',
        data: author,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async updateAuthor(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = requireUser(req).id;
      const validated = updatePaperAuthorSchema.parse(req.body);
      const updated = await PaperAuthorsService.updateAuthor(
        req.params.paperId,
        req.params.authorId,
        userId,
        validated,
      );

      res.status(HttpStatus.OK).json({
        success: true,
        message: 'Co-author updated successfully.',
        data: updated,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async removeAuthor(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = requireUser(req).id;
      await PaperAuthorsService.removeAuthor(req.params.paperId, req.params.authorId, userId);

      res.status(HttpStatus.OK).json({
        success: true,
        message: 'Co-author removed successfully.',
      });
    } catch (error) {
      next(error);
    }
  }

  public static async setCorrespondingAuthor(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const userId = requireUser(req).id;
      const updatedAuthors = await PaperAuthorsService.setCorrespondingAuthor(
        req.params.paperId,
        req.params.authorId,
        userId,
      );

      res.status(HttpStatus.OK).json({
        success: true,
        message: 'Corresponding author designated successfully.',
        data: updatedAuthors,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async reorderAuthors(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const userId = requireUser(req).id;
      const authors = await PaperAuthorsService.reorderAuthors(
        req.params.paperId,
        userId,
        req.body.authorIds,
      );
      res.status(HttpStatus.OK).json({
        success: true,
        message: 'Co-author order updated successfully.',
        data: authors,
      });
    } catch (error) {
      next(error);
    }
  }

  // ==================== Manuscript File Management ====================

  public static async uploadManuscript(
    req: UploadRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const userId = requireUser(req).id;
      const upload = req.upload;
      const manuscript = upload?.files.manuscript;
      if (!upload || !manuscript) {
        throw new AppError(
          'No manuscript file uploaded under field "manuscript" or "file".',
          HttpStatus.BAD_REQUEST,
          ErrorCode.NO_MANUSCRIPT_UPLOADED,
        );
      }

      const blinded = upload.files.blindedManuscript;
      if (blinded && upload.fields.blindedConfirmed !== 'true') {
        throw new AppError(
          'Author confirmation that the blinded manuscript has been prepared for anonymous review is required and must be affirmatively set to "true".',
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
        );
      }

      const changeSummary = upload.fields.changeSummary
        ? sanitizeText(upload.fields.changeSummary).slice(0, 2000)
        : undefined;

      const version = await PaperVersionsService.uploadManuscript(
        req.params.paperId,
        userId,
        { manuscript, blinded, blindedConfirmed: Boolean(blinded), changeSummary },
        getRequestMeta(req),
      );

      res.status(HttpStatus.CREATED).json({
        success: true,
        message: 'Manuscript document uploaded successfully.',
        data: version,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async uploadSupplementary(
    req: UploadRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const userId = requireUser(req).id;
      const file = req.upload?.files.supplementary;
      if (!file) {
        throw new AppError(
          'No file uploaded under field "supplementary".',
          HttpStatus.BAD_REQUEST,
          ErrorCode.NO_MANUSCRIPT_UPLOADED,
        );
      }
      const result = await PaperVersionsService.uploadSupplementary(
        req.params.paperId,
        userId,
        file,
        getRequestMeta(req),
      );
      res.status(HttpStatus.CREATED).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  public static async downloadSupplementary(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const user = requireUser(req);
      const fileResult = await PaperVersionsService.downloadSupplementary(
        req.params.paperId,
        req.params.versionId,
        user,
      );
      streamFile(res, next, {
        absolutePath: fileResult.filePath,
        mimeType: fileResult.mimeType,
        fileName: fileResult.fileName,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async listVersions(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = requireUser(req).id;
      const versions = await PaperVersionsService.listVersions(req.params.paperId, userId);

      res.status(HttpStatus.OK).json({
        success: true,
        data: versions,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async downloadManuscript(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const user = requireUser(req);
      if (!user) {
        throw new AppError('Unauthorized', HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED);
      }

      const variant = (req.query.file as DownloadVariant | undefined) ?? undefined;
      const fileResult = await PaperVersionsService.downloadManuscript(
        req.params.paperId,
        req.params.versionId,
        user,
        variant,
        getRequestMeta(req),
      );

      streamFile(res, next, {
        absolutePath: fileResult.filePath,
        mimeType: fileResult.mimeType,
        fileName: fileResult.fileName,
      });
    } catch (error) {
      next(error);
    }
  }

  // ==================== Revisions, Withdrawal & Feedback ====================

  public static async submitRevision(
    req: UploadRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      if (!req.upload) {
        throw new AppError(
          'No upload payload received.',
          HttpStatus.BAD_REQUEST,
          ErrorCode.BAD_REQUEST,
        );
      }
      const data = await PaperRevisionsService.submitRevision(
        req.params.paperId,
        requireUser(req).id,
        req.upload,
        getRequestMeta(req),
      );
      res
        .status(HttpStatus.CREATED)
        .json({ success: true, message: 'Revision submitted successfully.', data });
    } catch (error) {
      next(error);
    }
  }

  public static async withdraw(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await PaperWithdrawalService.requestWithdrawal(
        req.params.paperId,
        requireUser(req).id,
        req.body.reason,
        getRequestMeta(req),
      );
      res.status(HttpStatus.OK).json({ success: true, message: data.message, data });
    } catch (error) {
      next(error);
    }
  }

  public static async compareRevisions(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const data = await RevisionComparisonService.compare(
        req.params.paperId,
        requireUser(req).id,
        req.query as unknown as { from?: number; to?: number },
      );
      res.status(HttpStatus.OK).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  public static async decisionLetter(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const { round } = req.query as unknown as { round?: number };
      const file = await DecisionLetterService.build(
        req.params.paperId,
        requireUser(req).id,
        round,
        getRequestMeta(req),
      );
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
      res.setHeader('Content-Length', String(file.buffer.length));
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.status(HttpStatus.OK).end(file.buffer);
    } catch (error) {
      next(error);
    }
  }

  public static async feedback(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await AuthorFeedbackService.getFeedback(req.params.paperId, requireUser(req).id);
      res.status(HttpStatus.OK).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  public static async timeline(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await AuthorFeedbackService.getTimeline(req.params.paperId, requireUser(req).id);
      res.status(HttpStatus.OK).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  // ==================== Submission Validation & Finalization ====================

  public static async validateSubmission(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const userId = requireUser(req).id;
      const validation = await PapersService.validateSubmission(req.params.paperId, userId);

      res.status(HttpStatus.OK).json({
        success: true,
        data: validation,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async submitPaper(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = requireUser(req).id;
      const result = await PapersService.submitPaper(
        req.params.paperId,
        userId,
        getRequestMeta(req),
      );

      res.status(HttpStatus.OK).json({
        success: true,
        message: 'Manuscript submitted successfully. A confirmation email has been sent.',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }
}

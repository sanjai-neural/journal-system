import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { PapersController } from './papers.controller.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorizeRole } from '../../middlewares/authorize-role.js';
import { requireVerifiedEmail } from '../../middlewares/require-verified-email.js';
import { validateCsrf } from '../../middlewares/csrf.middleware.js';
import { asyncHandler } from '../../utils/async-handler.js';
import { sendSuccess } from '../../utils/http-response.js';
import { getRequestMeta } from '../../utils/request-meta.js';
import { verifyPaymentBody } from '../payments/payments.validation.js';
import { PaymentsService } from '../payments/payments.service.js';
import {
  handleManuscriptUpload,
  handleRevisionUpload,
  handleSupplementaryUpload,
} from '../../middlewares/file-upload.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { downloadRateLimiter, uploadRateLimiter } from '../../middlewares/rate-limit.middleware.js';
import {
  decisionLetterQuerySchema,
  downloadQuerySchema,
  paperAuthorParamsSchema,
  paperIdParamsSchema,
  paperVersionParamsSchema,
  revisionCompareQuerySchema,
  reorderAuthorsSchema,
  withdrawPaperSchema,
} from './validations/paper.validation.js';

export const papersRouter = Router();

// 1. Authenticated File Download Route (AUTHOR owner, ADMIN, or EVALUATOR bound to the round's version)
papersRouter.get(
  '/:paperId/versions/:versionId/download',
  authenticate,
  downloadRateLimiter,
  validate({ params: paperVersionParamsSchema, query: downloadQuerySchema }),
  PapersController.downloadManuscript,
);

// 2. Author-Protected Endpoints (enforce AUTHOR role and verified email where required)
const authorBaseMiddleware = [authenticate, authorizeRole(UserRole.AUTHOR)];
const verifiedAuthorMiddleware = [
  authenticate,
  authorizeRole(UserRole.AUTHOR),
  requireVerifiedEmail,
];

const paperIdParams = validate({ params: paperIdParamsSchema });
const authorParams = validate({ params: paperAuthorParamsSchema });

// Metrics
papersRouter.get('/metrics/dashboard', authorBaseMiddleware, PapersController.getDashboardMetrics);

// Paper Draft CRUD
papersRouter.post('/', verifiedAuthorMiddleware, validateCsrf, PapersController.createDraft);
papersRouter.get('/', authorBaseMiddleware, PapersController.listPapers);
papersRouter.get('/:paperId', authorBaseMiddleware, paperIdParams, PapersController.getPaper);
papersRouter.patch(
  '/:paperId',
  verifiedAuthorMiddleware,
  validateCsrf,
  paperIdParams,
  PapersController.updateDraft,
);
papersRouter.delete(
  '/:paperId',
  verifiedAuthorMiddleware,
  validateCsrf,
  paperIdParams,
  PapersController.deleteDraft,
);

// Co-Author Management
papersRouter.get(
  '/:paperId/authors',
  authorBaseMiddleware,
  paperIdParams,
  PapersController.listAuthors,
);
papersRouter.post(
  '/:paperId/authors',
  verifiedAuthorMiddleware,
  validateCsrf,
  paperIdParams,
  PapersController.addAuthor,
);
papersRouter.put(
  '/:paperId/authors/reorder',
  verifiedAuthorMiddleware,
  validateCsrf,
  validate({ params: paperIdParamsSchema, body: reorderAuthorsSchema }),
  PapersController.reorderAuthors,
);
papersRouter.patch(
  '/:paperId/authors/:authorId',
  verifiedAuthorMiddleware,
  validateCsrf,
  authorParams,
  PapersController.updateAuthor,
);
papersRouter.delete(
  '/:paperId/authors/:authorId',
  verifiedAuthorMiddleware,
  validateCsrf,
  authorParams,
  PapersController.removeAuthor,
);
papersRouter.patch(
  '/:paperId/authors/:authorId/set-corresponding',
  verifiedAuthorMiddleware,
  validateCsrf,
  authorParams,
  PapersController.setCorrespondingAuthor,
);

// Manuscript File Upload & Versions
papersRouter.post(
  '/:paperId/files',
  verifiedAuthorMiddleware,
  validateCsrf,
  uploadRateLimiter,
  paperIdParams,
  handleManuscriptUpload,
  PapersController.uploadManuscript,
);
papersRouter.get(
  '/:paperId/versions',
  authorBaseMiddleware,
  paperIdParams,
  PapersController.listVersions,
);

// Optional supplementary file on the current draft (PDF or ZIP; never shown to an evaluator)
papersRouter.post(
  '/:paperId/files/supplementary',
  verifiedAuthorMiddleware,
  validateCsrf,
  uploadRateLimiter,
  paperIdParams,
  handleSupplementaryUpload,
  PapersController.uploadSupplementary,
);
papersRouter.get(
  '/:paperId/versions/:versionId/supplementary-download',
  authenticate,
  downloadRateLimiter,
  validate({ params: paperVersionParamsSchema }),
  PapersController.downloadSupplementary,
);

// Submission Validation & Finalization
papersRouter.get(
  '/:paperId/validate',
  verifiedAuthorMiddleware,
  paperIdParams,
  PapersController.validateSubmission,
);
papersRouter.post(
  '/:paperId/submit',
  verifiedAuthorMiddleware,
  validateCsrf,
  paperIdParams,
  PapersController.submitPaper,
);

// Revisions (immutable v2+), withdrawal and author-visible feedback
papersRouter.post(
  '/:paperId/revisions',
  verifiedAuthorMiddleware,
  validateCsrf,
  uploadRateLimiter,
  paperIdParams,
  handleRevisionUpload,
  PapersController.submitRevision,
);
papersRouter.post(
  '/:paperId/withdraw',
  verifiedAuthorMiddleware,
  validateCsrf,
  validate({ params: paperIdParamsSchema, body: withdrawPaperSchema }),
  PapersController.withdraw,
);
// Publication fee: status, Razorpay's payment window, and the check afterwards
papersRouter.get(
  '/:paperId/payment',
  authorBaseMiddleware,
  paperIdParams,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await PaymentsService.forAuthor(req.params.paperId, req.user!.id));
  }),
);
papersRouter.post(
  '/:paperId/payment',
  verifiedAuthorMiddleware,
  validateCsrf,
  paperIdParams,
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await PaymentsService.checkout(req.params.paperId, req.user!.id, getRequestMeta(req)),
    );
  }),
);
papersRouter.post(
  '/:paperId/payment/verify',
  verifiedAuthorMiddleware,
  validateCsrf,
  validate({ params: paperIdParamsSchema, body: verifyPaymentBody }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await PaymentsService.verify(req.params.paperId, req.user!.id, req.body));
  }),
);
papersRouter.get(
  '/:paperId/revisions/compare',
  authorBaseMiddleware,
  validate({ params: paperIdParamsSchema, query: revisionCompareQuerySchema }),
  PapersController.compareRevisions,
);
papersRouter.get(
  '/:paperId/decision-letter',
  authorBaseMiddleware,
  downloadRateLimiter,
  validate({ params: paperIdParamsSchema, query: decisionLetterQuerySchema }),
  PapersController.decisionLetter,
);
papersRouter.get(
  '/:paperId/feedback',
  authorBaseMiddleware,
  paperIdParams,
  PapersController.feedback,
);
papersRouter.get(
  '/:paperId/timeline',
  authorBaseMiddleware,
  paperIdParams,
  PapersController.timeline,
);

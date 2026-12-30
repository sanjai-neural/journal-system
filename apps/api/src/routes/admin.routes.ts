import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { AuthController } from '../modules/auth/auth.controller.js';
import { authenticate } from '../middlewares/authenticate.js';
import { authorizeRole } from '../middlewares/authorize-role.js';
import { validateCsrf } from '../middlewares/csrf.middleware.js';
import { requireRecentStepUp } from '../middlewares/require-recent-step-up.js';
import {
  auditExportRateLimiter,
  directPublishRateLimiter,
  evaluatorInviteRateLimiter,
  uploadRateLimiter,
} from '../middlewares/rate-limit.middleware.js';
import {
  handleCameraReadyUpload,
  type UploadRequest,
} from '../middlewares/file-upload.middleware.js';
import { uuidParams, validate } from '../middlewares/validate.middleware.js';
import {
  AuditQueries,
  auditExportQuerySchema,
  auditQuerySchema,
} from '../modules/audit/audit.queries.js';
import { AuditExportService } from '../modules/audit/audit-export.service.js';
import { AnalyticsService } from '../modules/analytics/analytics.service.js';
import {
  AnalyticsDashboardService,
  analyticsDashboardQuery,
} from '../modules/analytics/analytics-dashboard.service.js';
import { adminPaymentSettingsRouter } from '../modules/payments/payment-settings.routes.js';
import { PaymentsService } from '../modules/payments/payments.service.js';
import { ReminderService } from '../modules/notifications/reminder.service.js';
import { reviewerPhotoFile } from '../modules/reviews/reviewer-photo.js';
import { streamFile } from '../utils/stream-file.js';
import { asyncHandler } from '../utils/async-handler.js';
import { getRequestMeta } from '../utils/request-meta.js';
import { sendSuccess } from '../utils/http-response.js';
import { AutomaticPublicationService } from '../modules/publications/automatic-publication.service.js';
import { automaticPublicationBody } from '../modules/publications/publications.validation.js';
import { adminPublicationsRouter } from '../modules/publications/publications.routes.js';
import { adminArchiveRouter } from '../modules/archive/archive.routes.js';
import { adminConferencesRouter } from '../modules/conferences/conferences.routes.js';
import { adminConferenceDecisionsRouter } from '../modules/conferences/conference-decisions.routes.js';
import { adminJournalsRouter } from '../modules/journals/journals.routes.js';
import { EditorialController } from '../modules/editorial/editorial.controller.js';
import {
  adminPapersQuery,
  deskScreeningBody,
  directPublishBody,
  endReviewBody,
  overrideDecisionBody,
  paperIdParams,
  renderDecisionBody,
  resolveWithdrawalBody,
  reviewsQuery,
  stageCountsQuery,
  waivePaymentBody,
} from '../modules/editorial/editorial.validation.js';
import { adminUsersRouter } from '../modules/admin-users/admin-users.routes.js';
import { twoFactorAdminRouter } from '../modules/auth/two-factor/two-factor.routes.js';
import { adminEvaluatorApplicationsRouter } from '../modules/evaluator-applications/evaluator-applications.routes.js';
import { AssignmentsController } from '../modules/assignments/assignments.controller.js';
import {
  assignEvaluatorsBody,
  assignmentIdParams,
  cancelAssignmentBody,
  continueWithPanelBody,
  evaluatorDirectoryQuery,
  evaluatorSuggestionsQuery,
  rateReviewQualityBody,
  assignSlotBody,
  replaceSlotBody,
  slotParams,
} from '../modules/assignments/assignments.validation.js';

export const adminRouter = Router();

// Enforce authentication and ADMIN role across all admin routes
adminRouter.use(authenticate, authorizeRole(UserRole.ADMIN));

// User management and the administrator's own two-factor settings
adminRouter.use(twoFactorAdminRouter);
adminRouter.use(adminUsersRouter);

// Evaluator Management
adminRouter.post(
  '/evaluators/invite',
  requireRecentStepUp(),
  validateCsrf,
  evaluatorInviteRateLimiter,
  AuthController.inviteEvaluator,
);
adminRouter.get('/evaluators/invitations', AuthController.listEvaluatorInvitations);
adminRouter.delete(
  '/evaluators/invitations/:id',
  validateCsrf,
  AuthController.revokeEvaluatorInvitation,
);

// Evaluator applications queue (approve -> normal invitation, reject -> polite e-mail)
adminRouter.use('/evaluator-applications', adminEvaluatorApplicationsRouter);

// Evaluator directory (search by discipline / keyword / availability)
adminRouter.get(
  '/evaluators',
  validate({ query: evaluatorDirectoryQuery }),
  AssignmentsController.listEvaluators,
);

adminRouter.get(
  '/evaluators/:userId/photo',
  validate({ params: uuidParams('userId') }),
  (req, res, next) => {
    reviewerPhotoFile(req.params.userId)
      .then((file) => streamFile(res, next, file))
      .catch(next);
  },
);

// ---- Submission queue & editorial screening ----
adminRouter.get('/papers', validate({ query: adminPapersQuery }), EditorialController.listPapers);
// before '/papers/:paperId', which would otherwise read "stage-counts" as an id
adminRouter.get(
  '/papers/stage-counts',
  validate({ query: stageCountsQuery }),
  EditorialController.stageCounts,
);
adminRouter.get(
  '/papers/:paperId',
  validate({ params: paperIdParams }),
  EditorialController.getPaper,
);
adminRouter.post(
  '/papers/:paperId/start-screening',
  validateCsrf,
  validate({ params: paperIdParams }),
  EditorialController.startScreening,
);
adminRouter.post(
  '/papers/:paperId/desk-screening',
  validateCsrf,
  validate({ params: paperIdParams, body: deskScreeningBody }),
  EditorialController.deskScreen,
);

// ---- Reviewer orchestration (exactly two evaluators: Slot 1 / Slot 2) ----
adminRouter.get(
  '/papers/:paperId/evaluator-candidates',
  validate({ params: paperIdParams }),
  AssignmentsController.listCandidates,
);
adminRouter.get(
  '/papers/:paperId/evaluator-suggestions',
  validate({ params: paperIdParams, query: evaluatorSuggestionsQuery }),
  AssignmentsController.suggest,
);
adminRouter.post(
  '/papers/:paperId/assignments',
  validateCsrf,
  validate({ params: paperIdParams, body: assignEvaluatorsBody }),
  AssignmentsController.assign,
);
// Evaluator continuity (docs/EVALUATOR_CONTINUITY_DESIGN.md §9.1): re-invite the existing panel.
adminRouter.post(
  '/papers/:paperId/assignments/continue',
  validateCsrf,
  validate({ params: paperIdParams, body: continueWithPanelBody }),
  AssignmentsController.continueWithPanel,
);
adminRouter.get(
  '/papers/:paperId/review-panel',
  validate({ params: paperIdParams }),
  AssignmentsController.reviewPanel,
);
adminRouter.post(
  '/papers/:paperId/assignments/slots/:slotNumber/replace',
  validateCsrf,
  validate({ params: slotParams, body: replaceSlotBody }),
  AssignmentsController.replaceSlot,
);
adminRouter.put(
  '/papers/:paperId/assignments/slots/:slotNumber',
  validateCsrf,
  validate({ params: slotParams, body: assignSlotBody }),
  AssignmentsController.assignSlot,
);
adminRouter.post(
  '/assignments/:assignmentId/cancel',
  validateCsrf,
  validate({ params: assignmentIdParams, body: cancelAssignmentBody }),
  AssignmentsController.cancel,
);
adminRouter.post(
  '/assignments/:assignmentId/resend-invitation',
  validateCsrf,
  validate({ params: assignmentIdParams }),
  AssignmentsController.resend,
);
adminRouter.put(
  '/assignments/:assignmentId/quality-rating',
  validateCsrf,
  validate({ params: assignmentIdParams, body: rateReviewQualityBody }),
  AssignmentsController.rateQuality,
);
adminRouter.post(
  '/assignments/:assignmentId/remind',
  validateCsrf,
  validate({ params: assignmentIdParams }),
  AssignmentsController.remind,
);

// ---- Decision studio, decisions & overrides ----
adminRouter.get(
  '/papers/:paperId/reviews',
  validate({ params: paperIdParams, query: reviewsQuery }),
  EditorialController.reviews,
);
adminRouter.post(
  '/papers/:paperId/decisions',
  validateCsrf,
  validate({ params: paperIdParams, body: renderDecisionBody }),
  EditorialController.renderDecision,
);
adminRouter.post(
  '/papers/:paperId/decisions/override',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: paperIdParams, body: overrideDecisionBody }),
  EditorialController.overrideDecision,
);
// ---- Editorial direct publication: acceptance without peer review (Rule 14 (b)) ----
adminRouter.post(
  '/papers/:paperId/direct-publish',
  requireRecentStepUp(),
  validateCsrf,
  directPublishRateLimiter,
  validate({ params: paperIdParams, body: directPublishBody }),
  EditorialController.directPublish,
);
adminRouter.post(
  '/papers/:paperId/editor-only-round',
  validateCsrf,
  validate({ params: paperIdParams }),
  EditorialController.editorOnlyRound,
);
adminRouter.post(
  '/papers/:paperId/withdrawal',
  validateCsrf,
  validate({ params: paperIdParams, body: resolveWithdrawalBody }),
  EditorialController.resolveWithdrawal,
);
// Admin end/decline at any stage (docs/EVALUATOR_CONTINUITY_DESIGN.md §5).
adminRouter.post(
  '/papers/:paperId/decisions/end',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: paperIdParams, body: endReviewBody }),
  EditorialController.endReview,
);

// ---- Publication fees ----
adminRouter.use('/payment-settings', adminPaymentSettingsRouter);
adminRouter.get(
  '/payments',
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await PaymentsService.list());
  }),
);
adminRouter.post(
  '/papers/:paperId/payment/waive',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: paperIdParams, body: waivePaymentBody }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await PaymentsService.waive(
        req.params.paperId,
        { id: req.user!.id },
        req.body.reason,
        getRequestMeta(req),
      ),
    );
  }),
);

adminRouter.put(
  '/papers/:paperId/automatic-publication',
  requireRecentStepUp(),
  validateCsrf,
  uploadRateLimiter,
  validate({ params: paperIdParams }),
  handleCameraReadyUpload,
  asyncHandler(async (req: UploadRequest, res) => {
    const file = req.upload?.files.cameraReadyPdf;
    sendSuccess(
      res,
      await AutomaticPublicationService.approve(
        req.params.paperId,
        file && { buffer: file.buffer, originalName: file.originalName },
        automaticPublicationBody.parse(req.upload?.fields ?? {}),
        { id: req.user!.id },
        getRequestMeta(req),
      ),
    );
  }),
);
adminRouter.delete(
  '/papers/:paperId/automatic-publication',
  validateCsrf,
  validate({ params: paperIdParams }),
  asyncHandler(async (req, res) => {
    await AutomaticPublicationService.revoke(
      req.params.paperId,
      { id: req.user!.id },
      getRequestMeta(req),
    );
    sendSuccess(res, null);
  }),
);

// ---- Production, publication & retraction ----
adminRouter.use(adminPublicationsRouter);

// ---- Archive settings: journal details, volumes, issues, release ----
adminRouter.use('/archive', adminArchiveRouter);
adminRouter.use('/conferences', adminConferencesRouter);
adminRouter.use('/conference-papers', adminConferenceDecisionsRouter);
adminRouter.use('/journals', adminJournalsRouter);

// ---- Observability: immutable audit trail, analytics, maintenance ----
adminRouter.get(
  '/audit-logs',
  validate({ query: auditQuerySchema }),
  asyncHandler(async (req, res) => {
    const result = await AuditQueries.search(req.query as never);
    sendSuccess(res, result.items, { meta: result.meta });
  }),
);
adminRouter.get(
  '/audit-logs/export',
  requireRecentStepUp(),
  auditExportRateLimiter,
  validate({ query: auditExportQuerySchema }),
  asyncHandler(async (req, res) => {
    await AuditExportService.stream(
      req.query as never,
      { id: req.user!.id },
      getRequestMeta(req),
      res,
    );
  }),
);
adminRouter.get(
  '/audit-logs/facets',
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await AuditQueries.facets());
  }),
);
adminRouter.get(
  '/analytics/dashboard',
  validate({ query: analyticsDashboardQuery }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await AnalyticsDashboardService.dashboard(req.query as never));
  }),
);
adminRouter.get(
  '/analytics/overview',
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await AnalyticsService.overview());
  }),
);
adminRouter.post(
  '/maintenance/run-reminders',
  validateCsrf,
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await ReminderService.runSweep(), { message: 'Reminder sweep completed.' });
  }),
);

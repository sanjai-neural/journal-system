import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorizeRole } from '../../middlewares/authorize-role.js';
import { validateCsrf } from '../../middlewares/csrf.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { invitationTokenRateLimiter } from '../../middlewares/rate-limit.middleware.js';
import { z } from 'zod';
import {
  assignmentIdParams,
  conflictBody,
  respondBody,
  tokenParams,
} from '../assignments/assignments.validation.js';
import { uuidSchema } from '../../middlewares/validate.middleware.js';

const memberIdParams = z.object({ memberId: uuidSchema });
import { EvaluatorController } from './evaluator.controller.js';
import { decisionLetterQuery, saveDraftBody, submitReviewBody } from './reviews.validation.js';
import { downloadRateLimiter } from '../../middlewares/rate-limit.middleware.js';

import { handlePhotoUpload } from '../../middlewares/file-upload.middleware.js';
import { updateEvaluatorProfileBody } from './evaluator-profile.validation.js';

export const evaluatorRouter = Router();

// ---- Public, token-authenticated invitation endpoints (strictly blinded) ----
evaluatorRouter.get(
  '/invitations/:token',
  invitationTokenRateLimiter,
  validate({ params: tokenParams }),
  EvaluatorController.getInvitation,
);
evaluatorRouter.post(
  '/invitations/:token/respond',
  invitationTokenRateLimiter,
  validateCsrf,
  validate({ params: tokenParams, body: respondBody }),
  EvaluatorController.respondByToken,
);

// ---- Public, token-authenticated Program Committee invitations (C3) ----
evaluatorRouter.get(
  '/pc-invitations/:token',
  invitationTokenRateLimiter,
  validate({ params: tokenParams }),
  EvaluatorController.getCommitteeInvitation,
);
evaluatorRouter.post(
  '/pc-invitations/:token/respond',
  invitationTokenRateLimiter,
  validateCsrf,
  validate({ params: tokenParams, body: respondBody }),
  EvaluatorController.respondToCommitteeInvitationByToken,
);

// ---- Authenticated EVALUATOR endpoints ----
const evaluatorOnly = [authenticate, authorizeRole(UserRole.EVALUATOR)];

evaluatorRouter.post(
  '/assignments/:assignmentId/respond',
  evaluatorOnly,
  validateCsrf,
  validate({ params: assignmentIdParams, body: respondBody }),
  EvaluatorController.respond,
);
evaluatorRouter.post(
  '/assignments/:assignmentId/conflict',
  evaluatorOnly,
  validateCsrf,
  validate({ params: assignmentIdParams, body: conflictBody }),
  EvaluatorController.declareConflict,
);
evaluatorRouter.post(
  '/committee/:memberId/respond',
  evaluatorOnly,
  validateCsrf,
  validate({ params: memberIdParams, body: respondBody }),
  EvaluatorController.respondToCommitteeInvitation,
);

// ---- Self-service profile, availability and workload ----
evaluatorRouter.get('/profile', evaluatorOnly, EvaluatorController.getProfile);
evaluatorRouter.patch(
  '/profile',
  evaluatorOnly,
  validateCsrf,
  validate({ body: updateEvaluatorProfileBody }),
  EvaluatorController.updateProfile,
);
evaluatorRouter.get('/profile/photo', evaluatorOnly, EvaluatorController.photo);
evaluatorRouter.put(
  '/profile/photo',
  evaluatorOnly,
  validateCsrf,
  handlePhotoUpload,
  EvaluatorController.replacePhoto,
);
evaluatorRouter.get('/workload', evaluatorOnly, EvaluatorController.workload);
evaluatorRouter.get('/history', evaluatorOnly, EvaluatorController.history);

// ---- Review workspace (blinded) ----
evaluatorRouter.get('/dashboard', evaluatorOnly, EvaluatorController.dashboard);
evaluatorRouter.get('/assignments', evaluatorOnly, EvaluatorController.listAssignments);
evaluatorRouter.get(
  '/assignments/:assignmentId',
  evaluatorOnly,
  validate({ params: assignmentIdParams }),
  EvaluatorController.getAssignment,
);
evaluatorRouter.get(
  '/assignments/:assignmentId/manuscript',
  evaluatorOnly,
  downloadRateLimiter,
  validate({ params: assignmentIdParams }),
  EvaluatorController.manuscript,
);
evaluatorRouter.get(
  '/assignments/:assignmentId/certificate',
  evaluatorOnly,
  downloadRateLimiter,
  validate({ params: assignmentIdParams }),
  EvaluatorController.certificate,
);
evaluatorRouter.put(
  '/assignments/:assignmentId/draft',
  evaluatorOnly,
  validateCsrf,
  validate({ params: assignmentIdParams, body: saveDraftBody }),
  EvaluatorController.saveDraft,
);
evaluatorRouter.post(
  '/assignments/:assignmentId/review',
  evaluatorOnly,
  validateCsrf,
  validate({ params: assignmentIdParams, body: submitReviewBody }),
  EvaluatorController.submitReview,
);
evaluatorRouter.get(
  '/assignments/:assignmentId/peer-review',
  evaluatorOnly,
  validate({ params: assignmentIdParams }),
  EvaluatorController.peerReview,
);
evaluatorRouter.get(
  '/assignments/:assignmentId/decision-letter',
  evaluatorOnly,
  downloadRateLimiter,
  validate({ params: assignmentIdParams, query: decisionLetterQuery }),
  EvaluatorController.decisionLetter,
);

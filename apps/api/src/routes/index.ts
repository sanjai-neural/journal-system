import { Router } from 'express';
import { healthRoutes } from './health.routes.js';
import { authRouter } from '../modules/auth/auth.routes.js';
import { adminRouter } from './admin.routes.js';
import { papersRouter } from '../modules/papers/papers.routes.js';
import { authorRouter } from '../modules/author/author.routes.js';
import { evaluatorRouter } from '../modules/reviews/evaluator.routes.js';
import {
  publicArchiveRouter,
  publicJournalsRouter,
} from '../modules/publications/publications.routes.js';
import { publicEvaluatorApplicationsRouter } from '../modules/evaluator-applications/evaluator-applications.routes.js';
import { publicFeaturesRouter } from '../modules/integrations/integrations.routes.js';
import { notificationsRouter } from '../modules/notifications/notifications.routes.js';
import { publicConferencesRouter } from '../modules/conferences/public-conferences.routes.js';

const router = Router();

// Mount Health Check endpoint under /api/v1/health
router.use('/health', healthRoutes);

// Mount Authentication endpoints under /api/v1/auth
router.use('/auth', authRouter);

// Mount Administrative endpoints under /api/v1/admin
router.use('/admin', adminRouter);

// Mount Author profile endpoints under /api/v1/author
router.use('/author', authorRouter);

// Mount Evaluator portal endpoints under /api/v1/evaluator
router.use('/evaluator', evaluatorRouter);

// Mount the in-app notification inbox under /api/v1/notifications
router.use('/notifications', notificationsRouter);

// Mount the public evaluator-application form under /api/v1/public/evaluator-applications
router.use('/public/evaluator-applications', publicEvaluatorApplicationsRouter);

// Mount the public capability flags under /api/v1/public/features
router.use('/public/features', publicFeaturesRouter);

// Mount the public conference pages (no authentication) under /api/v1/public/conferences (before the
// broader /public prefix below, so it is matched first regardless of fallthrough)
router.use('/public/conferences', publicConferencesRouter);

// Mount the per-journal public archive (AGENTS.md §3.6, chunk 2) under /api/v1/public/journals (before the
// broader /public prefix below, same reasoning as /public/conferences above)
router.use('/public/journals', publicJournalsRouter);

// Mount the open-access public archive (no authentication) under /api/v1/public
router.use('/public', publicArchiveRouter);

// Mount Manuscript Submission & Paper lifecycle endpoints under /api/v1/papers
router.use('/papers', papersRouter);

export const apiRouter = router;

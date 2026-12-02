import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { AuthorController } from './author.controller.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorizeRole } from '../../middlewares/authorize-role.js';
import { validateCsrf } from '../../middlewares/csrf.middleware.js';
import { authorJournalsRouter } from '../journals/author-journals.routes.js';

export const authorRouter = Router();

authorRouter.use(authenticate, authorizeRole(UserRole.AUTHOR));

authorRouter.get('/profile', AuthorController.getProfile);
authorRouter.patch('/profile', validateCsrf, AuthorController.updateProfile);

// Multi-journal support (AGENTS.md §3.6, chunk 4): the "Paper position" linked lists for the submission
// wizard, under /api/v1/author/journals — distinct from /api/v1/public/journals and /api/v1/admin/journals.
authorRouter.use('/journals', authorJournalsRouter);

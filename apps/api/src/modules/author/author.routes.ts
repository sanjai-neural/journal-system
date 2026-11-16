import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { AuthorController } from './author.controller.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorizeRole } from '../../middlewares/authorize-role.js';
import { validateCsrf } from '../../middlewares/csrf.middleware.js';

export const authorRouter = Router();

authorRouter.use(authenticate, authorizeRole(UserRole.AUTHOR));

authorRouter.get('/profile', AuthorController.getProfile);
authorRouter.patch('/profile', validateCsrf, AuthorController.updateProfile);

import { z } from 'zod';
import { UserRole } from '@prisma/client';
import { uuidSchema } from '../../middlewares/validate.middleware.js';
import { sanitizedString } from '../../utils/sanitize.js';
import { paginationQuerySchema } from '../../utils/pagination.js';

export const userIdParams = z.object({ userId: uuidSchema });

export const adminUsersQuery = paginationQuerySchema.extend({
  q: z.string().trim().max(100).optional(),
  role: z.nativeEnum(UserRole).optional(),
  status: z.enum(['active', 'inactive', 'all']).default('all'),
});

/** The reason is recorded in the immutable audit trail, so it must say something. */
export const userStatusBody = z.object({ reason: sanitizedString({ min: 10, max: 500 }) }).strict();
export const reactivateBody = z.object({ reason: sanitizedString({ min: 10, max: 500 }) }).strict();

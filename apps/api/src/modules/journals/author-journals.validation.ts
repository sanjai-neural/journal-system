import { z } from 'zod';
import { uuidSchema } from '../../middlewares/validate.middleware.js';

export const authorJournalParams = z.object({ journalId: uuidSchema }).strict();

export const authorIssuesQuery = z.object({ volumeId: uuidSchema.optional() }).strict();

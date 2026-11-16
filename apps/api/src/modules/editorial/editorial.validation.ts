import { EditorialDecisionType, PaperStatus } from '@prisma/client';
import { z } from 'zod';
import { sanitizedString } from '../../utils/sanitize.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { uuidSchema } from '../../middlewares/validate.middleware.js';

export const paperIdParams = z.object({ paperId: uuidSchema });

const optionalDate = z
  .string()
  .datetime({ offset: true })
  .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
  .optional()
  .transform((v) => (v ? new Date(v) : undefined));

export const adminPapersQuery = paginationQuerySchema.extend({
  status: z.nativeEnum(PaperStatus).optional(),
  subjectCategory: z.string().trim().min(1).max(100).optional(),
  search: z.string().trim().min(1).max(200).optional(),
  submittedFrom: optionalDate,
  submittedTo: optionalDate,
  sortBy: z
    .enum(['submittedAt', 'updatedAt', 'paperNumber', 'title', 'status'])
    .default('submittedAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const deskScreeningBody = z
  .object({
    action: z.enum(['PROCEED_TO_REVIEW', 'DESK_REJECT']),
    decisionNotes: sanitizedString({ max: 2000 }).optional(),
  })
  .strict();

export const reviewsQuery = z.object({ roundNumber: z.coerce.number().int().min(1).optional() });

const revisionDays = z.coerce.number().int().min(1).max(180).optional();

export const renderDecisionBody = z
  .object({
    decisionType: z.nativeEnum(EditorialDecisionType),
    decisionLetter: sanitizedString({
      min: 20,
      max: 20000,
      minMessage: 'The decision letter must be at least 20 characters',
    }),
    revisionDeadlineDays: revisionDays,
  })
  .strict();

export const overrideDecisionBody = z
  .object({
    newDecisionType: z.nativeEnum(EditorialDecisionType),
    overrideReason: sanitizedString({
      min: 25,
      max: 5000,
      minMessage: 'The override justification must be at least 25 characters',
    }),
    decisionLetter: sanitizedString({
      min: 20,
      max: 20000,
      minMessage: 'The decision letter must be at least 20 characters',
    }),
    revisionDeadlineDays: revisionDays,
  })
  .strict();

export const resolveWithdrawalBody = z
  .object({
    action: z.enum(['APPROVE', 'REJECT']),
    note: sanitizedString({ max: 2000 }).optional(),
  })
  .strict();

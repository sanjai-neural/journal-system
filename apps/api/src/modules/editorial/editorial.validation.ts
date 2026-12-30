import { EditorialDecisionType, PaperStatus, ReviewPath, ArticleType } from '@prisma/client';
import { z } from 'zod';
import { sanitizedString } from '../../utils/sanitize.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { uuidSchema } from '../../middlewares/validate.middleware.js';
import { SUBMISSION_STAGES } from './submission-stages.js';

export const paperIdParams = z.object({ paperId: uuidSchema });

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** A timestamp or a calendar day. A bare day means the whole (UTC) day: its start, or its end for an upper bound. */
const optionalDate = (bound: 'start' | 'end') =>
  z
    .string()
    .max(40)
    .datetime({ offset: true })
    .or(z.string().max(10).regex(DATE_ONLY))
    .refine(
      // rejects 2026-13-01 and 2026-02-30, which the pattern lets through
      (v) =>
        !DATE_ONLY.test(v) ||
        (!Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v)),
      'Not a calendar date',
    )
    .optional()
    .transform((v) => {
      if (!v) return undefined;
      return new Date(DATE_ONLY.test(v) && bound === 'end' ? `${v}T23:59:59.999Z` : v);
    });

export const adminPapersQuery = paginationQuerySchema.extend({
  status: z.nativeEnum(PaperStatus).optional(),
  /** Multi-journal support (AGENTS.md §3.6, chunk 3): optional, since all admins manage all journals. */
  journalId: z.string().max(36).uuid().optional(),
  subjectCategory: z.string().trim().min(1).max(100).optional(),
  search: z.string().trim().min(1).max(200).optional(),
  stage: z.enum(SUBMISSION_STAGES).optional(),
  reviewPath: z.nativeEnum(ReviewPath).optional(),
  /** Only papers with a declined assignment in their current round. */
  evaluatorDeclined: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  submittedFrom: optionalDate('start'),
  submittedTo: optionalDate('end'),
  sortBy: z
    .enum(['submittedAt', 'updatedAt', 'paperNumber', 'title', 'status'])
    .default('submittedAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

/** GET /admin/papers/stage-counts takes no parameters. */
export const stageCountsQuery = z.object({}).strict();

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

export const directPublishBody = z
  .object({
    reason: sanitizedString({
      min: 25,
      max: 2000,
      minMessage: 'Give a reason of at least 25 characters',
    })
      // counted as characters, as the database counts them
      .refine((v) => [...v].length >= 25, 'Give a reason of at least 25 characters'),
    expectedUpdatedAt: z.string().max(40).datetime(),
    confirmCancelOpenReviews: z.boolean().optional(),
    articleType: z.nativeEnum(ArticleType).optional(),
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

/** Admin end/decline at any stage (docs/EVALUATOR_CONTINUITY_DESIGN.md §5, §9.1). */
export const waivePaymentBody = z
  .object({
    reason: sanitizedString({
      min: 10,
      max: 2000,
      minMessage: 'Give a reason of at least 10 characters',
    }),
  })
  .strict();

export const endReviewBody = z
  .object({
    reason: sanitizedString({
      min: 25,
      max: 2000,
      minMessage: 'Give a reason of at least 25 characters',
    }).refine((v) => [...v].length >= 25, 'Give a reason of at least 25 characters'),
    expectedUpdatedAt: z.string().max(40).datetime(),
    confirmCancelOpenReviews: z.boolean().optional(),
  })
  .strict();

export const resolveWithdrawalBody = z
  .object({
    action: z.enum(['APPROVE', 'REJECT']),
    note: sanitizedString({ max: 2000 }).optional(),
  })
  .strict();

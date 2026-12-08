import { z } from 'zod';
import { sanitizedString } from '../../utils/sanitize.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { uuidSchema } from '../../middlewares/validate.middleware.js';

const deadlineDays = z.coerce.number().int().min(3).max(120);

/**
 * Same-affiliation override: allowed only with a written reason of at least 20 characters, which is audited.
 * Shared by every way of assigning an evaluator.
 */
const affiliationOverrideShape = {
  overrideAffiliation: z.boolean().optional().default(false),
  affiliationOverrideReason: sanitizedString({
    min: 20,
    max: 1000,
    minMessage: 'The reason must be at least 20 characters',
  }).optional(),
};

const requireAffiliationReason = (
  body: { overrideAffiliation?: boolean; affiliationOverrideReason?: string },
  ctx: z.RefinementCtx,
): void => {
  if (body.overrideAffiliation && !body.affiliationOverrideReason) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['affiliationOverrideReason'],
      message:
        'A reason of at least 20 characters is required to override the same-affiliation block',
    });
  }
};

export const paperIdParams = z.object({ paperId: uuidSchema });
export const assignmentIdParams = z.object({ assignmentId: uuidSchema });
export const slotParams = z.object({
  paperId: uuidSchema,
  slotNumber: z.coerce
    .number()
    .int()
    .refine((n) => n === 1 || n === 2, 'slotNumber must be 1 or 2'),
});

export const evaluatorDirectoryQuery = paginationQuerySchema.extend({
  discipline: z.string().trim().max(100).optional(),
  keyword: z.string().trim().max(100).optional(),
  availableOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export const evaluatorSuggestionsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(20).default(6),
});

export const assignEvaluatorsBody = z
  .object({
    evaluatorIds: z.array(uuidSchema).length(2, 'Exactly two evaluators are required'),
    reviewDeadlineDays: deadlineDays.optional(),
    overrideCapacity: z.boolean().optional().default(false),
    ...affiliationOverrideShape,
  })
  .strict()
  .superRefine(requireAffiliationReason)
  .refine((b) => b.evaluatorIds[0] !== b.evaluatorIds[1], {
    message: 'The two evaluators must be distinct',
    path: ['evaluatorIds'],
  });

/** Evaluator continuity (docs/EVALUATOR_CONTINUITY_DESIGN.md §9.1): re-invite the paper's existing panel. */
export const continueWithPanelBody = z
  .object({ reviewDeadlineDays: deadlineDays.optional() })
  .strict();

export const replaceSlotBody = z
  .object({
    evaluatorId: uuidSchema,
    reviewDeadlineDays: deadlineDays.optional(),
    overrideCapacity: z.boolean().optional().default(false),
    ...affiliationOverrideShape,
  })
  .strict()
  .superRefine(requireAffiliationReason);

/**
 * Fill, change or clear one slot. `expectedAssignmentId` is required (null = "I saw it empty") so that a stale view can
 * never overwrite someone else's change. The 20-character reason for an evaluator who already accepted or started is
 * enforced by the service, because it depends on the slot's current status.
 */
export const assignSlotBody = z
  .object({
    evaluatorId: uuidSchema.nullable(),
    expectedAssignmentId: uuidSchema.nullable(),
    reason: sanitizedString({ min: 5, max: 1000 }).optional(),
    reviewDeadlineDays: deadlineDays.optional(),
    overrideCapacity: z.boolean().optional().default(false),
    ...affiliationOverrideShape,
  })
  .strict()
  .superRefine(requireAffiliationReason);

export const cancelAssignmentBody = z
  .object({ reason: sanitizedString({ min: 5, max: 1000 }) })
  .strict();

export const rateReviewQualityBody = z
  .object({
    rating: z.number().int().min(1).max(5),
    note: sanitizedString({ max: 1000 }).optional(),
  })
  .strict();

export const respondBody = z
  .object({
    action: z.enum(['ACCEPT', 'DECLINE']),
    declineReason: sanitizedString({ max: 2000 }).optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.action === 'DECLINE' && (!body.declineReason || body.declineReason.length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['declineReason'],
        message: 'A reason of at least 5 characters is required when declining',
      });
    }
  });

export const tokenParams = z.object({
  token: z
    .string()
    .length(64, 'Invalid invitation token')
    .regex(/^[a-f0-9]{64}$/i, 'Invalid invitation token'),
});

export const conflictBody = z
  .object({
    reason: sanitizedString({
      min: 10,
      max: 255,
      minMessage: 'Reason must be at least 10 characters',
    }),
  })
  .strict();

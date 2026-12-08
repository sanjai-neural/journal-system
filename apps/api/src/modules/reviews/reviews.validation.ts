import { ReviewRecommendation, ScoreCriterion } from '@prisma/client';
import { z } from 'zod';
import { sanitizedString } from '../../utils/sanitize.js';

const ALL_CRITERIA = Object.values(ScoreCriterion);

const scoreItem = z
  .object({
    criterion: z.nativeEnum(ScoreCriterion),
    score: z
      .number()
      .int('Score must be a whole number')
      .min(1, 'Minimum score is 1')
      .max(5, 'Maximum score is 5'),
    remarks: sanitizedString({ max: 500 }).optional(),
  })
  .strict();

const uniqueCriteria = (scores: Array<{ criterion: string }>) =>
  new Set(scores.map((s) => s.criterion)).size === scores.length;

/** Exactly the six standardized criteria, each scored once on a 1–5 scale. */
export const submitReviewBody = z
  .object({
    recommendation: z.nativeEnum(ReviewRecommendation),
    scores: z
      .array(scoreItem)
      .length(6, 'All six evaluation criteria must be scored')
      .refine(uniqueCriteria, 'Each criterion may be scored only once')
      .refine(
        (scores) => ALL_CRITERIA.every((c) => scores.some((s) => s.criterion === c)),
        'All six evaluation criteria must be scored',
      ),
    commentsForAuthor: sanitizedString({
      min: 50,
      max: 20000,
      minMessage: 'Comments for the author must be at least 50 characters',
    }),
    confidentialComments: sanitizedString({ max: 10000 }).optional(),
    readyToPublish: z.boolean(),
  })
  .strict();

/** Evaluator decision-letter download (docs/EVALUATOR_CONTINUITY_DESIGN.md §9.1). */
export const decisionLetterQuery = z.object({ round: z.coerce.number().int().min(1) });

export const saveDraftBody = z
  .object({
    recommendation: z.nativeEnum(ReviewRecommendation).nullable().optional(),
    scores: z
      .array(scoreItem)
      .max(6)
      .refine(uniqueCriteria, 'Each criterion may be scored only once')
      .optional(),
    commentsForAuthor: sanitizedString({ max: 20000 }).optional(),
    confidentialComments: sanitizedString({ max: 10000 }).optional(),
  })
  .strict();

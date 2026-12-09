import { z } from 'zod';
import { ApplicationStatus } from '@prisma/client';
import { sanitizedString } from '../../utils/sanitize.js';
import { uuidSchema } from '../../middlewares/validate.middleware.js';
import { paginationQuerySchema } from '../../utils/pagination.js';

const orcid = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  z
    .string()
    .trim()
    .max(19, 'Invalid ORCID format (e.g., 0000-0002-1825-0097)')
    .regex(/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/, 'Invalid ORCID format (e.g., 0000-0002-1825-0097)')
    .nullable()
    .optional(),
);

/** Multipart forms send keywords as one comma/semicolon/newline separated field. */
const keywords = z.preprocess(
  (value) =>
    typeof value === 'string'
      ? value
          .split(/[,;\n]/)
          .map((k) => k.trim())
          .filter(Boolean)
      : value,
  z
    .array(
      sanitizedString({ min: 2, max: 60, minMessage: 'Keywords must be at least 2 characters' }),
    )
    .min(1, 'Add at least one keyword')
    .max(10, 'A maximum of 10 keywords is allowed'),
);

/**
 * Text fields of the public application form (the CV travels as the `cv` file part). Unknown fields are rejected.
 * `website` is a honeypot: it is invisible to people, so anything in it marks the submission as automated.
 */
export const submitApplicationSchema = z
  .object({
    firstName: sanitizedString({ min: 1, max: 100, minMessage: 'First name is required' }),
    lastName: sanitizedString({ min: 1, max: 100, minMessage: 'Last name is required' }),
    email: z.string().trim().toLowerCase().email('Enter a valid e-mail address').max(255),
    affiliation: sanitizedString({ min: 2, max: 255, minMessage: 'Affiliation is required' }),
    discipline: sanitizedString({ min: 2, max: 100, minMessage: 'Discipline is required' }),
    keywords,
    orcid,
    conflictDeclaration: z.literal('true', {
      errorMap: () => ({
        message: 'You must confirm the declaration of no conflicts of interest.',
      }),
    }),
    website: z.string().max(200).optional(),
  })
  .strict();

export type SubmitApplicationInput = z.infer<typeof submitApplicationSchema>;

export const applicationIdParams = z.object({ applicationId: uuidSchema });

export const listApplicationsQuery = paginationQuerySchema.extend({
  status: z.nativeEnum(ApplicationStatus).optional(),
  q: z.string().trim().max(100).optional(),
});

export const approveApplicationBody = z
  .object({ notes: sanitizedString({ max: 2000 }).optional() })
  .strict();

export const rejectApplicationBody = z
  .object({
    notes: sanitizedString({
      min: 10,
      max: 2000,
      minMessage: 'Record a short internal reason (at least 10 characters).',
    }),
  })
  .strict();

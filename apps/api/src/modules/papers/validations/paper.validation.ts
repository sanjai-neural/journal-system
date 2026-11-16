import { z } from 'zod';
import { PaperStatus } from '@prisma/client';
import { sanitizedString } from '../../../utils/sanitize.js';
import { uuidSchema } from '../../../middlewares/validate.middleware.js';

const orcidFormatSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/, 'Invalid ORCID format (e.g., 0000-0002-1825-0097)');

/**
 * ORCID is optional. A blank form field means "none provided", not "malformed", so blank input is
 * normalised to null (the stored representation of "no ORCID") before the format check runs.
 */
const orcidSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  orcidFormatSchema.nullable().optional(),
);

const titleSchema = sanitizedString({
  min: 10,
  max: 500,
  minMessage: 'Title must be at least 10 characters long',
});
const abstractSchema = sanitizedString({
  min: 50,
  max: 5000,
  minMessage: 'Abstract must be at least 50 characters long',
});
const subjectSchema = sanitizedString({
  min: 2,
  max: 100,
  minMessage: 'Subject category is required',
});
const keywordsSchema = z
  .array(sanitizedString({ min: 1, max: 60 }))
  .min(1, 'At least one keyword is required')
  .max(10, 'A maximum of 10 keywords are permitted');

export const createPaperSchema = z.object({
  title: titleSchema,
  abstract: abstractSchema,
  subjectCategory: subjectSchema,
  keywords: keywordsSchema,
});

export const updatePaperSchema = z.object({
  title: titleSchema.optional(),
  abstract: abstractSchema.optional(),
  subjectCategory: subjectSchema.optional(),
  keywords: keywordsSchema.optional(),
});

export const createPaperAuthorSchema = z.object({
  firstName: sanitizedString({ min: 1, max: 100, minMessage: 'First name is required' }),
  lastName: sanitizedString({ min: 1, max: 100, minMessage: 'Last name is required' }),
  email: z.string().trim().toLowerCase().email('Invalid email address').max(255),
  affiliation: sanitizedString({ min: 2, max: 255, minMessage: 'Affiliation is required' }),
  country: sanitizedString({ min: 2, max: 100, minMessage: 'Country is required' }),
  orcid: orcidSchema,
  isCorresponding: z.boolean().default(false),
  authorOrder: z.coerce.number().int().positive('Author order must be a positive integer'),
});

export const updatePaperAuthorSchema = z.object({
  firstName: sanitizedString({ min: 1, max: 100 }).optional(),
  lastName: sanitizedString({ min: 1, max: 100 }).optional(),
  email: z.string().trim().toLowerCase().email().max(255).optional(),
  affiliation: sanitizedString({ min: 2, max: 255 }).optional(),
  country: sanitizedString({ min: 2, max: 100 }).optional(),
  orcid: orcidSchema,
  isCorresponding: z.boolean().optional(),
  authorOrder: z.coerce.number().int().positive().optional(),
});

export const reorderAuthorsSchema = z.object({
  authorIds: z.array(uuidSchema).min(1).max(50),
});

export const listPapersQuerySchema = z.object({
  status: z.nativeEnum(PaperStatus).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sortBy: z.enum(['createdAt', 'updatedAt', 'submittedAt', 'title']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const updateAuthorProfileSchema = z.object({
  salutation: sanitizedString({ max: 20 }).optional().nullable(),
  firstName: sanitizedString({ min: 1, max: 100 }).optional(),
  lastName: sanitizedString({ min: 1, max: 100 }).optional(),
  affiliation: sanitizedString({ min: 2, max: 255 }).optional(),
  department: sanitizedString({ max: 255 }).optional().nullable(),
  country: sanitizedString({ min: 2, max: 100 }).optional(),
  orcid: orcidSchema,
  biography: sanitizedString({ max: 2000 }).optional().nullable(),
});

// ----- Path / query parameter schemas (AGENTS.md §6.2: validate params and queries) -----

export const paperIdParamsSchema = z.object({ paperId: uuidSchema });
export const paperAuthorParamsSchema = z.object({ paperId: uuidSchema, authorId: uuidSchema });
export const paperVersionParamsSchema = z.object({ paperId: uuidSchema, versionId: uuidSchema });

export const downloadQuerySchema = z.object({
  file: z.enum(['original', 'blinded', 'rebuttal']).optional(),
});

export const withdrawPaperSchema = z
  .object({
    reason: sanitizedString({
      min: 10,
      max: 2000,
      minMessage: 'Please explain the reason for withdrawal (at least 10 characters)',
    }),
  })
  .strict();

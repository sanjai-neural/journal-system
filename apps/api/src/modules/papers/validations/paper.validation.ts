import { z } from 'zod';
import { PaperStatus, SubmissionTarget } from '@prisma/client';
import { sanitizedString } from '../../../utils/sanitize.js';
import { uuidSchema } from '../../../middlewares/validate.middleware.js';
import { optionalOrcid } from '../../../utils/orcid.js';

const orcidSchema = optionalOrcid;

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

export const createPaperSchema = z
  .object({
    title: titleSchema,
    abstract: abstractSchema,
    // JOURNAL only: one of subjectCategory (legacy free text) or subjectCategoryId (structured) is
    // required, never neither (mirrors the database CHECK "chk_paper_subject_required_for_journal").
    subjectCategory: subjectSchema.optional(),
    keywords: keywordsSchema,
    submissionTarget: z.nativeEnum(SubmissionTarget).optional(),
    // Required for CONFERENCE, refused for JOURNAL (AGENTS.md §3.6, chunk 4).
    conferenceSlug: z.string().trim().min(1).max(100).optional(),
    trackId: uuidSchema.optional(),
    // JOURNAL only, refused for CONFERENCE. journalId omitted defaults to the default journal.
    journalId: uuidSchema.optional(),
    requestedIssueId: uuidSchema.optional(),
    subjectCategoryId: uuidSchema.optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    const target = d.submissionTarget ?? SubmissionTarget.JOURNAL;
    if (target === SubmissionTarget.JOURNAL) {
      if (!d.subjectCategory && !d.subjectCategoryId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Subject category is required',
          path: ['subjectCategory'],
        });
      }
      if (d.conferenceSlug || d.trackId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'A journal submission cannot carry conference fields',
          path: ['conferenceSlug'],
        });
      }
    }
    if (target === SubmissionTarget.CONFERENCE) {
      if (!d.conferenceSlug || !d.trackId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'A conference and track are required for a conference submission',
          path: ['conferenceSlug'],
        });
      }
      if (d.journalId || d.requestedIssueId || d.subjectCategoryId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'A conference submission cannot carry journal fields',
          path: ['journalId'],
        });
      }
    }
  });

export const updatePaperSchema = z.object({
  title: titleSchema.optional(),
  abstract: abstractSchema.optional(),
  subjectCategory: subjectSchema.optional(),
  keywords: keywordsSchema.optional(),
  // JOURNAL only (AGENTS.md §3.6, chunk 4); null clears a previously requested issue ("no preference").
  requestedIssueId: uuidSchema.nullable().optional(),
  subjectCategoryId: uuidSchema.optional(),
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
  submissionTarget: z.nativeEnum(SubmissionTarget).optional(),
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

/** `?from=1&to=2`; both optional (defaults to the two latest versions). */
export const revisionCompareQuerySchema = z
  .object({
    from: z.coerce.number().int().min(1).max(999).optional(),
    to: z.coerce.number().int().min(1).max(999).optional(),
  })
  .strict()
  .refine((q) => q.from === undefined || q.to === undefined || q.from < q.to, {
    message: '"from" must be an earlier version than "to"',
    path: ['from'],
  });

/** `?round=2`; optional (defaults to the latest decided round). */
export const decisionLetterQuerySchema = z
  .object({ round: z.coerce.number().int().min(1).max(99).optional() })
  .strict();

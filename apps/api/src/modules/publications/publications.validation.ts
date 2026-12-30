import { z } from 'zod';
import { sanitizedString } from '../../utils/sanitize.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { uuidSchema } from '../../middlewares/validate.middleware.js';

/** Crossref-style DOI: 10.<registrant>/<suffix> */
export const DOI_REGEX = /^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/;

const doi = z
  .string()
  .trim()
  .max(100)
  .regex(DOI_REGEX, 'DOI must look like 10.1000/journal.2026.1001')
  .nullish()
  .transform((v) => v || null);

const positiveInt = (max = 100000) => z.coerce.number().int().min(1).max(max);

const publicationFields = {
  doi,
  issueId: uuidSchema.nullish(),
  articleNumber: sanitizedString({ max: 50 })
    .nullish()
    .transform((v) => v || null),
  startPage: positiveInt().nullish(),
  endPage: positiveInt().nullish(),
};

const pageRange = (d: { startPage?: number | null; endPage?: number | null }) =>
  d.startPage == null || d.endPage == null || d.endPage >= d.startPage;

export const publicationIdParams = z.object({ publicationId: uuidSchema });

export const createPublicationBody = z
  .object({ paperId: uuidSchema, ...publicationFields })
  .strict()
  .refine(pageRange, {
    message: 'endPage must be greater than or equal to startPage',
    path: ['endPage'],
  });

/** Sent as form fields next to the PDF, so "none" arrives as an empty string. */
const emptyIsNull = (value: unknown) => (value === '' ? null : value);
export const automaticPublicationBody = z.object({
  doi: z.preprocess(emptyIsNull, publicationFields.doi),
  articleNumber: z.preprocess(emptyIsNull, publicationFields.articleNumber),
});

export const updatePublicationBody = z
  .object({
    doi: publicationFields.doi.optional(),
    issueId: publicationFields.issueId,
    articleNumber: publicationFields.articleNumber.optional(),
    startPage: publicationFields.startPage.optional(),
    endPage: publicationFields.endPage.optional(),
    expectedUpdatedAt: z.string().max(40).datetime().optional(),
  })
  .strict()
  .refine((d) => Object.keys(d).some((key) => key !== 'expectedUpdatedAt'), {
    message: 'At least one field must be supplied',
  })
  .refine(pageRange, {
    message: 'endPage must be greater than or equal to startPage',
    path: ['endPage'],
  });

export const assignIssueBody = z
  .object({ issueId: uuidSchema, expectedVersion: z.number().int().min(1) })
  .strict();

export const unpublishBody = z
  .object({
    unpublishReason: sanitizedString({
      min: 25,
      max: 5000,
      minMessage: 'The retraction justification must be at least 25 characters',
    }),
  })
  .strict();

export const adminPublicationsQuery = paginationQuerySchema.extend({
  state: z.enum(['IN_PRODUCTION', 'PUBLISHED', 'RETRACTED']).optional(),
  volume: positiveInt(9999).optional(),
  issue: positiveInt(9999).optional(),
  issueId: uuidSchema.optional(),
});

// ---- Public archive ----
export const archiveQuery = z.object({
  query: z.string().trim().min(1).max(200).optional(),
  volume: positiveInt(9999).optional(),
  issue: positiveInt(9999).optional(),
  author: z.string().trim().min(1).max(100).optional(),
  category: z.string().trim().min(1).max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  sort: z.enum(['newest', 'oldest', 'title']).default('newest'),
});

export const publicIssueParams = z.object({ issueId: uuidSchema });
export const onlineFirstQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});

export const identifierParams = z.object({ identifier: z.string().trim().min(3).max(200) });

/** Multi-journal support (AGENTS.md §3.6, chunk 2): the :journalSlug param of /journals/:journalSlug/... */
export const journalSlugParams = z.object({ journalSlug: z.string().trim().min(1).max(100) });

export const citationQuery = z.object({ format: z.enum(['bibtex', 'apa']).default('bibtex') });

import { IssueStatus, PublicationFrequency } from '@prisma/client';
import { z } from 'zod';
import { sanitizedString } from '../../utils/sanitize.js';
import { uuidSchema } from '../../middlewares/validate.middleware.js';
import { isValidIssn } from './issn.js';

/** An optional single-line or multi-line text field: empty means "none". */
const optionalText = (max: number) =>
  sanitizedString({ max })
    .nullish()
    .transform((v) => v || null);
/** The same for PATCH, where a missing field must stay missing. */
const patchText = (max: number) =>
  sanitizedString({ max })
    .nullable()
    .transform((v) => v || null)
    .optional();

const expectedVersion = z.number().int().min(1);
export const versionBody = z.object({ expectedVersion }).strict();
/** For DELETE and file uploads, which carry the version in the query string. */
export const versionQuery = z.object({ expectedVersion: z.coerce.number().int().min(1) }).strict();

// ---- Journal details ----
const emptyToNull = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? null : value;

const issn = z.preprocess(
  emptyToNull,
  z
    .string()
    .trim()
    .toUpperCase()
    .max(9, 'Not a valid ISSN: expected NNNN-NNNC with a correct check digit')
    .refine(isValidIssn, 'Not a valid ISSN: expected NNNN-NNNC with a correct check digit')
    .nullable(),
);

/** Multi-journal support (AGENTS.md §3.6, chunk 3): which journal the settings page is showing. */
export const settingsQuery = z.object({ journalId: uuidSchema.optional() }).strict();

export const settingsBody = z
  .object({
    expectedVersion,
    journalId: uuidSchema.optional(),
    journalName: sanitizedString({ min: 2, max: 255, minMessage: 'The journal name is required' }),
    shortName: sanitizedString({ min: 1, max: 20, minMessage: 'The short name is required' }),
    printIssn: issn,
    onlineIssn: issn,
    publisher: optionalText(255),
    doiPrefix: z.preprocess(
      emptyToNull,
      z
        .string()
        .trim()
        .max(20, 'A DOI prefix looks like 10.1234')
        .regex(/^10\.\d{4,9}$/, 'A DOI prefix looks like 10.1234')
        .nullable(),
    ),
    publicationFrequency: z.nativeEnum(PublicationFrequency).nullable(),
    issuesPerVolumeHint: z.number().int().min(1).max(366).nullable(),
    licenseName: optionalText(255),
    licenseUrl: z.preprocess(
      emptyToNull,
      z
        .string()
        .trim()
        .max(500)
        .url('Must be a web address')
        .refine((v) => v.startsWith('https://'), 'Must start with https://')
        .nullable(),
    ),
    contactEmail: z.preprocess(emptyToNull, z.string().trim().email().max(255).nullable()),
  })
  .strict();

// ---- Volumes ----
const volumeNumber = z.number().int().min(1).max(9999);
const volumeYear = z.number().int().min(1800).max(2999);
const volumeStatus = z.enum(['DRAFT', 'OPEN']);

export const volumeParams = z.object({ volumeId: uuidSchema });
export const createVolumeBody = z
  .object({
    number: volumeNumber,
    year: volumeYear,
    title: optionalText(255),
    status: volumeStatus.optional(),
  })
  .strict();
export const updateVolumeBody = z
  .object({
    expectedVersion,
    number: volumeNumber.optional(),
    year: volumeYear.optional(),
    title: patchText(255),
    status: volumeStatus.optional(),
  })
  .strict()
  .refine((d) => Object.keys(d).length > 1, { message: 'At least one field must be supplied' });

// ---- Issues ----
const issueNumber = z.number().int().min(1).max(9999);
const instant = z
  .string()
  .max(40)
  .datetime({ offset: true })
  .transform((v) => new Date(v));

export const issueParams = z.object({ issueId: uuidSchema });
export const issueArticleParams = z.object({ issueId: uuidSchema, publicationId: uuidSchema });
export const issuesQuery = z.object({
  volumeId: uuidSchema.optional(),
  status: z.nativeEnum(IssueStatus).optional(),
});

export const createIssueBody = z
  .object({
    volumeId: uuidSchema,
    number: issueNumber,
    title: optionalText(255),
    description: optionalText(2000),
    plannedReleaseAt: instant.nullish(),
    isSpecialIssue: z.boolean().optional(),
    guestEditors: optionalText(1000),
    editorialNote: optionalText(10000),
  })
  .strict();

export const updateIssueBody = z
  .object({
    expectedVersion,
    number: issueNumber.optional(),
    title: patchText(255),
    description: patchText(2000),
    plannedReleaseAt: instant.nullable().optional(),
    isSpecialIssue: z.boolean().optional(),
    guestEditors: patchText(1000),
    editorialNote: patchText(10000),
  })
  .strict()
  .refine((d) => Object.keys(d).length > 1, { message: 'At least one field must be supplied' });

export const scheduleBody = z.object({ expectedVersion, scheduledReleaseAt: instant }).strict();

// ---- Contents ----
export const addArticleBody = z.object({ expectedVersion, paperId: uuidSchema }).strict();
export const reorderBody = z
  .object({ expectedVersion, publicationIds: z.array(uuidSchema).min(1).max(500) })
  .strict();
const firstPage = z.number().int().min(1).max(100000);
export const pagePreviewBody = z.object({ firstPage: firstPage.default(1) }).strict();
export const pageApplyBody = z.object({ expectedVersion, firstPage }).strict();

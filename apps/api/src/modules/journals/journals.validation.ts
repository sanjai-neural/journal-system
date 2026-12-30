import { PublicationFrequency } from '@prisma/client';
import { z } from 'zod';
import { sanitizedString } from '../../utils/sanitize.js';
import { uuidSchema } from '../../middlewares/validate.middleware.js';
import { isValidIssn } from '../archive/issn.js';

const optionalText = (max: number) =>
  sanitizedString({ max })
    .nullish()
    .transform((v) => v || null);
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

const slug = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(100)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and hyphens only');
/** Load-bearing for the paper-code prefix: short, uppercase, letters/numbers only. */
const shortName = z
  .string()
  .trim()
  .toUpperCase()
  .min(1)
  .max(20)
  .regex(/^[A-Z0-9]+$/, 'Use uppercase letters and numbers only');
const expectedVersion = z.number().int().min(1);

const journalFields = {
  slug,
  name: sanitizedString({ min: 2, max: 255, minMessage: 'The journal name is required' }),
  shortName,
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
  /** Whole rupees; Razorpay's default ceiling for one payment is 5 lakh. */
  publicationFeeInr: z.number().int().min(1).max(500_000).nullable(),
};

/** Only slug, name and shortName are required to create a journal; every other field is optional metadata. */
export const createJournalBody = z
  .object({
    slug: journalFields.slug,
    name: journalFields.name,
    shortName: journalFields.shortName,
    printIssn: journalFields.printIssn.optional(),
    onlineIssn: journalFields.onlineIssn.optional(),
    publisher: journalFields.publisher.optional(),
    doiPrefix: journalFields.doiPrefix.optional(),
    publicationFrequency: journalFields.publicationFrequency.optional(),
    issuesPerVolumeHint: journalFields.issuesPerVolumeHint.optional(),
    licenseName: journalFields.licenseName.optional(),
    licenseUrl: journalFields.licenseUrl.optional(),
    contactEmail: journalFields.contactEmail.optional(),
  })
  .strict();

export const updateJournalBody = z
  .object({
    expectedVersion,
    slug: slug.optional(),
    name: journalFields.name.optional(),
    shortName: shortName.optional(),
    printIssn: issn.optional(),
    onlineIssn: issn.optional(),
    publisher: optionalText(255).optional(),
    doiPrefix: journalFields.doiPrefix.optional(),
    publicationFrequency: journalFields.publicationFrequency.optional(),
    issuesPerVolumeHint: journalFields.issuesPerVolumeHint.optional(),
    licenseName: optionalText(255).optional(),
    licenseUrl: journalFields.licenseUrl.optional(),
    contactEmail: journalFields.contactEmail.optional(),
    publicationFeeInr: journalFields.publicationFeeInr.optional(),
  })
  .strict();

export const versionBody = z.object({ expectedVersion }).strict();
export const versionQuery = z.object({ expectedVersion: z.coerce.number().int().min(1) }).strict();

export const journalParams = z.object({ journalId: uuidSchema });
export const journalListQuery = z
  .object({ status: z.enum(['ACTIVE', 'ARCHIVED']).optional() })
  .strict();

export const createSubjectCategoryBody = z
  .object({ name: sanitizedString({ min: 1, max: 100, minMessage: 'Name is required' }) })
  .strict();
export const updateSubjectCategoryBody = z
  .object({
    name: sanitizedString({ min: 1, max: 100, minMessage: 'Name is required' }).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();
export const subjectCategoryParams = z.object({
  journalId: uuidSchema,
  categoryId: uuidSchema,
});

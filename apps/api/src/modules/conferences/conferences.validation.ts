import { AttendanceMode, ConferenceFileKind, ConferenceStatus, PaperStatus } from '@prisma/client';
import { z } from 'zod';
import { sanitizedString } from '../../utils/sanitize.js';
import { uuidSchema } from '../../middlewares/validate.middleware.js';

/**
 * Intl.supportedValuesOf('timeZone') lists only each zone's CANONICAL name per this ICU build, not every IANA
 * alias — e.g. it has "Asia/Calcutta" but not the far more commonly typed "Asia/Kolkata", and omits "UTC"
 * entirely even though it is always a valid Intl.DateTimeFormat timeZone (found by the Playwright e2e check
 * in 19-conference.spec.ts, which used "Asia/Kolkata" as a non-server zone and got "Not a recognised time
 * zone"). The robust test is whether Intl.DateTimeFormat actually accepts the string, which also accepts
 * every alias, not a fixed list of canonical names.
 */
function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const optionalText = (max: number) =>
  sanitizedString({ max })
    .nullish()
    .transform((v) => v || null);

const slug = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(100)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and hyphens only');
const acronym = z
  .string()
  .trim()
  .toUpperCase()
  .max(12, 'Use 2-12 uppercase letters')
  .regex(/^[A-Z]{2,12}$/, 'Use 2-12 uppercase letters');
const editionYear = z.number().int().min(1900).max(2200);
const timezone = z.string().max(100).refine(isValidTimeZone, 'Not a recognised time zone');
const instant = z
  .string()
  .max(40)
  .datetime({ offset: true })
  .transform((v) => new Date(v));
const expectedVersion = z.number().int().min(1);

const createBase = {
  slug,
  name: sanitizedString({ min: 3, max: 255, minMessage: 'Name is required' }),
  acronym,
  editionYear,
  description: sanitizedString({ min: 10, max: 10000, minMessage: 'Description is required' }),
  venue: optionalText(500),
  attendanceMode: z.nativeEnum(AttendanceMode).optional(),
  city: optionalText(100),
  country: optionalText(100),
  website: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().max(500).url('Must be a web address').nullable().optional(),
  ),
  contactEmail: z.string().trim().email().max(255),
  timezone,
  startDate: instant.nullish(),
  endDate: instant.nullish(),
  submissionDeadline: instant,
  reviewDeadline: instant.nullish(),
  notificationDate: instant.nullish(),
  cameraReadyDeadline: instant.nullish(),
  registrationDeadline: instant.nullish(),
};

/** Mirrors the database CHECK "chk_conference_deadline_order": every pair, not only adjacent ones, so a
 * gap in the optional dates cannot hide an inconsistency between the dates on either side of it. */
const DATE_ORDER = [
  'submissionDeadline',
  'reviewDeadline',
  'notificationDate',
  'cameraReadyDeadline',
  'startDate',
  'endDate',
] as const;

function checkDeadlineOrder(
  d: Partial<Record<(typeof DATE_ORDER)[number], Date | null | undefined>>,
  ctx: z.RefinementCtx,
): void {
  for (let i = 0; i < DATE_ORDER.length; i++) {
    for (let j = i + 1; j < DATE_ORDER.length; j++) {
      const a = d[DATE_ORDER[i]];
      const b = d[DATE_ORDER[j]];
      if (a && b && a > b) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${DATE_ORDER[i]} must be on or before ${DATE_ORDER[j]}.`,
          path: [DATE_ORDER[j]],
        });
      }
    }
  }
}

export const createConferenceBody = z.object(createBase).strict().superRefine(checkDeadlineOrder);

export const updateConferenceBody = z
  .object({
    expectedVersion,
    ...Object.fromEntries(Object.entries(createBase).map(([k, v]) => [k, v.optional()])),
  })
  .strict()
  .refine((d) => Object.keys(d).length > 1, { message: 'At least one field must be supplied' });

export const conferenceParams = z.object({ conferenceId: uuidSchema });
export const conferenceFileParams = z.object({ conferenceId: uuidSchema, fileId: uuidSchema });
export const trackParams = z.object({ conferenceId: uuidSchema, trackId: uuidSchema });
export const extensionParams = z.object({ conferenceId: uuidSchema, extensionId: uuidSchema });

export const conferenceListQuery = z.object({
  status: z.nativeEnum(ConferenceStatus).optional(),
  search: z.string().trim().max(255).optional(),
});

export const versionBody = z.object({ expectedVersion }).strict();
export const reopenBody = z
  .object({ expectedVersion, newSubmissionDeadline: instant.optional() })
  .strict();

// ---- Tracks ----
export const createTrackBody = z
  .object({
    name: sanitizedString({ min: 2, max: 255, minMessage: 'Track name is required' }),
    description: optionalText(2000),
    topics: z.array(z.string().trim().max(100)).max(50).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();
export const updateTrackBody = createTrackBody.partial().refine((d) => Object.keys(d).length > 0, {
  message: 'At least one field must be supplied',
});
export const reorderTracksBody = z
  .object({ trackIds: z.array(uuidSchema).min(1).max(200) })
  .strict();

// ---- Files ----
export const uploadConferenceFileFields = z.object({
  kind: z.nativeEnum(ConferenceFileKind),
  title: sanitizedString({ min: 2, max: 255, minMessage: 'Title is required' }),
});

// ---- Deadline extensions ----
export const createExtensionBody = z
  .object({
    authorUserId: uuidSchema.nullish(),
    newSubmissionDeadline: instant,
    reason: sanitizedString({
      min: 25,
      max: 1000,
      minMessage: 'A reason of at least 25 characters is required',
    }),
  })
  .strict();
export const revokeExtensionBody = z.object({ reason: optionalText(1000) }).strict();

// ---- Program Committee (C3) ----
export const inviteCommitteeMemberBody = z
  .object({
    email: z.string().trim().email().max(255),
    trackInterests: z.array(uuidSchema).max(50).optional(),
  })
  .strict();
export const committeeMemberParams = z.object({
  conferenceId: uuidSchema,
  memberId: uuidSchema,
});

// ---- Admin conference-papers queue ----
export const conferencePapersQuery = z.object({
  status: z.nativeEnum(PaperStatus).optional(),
  trackId: uuidSchema.optional(),
  search: z.string().trim().max(255).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

// ---- Public ----
export const publicConferenceListQuery = z.object({
  openOnly: z.coerce.boolean().optional(),
  upcomingOnly: z.coerce.boolean().optional(),
});
export const conferenceSlugParams = z.object({ slug: z.string().trim().min(1).max(100) });

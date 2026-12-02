import type { ReviewPath, SubmissionTarget } from './enums.js';
import { PaperStatus } from './enums.js';

export interface AuthorProfileDTO {
  id?: string;
  userId: string;
  email: string;
  salutation?: string | null;
  firstName: string;
  lastName: string;
  affiliation: string;
  department?: string | null;
  country: string;
  orcid?: string | null;
  biography?: string | null;
  isEmailVerified: boolean;
}

export interface UpdateAuthorProfilePayload {
  salutation?: string | null;
  firstName?: string;
  lastName?: string;
  affiliation?: string;
  department?: string | null;
  country?: string;
  orcid?: string | null;
  biography?: string | null;
}

export interface PaperAuthorDTO {
  id: string;
  paperId: string;
  userId?: string | null;
  authorOrder: number;
  firstName: string;
  lastName: string;
  email: string;
  affiliation: string;
  country: string;
  orcid?: string | null;
  isCorresponding: boolean;
}

export interface CreatePaperAuthorPayload {
  firstName: string;
  lastName: string;
  email: string;
  affiliation: string;
  country: string;
  orcid?: string | null;
  isCorresponding: boolean;
  authorOrder: number;
}

export interface UpdatePaperAuthorPayload {
  firstName?: string;
  lastName?: string;
  email?: string;
  affiliation?: string;
  country?: string;
  orcid?: string | null;
  isCorresponding?: boolean;
  authorOrder?: number;
}

export interface PaperVersionDTO {
  id: string;
  paperId: string;
  versionNumber: number;
  fileSizeBytes: string;
  fileChecksum: string;
  isLocked: boolean;
  changeSummary?: string | null;
  createdAt: string;
  /** True when a separate anonymised copy exists for double-blind review. */
  hasBlindedManuscript?: boolean;
  /** True when the author supplied a point-by-point response letter with this revision. */
  hasRebuttalLetter?: boolean;
  /** Non-fatal notices produced while processing an upload (e.g. metadata could not be scrubbed). */
  warnings?: string[];
}

export interface PaperDTO {
  id: string;
  paperNumber: number;
  paperCode: string;
  submittingUserId: string;
  title: string;
  abstract: string;
  /** Required for a JOURNAL paper; null for a CONFERENCE paper, which uses `track` instead. */
  subjectCategory: string | null;
  keywords: string[];
  status: PaperStatus;
  /** EDITORIAL_DIRECT: accepted by editorial decision, without external review. */
  reviewPath: ReviewPath;
  submissionTarget: SubmissionTarget;
  /** Present only for a CONFERENCE paper. */
  conference?: { id: string; slug: string; name: string; acronym: string } | null;
  track?: { id: string; name: string } | null;
  /** Present only for a JOURNAL paper (AGENTS.md §3.6, chunk 4). */
  journal?: { id: string; slug: string; name: string; shortName: string; status: string } | null;
  /** A request, never a booking (design §4.3); JOURNAL only. */
  requestedIssueId?: string | null;
  /** The new, structured subject area (design §2.2); JOURNAL only. */
  subjectCategoryId?: string | null;
  currentVersion: number;
  submittedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  /** Editor's desk-screening note, visible to the author once screening has concluded. */
  screeningNotes?: string | null;
  /** Deadline for the author's revision after a revision decision. */
  revisionDeadline?: string | null;
  withdrawalReason?: string | null;
  withdrawalRequestedAt?: string | null;
  authors?: PaperAuthorDTO[];
  versions?: PaperVersionDTO[];
}

export interface PaperListItemDTO {
  id: string;
  paperNumber: number;
  paperCode: string;
  title: string;
  subjectCategory: string | null;
  status: PaperStatus;
  submissionTarget: SubmissionTarget;
  conference?: { name: string; acronym: string } | null;
  track?: { name: string } | null;
  currentVersion: number;
  authorCount: number;
  submittedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePaperPayload {
  title: string;
  abstract: string;
  /** Legacy free text; JOURNAL only, and only one of this or subjectCategoryId is required, never neither. */
  subjectCategory?: string;
  keywords: string[];
  submissionTarget?: SubmissionTarget;
  /** Required when submissionTarget is CONFERENCE; refused when JOURNAL (AGENTS.md §3.6, chunk 4). */
  conferenceSlug?: string;
  trackId?: string;
  /** JOURNAL only; omitted defaults to the default journal. Refused when submissionTarget is CONFERENCE. */
  journalId?: string;
  /** A request, never a booking (design §4.3); JOURNAL only. */
  requestedIssueId?: string;
  /** The new, structured subject area (design §2.2); JOURNAL only. */
  subjectCategoryId?: string;
}

export interface UpdatePaperPayload {
  title?: string;
  abstract?: string;
  subjectCategory?: string;
  keywords?: string[];
  /** JOURNAL only. `null` clears a previously requested issue ("no preference"). */
  requestedIssueId?: string | null;
  /** JOURNAL only. */
  subjectCategoryId?: string;
}

export interface SubmissionValidationChecks {
  hasTitle: boolean;
  hasAbstract: boolean;
  /** JOURNAL only; trivially true for a CONFERENCE paper (it uses hasTrack instead). */
  hasSubjectCategory: boolean;
  /** CONFERENCE only; trivially true for a JOURNAL paper. */
  hasTrack: boolean;
  hasKeywords: boolean;
  hasAtLeastOneAuthor: boolean;
  hasCorrespondingAuthor: boolean;
  hasManuscriptFile: boolean;
  emailVerified: boolean;
  isDraft: boolean;
}

/** One required item of the pre-submission checklist, written by the server so the wording never drifts. */
export interface SubmissionChecklistItem {
  id: keyof SubmissionValidationChecks;
  label: string;
  passed: boolean;
  /** What to do when it is not yet satisfied; null when passed. */
  hint: string | null;
  /** Wizard step that fixes it (1 details, 2 authors, 3 files), or null when it cannot be fixed there. */
  fixStep: 1 | 2 | 3 | null;
}

/** A non-blocking suggestion (never prevents submission). */
export interface SubmissionAdvisory {
  id: 'ABSTRACT_LENGTH' | 'KEYWORD_COUNT' | 'SUBMITTER_NOT_ON_ROSTER' | 'DUPLICATE_MANUSCRIPT_HASH';
  label: string;
  detail: string;
  fixStep: 1 | 2 | 3 | null;
}

export interface SubmissionValidationResult {
  isReadyToSubmit: boolean;
  checks: SubmissionValidationChecks;
  blockers: string[];
  /** Every required item in display order, passed or not. */
  items: SubmissionChecklistItem[];
  advisories: SubmissionAdvisory[];
}

export interface PaperDashboardMetricsDTO {
  totalSubmissions: number;
  draftsCount: number;
  underReviewCount: number;
  revisionsRequiredCount: number;
  acceptedCount: number;
  publishedCount: number;
  /** Separate from the journal counts above, which all stay JOURNAL-only (AGENTS.md §3.4). */
  conferenceSubmissionsCount: number;
}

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
  subjectCategory: string;
  keywords: string[];
  status: PaperStatus;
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
  subjectCategory: string;
  status: PaperStatus;
  currentVersion: number;
  authorCount: number;
  submittedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePaperPayload {
  title: string;
  abstract: string;
  subjectCategory: string;
  keywords: string[];
}

export interface UpdatePaperPayload {
  title?: string;
  abstract?: string;
  subjectCategory?: string;
  keywords?: string[];
}

export interface SubmissionValidationChecks {
  hasTitle: boolean;
  hasAbstract: boolean;
  hasSubjectCategory: boolean;
  hasKeywords: boolean;
  hasAtLeastOneAuthor: boolean;
  hasCorrespondingAuthor: boolean;
  hasManuscriptFile: boolean;
  emailVerified: boolean;
  isDraft: boolean;
}

export interface SubmissionValidationResult {
  isReadyToSubmit: boolean;
  checks: SubmissionValidationChecks;
  blockers: string[];
}

export interface PaperDashboardMetricsDTO {
  totalSubmissions: number;
  draftsCount: number;
  underReviewCount: number;
  revisionsRequiredCount: number;
  acceptedCount: number;
  publishedCount: number;
}

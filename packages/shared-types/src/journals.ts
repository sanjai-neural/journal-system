import type { JournalStatus } from './enums.js';
import type { PublicationFrequency } from './archive.js';

export interface JournalSubjectCategoryDTO {
  id: string;
  name: string;
  displayOrder: number;
  isActive: boolean;
  paperCount: number;
}

export interface JournalListItemDTO {
  id: string;
  slug: string;
  name: string;
  shortName: string;
  status: JournalStatus;
  isDefault: boolean;
  volumeCount: number;
  paperCount: number;
  /** False means no active JournalSubjectCategory exists yet — authors cannot submit until one does. */
  hasActiveSubjectCategory: boolean;
}

export interface JournalDetailDTO {
  id: string;
  slug: string;
  name: string;
  shortName: string;
  printIssn: string | null;
  onlineIssn: string | null;
  publisher: string | null;
  doiPrefix: string | null;
  publicationFrequency: PublicationFrequency | null;
  issuesPerVolumeHint: number | null;
  licenseName: string | null;
  licenseUrl: string | null;
  contactEmail: string | null;
  /** Whole rupees, charged after acceptance; null = publishing is free. */
  publicationFeeInr: number | null;
  status: JournalStatus;
  version: number;
  isDefault: boolean;
  canDelete: boolean;
  createdAt: string;
  updatedAt: string;
  subjectCategories: JournalSubjectCategoryDTO[];
}

export interface CreateJournalPayload {
  slug: string;
  name: string;
  shortName: string;
  printIssn?: string | null;
  onlineIssn?: string | null;
  publisher?: string | null;
  doiPrefix?: string | null;
  publicationFrequency?: PublicationFrequency | null;
  issuesPerVolumeHint?: number | null;
  licenseName?: string | null;
  licenseUrl?: string | null;
  contactEmail?: string | null;
}

export type UpdateJournalPayload = Partial<CreateJournalPayload> & {
  expectedVersion: number;
  publicationFeeInr?: number | null;
};

export interface CreateJournalSubjectCategoryPayload {
  name: string;
}

/**
 * Multi-journal support, chunk 4 (AGENTS.md §3.6): the author-facing linked-list endpoints under
 * `/api/v1/author/journals/...`. Deliberately thin, new DTOs — never a reuse of the admin-facing shapes
 * above, which carry counts and other detail an author must never see (design §4.4).
 */
export interface AuthorJournalSummaryDTO {
  id: string;
  slug: string;
  name: string;
  shortName: string;
  /** Shown before submitting; null = no fee. */
  publicationFeeInr: number | null;
}

export interface AuthorVolumeSummaryDTO {
  id: string;
  number: number;
  year: number;
  title: string | null;
}

export interface AuthorIssueSummaryDTO {
  id: string;
  number: number;
  title: string | null;
  isSpecialIssue: boolean;
  volumeId: string;
}

export interface AuthorSubjectCategorySummaryDTO {
  id: string;
  name: string;
}

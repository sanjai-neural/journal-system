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

export type UpdateJournalPayload = Partial<CreateJournalPayload> & { expectedVersion: number };

export interface CreateJournalSubjectCategoryPayload {
  name: string;
}

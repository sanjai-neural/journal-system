import type {
  AttendanceMode,
  ConferenceCommitteeStatus,
  ConferenceDecisionOutcome,
  ConferenceFileKind,
  ConferenceStatus,
} from './enums.js';

export interface ConferenceTrackDTO {
  id: string;
  name: string;
  description: string | null;
  topics: string[];
  displayOrder: number;
  isActive: boolean;
  paperCount: number;
}

export interface ConferenceFileDTO {
  id: string;
  kind: ConferenceFileKind;
  title: string;
  fileName: string;
  sizeBytes: number;
  contentType: string;
  createdAt: string;
}

export interface ConferenceDeadlineExtensionDTO {
  id: string;
  authorUserId: string | null;
  authorName: string | null;
  newSubmissionDeadline: string;
  reason: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface ConferenceListItemDTO {
  id: string;
  slug: string;
  name: string;
  acronym: string;
  editionYear: number;
  status: ConferenceStatus;
  submissionDeadline: string;
  startDate: string | null;
  endDate: string | null;
  trackCount: number;
  submissionCount: number;
}

export interface ConferenceDetailDTO {
  id: string;
  slug: string;
  name: string;
  acronym: string;
  editionYear: number;
  description: string;
  venue: string | null;
  attendanceMode: AttendanceMode;
  city: string | null;
  country: string | null;
  website: string | null;
  contactEmail: string;
  timezone: string;
  startDate: string | null;
  endDate: string | null;
  submissionDeadline: string;
  reviewDeadline: string | null;
  notificationDate: string | null;
  cameraReadyDeadline: string | null;
  registrationDeadline: string | null;
  status: ConferenceStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
  tracks: ConferenceTrackDTO[];
  files: ConferenceFileDTO[];
  canDelete: boolean;
  publishChecklist: { blockers: string[]; warnings: string[] };
}

export interface CreateConferencePayload {
  slug: string;
  name: string;
  acronym: string;
  editionYear: number;
  description: string;
  venue?: string | null;
  attendanceMode?: AttendanceMode;
  city?: string | null;
  country?: string | null;
  website?: string | null;
  contactEmail: string;
  timezone: string;
  startDate?: string | null;
  endDate?: string | null;
  submissionDeadline: string;
  reviewDeadline?: string | null;
  notificationDate?: string | null;
  cameraReadyDeadline?: string | null;
  registrationDeadline?: string | null;
}

export type UpdateConferencePayload = Partial<Omit<CreateConferencePayload, 'slug'>> & {
  slug?: string;
  expectedVersion: number;
};

export interface CreateTrackPayload {
  name: string;
  description?: string | null;
  topics?: string[];
  isActive?: boolean;
}

export interface CreateExtensionPayload {
  authorUserId?: string | null;
  newSubmissionDeadline: string;
  reason: string;
}

// ---- Program Committee (C3) ----
export interface ConferenceCommitteeMemberDTO {
  id: string;
  evaluatorId: string;
  name: string;
  email: string;
  status: ConferenceCommitteeStatus;
  trackInterests: string[];
  invitedAt: string;
  respondedAt: string | null;
  declineReason: string | null;
  cancelledAt: string | null;
}

export interface InviteCommitteeMemberPayload {
  email: string;
  trackInterests?: string[];
}

// ---- Decisions (C3b) — admin only. Never sent to an author/evaluator/public endpoint. ----
export interface ConferenceDecisionDTO {
  id: string;
  paperId: string;
  outcome: ConferenceDecisionOutcome;
  decisionLetter: string;
  decidedAt: string;
  decidedByName: string;
  isOverride: boolean;
  previousDecisionId: string | null;
  releasedAt: string | null;
}

export interface RecordConferenceDecisionPayload {
  outcome: ConferenceDecisionOutcome;
  decisionLetter: string;
  overrideReason?: string;
}

export interface ConferenceDecisionStatusDTO {
  decision: ConferenceDecisionDTO | null;
  /** Whether the CURRENT admin may record/replace/clear right now. */
  canRecord: boolean;
  /** Human reason when `canRecord` is false (wrong status, released, or a conflict of interest); null otherwise. */
  blockedReason: string | null;
}

// ---- Batch decision release (C3c) — admin only ----
export interface ConferenceReleaseBlockerDTO {
  paperId: string;
  paperCode: string;
  reason: string;
}

export interface ConferenceReleaseOutcomeCountsDTO {
  accept: number;
  reject: number;
}

export interface ConferenceReleaseTrackCountsDTO extends ConferenceReleaseOutcomeCountsDTO {
  trackId: string | null;
  trackName: string;
}

export interface ConferenceReleasePreviewDTO {
  conferenceStatus: ConferenceStatus;
  version: number;
  /** True only when the conference is IN_REVIEW and every blocker below is resolved. */
  canRelease: boolean;
  blockers: ConferenceReleaseBlockerDTO[];
  counts: ConferenceReleaseOutcomeCountsDTO;
  byTrack: ConferenceReleaseTrackCountsDTO[];
}

export interface ReleaseConferenceDecisionsPayload {
  expectedVersion: number;
}

export interface ConferenceReleaseResultDTO {
  released: number;
  accepted: number;
  rejected: number;
}

export interface ConferenceDecisionEmailDTO {
  id: string;
  paperId: string;
  paperCode: string;
  recipient: string;
  recipientName: string;
  status: 'PENDING' | 'SENT' | 'FAILED';
  attempts: number;
  lastError: string | null;
  sentAt: string | null;
  /** Claimed but never resolved (a crash mid-send), or PENDING and unclaimed far longer than it should
   * ever take to be picked up — shown on the release screen and included by retry, same as FAILED. */
  stuck: boolean;
}

// ---- Public ----
export interface PublicConferenceListItemDTO {
  id: string;
  slug: string;
  name: string;
  acronym: string;
  editionYear: number;
  status: ConferenceStatus;
  attendanceMode: AttendanceMode;
  city: string | null;
  country: string | null;
  timezone: string;
  startDate: string | null;
  endDate: string | null;
  submissionDeadline: string;
  isOpenForSubmission: boolean;
}

export interface PublicConferenceDetailDTO extends PublicConferenceListItemDTO {
  description: string;
  venue: string | null;
  website: string | null;
  contactEmail: string;
  reviewDeadline: string | null;
  notificationDate: string | null;
  cameraReadyDeadline: string | null;
  registrationDeadline: string | null;
  tracks: Array<{ id: string; name: string; description: string | null; topics: string[] }>;
  files: Array<{ id: string; kind: ConferenceFileKind; title: string; fileName: string }>;
}

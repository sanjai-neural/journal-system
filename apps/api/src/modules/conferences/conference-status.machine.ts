import { ConferenceStatus } from '@prisma/client';
import { conflict } from './common.js';
import { ErrorCode } from '../../constants/http.constants.js';

/**
 * The conference lifecycle implemented in phases C1-C2 (docs/CONFERENCE_DESIGN.md §3.4). The five later statuses
 * (IN_REVIEW ... PROCEEDINGS_PUBLISHED) exist in the enum for later phases but have no transition into them yet.
 */
const TRANSITIONS: Record<ConferenceStatus, readonly ConferenceStatus[]> = {
  DRAFT: [ConferenceStatus.PUBLISHED, ConferenceStatus.ARCHIVED],
  PUBLISHED: [ConferenceStatus.SUBMISSIONS_CLOSED, ConferenceStatus.ARCHIVED],
  SUBMISSIONS_CLOSED: [
    ConferenceStatus.PUBLISHED,
    ConferenceStatus.ARCHIVED,
    ConferenceStatus.IN_REVIEW,
  ],
  IN_REVIEW: [],
  DECISIONS_RELEASED: [],
  CAMERA_READY: [],
  CONFERENCE_HELD: [],
  PROCEEDINGS_PUBLISHED: [],
  ARCHIVED: [],
};

export function assertConferenceTransition(from: ConferenceStatus, to: ConferenceStatus): void {
  if (!TRANSITIONS[from]?.includes(to)) {
    throw conflict(
      `A conference in status ${from} cannot move to ${to}.`,
      ErrorCode.CONFERENCE_STATE_CONFLICT,
    );
  }
}

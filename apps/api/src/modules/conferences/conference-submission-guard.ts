import {
  ConferenceStatus,
  type Conference,
  type ConferenceTrack,
  type Prisma,
} from '@prisma/client';
import { conflict, missing } from './common.js';
import { ErrorCode } from '../../constants/http.constants.js';
import { effectiveSubmissionDeadline, isWithinDeadline } from './conference-deadline.js';
import type { Clock } from '../../jobs/release-scheduler.js';

/**
 * A manual SUBMISSIONS_CLOSED blocks every author, including one holding an extension: status is checked
 * first and independently, so an extension is never consulted once the conference is closed. A DRAFT
 * conference is 404 (invisible), not 409 (docs/CONFERENCE_DESIGN.md §0.E).
 */
export function assertConferenceOpenForSubmission(conference: Conference): void {
  if (conference.status === ConferenceStatus.DRAFT) {
    throw missing('Conference not found', ErrorCode.CONFERENCE_NOT_FOUND);
  }
  if (conference.status !== ConferenceStatus.PUBLISHED) {
    throw conflict(
      'This conference is not currently accepting submissions.',
      ErrorCode.CONFERENCE_SUBMISSIONS_CLOSED,
    );
  }
}

export async function assertWithinSubmissionDeadline(
  tx: Prisma.TransactionClient,
  conference: Conference,
  authorUserId: string,
  clock: Clock = () => new Date(),
): Promise<void> {
  const effective = await effectiveSubmissionDeadline(
    tx,
    conference.id,
    conference.submissionDeadline,
    authorUserId,
  );
  if (!isWithinDeadline(clock(), effective)) {
    throw conflict(
      'The submission deadline for this conference has passed.',
      ErrorCode.CONFERENCE_DEADLINE_PASSED,
    );
  }
}

export function assertTrackBelongsAndActive(
  track: ConferenceTrack | null,
  conferenceId: string,
): ConferenceTrack {
  if (!track || track.conferenceId !== conferenceId) {
    throw missing('Track not found', ErrorCode.TRACK_NOT_FOUND);
  }
  if (!track.isActive) {
    throw conflict('This track is no longer accepting submissions.', ErrorCode.TRACK_INACTIVE);
  }
  return track;
}

/** Runs every check that gates a CONFERENCE submission, at both draft creation and submit time. */
export async function assertConferenceSubmittable(
  tx: Prisma.TransactionClient,
  conference: Conference,
  track: ConferenceTrack | null,
  authorUserId: string,
  clock?: Clock,
): Promise<void> {
  assertConferenceOpenForSubmission(conference);
  assertTrackBelongsAndActive(track, conference.id);
  await assertWithinSubmissionDeadline(tx, conference, authorUserId, clock);
}

import { ConferenceStatus, type Prisma } from '@prisma/client';

/**
 * THE visibility rule of the public conference pages (docs/CONFERENCE_DESIGN.md §3.3). Every public query and
 * every public file download goes through this module.
 *
 *  - A conference is PUBLIC as soon as it leaves DRAFT: PUBLISHED, SUBMISSIONS_CLOSED, IN_REVIEW,
 *    DECISIONS_RELEASED, CAMERA_READY, CONFERENCE_HELD, PROCEEDINGS_PUBLISHED or ARCHIVED.
 *  - DRAFT never appears in any public route, listing or file download: a direct lookup is 404, never 403
 *    (editors are invisible to the public, the same pattern as a DRAFT paper to an editor route).
 */
const PUBLIC_STATUSES: ConferenceStatus[] = [
  ConferenceStatus.PUBLISHED,
  ConferenceStatus.SUBMISSIONS_CLOSED,
  ConferenceStatus.IN_REVIEW,
  ConferenceStatus.DECISIONS_RELEASED,
  ConferenceStatus.CAMERA_READY,
  ConferenceStatus.CONFERENCE_HELD,
  ConferenceStatus.PROCEEDINGS_PUBLISHED,
  ConferenceStatus.ARCHIVED,
];

export const publicConferenceWhere = (): Prisma.ConferenceWhereInput => ({
  status: { in: PUBLIC_STATUSES },
});

export const isConferencePublic = (conference: { status: ConferenceStatus }): boolean =>
  PUBLIC_STATUSES.includes(conference.status);

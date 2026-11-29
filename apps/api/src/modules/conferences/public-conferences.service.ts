import { ConferenceStatus, Prisma } from '@prisma/client';
import type { PublicConferenceDetailDTO, PublicConferenceListItemDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { missing } from './common.js';
import { ErrorCode } from '../../constants/http.constants.js';
import { isConferencePublic, publicConferenceWhere } from './conference-visibility.js';

type Row = Prisma.ConferenceGetPayload<object>;

function toListItem(c: Row): PublicConferenceListItemDTO {
  return {
    id: c.id,
    slug: c.slug,
    name: c.name,
    acronym: c.acronym,
    editionYear: c.editionYear,
    status: c.status,
    attendanceMode: c.attendanceMode,
    city: c.city,
    country: c.country,
    timezone: c.timezone,
    startDate: c.startDate?.toISOString() ?? null,
    endDate: c.endDate?.toISOString() ?? null,
    submissionDeadline: c.submissionDeadline.toISOString(),
    isOpenForSubmission:
      c.status === ConferenceStatus.PUBLISHED && c.submissionDeadline.getTime() > Date.now(),
  };
}

export class PublicConferencesService {
  /** Open for submission first, then upcoming, then past (brief Step 4.4). */
  public static async list(filter: { openOnly?: boolean; upcomingOnly?: boolean }) {
    const rows = await prisma.conference.findMany({
      where: publicConferenceWhere(),
      orderBy: { submissionDeadline: 'desc' },
    });
    const now = Date.now();
    const items = rows.map(toListItem);
    const filtered = items.filter((c) => {
      if (filter.openOnly) return c.isOpenForSubmission;
      if (filter.upcomingOnly) return new Date(c.submissionDeadline).getTime() > now;
      return true;
    });
    const open = filtered.filter((c) => c.isOpenForSubmission);
    const upcoming = filtered.filter(
      (c) => !c.isOpenForSubmission && new Date(c.submissionDeadline).getTime() > now,
    );
    const past = filtered.filter(
      (c) => !c.isOpenForSubmission && new Date(c.submissionDeadline).getTime() <= now,
    );
    return [...open, ...upcoming, ...past];
  }

  public static async getBySlug(slug: string): Promise<PublicConferenceDetailDTO> {
    const row = await prisma.conference.findUnique({
      where: { slug },
      include: {
        tracks: { where: { isActive: true }, orderBy: { displayOrder: 'asc' } },
        files: true,
      },
    });
    if (!row || !isConferencePublic(row)) {
      throw missing('Conference not found', ErrorCode.CONFERENCE_NOT_FOUND);
    }
    const base = toListItem(row);
    return {
      ...base,
      description: row.description,
      venue: row.venue,
      website: row.website,
      contactEmail: row.contactEmail,
      reviewDeadline: row.reviewDeadline?.toISOString() ?? null,
      notificationDate: row.notificationDate?.toISOString() ?? null,
      cameraReadyDeadline: row.cameraReadyDeadline?.toISOString() ?? null,
      registrationDeadline: row.registrationDeadline?.toISOString() ?? null,
      tracks: row.tracks.map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        topics: t.topics,
      })),
      files: row.files.map((f) => ({
        id: f.id,
        kind: f.kind,
        title: f.title,
        fileName: f.fileName,
      })),
    };
  }
}

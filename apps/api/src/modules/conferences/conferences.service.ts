import { ConferenceStatus, Prisma, UserRole, type Conference } from '@prisma/client';
import type {
  ConferenceDetailDTO,
  ConferenceListItemDTO,
  CreateConferencePayload,
  UpdateConferencePayload,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { FileStorageService } from '../papers/file-storage.service.js';
import { assertVersion, badRequest, conflict, lockConference, missing } from './common.js';
import { ErrorCode } from '../../constants/http.constants.js';
import { assertConferenceTransition } from './conference-status.machine.js';
import { isConferencePublic } from './conference-visibility.js';
import type { Actor } from './common.js';

const detailInclude = {
  tracks: { orderBy: { displayOrder: 'asc' }, include: { _count: { select: { papers: true } } } },
  files: { orderBy: { createdAt: 'desc' } },
  _count: { select: { papers: true } },
} satisfies Prisma.ConferenceInclude;

type ConferenceDetailRow = Prisma.ConferenceGetPayload<{ include: typeof detailInclude }>;

const slugTaken = () =>
  conflict('A conference with this slug already exists.', ErrorCode.CONFERENCE_SLUG_TAKEN);
const acronymTaken = () =>
  conflict(
    'A conference with this acronym already exists for this edition year.',
    ErrorCode.CONFERENCE_ACRONYM_TAKEN,
  );
const isUniqueViolation = (error: unknown, field: string): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002' &&
  JSON.stringify(error.meta ?? {}).includes(field);

/** The publish checklist (brief §Step 2): blockers stop publishing, warnings do not. */
function publishChecklist(c: ConferenceDetailRow): { blockers: string[]; warnings: string[] } {
  const blockers: string[] = [];
  const warnings: string[] = [];
  if (!c.name.trim()) blockers.push('Name is required.');
  if (!c.acronym.trim()) blockers.push('Acronym is required.');
  if (!c.slug.trim()) blockers.push('Slug is required.');
  if (!c.description.trim()) blockers.push('Description is required.');
  if (!c.contactEmail.trim()) blockers.push('Contact e-mail is required.');
  if (!c.timezone.trim()) blockers.push('Timezone is required.');
  if (!c.venue?.trim() && c.attendanceMode === 'IN_PERSON') {
    blockers.push('A venue is required for an in-person conference, or set it to virtual/hybrid.');
  }
  const activeTracks = c.tracks.filter((t) => t.isActive);
  if (activeTracks.length === 0) blockers.push('At least one active track is required.');
  if (c.submissionDeadline.getTime() <= Date.now()) {
    blockers.push('The submission deadline must be in the future.');
  }
  if (!c.files.some((f) => f.kind === 'CALL_FOR_PAPERS')) {
    warnings.push('No call-for-papers file has been uploaded yet.');
  }
  return { blockers, warnings };
}

function toListItem(
  c: Conference & { _count: { tracks: number; papers: number } },
): ConferenceListItemDTO {
  return {
    id: c.id,
    slug: c.slug,
    name: c.name,
    acronym: c.acronym,
    editionYear: c.editionYear,
    status: c.status,
    submissionDeadline: c.submissionDeadline.toISOString(),
    startDate: c.startDate?.toISOString() ?? null,
    endDate: c.endDate?.toISOString() ?? null,
    trackCount: c._count.tracks,
    submissionCount: c._count.papers,
  };
}

function toDetailDTO(c: ConferenceDetailRow): ConferenceDetailDTO {
  return {
    id: c.id,
    slug: c.slug,
    name: c.name,
    acronym: c.acronym,
    editionYear: c.editionYear,
    description: c.description,
    venue: c.venue,
    attendanceMode: c.attendanceMode,
    city: c.city,
    country: c.country,
    website: c.website,
    contactEmail: c.contactEmail,
    timezone: c.timezone,
    startDate: c.startDate?.toISOString() ?? null,
    endDate: c.endDate?.toISOString() ?? null,
    submissionDeadline: c.submissionDeadline.toISOString(),
    reviewDeadline: c.reviewDeadline?.toISOString() ?? null,
    notificationDate: c.notificationDate?.toISOString() ?? null,
    cameraReadyDeadline: c.cameraReadyDeadline?.toISOString() ?? null,
    registrationDeadline: c.registrationDeadline?.toISOString() ?? null,
    status: c.status,
    version: c.version,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    tracks: c.tracks.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      topics: t.topics,
      displayOrder: t.displayOrder,
      isActive: t.isActive,
      paperCount: t._count.papers,
    })),
    files: c.files.map((f) => ({
      id: f.id,
      kind: f.kind,
      title: f.title,
      fileName: f.fileName,
      sizeBytes: f.sizeBytes,
      contentType: f.contentType,
      createdAt: f.createdAt.toISOString(),
    })),
    canDelete: c.status === ConferenceStatus.DRAFT && c._count.papers === 0,
    publishChecklist: publishChecklist(c),
  };
}

const dateFields = [
  'startDate',
  'endDate',
  'submissionDeadline',
  'reviewDeadline',
  'notificationDate',
  'cameraReadyDeadline',
  'registrationDeadline',
] as const;

/** Converts ISO date strings in a payload to Date objects for the fields present. */
function toDateData(payload: Record<string, unknown>): Record<string, Date | null> {
  const out: Record<string, Date | null> = {};
  for (const field of dateFields) {
    if (field in payload) {
      const value = payload[field] as string | null | undefined;
      out[field] = value ? new Date(value) : null;
    }
  }
  return out;
}

export class ConferencesService {
  public static async list(query: { status?: ConferenceStatus; search?: string }) {
    const where: Prisma.ConferenceWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { acronym: { contains: query.search, mode: 'insensitive' } },
              { slug: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const rows = await prisma.conference.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { tracks: true, papers: true } } },
    });
    return rows.map(toListItem);
  }

  public static async get(id: string): Promise<ConferenceDetailDTO> {
    const row = await prisma.conference.findUnique({ where: { id }, include: detailInclude });
    if (!row) throw missing('Conference not found', ErrorCode.CONFERENCE_NOT_FOUND);
    return toDetailDTO(row);
  }

  public static async create(
    payload: CreateConferencePayload,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<ConferenceDetailDTO> {
    try {
      const id = await prisma.$transaction(async (tx) => {
        const created = await tx.conference.create({
          data: {
            slug: payload.slug,
            name: payload.name,
            acronym: payload.acronym,
            editionYear: payload.editionYear,
            description: payload.description,
            venue: payload.venue ?? null,
            attendanceMode: payload.attendanceMode ?? 'IN_PERSON',
            city: payload.city ?? null,
            country: payload.country ?? null,
            website: payload.website ?? null,
            contactEmail: payload.contactEmail,
            timezone: payload.timezone,
            createdById: admin.id,
            ...toDateData(payload as unknown as Record<string, unknown>),
            submissionDeadline: new Date(payload.submissionDeadline),
          },
        });
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'CONFERENCE_CREATED',
          entityType: 'Conference',
          entityId: created.id,
          details: {
            slug: created.slug,
            acronym: created.acronym,
            editionYear: created.editionYear,
          },
          ...meta,
        });
        return created.id;
      });
      return this.get(id);
    } catch (error) {
      if (isUniqueViolation(error, 'slug')) throw slugTaken();
      if (isUniqueViolation(error, 'acronym')) throw acronymTaken();
      throw error;
    }
  }

  public static async update(
    id: string,
    payload: UpdateConferencePayload,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<ConferenceDetailDTO> {
    try {
      await prisma.$transaction(async (tx) => {
        const current = await lockConference(tx, id);
        assertVersion(current.version, payload.expectedVersion);
        const papers = await tx.paper.count({ where: { conferenceId: id } });
        if (papers > 0 && (payload.acronym || payload.editionYear || payload.slug)) {
          throw conflict(
            'Acronym, edition year and slug cannot change once a paper has been submitted to this conference.',
            ErrorCode.CONFERENCE_IDENTITY_LOCKED,
          );
        }
        if (current.status !== ConferenceStatus.DRAFT && payload.slug) {
          throw conflict(
            'The slug cannot change once the conference has left draft.',
            ErrorCode.CONFERENCE_IDENTITY_LOCKED,
          );
        }
        const fields = payload;
        const SCALAR_FIELDS = [
          'slug',
          'name',
          'acronym',
          'editionYear',
          'description',
          'venue',
          'attendanceMode',
          'city',
          'country',
          'website',
          'contactEmail',
          'timezone',
        ] as const;
        const scalarData: Record<string, unknown> = {};
        for (const key of SCALAR_FIELDS) {
          if (key in fields) scalarData[key] = (fields as Record<string, unknown>)[key];
        }
        await tx.conference.update({
          where: { id },
          data: {
            ...scalarData,
            ...toDateData(fields as Record<string, unknown>),
            version: { increment: 1 },
          },
        });
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'CONFERENCE_UPDATED',
          entityType: 'Conference',
          entityId: id,
          details: { fields: Object.keys(fields) },
          ...meta,
        });
      });
      return this.get(id);
    } catch (error) {
      if (isUniqueViolation(error, 'slug')) throw slugTaken();
      if (isUniqueViolation(error, 'acronym')) throw acronymTaken();
      throw error;
    }
  }

  public static async remove(
    id: string,
    expectedVersion: number,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<void> {
    const fileKeys = await prisma.$transaction(async (tx) => {
      const current = await lockConference(tx, id);
      assertVersion(current.version, expectedVersion);
      if (current.status !== ConferenceStatus.DRAFT) {
        throw conflict(
          'Only a draft conference can be deleted.',
          ErrorCode.CONFERENCE_STATE_CONFLICT,
        );
      }
      const papers = await tx.paper.count({ where: { conferenceId: id } });
      if (papers > 0) {
        throw conflict(
          'A conference with submissions cannot be deleted.',
          ErrorCode.CONFERENCE_NOT_EMPTY,
        );
      }
      const files = await tx.conferenceFile.findMany({
        where: { conferenceId: id },
        select: { fileKey: true },
      });
      await tx.conferenceDeadlineExtension.deleteMany({ where: { conferenceId: id } });
      await tx.conferenceFile.deleteMany({ where: { conferenceId: id } });
      await tx.conferenceTrack.deleteMany({ where: { conferenceId: id } });
      await tx.conference.delete({ where: { id } });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'CONFERENCE_DELETED',
        entityType: 'Conference',
        entityId: id,
        details: { slug: current.slug },
        ...meta,
      });
      return files.map((f) => f.fileKey);
    });
    for (const key of fileKeys) {
      await FileStorageService.cleanupFiles(key);
    }
  }

  private static async transitionTo(
    id: string,
    expectedVersion: number,
    to: ConferenceStatus,
    admin: Actor,
    meta: RequestMeta,
    action: string,
    extra?: (tx: Prisma.TransactionClient, current: Conference) => Promise<void>,
  ): Promise<ConferenceDetailDTO> {
    await prisma.$transaction(async (tx) => {
      const current = await lockConference(tx, id);
      assertVersion(current.version, expectedVersion);
      assertConferenceTransition(current.status, to);
      if (to === ConferenceStatus.PUBLISHED && current.status === ConferenceStatus.DRAFT) {
        const detail = await tx.conference.findUniqueOrThrow({
          where: { id },
          include: detailInclude,
        });
        const { blockers } = publishChecklist(detail);
        if (blockers.length > 0) {
          throw badRequest(
            `This conference cannot be published yet: ${blockers.join(' ')}`,
            ErrorCode.CONFERENCE_PUBLISH_BLOCKED,
          );
        }
      }
      await extra?.(tx, current);
      await tx.conference.update({
        where: { id },
        data: { status: to, version: { increment: 1 } },
      });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action,
        entityType: 'Conference',
        entityId: id,
        details: { from: current.status, to },
        ...meta,
      });
    });
    return this.get(id);
  }

  public static publish(id: string, expectedVersion: number, admin: Actor, meta: RequestMeta = {}) {
    return this.transitionTo(
      id,
      expectedVersion,
      ConferenceStatus.PUBLISHED,
      admin,
      meta,
      'CONFERENCE_PUBLISHED',
    );
  }

  public static closeSubmissions(
    id: string,
    expectedVersion: number,
    admin: Actor,
    meta: RequestMeta = {},
  ) {
    return this.transitionTo(
      id,
      expectedVersion,
      ConferenceStatus.SUBMISSIONS_CLOSED,
      admin,
      meta,
      'CONFERENCE_SUBMISSIONS_CLOSED',
    );
  }

  /** Reopens only while the effective deadline is still in the future, or with a new deadline supplied. */
  public static reopenSubmissions(
    id: string,
    expectedVersion: number,
    newSubmissionDeadline: string | undefined,
    admin: Actor,
    meta: RequestMeta = {},
  ) {
    return this.transitionTo(
      id,
      expectedVersion,
      ConferenceStatus.PUBLISHED,
      admin,
      meta,
      'CONFERENCE_REOPENED',
      async (tx, current) => {
        const deadline = newSubmissionDeadline
          ? new Date(newSubmissionDeadline)
          : current.submissionDeadline;
        if (deadline.getTime() <= Date.now()) {
          throw badRequest(
            'Reopening needs the submission deadline to be in the future, or a new future deadline.',
            ErrorCode.VALIDATION_ERROR,
          );
        }
        if (newSubmissionDeadline) {
          await tx.conference.update({ where: { id }, data: { submissionDeadline: deadline } });
        }
      },
    );
  }

  /** Explicit, chair-driven move into review (AGENTS.md §3.5, amendment c): never a side effect of
   * assignment. Requires reviewDeadline set and in the future. */
  public static startReview(
    id: string,
    expectedVersion: number,
    admin: Actor,
    meta: RequestMeta = {},
  ) {
    return this.transitionTo(
      id,
      expectedVersion,
      ConferenceStatus.IN_REVIEW,
      admin,
      meta,
      'CONFERENCE_REVIEW_STARTED',
      async (_tx, current) => {
        if (!current.reviewDeadline) {
          throw badRequest(
            'Set a review deadline before starting review.',
            ErrorCode.CONFERENCE_REVIEW_DEADLINE_REQUIRED,
          );
        }
        if (current.reviewDeadline.getTime() <= Date.now()) {
          throw badRequest(
            'The review deadline must be in the future to start review.',
            ErrorCode.CONFERENCE_REVIEW_DEADLINE_REQUIRED,
          );
        }
      },
    );
  }

  public static archive(id: string, expectedVersion: number, admin: Actor, meta: RequestMeta = {}) {
    return this.transitionTo(
      id,
      expectedVersion,
      ConferenceStatus.ARCHIVED,
      admin,
      meta,
      'CONFERENCE_ARCHIVED',
    );
  }
}

export { isConferencePublic };

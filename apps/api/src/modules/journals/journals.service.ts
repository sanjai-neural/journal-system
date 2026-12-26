import { JournalStatus, Prisma, UserRole, type Journal } from '@prisma/client';
import type {
  CreateJournalPayload,
  JournalDetailDTO,
  JournalListItemDTO,
  UpdateJournalPayload,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { loadKeys, readControls } from '../payments/payment-config.js';
import { assertVersion, conflict, journalNotFound, lockJournal, type Actor } from './common.js';
import { DEFAULT_JOURNAL_SLUG } from './default-journal.js';
import { toSubjectCategoryDTO } from './journal-subject-categories.service.js';

const slugTaken = () =>
  conflict('A journal with this slug already exists.', ErrorCode.JOURNAL_SLUG_TAKEN);
const shortNameTaken = () =>
  conflict('A journal with this short name already exists.', ErrorCode.JOURNAL_SHORTNAME_TAKEN);
const isUniqueViolation = (error: unknown, field: string): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002' &&
  JSON.stringify(error.meta ?? {}).includes(field);

const detailInclude = {
  subjectCategories: {
    orderBy: { displayOrder: 'asc' },
    include: { _count: { select: { papers: true } } },
  },
  _count: { select: { papers: true } },
} satisfies Prisma.JournalInclude;

type JournalDetailRow = Prisma.JournalGetPayload<{ include: typeof detailInclude }>;

function toListItem(
  j: Journal & {
    _count: { volumes: number; papers: number; subjectCategories: number };
  },
): JournalListItemDTO {
  return {
    id: j.id,
    slug: j.slug,
    name: j.name,
    shortName: j.shortName,
    status: j.status,
    isDefault: j.slug === DEFAULT_JOURNAL_SLUG,
    volumeCount: j._count.volumes,
    paperCount: j._count.papers,
    hasActiveSubjectCategory: j._count.subjectCategories > 0,
  };
}

function toDetailDTO(j: JournalDetailRow): JournalDetailDTO {
  return {
    id: j.id,
    slug: j.slug,
    name: j.name,
    shortName: j.shortName,
    printIssn: j.printIssn,
    onlineIssn: j.onlineIssn,
    publisher: j.publisher,
    doiPrefix: j.doiPrefix,
    publicationFrequency: j.publicationFrequency,
    issuesPerVolumeHint: j.issuesPerVolumeHint,
    licenseName: j.licenseName,
    licenseUrl: j.licenseUrl,
    contactEmail: j.contactEmail,
    publicationFeeInr: j.publicationFeeInr,
    status: j.status,
    version: j.version,
    isDefault: j.slug === DEFAULT_JOURNAL_SLUG,
    canDelete: j.slug !== DEFAULT_JOURNAL_SLUG && j._count.papers === 0,
    createdAt: j.createdAt.toISOString(),
    updatedAt: j.updatedAt.toISOString(),
    subjectCategories: j.subjectCategories.map(toSubjectCategoryDTO),
  };
}

export class JournalsService {
  public static async list(query: { status?: JournalStatus }): Promise<JournalListItemDTO[]> {
    const rows = await prisma.journal.findMany({
      where: query.status ? { status: query.status } : undefined,
      orderBy: { name: 'asc' },
      include: {
        _count: {
          select: {
            volumes: true,
            papers: true,
            subjectCategories: { where: { isActive: true } },
          },
        },
      },
    });
    return rows.map(toListItem);
  }

  public static async get(id: string): Promise<JournalDetailDTO> {
    const row = await prisma.journal.findUnique({ where: { id }, include: detailInclude });
    if (!row) throw journalNotFound();
    return toDetailDTO(row);
  }

  public static async create(
    payload: CreateJournalPayload,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<JournalDetailDTO> {
    try {
      const id = await prisma.$transaction(async (tx) => {
        const created = await tx.journal.create({
          data: {
            slug: payload.slug,
            name: payload.name,
            shortName: payload.shortName,
            printIssn: payload.printIssn ?? null,
            onlineIssn: payload.onlineIssn ?? null,
            publisher: payload.publisher ?? null,
            doiPrefix: payload.doiPrefix ?? null,
            publicationFrequency: payload.publicationFrequency ?? null,
            issuesPerVolumeHint: payload.issuesPerVolumeHint ?? null,
            licenseName: payload.licenseName ?? null,
            licenseUrl: payload.licenseUrl ?? null,
            contactEmail: payload.contactEmail ?? null,
            createdById: admin.id,
          },
        });
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'JOURNAL_CREATED',
          entityType: 'Journal',
          entityId: created.id,
          details: { slug: created.slug, shortName: created.shortName },
          ...meta,
        });
        return created.id;
      });
      return this.get(id);
    } catch (error) {
      if (isUniqueViolation(error, 'slug')) throw slugTaken();
      if (isUniqueViolation(error, 'shortName')) throw shortNameTaken();
      throw error;
    }
  }

  public static async update(
    id: string,
    payload: UpdateJournalPayload,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<JournalDetailDTO> {
    try {
      await prisma.$transaction(async (tx) => {
        const current = await lockJournal(tx, id);
        assertVersion(current.version, payload.expectedVersion);
        const identityChange =
          (payload.slug !== undefined && payload.slug !== current.slug) ||
          (payload.shortName !== undefined && payload.shortName !== current.shortName);
        if (identityChange) {
          const referenced =
            (await tx.volume.count({ where: { journalId: id } })) > 0 ||
            (await tx.paper.count({ where: { journalId: id } })) > 0;
          // The database trigger (trg_guard_journal_identity) enforces this too; this check exists so the
          // caller gets a clean 409 instead of a raw Postgres error from the trigger firing underneath.
          if (referenced) {
            throw conflict(
              'Slug and short name cannot change once this journal has a volume or paper.',
              ErrorCode.JOURNAL_IDENTITY_LOCKED,
            );
          }
        }
        const newFee = payload.publicationFeeInr;
        if (
          newFee &&
          newFee !== current.publicationFeeInr &&
          !(await loadKeys(tx, (await readControls(tx)).mode))
        ) {
          const message =
            'Add your Razorpay keys under Payments → Settings first; otherwise authors could not pay.';
          throw new AppError(message, HttpStatus.UNPROCESSABLE_ENTITY, ErrorCode.VALIDATION_ERROR, [
            { field: 'publicationFeeInr', message },
          ]);
        }
        const FIELDS = [
          'name',
          'printIssn',
          'onlineIssn',
          'publisher',
          'doiPrefix',
          'publicationFrequency',
          'issuesPerVolumeHint',
          'licenseName',
          'licenseUrl',
          'contactEmail',
          'publicationFeeInr',
        ] as const;
        const data: Record<string, unknown> = {};
        for (const key of FIELDS) if (key in payload) data[key] = payload[key];
        if (payload.slug !== undefined) data.slug = payload.slug;
        if (payload.shortName !== undefined) data.shortName = payload.shortName;
        await tx.journal.update({
          where: { id },
          data: { ...data, version: { increment: 1 } },
        });
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'JOURNAL_UPDATED',
          entityType: 'Journal',
          entityId: id,
          details: {
            fields: Object.keys(payload).filter((k) => k !== 'expectedVersion'),
            ...(newFee !== undefined && newFee !== current.publicationFeeInr
              ? { publicationFeeInr: { from: current.publicationFeeInr, to: newFee } }
              : {}),
          },
          ...meta,
        });
      });
      return this.get(id);
    } catch (error) {
      if (isUniqueViolation(error, 'slug')) throw slugTaken();
      if (isUniqueViolation(error, 'shortName')) throw shortNameTaken();
      throw error;
    }
  }

  private static async transitionTo(
    id: string,
    expectedVersion: number,
    to: JournalStatus,
    admin: Actor,
    meta: RequestMeta,
    action: string,
  ): Promise<JournalDetailDTO> {
    await prisma.$transaction(async (tx) => {
      const current = await lockJournal(tx, id);
      assertVersion(current.version, expectedVersion);
      if (current.status === to) {
        throw conflict(
          to === JournalStatus.ARCHIVED
            ? 'This journal is already archived.'
            : 'This journal is already active.',
          ErrorCode.JOURNAL_STATE_CONFLICT,
        );
      }
      await tx.journal.update({ where: { id }, data: { status: to, version: { increment: 1 } } });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action,
        entityType: 'Journal',
        entityId: id,
        details: { from: current.status, to },
        ...meta,
      });
    });
    return this.get(id);
  }

  public static archive(id: string, expectedVersion: number, admin: Actor, meta: RequestMeta = {}) {
    return this.transitionTo(
      id,
      expectedVersion,
      JournalStatus.ARCHIVED,
      admin,
      meta,
      'JOURNAL_ARCHIVED',
    );
  }

  public static unarchive(
    id: string,
    expectedVersion: number,
    admin: Actor,
    meta: RequestMeta = {},
  ) {
    return this.transitionTo(
      id,
      expectedVersion,
      JournalStatus.ACTIVE,
      admin,
      meta,
      'JOURNAL_UNARCHIVED',
    );
  }

  public static async remove(
    id: string,
    expectedVersion: number,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      // Lock-order rule (design §11): read/count the children (Paper, Volume) before locking the parent.
      // This first count is a fast-path rejection only (saves taking the lock for an obviously non-empty
      // journal); it is NOT the authoritative check, since a Paper or Volume can still be inserted,
      // referencing this journal, in the window between this read and the lock below (Postgres only
      // blocks that insert once the FOR UPDATE lock is actually held). The re-check after the lock
      // (AGENTS.md §3.6, chunk 3 follow-up) is what makes this race-free.
      const paperCount = await tx.paper.count({ where: { journalId: id } });
      const volumeCount = await tx.volume.count({ where: { journalId: id } });
      if (paperCount > 0 || volumeCount > 0) {
        throw conflict(
          'A journal with volumes or papers cannot be deleted.',
          ErrorCode.JOURNAL_NOT_EMPTY,
        );
      }
      const current = await lockJournal(tx, id);
      if (current.slug === DEFAULT_JOURNAL_SLUG) {
        throw conflict(
          'The default journal cannot be deleted.',
          ErrorCode.DEFAULT_JOURNAL_PROTECTED,
        );
      }
      assertVersion(current.version, expectedVersion);
      // Authoritative re-check: the journal row is now locked FOR UPDATE, so no concurrent transaction can
      // commit a new Paper/Volume referencing it until this one ends — a stale pre-lock count can no
      // longer slip a referenced journal through to the delete below.
      const referencedNow =
        (await tx.paper.count({ where: { journalId: id } })) > 0 ||
        (await tx.volume.count({ where: { journalId: id } })) > 0;
      if (referencedNow) {
        throw conflict(
          'A journal with volumes or papers cannot be deleted.',
          ErrorCode.JOURNAL_NOT_EMPTY,
        );
      }
      await tx.journalSubjectCategory.deleteMany({ where: { journalId: id } });
      await tx.journal.delete({ where: { id } });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'JOURNAL_DELETED',
        entityType: 'Journal',
        entityId: id,
        details: { slug: current.slug },
        ...meta,
      });
    });
  }
}

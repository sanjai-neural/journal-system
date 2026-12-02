import { PaperStatus, Prisma, UserRole } from '@prisma/client';
import type {
  CreateJournalSubjectCategoryPayload,
  JournalSubjectCategoryDTO,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { ErrorCode } from '../../constants/http.constants.js';
import { conflict, lockJournal, subjectCategoryNotFound, type Actor } from './common.js';

export const toSubjectCategoryDTO = (
  c: Prisma.JournalSubjectCategoryGetPayload<{ include: { _count: { select: { papers: true } } } }>,
): JournalSubjectCategoryDTO => ({
  id: c.id,
  name: c.name,
  displayOrder: c.displayOrder,
  isActive: c.isActive,
  paperCount: c._count.papers,
});

/** Statuses that count as "in use": a draft or submitted paper still relies on the chosen category. */
const IN_USE_STATUSES: PaperStatus[] = [
  PaperStatus.DRAFT,
  PaperStatus.SUBMITTED,
  PaperStatus.ADMIN_SCREENING,
  PaperStatus.AWAITING_REVIEWER_ASSIGNMENT,
];

export class JournalSubjectCategoriesService {
  public static async list(journalId: string): Promise<JournalSubjectCategoryDTO[]> {
    const rows = await prisma.journalSubjectCategory.findMany({
      where: { journalId },
      orderBy: { displayOrder: 'asc' },
      include: { _count: { select: { papers: true } } },
    });
    return rows.map(toSubjectCategoryDTO);
  }

  public static async create(
    journalId: string,
    payload: CreateJournalSubjectCategoryPayload,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<JournalSubjectCategoryDTO> {
    const row = await prisma.$transaction(async (tx) => {
      await lockJournal(tx, journalId);
      const duplicate = await tx.journalSubjectCategory.findFirst({
        where: { journalId, name: { equals: payload.name, mode: 'insensitive' } },
      });
      if (duplicate) {
        throw conflict(
          'A subject category with this name already exists for this journal.',
          ErrorCode.JOURNAL_SUBJECT_CATEGORY_NAME_TAKEN,
        );
      }
      const maxOrder = await tx.journalSubjectCategory.aggregate({
        where: { journalId },
        _max: { displayOrder: true },
      });
      const created = await tx.journalSubjectCategory.create({
        data: {
          journalId,
          name: payload.name,
          displayOrder: (maxOrder._max.displayOrder ?? 0) + 1,
        },
        include: { _count: { select: { papers: true } } },
      });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'JOURNAL_SUBJECT_CATEGORY_CREATED',
        entityType: 'JournalSubjectCategory',
        entityId: created.id,
        details: { journalId, name: created.name },
        ...meta,
      });
      return created;
    });
    return toSubjectCategoryDTO(row);
  }

  public static async update(
    journalId: string,
    categoryId: string,
    payload: { name?: string; isActive?: boolean },
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<JournalSubjectCategoryDTO> {
    const row = await prisma.$transaction(async (tx) => {
      await lockJournal(tx, journalId);
      const category = await tx.journalSubjectCategory.findUnique({ where: { id: categoryId } });
      if (!category || category.journalId !== journalId) throw subjectCategoryNotFound();
      if (payload.name && payload.name.toLowerCase() !== category.name.toLowerCase()) {
        const duplicate = await tx.journalSubjectCategory.findFirst({
          where: { journalId, name: { equals: payload.name, mode: 'insensitive' } },
        });
        if (duplicate) {
          throw conflict(
            'A subject category with this name already exists for this journal.',
            ErrorCode.JOURNAL_SUBJECT_CATEGORY_NAME_TAKEN,
          );
        }
      }
      if (payload.isActive === false) {
        const used = await tx.paper.count({
          where: { subjectCategoryId: categoryId, status: { in: IN_USE_STATUSES } },
        });
        if (used > 0) {
          throw conflict(
            'This category cannot be deactivated while a draft or submitted paper still uses it.',
            ErrorCode.JOURNAL_SUBJECT_CATEGORY_IN_USE,
          );
        }
      }
      const updated = await tx.journalSubjectCategory.update({
        where: { id: categoryId },
        data: { name: payload.name, isActive: payload.isActive },
        include: { _count: { select: { papers: true } } },
      });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'JOURNAL_SUBJECT_CATEGORY_UPDATED',
        entityType: 'JournalSubjectCategory',
        entityId: categoryId,
        details: { journalId, fields: Object.keys(payload) },
        ...meta,
      });
      return updated;
    });
    return toSubjectCategoryDTO(row);
  }
}

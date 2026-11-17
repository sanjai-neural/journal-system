import { Prisma, type UserRole } from '@prisma/client';
import { z } from 'zod';
import type { AuditLogEntryDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { buildPageMeta, toSkipTake } from '../../utils/pagination.js';
import { uuidSchema } from '../../middlewares/validate.middleware.js';

export const auditQuerySchema = z.object({
  entityType: z.string().trim().min(1).max(100).optional(),
  entityId: z.string().trim().min(1).max(36).optional(),
  userId: uuidSchema.optional(),
  action: z.string().trim().min(1).max(100).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  startDate: z
    .string()
    .datetime({ offset: true })
    .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
    .optional(),
  endDate: z
    .string()
    .datetime({ offset: true })
    .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

/** The viewer's filters without paging: what the CSV export accepts. */
export const auditExportQuerySchema = auditQuerySchema.omit({ page: true, pageSize: true });

export type AuditQuery = z.infer<typeof auditQuerySchema>;

type AuditRow = Prisma.AuditLogGetPayload<{
  include: { user: { select: { id: true; email: true; role: true } } };
}>;

export const toAuditDTO = (row: AuditRow): AuditLogEntryDTO => ({
  id: row.id,
  timestamp: row.createdAt.toISOString(),
  user: row.user
    ? { id: row.user.id, email: row.user.email, role: row.user.role as UserRole }
    : null,
  userRole: row.userRole,
  action: row.action,
  entityType: row.entityType,
  entityId: row.entityId,
  details: (row.details ?? {}) as Record<string, unknown>,
  ipAddress: row.ipAddress,
});

/** Read-only access to the immutable audit trail (the table is append-only at the database level). */
export class AuditQueries {
  /**
   * The one place filters become a database condition, shared by the viewer and the CSV export so they can never
   * disagree. `upperBound` (the export's snapshot time) caps the range so rows written while streaming are not included.
   */
  public static buildWhere(
    query: Omit<AuditQuery, 'page' | 'pageSize'>,
    upperBound?: Date,
  ): Prisma.AuditLogWhereInput {
    const requestedEnd = query.endDate
      ? query.endDate.length === 10
        ? new Date(`${query.endDate}T23:59:59.999Z`)
        : new Date(query.endDate)
      : undefined;
    const endDate =
      requestedEnd && upperBound
        ? new Date(Math.min(requestedEnd.getTime(), upperBound.getTime()))
        : (requestedEnd ?? upperBound);
    return {
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.q ? { action: { contains: query.q, mode: 'insensitive' } } : {}),
      ...(query.startDate || endDate
        ? {
            createdAt: {
              gte: query.startDate ? new Date(query.startDate) : undefined,
              lte: endDate,
            },
          }
        : {}),
    };
  }

  public static async search(query: AuditQuery) {
    const where = this.buildWhere(query);
    const { skip, take } = toSkipTake(query.page, query.pageSize);
    const [rows, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: { user: { select: { id: true, email: true, role: true } } },
      }),
      prisma.auditLog.count({ where }),
    ]);
    return { items: rows.map(toAuditDTO), meta: buildPageMeta(query.page, query.pageSize, total) };
  }

  /** Distinct actions / entity types for the viewer's filter dropdowns. */
  public static async facets() {
    const [actions, entityTypes] = await Promise.all([
      prisma.auditLog.groupBy({
        by: ['action'],
        _count: { _all: true },
        orderBy: { action: 'asc' },
      }),
      prisma.auditLog.groupBy({
        by: ['entityType'],
        _count: { _all: true },
        orderBy: { entityType: 'asc' },
      }),
    ]);
    return {
      actions: actions.map((a) => ({ value: a.action, count: a._count._all })),
      entityTypes: entityTypes.map((e) => ({ value: e.entityType, count: e._count._all })),
    };
  }
}

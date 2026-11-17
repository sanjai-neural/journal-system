import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Prisma } from '@prisma/client';
import type { Response } from 'express';
import { env } from '../../config/env.js';
import { prisma } from '../../db/client.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from './audit.service.js';
import { AuditQueries, type AuditQuery } from './audit.queries.js';

/** Excel and Sheets run a cell as a formula when it starts with one of these. LF is included: some importers strip lines. */
const FORMULA_LEADERS = new Set(['=', '+', '-', '@', '\t', '\r', '\n']);
/** Spreadsheet cells hold at most 32,767 characters; a longer details value is cut rather than corrupting the row. */
const MAX_CELL = 32_000;
const CRLF = '\r\n';

/**
 * One CSV cell, safe to open in a spreadsheet: a value that would be executed as a formula is made inert with a leading
 * apostrophe (the apostrophe is how spreadsheets mark "this is text"), then the value is quoted per RFC 4180 when it
 * contains a comma, quote or line break. Applies to EVERY cell, whatever column it is in.
 */
export function csvCell(raw: string | null | undefined): string {
  let value = raw ?? '';
  if (value.length > MAX_CELL) value = `${value.slice(0, MAX_CELL)}…[truncated]`;
  if (value !== '' && FORMULA_LEADERS.has(value[0])) value = `'${value}`;
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export const csvRow = (cells: Array<string | null | undefined>): string =>
  cells.map(csvCell).join(',') + CRLF;

export const AUDIT_EXPORT_HEADER = [
  'Entry ID',
  'Timestamp (UTC)',
  'Actor e-mail',
  'Actor role',
  'Action',
  'Entity type',
  'Entity ID',
  'IP address',
  'Details (JSON)',
];

export interface AuditExportOutcome {
  matchedRows: number;
  exportedRows: number;
  truncated: boolean;
}

/**
 * Streams the audit trail as CSV. Rows are read in keyset-paginated batches (newest first, ties broken by id) and written
 * with back-pressure, so memory stays flat however large the trail is. At most AUDIT_EXPORT_MAX_ROWS rows are written;
 * when more match, the NEWEST are exported and the response says so in headers (and the audit entry records it).
 * The range is fixed at the moment the export starts, so the audit entry that records the export is not part of it.
 */
export class AuditExportService {
  /** Rows read per query. Mutable only so tests can exercise batch boundaries with small data. */
  public static batchSize = 1000;

  public static async stream(
    query: Omit<AuditQuery, 'page' | 'pageSize'>,
    actor: { id: string },
    meta: RequestMeta,
    res: Response,
  ): Promise<void> {
    const snapshot = new Date();
    // The export's own audit entry gets its id first and is excluded BY ID. Excluding it by time was not reliable: when it
    // landed in the same millisecond as the snapshot it was read but not counted, and pushed out the oldest row.
    const entryId = randomUUID();
    const where: Prisma.AuditLogWhereInput = {
      AND: [AuditQueries.buildWhere(query, snapshot), { id: { not: entryId } }],
    };
    const cap = env.AUDIT_EXPORT_MAX_ROWS;
    const matchedRows = await prisma.auditLog.count({ where });
    const exportedRows = Math.min(matchedRows, cap);
    const truncated = matchedRows > cap;

    // recorded BEFORE any data leaves, so an export is on record even if the connection drops half-way
    await AuditService.record(prisma, {
      id: entryId,
      userId: actor.id,
      userRole: 'ADMIN',
      action: 'AUDIT_LOG_EXPORTED',
      entityType: 'AuditLog',
      entityId: 'csv-export',
      details: { filters: query, matchedRows, exportedRows, truncated, rowCap: cap },
      ...meta,
    });

    const stamp = snapshot.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
    res.status(200);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="audit-log-${stamp}.csv"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Export-Row-Cap', String(cap));
    res.setHeader('X-Export-Rows', String(exportedRows));
    res.setHeader('X-Export-Truncated', String(truncated));
    res.setHeader(
      'Access-Control-Expose-Headers',
      'X-Export-Row-Cap, X-Export-Rows, X-Export-Truncated, Content-Disposition',
    );

    const write = async (chunk: string): Promise<boolean> => {
      if (res.destroyed) return false;
      if (!res.write(chunk)) await once(res, 'drain').catch(() => undefined);
      return !res.destroyed;
    };

    try {
      // a UTF-8 byte-order mark makes Excel read the file as UTF-8 (Greek, Tamil and Chinese names stay intact)
      let open = await write('\uFEFF' + csvRow(AUDIT_EXPORT_HEADER));
      let written = 0;
      let cursor: string | undefined;
      while (open && written < exportedRows) {
        const rows = await prisma.auditLog.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: Math.min(this.batchSize, exportedRows - written),
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          include: { user: { select: { email: true } } },
        });
        if (rows.length === 0) break;
        let chunk = '';
        for (const row of rows) {
          chunk += csvRow([
            row.id,
            row.createdAt.toISOString(),
            row.user?.email ?? '',
            row.userRole,
            row.action,
            row.entityType,
            row.entityId,
            row.ipAddress ?? '',
            JSON.stringify(row.details ?? {}),
          ]);
        }
        open = await write(chunk);
        written += rows.length;
        cursor = rows[rows.length - 1].id;
      }
      if (!res.destroyed) res.end();
    } catch (error) {
      // headers are already out: the only honest signal left is to cut the connection
      res.destroy(error instanceof Error ? error : undefined);
    }
  }
}

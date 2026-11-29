import type { Prisma, PrismaClient } from '@prisma/client';

export type AuditClient = PrismaClient | Prisma.TransactionClient;

export interface AuditEntryInput {
  /** Only for a caller that must know the entry's id before it is written (the CSV export excludes its own record by id). */
  id?: string;
  userId?: string | null;
  /** 'AUTHOR' | 'EVALUATOR' | 'ADMIN' | 'SYSTEM' */
  userRole: string;
  action: string;
  entityType: string;
  entityId: string;
  details?: Prisma.InputJsonValue;
  ipAddress?: string | null;
  userAgent?: string | null;
}

const toRow = (entry: AuditEntryInput) => ({
  ...(entry.id ? { id: entry.id } : {}),
  userId: entry.userId ?? null,
  userRole: entry.userRole,
  action: entry.action,
  entityType: entry.entityType,
  entityId: entry.entityId,
  details: entry.details ?? {},
  ipAddress: entry.ipAddress ? entry.ipAddress.slice(0, 45) : null,
  userAgent: entry.userAgent ? entry.userAgent.slice(0, 500) : null,
});

/**
 * Append-only audit trail writer (Rule 15). Always pass the active transaction client so the
 * audit entry commits or rolls back atomically with the state change it describes.
 */
export class AuditService {
  public static async record(client: AuditClient, entry: AuditEntryInput): Promise<void> {
    await client.auditLog.create({ data: toRow(entry) });
  }

  /**
   * Atomic "log it only if nobody already did" claim: an insert that is silently skipped
   * (`ON CONFLICT DO NOTHING`, via Prisma's `skipDuplicates`) instead of throwing, when a matching
   * unique index already covers this entry's (action, entityId, ...) shape — see migration
   * `20261129100000_reminder_log_claim`. Returns whether THIS call won the claim; a caller that
   * loses must skip whatever the claim was meant to guard (sending a reminder, notifying), because
   * another concurrent run already did it.
   */
  public static async claim(client: AuditClient, entry: AuditEntryInput): Promise<boolean> {
    const result = await client.auditLog.createMany({
      data: [toRow(entry)],
      skipDuplicates: true,
    });
    return result.count === 1;
  }
}

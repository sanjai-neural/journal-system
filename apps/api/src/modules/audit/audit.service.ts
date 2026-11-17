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

/**
 * Append-only audit trail writer (Rule 15). Always pass the active transaction client so the
 * audit entry commits or rolls back atomically with the state change it describes.
 */
export class AuditService {
  public static async record(client: AuditClient, entry: AuditEntryInput): Promise<void> {
    await client.auditLog.create({
      data: {
        ...(entry.id ? { id: entry.id } : {}),
        userId: entry.userId ?? null,
        userRole: entry.userRole,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        details: entry.details ?? {},
        ipAddress: entry.ipAddress ? entry.ipAddress.slice(0, 45) : null,
        userAgent: entry.userAgent ? entry.userAgent.slice(0, 500) : null,
      },
    });
  }
}

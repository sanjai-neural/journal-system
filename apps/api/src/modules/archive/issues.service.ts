import { IssueStatus, Prisma, UserRole, VolumeStatus } from '@prisma/client';
import type { IssueDetailDTO, IssueSummaryDTO, PublicIssueDetailDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { FileStorageService } from '../papers/file-storage.service.js';
import {
  assertVersion,
  conflict,
  issueNotFound,
  lockIssue,
  lockVolume,
  type Actor,
  type LockedIssue,
} from './common.js';
import { loadAdminIssue, toIssueDetail, toIssueSummary } from './issue-records.js';
import { publicIssueSelect, toPublicIssueDetail } from './public-issues.js';
import { passReleaseGate } from './release.service.js';

const numberTaken = () =>
  conflict('This volume already has an issue with that number.', ErrorCode.ISSUE_NUMBER_TAKEN);
const stateConflict = (message: string) => conflict(message, ErrorCode.ISSUE_STATE_CONFLICT);
const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export interface IssueInput {
  number?: number;
  title?: string | null;
  description?: string | null;
  plannedReleaseAt?: Date | null;
  isSpecialIssue?: boolean;
  guestEditors?: string | null;
  editorialNote?: string | null;
}

export class IssuesService {
  public static async list(filter: {
    volumeId?: string;
    status?: IssueStatus;
  }): Promise<IssueSummaryDTO[]> {
    const rows = await prisma.issue.findMany({
      where: { volumeId: filter.volumeId, status: filter.status },
      orderBy: [{ volume: { number: 'desc' } }, { number: 'desc' }],
      include: { volume: true, _count: { select: { publications: true } } },
    });
    return rows.map((row) => toIssueSummary(row, row._count.publications));
  }

  public static async get(issueId: string): Promise<IssueDetailDTO> {
    return toIssueDetail(await loadAdminIssue(prisma, issueId));
  }

  /** Exactly the public table of contents, as it will look after release. Editors only. */
  public static async preview(issueId: string): Promise<PublicIssueDetailDTO> {
    const issue = await prisma.issue.findUnique({
      where: { id: issueId },
      select: publicIssueSelect,
    });
    if (!issue) throw issueNotFound();
    return toPublicIssueDetail(issue, true);
  }

  public static async create(
    input: IssueInput & { volumeId: string; number: number },
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<IssueDetailDTO> {
    try {
      const id = await prisma.$transaction(async (tx) => {
        const volume = await lockVolume(tx, input.volumeId);
        if (volume.status === VolumeStatus.CLOSED) {
          throw conflict(
            'No issue can be added to a closed volume.',
            ErrorCode.VOLUME_STATE_CONFLICT,
          );
        }
        const issue = await tx.issue.create({ data: { ...input, journalId: volume.journalId } });
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'ISSUE_CREATED',
          entityType: 'Issue',
          entityId: issue.id,
          details: { volume: volume.number, issue: issue.number },
          ...meta,
        });
        return issue.id;
      });
      return this.get(id);
    } catch (error) {
      if (isUniqueViolation(error)) throw numberTaken();
      throw error;
    }
  }

  /** Every change of one issue: lock, stale check, the change itself, version bump and audit, in one transaction. */
  private static async change(
    issueId: string,
    expectedVersion: number,
    admin: Actor,
    meta: RequestMeta,
    action: string,
    work: (
      tx: Prisma.TransactionClient,
      issue: LockedIssue,
    ) => Promise<{ data: Prisma.IssueUncheckedUpdateInput; details: Prisma.InputJsonValue }>,
  ): Promise<IssueDetailDTO> {
    try {
      await prisma.$transaction(async (tx) => {
        const issue = await lockIssue(tx, issueId);
        assertVersion(issue.version, expectedVersion);
        const { data, details } = await work(tx, issue);
        await tx.issue.update({
          where: { id: issueId },
          data: { ...data, version: { increment: 1 } },
        });
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action,
          entityType: 'Issue',
          entityId: issueId,
          details,
          ...meta,
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw numberTaken();
      throw error;
    }
    return this.get(issueId);
  }

  public static update(
    issueId: string,
    input: IssueInput & { expectedVersion: number },
    admin: Actor,
    meta: RequestMeta = {},
  ) {
    const { expectedVersion, ...changes } = input;
    return this.change(
      issueId,
      expectedVersion,
      admin,
      meta,
      'ISSUE_UPDATED',
      async (_tx, issue) => {
        if (issue.status === IssueStatus.CLOSED) {
          throw stateConflict('A closed issue can no longer be edited.');
        }
        if (
          changes.number !== undefined &&
          changes.number !== issue.number &&
          issue.status !== IssueStatus.DRAFT &&
          issue.status !== IssueStatus.OPEN
        ) {
          throw stateConflict(
            'The issue number can change only while the issue is a draft or open.',
          );
        }
        const before = Object.fromEntries(
          Object.keys(changes).map((key) => [key, issue[key as keyof IssueInput] ?? null]),
        );
        return {
          data: changes,
          details: JSON.parse(JSON.stringify({ before, changes })) as Prisma.InputJsonValue,
        };
      },
    );
  }

  public static open(
    issueId: string,
    expectedVersion: number,
    admin: Actor,
    meta: RequestMeta = {},
  ) {
    return this.change(
      issueId,
      expectedVersion,
      admin,
      meta,
      'ISSUE_OPENED',
      async (_tx, issue) => {
        if (issue.status !== IssueStatus.DRAFT)
          throw stateConflict('Only a draft issue can be opened.');
        return { data: { status: IssueStatus.OPEN }, details: { from: issue.status } };
      },
    );
  }

  public static schedule(
    issueId: string,
    input: { expectedVersion: number; scheduledReleaseAt: Date },
    admin: Actor,
    meta: RequestMeta = {},
    now: Date = new Date(),
  ) {
    return this.change(
      issueId,
      input.expectedVersion,
      admin,
      meta,
      'ISSUE_SCHEDULED',
      async (tx, issue) => {
        if (input.scheduledReleaseAt.getTime() <= now.getTime()) {
          throw new AppError(
            'The release time must be in the future.',
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
          );
        }
        await passReleaseGate(tx, issue);
        return {
          data: {
            status: IssueStatus.SCHEDULED,
            scheduledReleaseAt: input.scheduledReleaseAt,
            releaseFailureReason: null,
            releaseFailedAt: null,
            releaseAttempts: 0,
          },
          details: {
            from: issue.status,
            scheduledReleaseAt: input.scheduledReleaseAt.toISOString(),
          },
        };
      },
    );
  }

  public static unschedule(
    issueId: string,
    expectedVersion: number,
    admin: Actor,
    meta: RequestMeta = {},
  ) {
    return this.change(
      issueId,
      expectedVersion,
      admin,
      meta,
      'ISSUE_UNSCHEDULED',
      async (_tx, issue) => {
        if (issue.status !== IssueStatus.SCHEDULED) {
          throw stateConflict('Only a scheduled issue can be unscheduled.');
        }
        return {
          data: { status: IssueStatus.OPEN, scheduledReleaseAt: null },
          details: { was: issue.scheduledReleaseAt?.toISOString() ?? null },
        };
      },
    );
  }

  public static close(
    issueId: string,
    expectedVersion: number,
    admin: Actor,
    meta: RequestMeta = {},
  ) {
    return this.change(issueId, expectedVersion, admin, meta, 'ISSUE_CLOSED', async (tx, issue) => {
      if (issue.status === IssueStatus.RELEASED) {
        return { data: { status: IssueStatus.CLOSED }, details: { from: issue.status } };
      }
      if (issue.status !== IssueStatus.DRAFT && issue.status !== IssueStatus.OPEN) {
        throw stateConflict(
          issue.status === IssueStatus.SCHEDULED
            ? 'Unschedule the issue before closing it.'
            : 'The issue is already closed.',
        );
      }
      // closing an unreleased issue ends it for good, so no article may be left inside
      if ((await tx.publication.count({ where: { issueId } })) > 0) {
        throw conflict(
          'Remove the articles first: an issue closed before release is never published.',
          ErrorCode.ISSUE_NOT_EMPTY,
        );
      }
      return { data: { status: IssueStatus.CLOSED }, details: { from: issue.status } };
    });
  }

  public static async remove(
    issueId: string,
    expectedVersion: number,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<{ id: string }> {
    const coverKey = await prisma.$transaction(async (tx) => {
      const issue = await lockIssue(tx, issueId);
      assertVersion(issue.version, expectedVersion);
      if (issue.releasedAt) throw stateConflict('A released issue is never deleted.');
      if (issue.status === IssueStatus.SCHEDULED) {
        throw stateConflict('Unschedule the issue before deleting it.');
      }
      if ((await tx.publication.count({ where: { issueId } })) > 0) {
        throw conflict('Only an empty issue can be deleted.', ErrorCode.ISSUE_NOT_EMPTY);
      }
      await tx.issue.delete({ where: { id: issueId } });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'ISSUE_DELETED',
        entityType: 'Issue',
        entityId: issueId,
        details: { volume: issue.volume.number, issue: issue.number },
        ...meta,
      });
      return issue.coverImageKey;
    });
    await FileStorageService.cleanupFiles(coverKey);
    return { id: issueId };
  }

  public static async setCover(
    issueId: string,
    expectedVersion: number,
    file: { buffer: Buffer } | null,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<IssueDetailDTO> {
    const stored = file ? await FileStorageService.saveIssueCover(issueId, file.buffer) : null;
    let previous: string | null = null;
    try {
      const detail = await this.change(
        issueId,
        expectedVersion,
        admin,
        meta,
        file ? 'ISSUE_COVER_UPDATED' : 'ISSUE_COVER_REMOVED',
        async (_tx, issue) => {
          if (issue.status === IssueStatus.CLOSED) {
            throw stateConflict('A closed issue can no longer be edited.');
          }
          previous = issue.coverImageKey;
          return {
            data: { coverImageKey: stored?.fileKey ?? null },
            details: stored ? { sha256: stored.sha256, sizeBytes: stored.sizeBytes } : {},
          };
        },
      );
      await FileStorageService.cleanupFiles(previous);
      return detail;
    } catch (error) {
      await FileStorageService.cleanupFiles(stored?.fileKey);
      throw error;
    }
  }

  /** The stored cover of any issue, for editors. */
  public static async coverKey(issueId: string): Promise<string> {
    const issue = await prisma.issue.findUnique({
      where: { id: issueId },
      select: { coverImageKey: true },
    });
    if (!issue?.coverImageKey) throw issueNotFound();
    return issue.coverImageKey;
  }
}

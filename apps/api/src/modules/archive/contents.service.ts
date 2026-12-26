import { PaperStatus, Prisma, UserRole, VolumeStatus } from '@prisma/client';
import type {
  IssueDetailDTO,
  PageRangePreviewDTO,
  UnassignedPaperDTO,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { PaperStatusService } from '../papers/paper-status.service.js';
import { assertJournalWorkflow } from '../papers/conference-guard.js';
import { createPublicationRecord } from '../publications/publication-records.js';
import {
  assertContentsEditable,
  assertVersion,
  bumpIssue,
  conflict,
  issueNotFound,
  lockIssue,
  writePositions,
  type Actor,
  type LockedIssue,
} from './common.js';
import { loadAdminIssue, toIssueDetail, type AdminIssueRecord } from './issue-records.js';
import { describeOverlap, findOverlaps, proposeRanges } from './page-ranges.js';
import { countStoredPdfPages } from './pdf-pages.js';

/**
 * Design §4.3: the author's requested issue (if any) is informational only. Every real placement action —
 * `ContentsService.add` and `PublicationsService.moveToProduction` alike — must call this so the choice is
 * always audited, comparing the request to the actual issue, never silently.
 */
export async function recordPlacementAudit(
  tx: Prisma.TransactionClient,
  paper: { id: string; requestedIssueId: string | null },
  issueId: string,
  admin: Actor,
  meta: RequestMeta,
): Promise<void> {
  await AuditService.record(tx, {
    userId: admin.id,
    userRole: UserRole.ADMIN,
    action:
      paper.requestedIssueId === issueId ? 'PAPER_PLACEMENT_CONFIRMED' : 'PAPER_PLACEMENT_CHANGED',
    entityType: 'Paper',
    entityId: paper.id,
    details: { requestedIssueId: paper.requestedIssueId, actualIssueId: issueId },
    ...meta,
  });
}

/** Appends a publication to a locked, editable issue and records it. The caller holds the paper lock too. */
export async function placeInIssue(
  tx: Prisma.TransactionClient,
  issue: LockedIssue,
  publication: { id: string; issueId: string | null },
  paperCode: string,
  admin: Actor,
  meta: RequestMeta,
): Promise<number> {
  if (publication.issueId) {
    throw conflict(
      publication.issueId === issue.id
        ? 'This article is already in the issue.'
        : 'This article is already assigned to another issue.',
      ErrorCode.ARTICLE_ALREADY_ASSIGNED,
    );
  }
  if (issue.volume.status === VolumeStatus.CLOSED) {
    throw conflict('The volume of this issue is closed.', ErrorCode.VOLUME_STATE_CONFLICT);
  }
  const last = await tx.publication.aggregate({
    where: { issueId: issue.id },
    _max: { orderInIssue: true },
  });
  const position = (last._max.orderInIssue ?? 0) + 1;
  await tx.publication.update({
    where: { id: publication.id },
    data: { issueId: issue.id, orderInIssue: position },
  });
  await bumpIssue(tx, issue.id);
  await AuditService.record(tx, {
    userId: admin.id,
    userRole: UserRole.ADMIN,
    action: 'ISSUE_ARTICLE_ADDED',
    entityType: 'Issue',
    entityId: issue.id,
    details: { publicationId: publication.id, paperCode, position },
    ...meta,
  });
  return position;
}

/** Takes a publication out of a locked, editable issue and closes the gap it leaves. */
export async function takeOutOfIssue(
  tx: Prisma.TransactionClient,
  issue: LockedIssue,
  publicationId: string,
  paperCode: string,
  admin: Actor,
  meta: RequestMeta,
): Promise<void> {
  await tx.publication.update({
    where: { id: publicationId },
    data: { issueId: null, orderInIssue: null },
  });
  const rest = await tx.publication.findMany({
    where: { issueId: issue.id },
    orderBy: { orderInIssue: 'asc' },
    select: { id: true },
  });
  await writePositions(
    tx,
    rest.map((p) => p.id),
  );
  await bumpIssue(tx, issue.id);
  await AuditService.record(tx, {
    userId: admin.id,
    userRole: UserRole.ADMIN,
    action: 'ISSUE_ARTICLE_REMOVED',
    entityType: 'Issue',
    entityId: issue.id,
    details: { publicationId, paperCode },
    ...meta,
  });
}

const paperRow = {
  id: true,
  paperCode: true,
  title: true,
  status: true,
  authors: { orderBy: { authorOrder: 'asc' }, select: { lastName: true } },
  publication: {
    select: { id: true, issueId: true, isOnlineFirst: true, cameraReadyFileKey: true },
  },
} satisfies Prisma.PaperSelect;

const toUnassigned = (
  p: Prisma.PaperGetPayload<{ select: typeof paperRow }>,
): UnassignedPaperDTO => ({
  paperId: p.id,
  paperCode: p.paperCode,
  title: p.title,
  authorsLabel: p.authors.map((a) => a.lastName).join(', '),
  paperStatus: p.status,
  publicationId: p.publication?.id ?? null,
  hasCameraReadyFile: Boolean(p.publication?.cameraReadyFileKey),
  isOnlineFirst: p.publication?.isOnlineFirst ?? false,
});

/** Accepted or in-production papers that are in no issue and not Online First. */
const WAITING: Prisma.PaperWhereInput = {
  status: {
    in: [PaperStatus.ACCEPTED, PaperStatus.PAID_AWAITING_PUBLICATION, PaperStatus.IN_PRODUCTION],
  },
  OR: [{ publication: null }, { publication: { is: { issueId: null, isOnlineFirst: false } } }],
};

/** …plus published Online First articles still waiting for their issue. */
const AWAITING_AN_ISSUE: Prisma.PaperWhereInput = {
  OR: [WAITING, { publication: { is: { issueId: null, isOnlineFirst: true } } }],
};

export class ContentsService {
  public static async unassigned(): Promise<UnassignedPaperDTO[]> {
    const rows = await prisma.paper.findMany({
      where: WAITING,
      orderBy: [{ updatedAt: 'desc' }, { paperNumber: 'desc' }],
      take: 200,
      select: paperRow,
    });
    return rows.map(toUnassigned);
  }

  /** What the "add paper" picker of an issue offers. */
  public static async candidates(issueId: string): Promise<UnassignedPaperDTO[]> {
    if (!(await prisma.issue.findUnique({ where: { id: issueId }, select: { id: true } }))) {
      throw issueNotFound();
    }
    const rows = await prisma.paper.findMany({
      where: AWAITING_AN_ISSUE,
      orderBy: [{ paperNumber: 'asc' }],
      take: 200,
      select: paperRow,
    });
    return rows.map(toUnassigned);
  }

  /** Adds an accepted paper (which moves it into production, through the Rule 14 gate) or one already in production. */
  public static async add(
    issueId: string,
    input: { paperId: string; expectedVersion: number },
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<IssueDetailDTO> {
    await prisma.$transaction(async (tx) => {
      const issue = await lockIssue(tx, issueId);
      assertVersion(issue.version, input.expectedVersion);
      assertContentsEditable(issue);
      const paper = await PaperStatusService.lock(tx, input.paperId);
      assertJournalWorkflow(paper);
      let publication = await tx.publication.findUnique({
        where: { paperId: input.paperId },
        select: { id: true, issueId: true, isOnlineFirst: true },
      });
      if (!publication) {
        publication = await createPublicationRecord(tx, paper, {}, admin, meta);
      } else if (
        !publication.issueId &&
        paper.status !== PaperStatus.IN_PRODUCTION &&
        !(paper.status === PaperStatus.PUBLISHED && publication.isOnlineFirst)
      ) {
        throw conflict(
          `A paper in status ${paper.status} cannot be placed in an issue.`,
          ErrorCode.PUBLICATION_GATE_VIOLATION,
        );
      }
      await placeInIssue(tx, issue, publication, paper.paperCode, admin, meta);
      await recordPlacementAudit(tx, paper, issueId, admin, meta);
    });
    return toIssueDetail(await loadAdminIssue(prisma, issueId));
  }

  public static async remove(
    issueId: string,
    publicationId: string,
    expectedVersion: number,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<IssueDetailDTO> {
    await prisma.$transaction(async (tx) => {
      const issue = await lockIssue(tx, issueId);
      assertVersion(issue.version, expectedVersion);
      assertContentsEditable(issue);
      const publication = await tx.publication.findFirst({
        where: { id: publicationId, issueId },
        select: { paperId: true },
      });
      if (!publication) {
        throw conflict('This article is not in the issue.', ErrorCode.ARTICLE_NOT_IN_ISSUE);
      }
      const paper = await PaperStatusService.lock(tx, publication.paperId);
      await takeOutOfIssue(tx, issue, publicationId, paper.paperCode, admin, meta);
    });
    return toIssueDetail(await loadAdminIssue(prisma, issueId));
  }

  /** The complete new order. A list that is not exactly the issue's articles is refused. */
  public static async reorder(
    issueId: string,
    input: { publicationIds: string[]; expectedVersion: number },
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<IssueDetailDTO> {
    await prisma.$transaction(async (tx) => {
      const issue = await lockIssue(tx, issueId);
      assertVersion(issue.version, input.expectedVersion);
      assertContentsEditable(issue);
      const current = await tx.publication.findMany({
        where: { issueId },
        orderBy: { orderInIssue: 'asc' },
        select: { id: true },
      });
      const before = current.map((p) => p.id);
      const wanted = input.publicationIds;
      if (
        wanted.length !== before.length ||
        new Set(wanted).size !== wanted.length ||
        !wanted.every((id) => before.includes(id))
      ) {
        throw conflict(
          'The new order must list every article of the issue exactly once.',
          ErrorCode.ORDER_MISMATCH,
        );
      }
      await writePositions(tx, wanted);
      await bumpIssue(tx, issueId);
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'ISSUE_REORDERED',
        entityType: 'Issue',
        entityId: issueId,
        details: { before, after: wanted },
        ...meta,
      });
    });
    return toIssueDetail(await loadAdminIssue(prisma, issueId));
  }

  /** Page counts of the issue's PDFs: the stored value, else read from the file. */
  private static async pageCounts(issue: AdminIssueRecord): Promise<Map<string, number | null>> {
    const counts = new Map<string, number | null>();
    for (const p of issue.publications) {
      counts.set(
        p.id,
        p.cameraReadyPageCount ??
          (p.cameraReadyFileKey ? await countStoredPdfPages(p.cameraReadyFileKey) : null),
      );
    }
    return counts;
  }

  private static buildPreview(
    issue: AdminIssueRecord,
    counts: Map<string, number | null>,
    firstPage: number,
  ): PageRangePreviewDTO {
    const proposals = proposeRanges(
      issue.publications.map((p) => ({
        publicationId: p.id,
        label: p.paper.paperCode,
        pageCount: counts.get(p.id) ?? null,
      })),
      firstPage,
    );
    return {
      firstPage,
      rows: issue.publications.map((p, i) => ({
        publicationId: p.id,
        paperCode: p.paper.paperCode,
        title: p.paper.title,
        position: p.orderInIssue ?? i + 1,
        pageCount: counts.get(p.id) ?? null,
        current: { startPage: p.startPage, endPage: p.endPage },
        proposed: proposals[i].proposed,
        problem: proposals[i].problem,
      })),
      currentOverlaps: findOverlaps(
        issue.publications.map((p) => ({
          publicationId: p.id,
          label: p.paper.paperCode,
          startPage: p.startPage,
          endPage: p.endPage,
        })),
      ).map(describeOverlap),
      canApply: issue.publications.length > 0 && proposals.every((r) => r.proposed !== null),
    };
  }

  /** What recomputing would do. Nothing is changed. */
  public static async previewPageRanges(
    issueId: string,
    firstPage: number,
  ): Promise<PageRangePreviewDTO> {
    const issue = await loadAdminIssue(prisma, issueId);
    return this.buildPreview(issue, await this.pageCounts(issue), firstPage);
  }

  /** Writes the computed ranges. Refused if any article cannot be placed. */
  public static async applyPageRanges(
    issueId: string,
    input: { firstPage: number; expectedVersion: number },
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<IssueDetailDTO> {
    await prisma.$transaction(
      async (tx) => {
        const issue = await lockIssue(tx, issueId);
        assertVersion(issue.version, input.expectedVersion);
        assertContentsEditable(issue);
        const record = await loadAdminIssue(tx, issueId);
        const counts = await this.pageCounts(record);
        const preview = this.buildPreview(record, counts, input.firstPage);
        if (!preview.canApply) {
          throw new AppError(
            'The page ranges cannot be computed for every article.',
            HttpStatus.CONFLICT,
            ErrorCode.PAGE_COUNT_UNKNOWN,
            preview.rows
              .filter((r) => r.problem)
              .map((r) => ({ field: r.paperCode, message: r.problem! })),
          );
        }
        const changes: Array<Record<string, unknown>> = [];
        for (const row of preview.rows) {
          await tx.publication.update({
            where: { id: row.publicationId },
            data: { ...row.proposed!, cameraReadyPageCount: row.pageCount },
          });
          changes.push({ paperCode: row.paperCode, from: row.current, to: row.proposed });
        }
        await bumpIssue(tx, issueId);
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'ISSUE_PAGES_RECOMPUTED',
          entityType: 'Issue',
          entityId: issueId,
          details: { firstPage: input.firstPage, changes } as Prisma.InputJsonValue,
          ...meta,
        });
      },
      { timeout: 60_000 },
    );
    return toIssueDetail(await loadAdminIssue(prisma, issueId));
  }
}

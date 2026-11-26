import type { Prisma, PrismaClient } from '@prisma/client';
import type {
  IssueArticleDTO,
  IssueDetailDTO,
  IssueSummaryDTO,
  ReleaseEmailSummaryDTO,
} from '@journal/shared-types';
import { CONTENT_EDITABLE, issueNotFound } from './common.js';
import { storedFileExists } from './pdf-pages.js';
import { releaseBlockers, type GateSnapshot } from './release-gate.js';
import {
  publicationEvidenceProblem,
  publicationEvidenceSelect,
} from '../publications/publication-evidence.js';

/** The editors' view of an issue and its articles. */
export const adminIssueInclude = {
  volume: true,
  publications: {
    orderBy: { orderInIssue: 'asc' },
    include: {
      paper: {
        select: {
          ...publicationEvidenceSelect,
          id: true,
          paperCode: true,
          title: true,
          status: true,
          authors: { orderBy: { authorOrder: 'asc' }, select: { lastName: true } },
        },
      },
    },
  },
  releaseEmails: { select: { status: true } },
} satisfies Prisma.IssueInclude;

export type AdminIssueRecord = Prisma.IssueGetPayload<{ include: typeof adminIssueInclude }>;

export async function loadAdminIssue(
  client: PrismaClient | Prisma.TransactionClient,
  issueId: string,
): Promise<AdminIssueRecord> {
  const issue = await client.issue.findUnique({
    where: { id: issueId },
    include: adminIssueInclude,
  });
  if (!issue) throw issueNotFound();
  return issue;
}

export const gateSnapshot = (issue: AdminIssueRecord): GateSnapshot => ({
  status: issue.status,
  volumeStatus: issue.volume.status,
  articles: issue.publications.map((p) => ({
    publicationId: p.id,
    paperCode: p.paper.paperCode,
    paperStatus: p.paper.status,
    evidenceProblem: publicationEvidenceProblem(p.paper),
    hasCameraReady: storedFileExists(p.cameraReadyFileKey),
    startPage: p.startPage,
    endPage: p.endPage,
    articleNumber: p.articleNumber,
    doi: p.doi,
  })),
});

export const toIssueSummary = (
  issue: Omit<AdminIssueRecord, 'publications' | 'releaseEmails'>,
  articleCount: number,
): IssueSummaryDTO => ({
  id: issue.id,
  volumeId: issue.volumeId,
  volumeNumber: issue.volume.number,
  volumeYear: issue.volume.year,
  number: issue.number,
  title: issue.title,
  status: issue.status,
  isSpecialIssue: issue.isSpecialIssue,
  plannedReleaseAt: issue.plannedReleaseAt?.toISOString() ?? null,
  scheduledReleaseAt: issue.scheduledReleaseAt?.toISOString() ?? null,
  releasedAt: issue.releasedAt?.toISOString() ?? null,
  releaseFailureReason: issue.releaseFailureReason,
  articleCount,
  version: issue.version,
});

const toArticle = (p: AdminIssueRecord['publications'][number]): IssueArticleDTO => ({
  publicationId: p.id,
  paperId: p.paper.id,
  paperCode: p.paper.paperCode,
  title: p.paper.title,
  authorsLabel: p.paper.authors.map((a) => a.lastName).join(', '),
  paperStatus: p.paper.status,
  position: p.orderInIssue ?? 0,
  doi: p.doi,
  articleNumber: p.articleNumber,
  startPage: p.startPage,
  endPage: p.endPage,
  hasCameraReadyFile: storedFileExists(p.cameraReadyFileKey),
  cameraReadyPageCount: p.cameraReadyPageCount,
  publishedAt: p.publishedAt?.toISOString() ?? null,
  isOnlineFirst: p.isOnlineFirst,
  isRetracted: p.isUnpublished,
});

export function toIssueDetail(issue: AdminIssueRecord): IssueDetailDTO {
  const released = issue.releasedAt !== null;
  const emails: ReleaseEmailSummaryDTO | null = released
    ? {
        sent: issue.releaseEmails.filter((e) => e.status === 'SENT').length,
        pending: issue.releaseEmails.filter((e) => e.status === 'PENDING').length,
        failed: issue.releaseEmails.filter((e) => e.status === 'FAILED').length,
      }
    : null;
  return {
    ...toIssueSummary(issue, issue.publications.length),
    description: issue.description,
    guestEditors: issue.guestEditors,
    editorialNote: issue.editorialNote,
    hasCover: Boolean(issue.coverImageKey),
    volumeStatus: issue.volume.status,
    contentsEditable: CONTENT_EDITABLE.includes(issue.status),
    articles: issue.publications.map(toArticle),
    // a released issue (or one closed for good) is not waiting for anything
    blockers: released || issue.status === 'CLOSED' ? [] : releaseBlockers(gateSnapshot(issue)),
    releaseEmails: emails,
  };
}

import { IssueStatus, type Prisma } from '@prisma/client';
import type {
  PublicArticleSummaryDTO,
  PublicIssueDetailDTO,
  PublicIssueSummaryDTO,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { buildPageMeta, toSkipTake } from '../../utils/pagination.js';
import { issueNotFound } from './common.js';
import { publicArticleSelect, toPublicSummary } from './public-view.js';
import { publicIssueSelect, toPublicIssueDetail, toPublicIssueSummary } from './public-issues.js';
import { publicRecordWhere, releasedIssueWhere } from './visibility.js';

/** In a released issue the public records are exactly the published ones. */
const publishedInIssue = { publishedAt: { not: null } } satisfies Prisma.PublicationWhereInput;

const releasedSelect = {
  ...publicIssueSelect,
  publications: { ...publicIssueSelect.publications, where: publishedInIssue },
} satisfies Prisma.IssueSelect;

const newestReleaseFirst: Prisma.IssueOrderByWithRelationInput[] = [
  { releasedAt: 'desc' },
  { volume: { number: 'desc' } },
  { number: 'desc' },
];

export class PublicIssuesService {
  /** Released issues of one journal, newest volume and issue first. */
  public static async list(journalId: string): Promise<PublicIssueSummaryDTO[]> {
    const rows = await prisma.issue.findMany({
      where: releasedIssueWhere(journalId),
      orderBy: [{ volume: { number: 'desc' } }, { number: 'desc' }],
      select: releasedSelect,
    });
    return rows.map((row) => ({
      ...toPublicIssueSummary(row, row.publications.length),
      releasedAt: row.releasedAt!.toISOString(),
    }));
  }

  /** The table of contents of a released issue. Anything unreleased, or of another journal, is simply not found. */
  public static async detail(issueId: string, journalId: string): Promise<PublicIssueDetailDTO> {
    const row = await prisma.issue.findFirst({
      where: { AND: [{ id: issueId }, releasedIssueWhere(journalId)] },
      select: releasedSelect,
    });
    if (!row) throw issueNotFound();
    return toPublicIssueDetail(row);
  }

  /** The most recently released issue of one journal, or null before its first release. */
  public static async current(journalId: string): Promise<PublicIssueDetailDTO | null> {
    const row = await prisma.issue.findFirst({
      where: releasedIssueWhere(journalId),
      orderBy: newestReleaseFirst,
      select: releasedSelect,
    });
    return row ? toPublicIssueDetail(row) : null;
  }

  public static async coverKey(issueId: string, journalId: string): Promise<string> {
    const row = await prisma.issue.findFirst({
      where: { AND: [{ id: issueId }, releasedIssueWhere(journalId)] },
      select: { coverImageKey: true },
    });
    if (!row?.coverImageKey) throw issueNotFound();
    return row.coverImageKey;
  }

  /** Public articles of one journal that are not (yet) part of a released issue, newest first. */
  public static async onlineFirst(
    query: { page: number; pageSize: number },
    journalId: string,
  ): Promise<{
    items: PublicArticleSummaryDTO[];
    meta: ReturnType<typeof buildPageMeta>;
  }> {
    const where: Prisma.PublicationWhereInput = {
      AND: [
        publicRecordWhere(journalId),
        { isOnlineFirst: true },
        {
          OR: [
            { issueId: null },
            { issue: { is: { releasedAt: null } } },
            // a closed issue that was never released does not count as one
            { issue: { is: { status: { notIn: [IssueStatus.RELEASED, IssueStatus.CLOSED] } } } },
          ],
        },
      ],
    };
    const { skip, take } = toSkipTake(query.page, query.pageSize);
    const [rows, total] = await Promise.all([
      prisma.publication.findMany({
        where,
        skip,
        take,
        orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }],
        select: publicArticleSelect,
      }),
      prisma.publication.count({ where }),
    ]);
    return {
      items: rows.map(toPublicSummary),
      meta: buildPageMeta(query.page, query.pageSize, total),
    };
  }
}

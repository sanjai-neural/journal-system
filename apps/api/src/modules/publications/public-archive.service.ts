import { Prisma, SubmissionTarget } from '@prisma/client';
import type { ArchiveVolumeDTO, CitationDTO, PublicArticleDetailDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { env } from '../../config/env.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { buildPageMeta, toSkipTake } from '../../utils/pagination.js';
import { FileStorageService } from '../papers/file-storage.service.js';
import {
  placementOf,
  publicArticleSelect,
  toPublicSummary,
  type PublicArticleRecord,
} from '../archive/public-view.js';
import { publicRecordWhere, releasedIssueWhere } from '../archive/visibility.js';
import { publicJournalDetailsFor } from '../archive/settings.service.js';
import { formatApa, formatBibtex, type CitationInput } from './citation.service.js';
import { reviewNoticeFor } from './review-notice.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notFound = () =>
  new AppError(
    'Article not found in the archive',
    HttpStatus.NOT_FOUND,
    ErrorCode.PUBLICATION_NOT_FOUND,
  );

export interface ArchiveSearch {
  query?: string;
  volume?: number;
  issue?: number;
  author?: string;
  category?: string;
  page: number;
  pageSize: number;
  sort: 'newest' | 'oldest' | 'title';
}

export class PublicArchiveService {
  public static async search(query: ArchiveSearch, journalId: string) {
    // every public query starts from the visibility rule, scoped to one journal
    // Belt-and-braces: a conference paper never reaches a Publication row in this phase (AGENTS.md §3.4).
    const and: Prisma.PublicationWhereInput[] = [
      publicRecordWhere(journalId),
      { paper: { submissionTarget: SubmissionTarget.JOURNAL } },
    ];
    if (query.volume || query.issue) {
      // old ?volume=&issue= links: numbers of RELEASED issues only, within this journal
      and.push({
        issue: {
          is: {
            ...releasedIssueWhere(journalId),
            ...(query.issue ? { number: query.issue } : {}),
            ...(query.volume ? { volume: { number: query.volume } } : {}),
          },
        },
      });
    }
    if (query.category)
      and.push({ paper: { subjectCategory: { equals: query.category, mode: 'insensitive' } } });
    if (query.author) {
      const term = query.author;
      and.push({
        paper: {
          authors: {
            some: {
              OR: [
                { firstName: { contains: term, mode: 'insensitive' } },
                { lastName: { contains: term, mode: 'insensitive' } },
              ],
            },
          },
        },
      });
    }
    if (query.query) {
      const term = query.query;
      and.push({
        OR: [
          { paper: { title: { contains: term, mode: 'insensitive' } } },
          { paper: { abstract: { contains: term, mode: 'insensitive' } } },
          { paper: { keywords: { has: term.toLowerCase() } } },
          { paper: { keywords: { hasSome: [term, term.toLowerCase()] } } },
          { doi: { contains: term, mode: 'insensitive' } },
        ],
      });
    }
    const where: Prisma.PublicationWhereInput = { AND: and };

    const orderBy: Prisma.PublicationOrderByWithRelationInput[] = [
      query.sort === 'oldest'
        ? { publishedAt: 'asc' }
        : query.sort === 'title'
          ? { paper: { title: 'asc' } }
          : { publishedAt: 'desc' },
      // a released issue publishes everything at one moment: keep its own order, and stable pages
      { orderInIssue: 'asc' },
      { id: 'asc' },
    ];

    const { skip, take } = toSkipTake(query.page, query.pageSize);
    const [rows, total] = await Promise.all([
      prisma.publication.findMany({ where, orderBy, skip, take, select: publicArticleSelect }),
      prisma.publication.count({ where }),
    ]);
    return {
      items: rows.map(toPublicSummary),
      meta: buildPageMeta(query.page, query.pageSize, total),
    };
  }

  /** Released volumes and issues that have articles, with their counts. */
  public static async volumes(journalId: string): Promise<ArchiveVolumeDTO[]> {
    const issues = await prisma.issue.findMany({
      where: releasedIssueWhere(journalId),
      orderBy: [{ volume: { number: 'desc' } }, { number: 'desc' }],
      select: {
        number: true,
        volume: { select: { number: true } },
        _count: { select: { publications: { where: { publishedAt: { not: null } } } } },
      },
    });
    const map = new Map<number, ArchiveVolumeDTO>();
    for (const row of issues) {
      if (row._count.publications === 0) continue;
      const volume = row.volume.number;
      const entry = map.get(volume) ?? { volume, issues: [] };
      entry.issues.push({ issue: row.number, articleCount: row._count.publications });
      map.set(volume, entry);
    }
    return [...map.values()];
  }

  /** One public record by id or DOI, within one journal; anything the visibility rule hides is simply not found. */
  public static async resolve(identifier: string, journalId: string): Promise<PublicArticleRecord> {
    const byIdentifier: Prisma.PublicationWhereInput = UUID.test(identifier)
      ? { id: identifier }
      : { doi: { equals: identifier, mode: 'insensitive' } };
    const row = await prisma.publication.findFirst({
      where: { AND: [publicRecordWhere(journalId), byIdentifier] },
      select: publicArticleSelect,
    });
    if (!row) throw notFound();
    return row;
  }

  public static async detail(
    identifier: string,
    journalId: string,
  ): Promise<PublicArticleDetailDTO> {
    const row = await this.resolve(identifier, journalId);
    return {
      ...toPublicSummary(row),
      retraction: row.isUnpublished
        ? { reason: row.unpublishReason ?? '', retractedAt: row.unpublishedAt!.toISOString() }
        : null,
      pdfAvailable: Boolean(row.cameraReadyFileKey) && !row.isUnpublished,
    };
  }

  /** Resolves the open-access PDF. Retracted articles keep their record but not their file. */
  public static async pdf(
    identifier: string,
    journalId: string,
  ): Promise<{ absolutePath: string; fileName: string }> {
    const row = await this.resolve(identifier, journalId);
    if (row.isUnpublished) {
      throw new AppError(
        'This article has been retracted; the full text is no longer distributed.',
        HttpStatus.GONE,
        ErrorCode.PUBLICATION_STATE_CONFLICT,
      );
    }
    if (!row.cameraReadyFileKey) throw notFound();
    const safe = (row.doi ?? row.id).replace(/[^A-Za-z0-9._-]/g, '_');
    return {
      absolutePath: FileStorageService.getAbsolutePath(row.cameraReadyFileKey),
      fileName: `${safe}.pdf`,
    };
  }

  public static async citation(
    identifier: string,
    format: 'bibtex' | 'apa',
    journalId: string,
  ): Promise<CitationDTO> {
    const row = await this.resolve(identifier, journalId);
    const place = placementOf(row);
    const input: CitationInput = {
      authors: row.paper.authors.map((a) => ({ firstName: a.firstName, lastName: a.lastName })),
      title: row.paper.title,
      // the article's own journal, never the global/default one (same reasoning as discovery.service.ts)
      journal: (await publicJournalDetailsFor(row.paper.journalId!)).journalName,
      year: row.publishedAt!.getUTCFullYear(),
      volume: place.volume,
      issue: place.issue,
      articleNumber: row.articleNumber,
      startPage: place.startPage,
      endPage: place.endPage,
      doi: row.doi,
      url: `${env.FRONTEND_URL}/archive/${row.id}`,
      reviewNotice: reviewNoticeFor(row.paper.reviewPath),
    };
    return { format, text: format === 'bibtex' ? formatBibtex(input) : formatApa(input) };
  }
}

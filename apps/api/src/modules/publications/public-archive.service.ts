import { Prisma } from '@prisma/client';
import type {
  ArchiveVolumeDTO,
  CitationDTO,
  PublicArticleDetailDTO,
  PublicArticleSummaryDTO,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { env } from '../../config/env.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { buildPageMeta, toSkipTake } from '../../utils/pagination.js';
import { FileStorageService } from '../papers/file-storage.service.js';
import { formatApa, formatBibtex, type CitationInput } from './citation.service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Only fields safe for the public are ever selected: no e-mail addresses, no internal ids,
 * no storage keys, no workflow state.
 */
const articleInclude = {
  paper: {
    select: {
      title: true,
      abstract: true,
      keywords: true,
      subjectCategory: true,
      authors: {
        orderBy: { authorOrder: 'asc' },
        select: { firstName: true, lastName: true, affiliation: true, orcid: true },
      },
    },
  },
} satisfies Prisma.PublicationInclude;

type ArticleRecord = Prisma.PublicationGetPayload<{ include: typeof articleInclude }>;

const toSummary = (p: ArticleRecord): PublicArticleSummaryDTO => ({
  id: p.id,
  title: p.paper.title,
  abstract: p.paper.abstract,
  authors: p.paper.authors.map((a) => ({
    name: `${a.firstName} ${a.lastName}`.trim(),
    affiliation: a.affiliation,
    orcid: a.orcid,
  })),
  keywords: p.paper.keywords,
  subjectCategory: p.paper.subjectCategory,
  doi: p.doi,
  volume: p.legacyVolume!,
  issue: p.legacyIssue!,
  articleNumber: p.articleNumber,
  startPage: p.startPage,
  endPage: p.endPage,
  publishedAt: p.publishedAt!.toISOString(),
  isRetracted: p.isUnpublished,
});

const PUBLISHED: Prisma.PublicationWhereInput = { publishedAt: { not: null } };

const notFound = () =>
  new AppError(
    'Article not found in the archive',
    HttpStatus.NOT_FOUND,
    ErrorCode.PUBLICATION_NOT_FOUND,
  );

export class PublicArchiveService {
  public static async search(query: {
    query?: string;
    volume?: number;
    issue?: number;
    author?: string;
    category?: string;
    page: number;
    pageSize: number;
    sort: 'newest' | 'oldest' | 'title';
  }) {
    const and: Prisma.PublicationWhereInput[] = [PUBLISHED];
    if (query.volume) and.push({ legacyVolume: query.volume });
    if (query.issue) and.push({ legacyIssue: query.issue });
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

    const orderBy: Prisma.PublicationOrderByWithRelationInput =
      query.sort === 'oldest'
        ? { publishedAt: 'asc' }
        : query.sort === 'title'
          ? { paper: { title: 'asc' } }
          : { publishedAt: 'desc' };

    const { skip, take } = toSkipTake(query.page, query.pageSize);
    const [rows, total] = await Promise.all([
      prisma.publication.findMany({ where, orderBy, skip, take, include: articleInclude }),
      prisma.publication.count({ where }),
    ]);
    return { items: rows.map(toSummary), meta: buildPageMeta(query.page, query.pageSize, total) };
  }

  public static async volumes(): Promise<ArchiveVolumeDTO[]> {
    const rows = await prisma.publication.groupBy({
      by: ['legacyVolume', 'legacyIssue'],
      where: PUBLISHED,
      _count: { _all: true },
      orderBy: [{ legacyVolume: 'desc' }, { legacyIssue: 'desc' }],
    });
    const map = new Map<number, ArchiveVolumeDTO>();
    for (const row of rows) {
      const volume = row.legacyVolume!;
      const entry = map.get(volume) ?? { volume, issues: [] };
      entry.issues.push({ issue: row.legacyIssue!, articleCount: row._count._all });
      map.set(volume, entry);
    }
    return [...map.values()];
  }

  private static async resolve(identifier: string): Promise<ArticleRecord> {
    const where: Prisma.PublicationWhereInput = UUID.test(identifier)
      ? { id: identifier }
      : { doi: { equals: identifier, mode: 'insensitive' } };
    const row = await prisma.publication.findFirst({
      where: { AND: [PUBLISHED, where] },
      include: articleInclude,
    });
    if (!row) throw notFound();
    return row;
  }

  public static async detail(identifier: string): Promise<PublicArticleDetailDTO> {
    const row = await this.resolve(identifier);
    return {
      ...toSummary(row),
      retraction: row.isUnpublished
        ? { reason: row.unpublishReason ?? '', retractedAt: row.unpublishedAt!.toISOString() }
        : null,
      pdfAvailable: Boolean(row.cameraReadyFileKey) && !row.isUnpublished,
    };
  }

  /** Resolves the open-access PDF. Retracted articles keep their record but not their file. */
  public static async pdf(identifier: string): Promise<{ absolutePath: string; fileName: string }> {
    const row = await this.resolve(identifier);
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

  public static async citation(identifier: string, format: 'bibtex' | 'apa'): Promise<CitationDTO> {
    const row = await this.resolve(identifier);
    const input: CitationInput = {
      authors: row.paper.authors.map((a) => ({ firstName: a.firstName, lastName: a.lastName })),
      title: row.paper.title,
      journal: env.JOURNAL_NAME,
      year: row.publishedAt!.getUTCFullYear(),
      volume: row.legacyVolume!,
      issue: row.legacyIssue!,
      articleNumber: row.articleNumber,
      startPage: row.startPage,
      endPage: row.endPage,
      doi: row.doi,
      url: `${env.FRONTEND_URL}/archive/${row.id}`,
    };
    return { format, text: format === 'bibtex' ? formatBibtex(input) : formatApa(input) };
  }
}

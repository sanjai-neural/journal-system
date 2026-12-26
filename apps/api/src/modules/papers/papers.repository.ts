import {
  ConferenceTrack,
  Paper,
  PaperAuthor,
  PaperStatus,
  PaperVersion,
  Prisma,
  SubmissionTarget,
} from '@prisma/client';
import { prisma } from '../../db/client.js';
import { PrismaTransactionClient } from '../../db/client.js';

/** A paper together with its authors and versions, as returned by the detail queries. */
export type PaperWithRelations = Paper & {
  authors: PaperAuthor[];
  versions: PaperVersion[];
  conference: { id: string; slug: string; name: string; acronym: string } | null;
  track: Pick<ConferenceTrack, 'id' | 'name'> | null;
  journal: { id: string; slug: string; name: string; shortName: string; status: string } | null;
  subjectCategoryRef: { name: string } | null;
};

export interface ListPapersParams {
  userId: string;
  status?: PaperStatus;
  submissionTarget?: SubmissionTarget;
  page?: number;
  pageSize?: number;
  sortBy?: 'createdAt' | 'updatedAt' | 'submittedAt' | 'title';
  sortOrder?: 'asc' | 'desc';
}

const CONFERENCE_SELECT = { id: true, slug: true, name: true, acronym: true } as const;
const TRACK_SELECT = { id: true, name: true } as const;
const JOURNAL_SELECT = { id: true, slug: true, name: true, shortName: true, status: true } as const;

export class PapersRepository {
  static async createPaper(
    userId: string,
    data: {
      title: string;
      abstract: string;
      subjectCategory?: string | null;
      keywords: string[];
      submissionTarget?: SubmissionTarget;
      journalId?: string;
      requestedIssueId?: string;
      subjectCategoryId?: string;
      conferenceId?: string;
      trackId?: string;
      conferenceSequence?: number;
    },
    paperCode: string,
    tx?: PrismaTransactionClient,
  ): Promise<Paper> {
    const client = tx || prisma;
    return client.paper.create({
      data: {
        submittingUserId: userId,
        paperCode,
        title: data.title,
        abstract: data.abstract,
        subjectCategory: data.subjectCategory ?? null,
        keywords: data.keywords,
        status: PaperStatus.DRAFT,
        currentVersion: 1,
        submissionTarget: data.submissionTarget ?? SubmissionTarget.JOURNAL,
        journalId: data.journalId,
        requestedIssueId: data.requestedIssueId,
        subjectCategoryId: data.subjectCategoryId,
        conferenceId: data.conferenceId,
        trackId: data.trackId,
        conferenceSequence: data.conferenceSequence,
      },
      include: {
        authors: true,
        versions: true,
      },
    });
  }

  static async findById(id: string): Promise<PaperWithRelations | null> {
    return prisma.paper.findUnique({
      where: { id },
      include: {
        authors: {
          orderBy: { authorOrder: 'asc' },
        },
        versions: {
          orderBy: { versionNumber: 'desc' },
        },
        conference: { select: CONFERENCE_SELECT },
        track: { select: TRACK_SELECT },
        journal: { select: JOURNAL_SELECT },
        subjectCategoryRef: { select: { name: true } },
      },
    });
  }

  static async findByIdForUpdate(
    id: string,
    tx: PrismaTransactionClient,
  ): Promise<PaperWithRelations | null> {
    // Acquire PostgreSQL row-level lock
    await tx.$executeRaw`SELECT 1 FROM "Paper" WHERE id = ${id} FOR UPDATE`;
    const paper = await tx.paper.findUnique({
      where: { id },
      include: {
        authors: {
          orderBy: { authorOrder: 'asc' },
        },
        versions: {
          orderBy: { versionNumber: 'desc' },
        },
        conference: { select: CONFERENCE_SELECT },
        track: { select: TRACK_SELECT },
        journal: { select: JOURNAL_SELECT },
        subjectCategoryRef: { select: { name: true } },
      },
    });
    return paper;
  }

  static async listByOwner(params: ListPapersParams) {
    const page = params.page || 1;
    const pageSize = params.pageSize || 20;
    const skip = (page - 1) * pageSize;
    const where: Prisma.PaperWhereInput = {
      submittingUserId: params.userId,
      ...(params.status ? { status: params.status } : {}),
      ...(params.submissionTarget ? { submissionTarget: params.submissionTarget } : {}),
    };

    const sortBy = params.sortBy || 'createdAt';
    const sortOrder = params.sortOrder || 'desc';

    const [papers, totalCount] = await Promise.all([
      prisma.paper.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { [sortBy]: sortOrder },
        include: {
          _count: {
            select: { authors: true, versions: true },
          },
          conference: { select: CONFERENCE_SELECT },
          track: { select: TRACK_SELECT },
          subjectCategoryRef: { select: { name: true } },
        },
      }),
      prisma.paper.count({ where }),
    ]);

    return {
      papers: papers.map((p) => ({
        id: p.id,
        paperNumber: p.paperNumber,
        paperCode: p.paperCode,
        title: p.title,
        subjectCategory: p.subjectCategoryRef?.name ?? p.subjectCategory,
        status: p.status,
        submissionTarget: p.submissionTarget,
        conference: p.conference
          ? { name: p.conference.name, acronym: p.conference.acronym }
          : null,
        track: p.track ? { name: p.track.name } : null,
        currentVersion: p.currentVersion,
        authorCount: p._count.authors,
        submittedAt: p.submittedAt ? p.submittedAt.toISOString() : null,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      })),
      totalCount,
      page,
      pageSize,
      totalPages: Math.ceil(totalCount / pageSize),
    };
  }

  static async updatePaper(
    id: string,
    // Unchecked: requestedIssueId/subjectCategoryId are scalar columns that also carry a composite
    // relation (to Issue/JournalSubjectCategory, each keyed with journalId); Prisma's checked update
    // input only exposes those through relation connect/disconnect syntax, not as plain scalars. The
    // composite FK itself (and this service's own pre-write validation) is the real safety net either way.
    data: Prisma.PaperUncheckedUpdateInput,
    tx?: PrismaTransactionClient,
  ): Promise<Paper> {
    const client = tx || prisma;
    return client.paper.update({
      where: { id },
      data,
      include: {
        authors: { orderBy: { authorOrder: 'asc' } },
        versions: { orderBy: { versionNumber: 'desc' } },
      },
    });
  }

  static async deletePaper(id: string, tx?: PrismaTransactionClient): Promise<void> {
    const client = tx || prisma;
    await client.paper.delete({
      where: { id },
    });
  }

  static async getDashboardMetrics(userId: string) {
    // Every count below stays JOURNAL-only, so an author's existing numbers never change because of a
    // conference submission (AGENTS.md §3.4). Conference submissions get their own, separate count.
    const journal: Prisma.PaperWhereInput = {
      submittingUserId: userId,
      submissionTarget: SubmissionTarget.JOURNAL,
    };
    const [
      totalSubmissions,
      drafts,
      underReview,
      revisions,
      accepted,
      published,
      conferenceSubmissionsCount,
    ] = await Promise.all([
      prisma.paper.count({ where: journal }),
      prisma.paper.count({
        where: { ...journal, status: PaperStatus.DRAFT },
      }),
      prisma.paper.count({
        where: {
          ...journal,
          status: {
            in: [
              PaperStatus.SUBMITTED,
              PaperStatus.ADMIN_SCREENING,
              PaperStatus.AWAITING_REVIEWER_ASSIGNMENT,
              PaperStatus.UNDER_REVIEW,
              PaperStatus.REVIEWS_COMPLETED,
              PaperStatus.DECISION_PENDING,
            ],
          },
        },
      }),
      prisma.paper.count({
        where: { ...journal, status: PaperStatus.REVISION_REQUIRED },
      }),
      prisma.paper.count({
        where: {
          ...journal,
          status: {
            in: [
              PaperStatus.ACCEPTED,
              PaperStatus.PAID_AWAITING_PUBLICATION,
              PaperStatus.IN_PRODUCTION,
            ],
          },
        },
      }),
      prisma.paper.count({
        where: { ...journal, status: PaperStatus.PUBLISHED },
      }),
      prisma.paper.count({
        where: { submittingUserId: userId, submissionTarget: SubmissionTarget.CONFERENCE },
      }),
    ]);

    return {
      totalSubmissions,
      draftsCount: drafts,
      underReviewCount: underReview,
      revisionsRequiredCount: revisions,
      acceptedCount: accepted,
      publishedCount: published,
      conferenceSubmissionsCount,
    };
  }
}

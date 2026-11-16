import { Paper, PaperAuthor, PaperStatus, PaperVersion, Prisma } from '@prisma/client';
import { prisma } from '../../db/client.js';
import { PrismaTransactionClient } from './paper-code.service.js';

/** A paper together with its authors and versions, as returned by the detail queries. */
export type PaperWithRelations = Paper & { authors: PaperAuthor[]; versions: PaperVersion[] };

export interface ListPapersParams {
  userId: string;
  status?: PaperStatus;
  page?: number;
  pageSize?: number;
  sortBy?: 'createdAt' | 'updatedAt' | 'submittedAt' | 'title';
  sortOrder?: 'asc' | 'desc';
}

export class PapersRepository {
  static async createPaper(
    userId: string,
    data: {
      title: string;
      abstract: string;
      subjectCategory: string;
      keywords: string[];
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
        subjectCategory: data.subjectCategory,
        keywords: data.keywords,
        status: PaperStatus.DRAFT,
        currentVersion: 1,
      },
      include: {
        authors: true,
        versions: true,
      },
    });
  }

  static async findById(id: string): Promise<
    | (Paper & {
        authors: PaperAuthor[];
        versions: PaperVersion[];
      })
    | null
  > {
    return prisma.paper.findUnique({
      where: { id },
      include: {
        authors: {
          orderBy: { authorOrder: 'asc' },
        },
        versions: {
          orderBy: { versionNumber: 'desc' },
        },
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
        subjectCategory: p.subjectCategory,
        status: p.status,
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
    data: Prisma.PaperUpdateInput,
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
    const [totalSubmissions, drafts, underReview, revisions, accepted, published] =
      await Promise.all([
        prisma.paper.count({ where: { submittingUserId: userId } }),
        prisma.paper.count({
          where: { submittingUserId: userId, status: PaperStatus.DRAFT },
        }),
        prisma.paper.count({
          where: {
            submittingUserId: userId,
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
          where: { submittingUserId: userId, status: PaperStatus.REVISION_REQUIRED },
        }),
        prisma.paper.count({
          where: {
            submittingUserId: userId,
            status: { in: [PaperStatus.ACCEPTED, PaperStatus.IN_PRODUCTION] },
          },
        }),
        prisma.paper.count({
          where: { submittingUserId: userId, status: PaperStatus.PUBLISHED },
        }),
      ]);

    return {
      totalSubmissions,
      draftsCount: drafts,
      underReviewCount: underReview,
      revisionsRequiredCount: revisions,
      acceptedCount: accepted,
      publishedCount: published,
    };
  }
}

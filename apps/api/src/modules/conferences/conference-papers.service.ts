import { PaperStatus, Prisma } from '@prisma/client';
import { prisma } from '../../db/client.js';
import { personName } from '../assignments/review-round.service.js';

export interface ConferencePapersQuery {
  status?: PaperStatus;
  trackId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

/** The admin screening queue for one conference: GET /admin/conferences/:id/papers (brief Step 2).
 * Drafts are never listed, exactly like the journal queue (GET /admin/papers) — a draft is private to its
 * author until submitted, regardless of target. */
export class ConferencePapersService {
  public static async list(conferenceId: string, query: ConferencePapersQuery) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const notDraft = { status: { not: PaperStatus.DRAFT } } as const;
    const where: Prisma.PaperWhereInput = {
      conferenceId,
      ...notDraft,
      ...(query.status ? { status: query.status } : {}),
      ...(query.trackId ? { trackId: query.trackId } : {}),
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: 'insensitive' } },
              { paperCode: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [papers, totalCount, statusCounts, trackCounts] = await Promise.all([
      prisma.paper.findMany({
        where,
        orderBy: [{ submittedAt: 'desc' }, { paperNumber: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          submittingUser: {
            select: { email: true, authorProfile: { select: { firstName: true, lastName: true } } },
          },
          track: { select: { id: true, name: true } },
        },
      }),
      prisma.paper.count({ where }),
      prisma.paper.groupBy({
        by: ['status'],
        where: { conferenceId, ...notDraft },
        _count: { _all: true },
      }),
      prisma.paper.groupBy({
        by: ['trackId'],
        where: { conferenceId, ...notDraft },
        _count: { _all: true },
      }),
    ]);

    return {
      items: papers.map((p) => ({
        id: p.id,
        paperCode: p.paperCode,
        title: p.title,
        status: p.status,
        track: p.track,
        submittingUser: {
          name: personName(p.submittingUser.authorProfile, p.submittingUser.email),
          email: p.submittingUser.email,
        },
        submittedAt: p.submittedAt?.toISOString() ?? null,
      })),
      totalCount,
      page,
      pageSize,
      totalPages: Math.ceil(totalCount / pageSize) || 1,
      countsByStatus: Object.fromEntries(statusCounts.map((s) => [s.status, s._count._all])),
      countsByTrack: Object.fromEntries(
        trackCounts.filter((t) => t.trackId).map((t) => [t.trackId as string, t._count._all]),
      ),
    };
  }
}

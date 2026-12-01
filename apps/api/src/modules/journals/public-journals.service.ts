import { JournalStatus } from '@prisma/client';
import type { PublicJournalSummaryDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';

/** Multi-journal support (AGENTS.md §3.6, chunk 2): the minimal public journal list — active journals only. */
export class PublicJournalsService {
  public static async list(): Promise<PublicJournalSummaryDTO[]> {
    return prisma.journal.findMany({
      where: { status: JournalStatus.ACTIVE },
      orderBy: { name: 'asc' },
      select: { id: true, slug: true, name: true, shortName: true },
    });
  }
}

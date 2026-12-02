import type { PublicJournalSummaryDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';

/**
 * Multi-journal support (AGENTS.md §3.6, chunk 3): the public journal list includes archived journals too —
 * an archived journal keeps its public archive browsable, exactly as an archived conference does. The
 * caller (web page) separates active from archived for display; this service just orders active first.
 */
export class PublicJournalsService {
  public static async list(): Promise<PublicJournalSummaryDTO[]> {
    return prisma.journal.findMany({
      orderBy: [{ status: 'asc' }, { name: 'asc' }],
      select: { id: true, slug: true, name: true, shortName: true, status: true },
    });
  }
}

import { prisma, type PrismaTransactionClient } from '../../db/client.js';

/** Created by migration 20261201180700_journal_core_schema; never renamed (slug is immutable once referenced). */
export const DEFAULT_JOURNAL_SLUG = 'journal';

/**
 * The journal every existing author-facing flow still implicitly submits to, since there is no per-journal
 * submission form yet (design §4, chunk 4). Admin journal CRUD (chunk 3) can create more journals; this
 * helper is retired once chunk 4 lets an author choose one explicitly.
 */
export async function getDefaultJournalId(
  client: PrismaTransactionClient = prisma,
): Promise<string> {
  const journal = await client.journal.findUniqueOrThrow({
    where: { slug: DEFAULT_JOURNAL_SLUG },
    select: { id: true },
  });
  return journal.id;
}

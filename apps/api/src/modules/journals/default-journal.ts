import { prisma } from '../../db/client.js';
import type { PrismaTransactionClient } from '../papers/paper-code.service.js';

/** Created by migration 20261201180700_journal_core_schema; never renamed (slug is immutable once referenced). */
export const DEFAULT_JOURNAL_SLUG = 'journal';

/**
 * The one journal every existing JOURNAL paper/volume/issue belongs to (chunk 1: multi-journal support has no
 * admin journal-creation route yet, so this is the only journal that exists). Later chunks replace every call
 * site with a real journal choice; nothing here is meant to survive chunk 3.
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

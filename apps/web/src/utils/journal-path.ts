/** Multi-journal support (AGENTS.md §3.6, chunk 2): the prefix for a journal's own internal links. */
export const journalBasePath = (journalSlug?: string): string =>
  journalSlug ? `/journals/${journalSlug}` : '';

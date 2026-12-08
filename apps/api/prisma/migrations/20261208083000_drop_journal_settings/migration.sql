-- Multi-journal support, chunk 5 (AGENTS.md §3.6): JournalSettings is retired. Every field it ever held was
-- copied field-for-field onto the default Journal row by migration 20261201180700 (chunk 1), and nothing in
-- apps/api/src has read or written prisma.journalSettings since chunk 3's settings.service.ts rewrite
-- (journal-settings-table-unused.test.ts has proved this every chunk since). No backfill risk: this table
-- has not been the application's source of truth for the journal's identity since chunk 3.
--
-- Destructive, verified before this migration was written: a query against the live journal_db confirmed
-- every JournalSettings field is present on the default Journal row, and a pg_dump of journal_db was taken
-- first (docs/MULTI_JOURNAL_PROGRESS.md records the exact verification and the dump's location).
DROP TABLE "JournalSettings";

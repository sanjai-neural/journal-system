# Multi-journal support — chunk 1 progress

Tracks chunk 1 (schema + migration + backfill, per `docs/MULTI_JOURNAL_DESIGN.md` §10 chunk 1) so a
usage-limit interruption can resume. Updated after each commit.

## Scope reminder

Chunk 1 only: schema, migration, backfill, and the minimal existing-code fixes needed so journal papers,
volumes and issues keep getting a `journalId`. **No new routes, no new pages, no author forms, no admin
journal CRUD, no public changes.** `PaperCodeService` stays as is — `JournalCodeService` is chunk 3.
`JournalSettings` stays as is, unretired — chunk 3 repoints its readers at `Journal`.

## Commit 1 — schema, migrations, backfill, minimal app wiring

**Status: done.**

- `apps/api/prisma/schema.prisma` — `JournalStatus` enum; `Journal` model (mirrors `Conference`'s shape;
  **deviation from design §2.1**: `createdById` is nullable, not required — the migration-seeded default
  journal has no human owner, same reason `JournalSettings.updatedById` is nullable; documented in the
  model's own doc-comment); `JournalSubjectCategory` model (mirrors `ConferenceTrack`); `Volume.journalId`
  (+ narrowed `@@unique([journalId, number])`, `@@unique([id, journalId])`); `Issue.journalId` (denormalized
  from `Volume`, `@@unique([id, journalId])`); `Issue.volume` relation now composite
  (`[volumeId, journalId] -> Volume(id, journalId)`) — this composite FK alone keeps an `Issue`'s `journalId`
  in sync with its `Volume`'s structurally, so the separate `trg_guard_issue_journal_matches_volume` trigger
  the design doc sketched turned out to be unnecessary and was not built; `Paper.journalId`/
  `requestedIssueId`/`subjectCategoryId`, each nullable, `requestedIssue` and `subjectCategoryRef` as
  composite-FK relations; `User.createdJournals` back-relation.
- `apps/api/prisma/migrations/20261201180700_journal_core_schema/migration.sql` — additive: `Journal`,
  `JournalSubjectCategory` tables (fully constrained — brand new, no backfill risk); `Volume.journalId`,
  `Issue.journalId`, `Paper.journalId`/`requestedIssueId`/`subjectCategoryId` added nullable, with plain
  non-unique indexes and simple (non-composite) FKs only — the composite FKs are deferred to the next
  migration, after backfill; creates the default journal (`slug='journal'`, `shortName='JRN'` forced
  regardless of `JournalSettings`, copied field-for-field from the `JournalSettings` singleton if it exists,
  else the same literal default `env.JOURNAL_NAME`'s Zod schema uses); backfills every `Volume`, every
  `Issue` (from its own `Volume`) and every `JOURNAL` `Paper`; a `DO` block raises a real migration failure
  if any row is left unbackfilled (the read-only check the task asked for, done in the migration itself).
- `apps/api/prisma/migrations/20261201181500_journal_guards/migration.sql` — `Volume.journalId`/
  `Issue.journalId` `NOT NULL`; `Volume`'s narrowed unique; `Issue.volume`'s FK promoted to composite;
  `Paper.requestedIssueId`/`subjectCategoryId` composite FKs; `chk_paper_journal_target`,
  `chk_paper_requested_issue_journal_only`; `chk_paper_subject_category_required_for_journal` replaced by
  `chk_paper_subject_required_for_journal` (loosened: `subjectCategory` **or** `subjectCategoryId`, never
  neither); `Journal.shortName` unique index; `trg_guard_volume_journal_immutable`;
  `trg_guard_journal_identity` (slug **and** shortName, one trigger, once any `Volume`/`Paper` references the
  journal). Deployed to `journal_db`, `journal_test_db`, `journal_e2e_test_db`; all three applied cleanly.
  Every guard manually verified with raw SQL before any test was written (narrowed per-journal `Volume`
  uniqueness, the composite requested-issue backstop, both immutability triggers, `shortName` uniqueness,
  `chk_paper_journal_target`'s both directions) — see commit message for the exact transcript.
- `apps/api/src/modules/journals/default-journal.ts` — new, small: `DEFAULT_JOURNAL_SLUG` and
  `getDefaultJournalId(client)`. The only journal that exists until chunk 3 builds admin journal CRUD.
- `apps/api/src/modules/papers/papers.repository.ts` — `createPaper`'s `data` param gains `journalId`,
  passed straight through to the `Paper.create` call.
- `apps/api/src/modules/papers/papers.service.ts` — `createDraft`, for `submissionTarget === JOURNAL`, now
  also resolves `journalId` via `getDefaultJournalId(tx)` and passes it to `PapersRepository.createPaper`.
- `apps/api/src/modules/archive/volumes.service.ts` — `VolumesService.create` sets
  `journalId: await getDefaultJournalId(tx)`.
- `apps/api/src/modules/archive/issues.service.ts` — `IssuesService.create` sets
  `journalId: volume.journalId` (the volume is already locked and in scope via `lockVolume`).
- `apps/api/src/modules/editorial/direct-publish.service.ts` — checked, no change: it never creates a
  `Paper`/`Volume`/`Issue`.
- `apps/api/tests/helpers/db.ts` — `resetDatabase()` recreates the default journal
  (`slug='journal'`/`shortName='JRN'`) immediately after its `TRUNCATE`. **Why this was needed, found during
  this chunk, not predicted by the design doc**: the dynamic `TRUNCATE ... CASCADE` truncates every table
  `pg_tables` lists, and Postgres's own `CASCADE` semantics then *also* truncate `Journal` even though it is
  never named — because `Journal.createdById` references `User`, which *is* named, and `CASCADE` truncates
  every table that references a truncated one, transitively. Every test file that goes through this helper
  would otherwise be stranded without a usable default journal.
- `apps/api/tests/db.test.ts` — same root cause, independently: this file's own hand-written `TRUNCATE` list
  (deliberately not using the shared helper) includes `"User"`, so `CASCADE` truncates `Journal` here too,
  even though `"Journal"` was never in the list. Fixed by changing the `beforeAll`'s journal lookup from
  `findUniqueOrThrow` to `upsert` (create-if-missing), so it is recreated every time rather than assumed to
  survive. 19 of its `prisma.paper.create()` calls gained `journalId: defaultJournal.id` (done before this
  commit, in the prior session).
- `apps/api/tests/conference-guard-widening.test.ts` — its two raw `prisma.volume.create`/`issue.create`
  calls (building a journal volume/issue to prove a conference paper can't be added to one) gained
  `journalId`, looked up via an inline `prisma.journal.findUniqueOrThrow({ where: { slug: 'journal' } })`.

**Gates run after this commit**: `tsc --noEmit` (api, web) — clean. `eslint` (api) — clean.
`prettier --check .` (repo-wide) — clean. Full API suite: 1859/1860 passed, the one failure
(`migration-order.test.ts`) expected until this commit lands (it checks the new migration folders are in
git history). Full count was 1860/1860 before this chunk (0 new tests yet — chunk 1's own tests, migration
test, trigger/CHECK tests and mutation checks, are the next commit).

## Remaining in chunk 1 (not yet done)

- Migration test on a populated pre-migration-shaped database (seed volumes/issues/papers/publications/a
  conference with papers in several statuses; run the sequence; assert every count byte-for-byte unchanged,
  every journal paper/volume/issue got the default journal).
- Trigger/CHECK tests for every bad case (already hand-verified with raw SQL above; still need the actual
  vitest file): null journalId on a JOURNAL paper, non-null journalId on a CONFERENCE paper, requestedIssue
  of another journal, Volume.journalId change after issues exist, slug/shortName change after reference,
  duplicate shortName, journal paper with no subject.
- The 5 mutation checks (a)-(e), each shown failing then restored with a clean `git diff`.
- The `journal-numbers-unchanged` equivalent (structural copy of
  `conference-journal-numbers-unchanged.test.ts`).
- Full gates: web suite, contract test, `journal-numbers-unchanged`, full Playwright once on a fresh
  database (twice only on a failure).
- `docs/API_CONTRACT.md` check (no route changed in chunk 1, so no update expected — to be confirmed once
  `api-contract.test.ts` is re-run after the final commit).
- Final report naming every touched file; stop for approval; do not start chunk 2.

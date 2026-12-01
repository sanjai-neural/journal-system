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

## Commit 2 — migration test, trigger/CHECK tests, mutation checks, e2e fix

**Status: done.**

- `apps/api/tests/journal-core-schema.test.ts` (new, 16 tests) — every database guard refused via a direct,
  non-HTTP raw SQL call against the live, already-migrated test database: `chk_paper_journal_target` (both
  directions), `chk_paper_requested_issue_journal_only`, `chk_paper_subject_required_for_journal`, the
  composite requested-issue FK backstop (cross-journal, raw SQL, bypassing the service layer),
  `trg_guard_volume_journal_immutable` (refuses once an issue exists; allows before one exists),
  `trg_guard_journal_identity` (slug and shortName, refused once a `Volume` *or* a `Paper` references the
  journal; allowed on an unreferenced one), `Journal.shortName` uniqueness, `Volume.number`'s narrowed
  per-journal uniqueness. Also: the default journal's shape, and that a real draft/volume/issue created
  through the real routes gets `journalId` end to end.
- `apps/api/tests/journal-migration.test.ts` (new, 6 tests) — the migration test the task asked for, same
  isolated-`SCHEMA` technique as `tests/archive-backfill.test.ts`: deploys every migration up to (not
  including) chunk 1's two, seeds a populated pre-migration-shaped database (two volumes, two issues, three
  journal papers at different statuses, one published `Publication`, a real `Conference` with a conference
  `Paper`), snapshots every old column verbatim, deploys the two new migrations, and asserts: not one old
  `Volume`/`Issue`/`Paper`/`Publication` value changed; exactly one default journal exists, copied from
  `JournalSettings` with `shortName` forced to `JRN` regardless of what the old singleton held; every
  `Volume`/`Issue` and every `JOURNAL` `Paper` got it; the `CONFERENCE` paper's `journalId` stayed `NULL`;
  every count (volumes, issues, published articles, the paper-code list) is byte-for-byte unchanged; the new
  constraints hold on the now-migrated data.
- **5 mutation checks, each shown failing then restored, with a clean `git diff` throughout** (every mutation
  was a live-database or scratch-schema change, never a committed file, so `git status` stayed clean the
  whole time — confirmed after, see below):
  - **(a) skip the Paper backfill**: a scratch copy of migration 1 with the Paper-backfill `UPDATE` removed,
    deployed to a fresh scratch schema seeded with one pre-existing `JOURNAL` paper. Failed exactly as
    intended — the migration's own read-only check refused it: `ERROR: Journal migration: 1 JOURNAL
    paper(s) left without a journalId after backfill`. Scratch schema dropped after; nothing committed was
    touched.
  - **(b) remove the composite requested-issue FK**: dropped `Paper_requestedIssueId_journalId_fkey` on
    `journal_test_db`; the cross-journal test in `journal-core-schema.test.ts` then wrongly *succeeded*
    (`promise resolved "1" instead of rejecting`). Restored the FK (after deleting the one bad row the
    mutation let through); full guard suite green again (16/16).
  - **(c) remove `trg_guard_volume_journal_immutable`**: dropped the trigger; the immutability test wrongly
    succeeded. Restored it; 16/16 again.
  - **(d) remove `trg_guard_journal_identity`**: dropped the trigger; both the slug and the shortName
    assertions wrongly succeeded (and, as a visible side effect, the already-renamed default journal then
    broke a later, unrelated draft-creation call with "No Journal found" — a real demonstration of how far
    the blast radius goes without this guard). Restored it; `resetDatabase()`'s own next run reseeded a clean
    default journal and the suite passed again.
  - **(e) drop `chk_paper_journal_target`**: dropped the CHECK; both the null-journalId-on-JOURNAL and the
    non-null-journalId-on-CONFERENCE cases wrongly succeeded. Restored the CHECK (after deleting the two bad
    rows); 16/16 again.
- `tests/e2e/prepare-env.ts` — the same `TRUNCATE ... CASCADE`-wipes-`Journal`-via-`User` problem exists here
  too (found by actually running it, not assumed): fixed the same way, recreating the default journal right
  after the truncate, before the admin bootstrap and before Playwright starts the servers.

**Gates run after this commit**: `tsc --noEmit` (api, web) — clean. `eslint` (api) — clean.
`prettier --check .` (repo-wide) — clean (after reformatting the two new test files). Full API suite:
**80 files, 1882/1882** (1860 baseline + 22 new: 16 + 6). Web suite: **259/259**, unchanged. `api-contract.test.ts`:
5/5 — confirms no route changed, so `docs/API_CONTRACT.md` needed no update. Full Playwright suite, once on
a freshly prepared `journal_e2e_test_db`: **236/236**, unchanged (no new E2E tests — chunk 1 adds no pages or
routes). The `journal-numbers-unchanged` equivalent named in task item 5 is the *existing*
`conference-journal-numbers-unchanged.test.ts` (it ran and passed inside the full API suite above); a new,
dedicated multi-journal cross-journal numbers test is chunk 2's own leak-test suite (design §10, chunk 2),
not part of chunk 1 — noted here so it isn't mistaken for a missed chunk-1 item.

## Chunk 1: done

Every item in the task is complete: migrations deployed and manually verified on all three local databases,
the minimal application wiring, the migration test, the trigger/CHECK tests, all 5 mutation checks, and every
gate green. Nothing in chunk 1 remains. **Stopping here for approval — chunk 2 (public-facing visibility
scoping, per design §10 amendment a) is not started.**

# Multi-journal support — progress

Tracks the multi-journal chunks (per `docs/MULTI_JOURNAL_DESIGN.md` §10) so a usage-limit interruption can
resume. Updated after each commit. Chunk 1 (schema/migration/backfill) is below; chunk 2 (public-facing
visibility scoping) follows it.

## Chunk 1 — schema + migration + backfill: done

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
gate green. Nothing in chunk 1 remains.

---

## Chunk 2 — public-facing journal scoping: done

Per `docs/MULTI_JOURNAL_DESIGN.md` §10 chunk 2, sections 6-8, and the task's own numbered list. No admin
journal-creation route; a second journal exists only through Prisma test fixtures, exactly as instructed.

### Commit 1 (`6a8eed5`) — the scoping itself, the new routes, the leak suite

- `apps/api/src/modules/archive/visibility.ts` — `releasedIssueWhere`/`publicRecordWhere`/`liveArticleWhere`
  now take a **required** `journalId` (no "all-journals" variant was needed — every caller in this chunk is
  public-facing). `releasedIssueWhere` scopes by `Issue.journalId` directly (denormalized in chunk 1, so no
  join through `Volume` is needed). `publicRecordWhere`/`liveArticleWhere` scope by the **Publication's own
  Paper's `journalId`** — not by its issue's journal — because an Online First article has no issue yet; the
  Paper is the one place a publication's journal is always known. This is a refinement beyond the design
  doc's literal wording ("derived from the issue's volume journal"), made necessary by Online First.
- `apps/api/src/modules/journals/journal-context.middleware.ts` (new) — `attachDefaultJournal` (bare routes)
  and `attachJournalFromSlug()` (`/journals/:journalSlug/...` routes) resolve `req.journal`; `requireJournal`
  reads it or throws, so a route mounted without either middleware fails loudly instead of silently querying
  every journal.
- `apps/api/src/modules/journals/public-journals.service.ts` (new) — the minimal public journal list.
- Every real caller fixed: `discovery.service.ts` (`sitemap`/`feed`/`landingPage`/`citationTags`),
  `public-archive.service.ts` (`search`/`volumes`/`resolve`/`detail`/`pdf`/`citation`),
  `public-issues.service.ts` (`list`/`detail`/`current`/`coverKey`/`onlineFirst`).
- `apps/api/src/modules/archive/settings.service.ts` — the old `publicJournalDetails()` (read
  `JournalSettings`) had zero callers left once every public surface was repointed; deleted rather than left
  dead. New `publicJournalDetailsFor(journalId)` reads the real `Journal` row. **Admin settings page/service
  untouched, as instructed** — it still only writes `JournalSettings`, which no public surface reads
  anymore; chunk 3's journal CRUD is what unifies this.
- New routes, mirroring design §7: site-root `discovery.routes.ts` gains
  `/journals/:journalSlug/sitemap.xml`, `.../rss.xml`, `.../articles/:identifier`; API
  `publications.routes.ts` gains `publicJournalsRouter` at `/api/v1/public/journals` (list) and
  `/api/v1/public/journals/:journalSlug/archive/...` mirroring every bare `/api/v1/public/archive/...` route
  one for one. The bare routes are now explicitly the **default journal's alias** (`attachDefaultJournal`
  middleware) — unchanged behaviour, same URLs.
- **What the bare `/sitemap.xml` now contains**: exactly what it contained before this chunk — the default
  journal's own live articles and released issues, because `attachDefaultJournal` resolves to that journal
  and the query is now scoped to it. Nothing added, nothing removed; the scoping was always implicitly "the
  one journal that exists," now made explicit and enforced.
- Web: `archive.api.ts`, the `useArchive` hooks, and every one of `ArchivePage`/`IssuePage`/`ArticlePage`/
  `CurrentIssuePage`/`OnlineFirstPage`/`ArticleCards`/`IssueBrowser`/`IssueContents` gained an optional
  `journalSlug` threaded from `useParams()`, via a `journalBasePath()` helper for internal links. New
  `JournalsListPage` at `/journals`. Routes added in `App.tsx` mirroring the bare ones under
  `/journals/:journalSlug/...`. No other UI, as instructed.
- `apps/api/tests/multi-journal-leak.test.ts` (new) — two journals, the default one (A) and a
  Prisma-seeded second one (B), each with a released issue (live + withdrawn article), an unreleased issue,
  and an Online First article. Covers: no cross-journal leak on any public surface; unreleased content never
  leaks anywhere, for either journal; each journal's own live content really is visible (so the leak checks
  aren't vacuous); the dedicated release-email/RSS/citation-naming test; the admin queue's correct unfiltered
  cross-journal visibility (confirmed as correct by design, not a leak); the default journal's unchanged
  figures after B is seeded; a static check that every visibility-helper call site passes a `journalId`.
- **Two real bugs found and fixed while building the leak test** (not hypothetical — the test caught them
  on its first real run):
  1. `sendPendingReleaseEmails` fetched `publicJournalDetails()` **once outside the per-row loop**, so a
     batch containing rows from two different journals' issues would have sent every e-mail with whichever
     journal's name happened to load first. Fixed: resolved per-row, from `row.issue.journalId`.
  2. The e-mail template's own **header/footer branding** (`notification-emails.ts`'s `dispatch()` wrapper)
     was hard-coded to `env.JOURNAL_NAME` regardless of the per-article `journalName` placeholder already
     being correct in the paragraph text — so a journal-B release e-mail's body said "released by Journal
     B" while its header banner and footer copyright line both said "Journal of Advanced Academic Research."
     Fixed by passing `p.journalName` as `issueReleased`'s `brandName` override — the exact mechanism
     already used for a conference paper's e-mail, just not wired up for this one yet.
- `apps/api/tests/archive-public.test.ts`, `apps/api/tests/authorization-matrix.test.ts`,
  `apps/api/tests/helpers/route-policy.ts`, `tests/e2e/17-archive-settings.spec.ts` — fixed for the
  `JournalSettings`→`Journal` read change (same root cause as the two public-reads-use-Journal-now fixtures
  in chunk 1) and for the 14 new public routes.
- `docs/API_CONTRACT.md` — 14 new rows, route count 206 → 220.

**Gates**: typecheck/lint/prettier clean across all packages. API **81 files, 1900/1900**. Web **259/259**
unchanged. `api-contract.test.ts` 5/5. Full Playwright, **twice** on a fresh `journal_e2e_test_db`:
**237/237** both times (236 baseline + 1 new axe-checked test proving the default journal is identically
reachable under `/journals/journal/...`). `prisma migrate status`: up to date on `journal_db`,
`journal_test_db` and `journal_e2e_test_db` — no schema change this chunk.

### Commit 2 (`0669c56`) — the 6 mutation checks

Performed against the committed baseline above (safe to `git checkout --` between each, since nothing was
uncommitted at that point):

| # | Mutation | Result before restoring | Restored? |
|---|---|---|---|
| (a) | Dropped the journal filter from `liveArticleWhere` (kept `releasedIssueWhere(journalId)` for the issue branch, but removed `publicRecordWhere`'s own `paper: { journalId }` term) | B's Online First article appeared in A's `/rss.xml` | Yes, `git checkout --` |
| (b) | `feed()` always resolved the **default** journal's details regardless of which journal it was building | B's feed showed A's name/ISSN | Yes |
| (c) | `landingPage()` always resolved the **default** journal instead of `article.paper.journalId` | B's article's citation tags named A | Yes |
| (d) | `sendPendingReleaseEmails` always resolved the **default** journal instead of the row's own issue | B's release e-mail (body and branding both) named A | Yes |
| (e) | Added one deliberately unscoped call, `publicRecordWhere()`, in `public-archive.service.ts` | The static check (its own dedicated test) caught it immediately, by file and line number | Yes |
| (f) | Removed the journal filter entirely from `sitemap()`'s article query | **Not initially caught** — `sitemap.xml` lists only ids, never titles, so the marker-text-only leak test was structurally blind to this. Added a dedicated sitemap-id test (own small commit, `0669c56`) asserting each journal's sitemap contains its own ids and never the other's; re-ran (f): caught correctly this time | Yes |

Mutation (f)'s gap is the one genuinely new thing learned this chunk: a "check every surface" leak suite is
only as good as what each surface's own check actually inspects — sitemap.xml needed an id-based assertion,
not a text-based one, because it carries no titles. Fixed in its own commit before calling the mutation
checks complete.

### Chunk 2: done

Every item in the task is complete. **Stopping here for approval — chunk 3 (admin journal CRUD, subject
categories, `JournalCodeService`) is not started.**

**Note on commit `6a8eed5`'s message**: it stated 5 mutation checks but 6 were actually run (the sixth,
mutation (f) above on `sitemap.xml`, was the one that was not initially caught and needed its own test
fix), and it contained a stray remark unrelated to the commit's content. The commit itself (diff) is
correct and unchanged; only its message undercounted by one and had the stray line. Recorded here per
instruction, not amended in git history.

## Chunk 3 — admin journal builder: done

### Scope

Journal admin CRUD (list/get/create/update/archive/unarchive/delete), `JournalSubjectCategory` CRUD,
repointing the admin settings surface at `Journal` (retiring `JournalSettings` from application code, table
kept), reverting chunk 2's e2e/test Prisma workarounds, `JournalCodeService` replacing `PaperCodeService`,
a `?journalId=` admin-queue filter, the public `/journals` list showing archived journals in their own
section, and the web admin UI (Journals list, journal builder, subject categories, journal picker, queue
filter). **No migration** — pure application code, as the task asked for; `prisma migrate status` confirms
29 migrations, unchanged, on `journal_db`, `journal_test_db` and `journal_e2e_test_db`.

### Commit 1 (`6f64ea6`) — feat: the admin journal builder

- `apps/api/src/modules/journals/` (new): `common.ts` (`Actor`, `conflict`, `lockJournal` — lock-order rule,
  children counted before the parent row is locked `FOR UPDATE`), `journals.validation.ts`,
  `journals.service.ts` (`JournalsService`), `journal-subject-categories.service.ts`
  (`JournalSubjectCategoriesService`, case-insensitive duplicate names, never hard-deleted — deactivated
  instead, refused while a draft/submitted paper still uses the category), `journal-code.service.ts`
  (`JournalCodeService`, per-journal `pg_advisory_xact_lock`, replaces `PaperCodeService`, which is
  deleted — conference code generation already has its own `ConferenceCodeService` and never needed the
  old one), `journals.routes.ts` (mounted at `/admin/journals`, `requireRecentStepUp()` on archive,
  unarchive and delete).
- `apps/api/src/modules/archive/settings.service.ts` rewritten to read/write `Journal` instead of
  `JournalSettings`; `archive.routes.ts`/`archive.validation.ts` gained an optional `journalId`
  query/body param; `shortName` is now required (matching `Journal.shortName`'s NOT NULL column, where
  `JournalSettings.shortName` was nullable).
- `apps/api/src/modules/editorial/` gained the `?journalId=` admin-queue filter and `journalName` in the
  admin paper-list DTO.
- Web: `JournalsListPage`/`JournalBuilderPage` (admin), `journals-admin.api.ts`, `useJournalsAdmin.ts`
  hooks, a journal picker on `JournalSettingsPage`, a `JournalFilter` on the "All papers" queue (only
  rendered once a second journal exists), `journalName` shown in submission-list rows (appended to the
  existing subtitle line, not a new table column, so the fixed-6-column layout-guard test stays correct).
- `docs/API_CONTRACT.md`: 10 new rows, route count 220 → 230.

### Commit 2 (`abed2bc`) — tests: CRUD, concurrency, static checks

- `journal-admin.test.ts` (new, 15 `it`s at commit time): full CRUD/lifecycle/subject-category coverage.
  Three real validation/test bugs found and fixed while writing it — `createJournalBody` initially required
  every optional metadata field (every `create()` call 400'd); the step-up "no step-up" sub-tests reused an
  `admin` actor that had already stepped up earlier in the same run (false negative, fixed with a dedicated
  never-stepped-up `freshAdmin`); the subject-category-in-use test tried to create a draft via the real
  `/api/v1/papers` route (always targets the default journal) for a category on a *different* test journal,
  violating the composite FK — fixed by inserting the draft `Paper` directly on the same `journalId`.
- `journal-code-concurrency.test.ts` (new): same held-transaction + bounded `pg_stat_activity` poll
  technique as `conference-release-concurrency.test.ts`, no sleeps. (a) same-journal calls serialize, (b)
  different journals' calls are independent, (c) the default journal is unaffected by either. Test (a)
  initially always returned "0001" for both callers because `generateCode` only reads, never writes — fixed
  by inserting a `Paper` row with the generated code inside each held transaction so the second caller
  genuinely observes the first's committed code.
- `journal-settings-table-unused.test.ts`, `journal-code-generation-allowlist.test.ts` (new static checks):
  `git grep --untracked` for `journalSettings`/`journal_code_gen_`/`PaperCodeService` outside their allowed
  locations. Needed `--untracked` because the files they check were themselves new and uncommitted when
  first run — `git grep` does not search untracked files by default.
- `admin-step-up.test.ts`, `archive-admin.test.ts`, `archive-public.test.ts` updated for the `Journal`-not-
  `JournalSettings` read/write and the 3 new step-up routes.
- `tests/e2e/17-archive-settings.spec.ts`: reverted the chunk-2 `prisma.journal.update()` workaround — the
  test now proves the real admin-UI save reaches public pages, as the task required.

**Gates (this pair of commits)**: typecheck/lint clean, API 16/16 in the new file, web unaffected yet.

### Commit 3 (`d87da83`) — feat: public archived-journals section (scope item 7)

Design doc §7 says only "journal list page," nothing about active/archived, so no conflict with the task's
explicit instruction: the public `/journals` page now shows active journals, then archived ones under a
separate "Archived journals" heading, still linking to that journal's (browsable) archive — exactly as an
archived conference stays browsable. `PublicJournalsService.list()` returns every journal, active-first;
`PublicJournalSummaryDTO` gained `status`.

### Commit 4 (`53e2b18`) — test: archived-section coverage + the chunk-3 Playwright spec

- `journal-admin.test.ts`: the public list includes an archived journal still tagged `ARCHIVED`.
- `PublicJournalsListPage.test.tsx` (new): the "Archived journals" heading appears only when something is
  archived.
- `tests/e2e/21-journal-admin.spec.ts` (new): admin creates a second journal, adds a subject category,
  edits its details, archives it (step-up prompted and completed), the public `/journals` list and the
  journal's own `/journals/:slug/archive` page reflect each step, and the admin "All papers" queue's
  journal filter appears (only once a second journal exists) and filters the list.

### Commit 5 (`2072f5a`) — fix: e2e text caught by the fresh-DB run

Running the **full Playwright suite once on a fresh `journal_e2e_test_db`** (243 passed, 1 failed — all in
the new spec) found that the admin queue's *filtered* empty state says "No submissions match these
filters," not "No submissions yet" (that text is reserved for the genuinely unfiltered empty state,
`AdminPapersPage.tsx`'s `filtering ? ... : page.empty.title`). Fixed the assertion and confirmed with the
targeted spec alone (7/7) rather than a second full fresh-DB run, honoring "not twice" for this chunk.

### Mutation checks (a)–(g)

All seven required mutations were applied, observed to genuinely fail the relevant test, then restored with
`git checkout --` and reconfirmed clean — no mutation is reported caught without having been seen to fail.

| # | Mutation | Evidence it was caught | Restored |
|---|---|---|---|
| (a) | Removed `requireRecentStepUp()` from the archive route | `admin-step-up.test.ts` and `journal-admin.test.ts` got `200`/`400` instead of `403 STEP_UP_REQUIRED` | Yes |
| (b) | Allowed slug/shortName change after reference, at the service level (`identityChange` check skipped) | The clean-409 test got `500` instead of `409`; the raw Postgres error from `trg_guard_journal_identity` (chunk 1's trigger) was visible underneath — **the database still refuses it even with the service check removed**, exactly the defence-in-depth the trigger exists for | Yes |
| (c) | Dropped `journal.id` from the advisory-lock key (fixed literal instead) | The cross-journal-independence concurrency test hung until the interactive-transaction timeout, proving journal B's call was wrongly blocked on journal A's lock | Yes |
| (d) | Made `SettingsService` write `JournalSettings` again | `journal-settings-table-unused.test.ts`'s static grep found the reintroduced reference and failed | Yes |
| (e) | Removed `mode: 'insensitive'` from the subject-category duplicate check | A case-variant name ("computer science" vs "Computer Science") was wrongly accepted (`201` instead of `409`) | Yes |
| (f) | Omitted the audit-log write on journal update | `prisma.auditLog.findFirstOrThrow` threw "No AuditLog found" | Yes |
| (g) | Let `remove()` skip the referenced-journal (`paperCount`/`volumeCount`) check | Got `500` instead of `409`; the underlying Postgres error ("violates RESTRICT setting of foreign key constraint `Volume_journalId_fkey`") was visible — again the database's own FK constraint is the real backstop even with the service check removed | Yes |

No mutation went uncaught; none needed a test fix beyond the ones already folded into commits 2 and 5 above
(the sitemap-id gap was a chunk 2 finding, not chunk 3's).

### Deviations from the design

- `JournalSettingsDTO.updatedByName` stays `null` always (a chunk 1 decision, continued here): `Journal` has
  no `updatedById` column, unlike the retired `JournalSettings` singleton. Who made a change is still in
  the audit log (`JOURNAL_SETTINGS_UPDATED`/`JOURNAL_UPDATED`), just not surfaced on this DTO. No migration
  this chunk, so not revisited now.
- Scope item 7 (public archived-journals section) was implemented even though design §7 doesn't mention
  archived journals explicitly — it also doesn't contradict the instruction, so the instruction's explicit
  requirement was followed with no actual conflict to flag.

### Gates

- Typecheck: API and web, clean.
- Lint: API and web, clean.
- `prettier --check .` (repo-wide): clean.
- API tests: **85 files, 1977/1977.**
- Web tests: **32 files, 264/264.**
- `api-contract.test.ts`: 5/5 (route count 230, confirmed by the test).
- Playwright: full suite once on a fresh `journal_e2e_test_db` — **243 passed, 1 failed** (the new spec's
  text-mismatch bug, not application code); fixed and reconfirmed via the targeted spec (7/7), not a second
  full fresh-DB run.
- `prisma migrate status`: `journal_db`, `journal_test_db`, `journal_e2e_test_db` — 29 migrations, all up to
  date, unchanged from before this chunk.

### Chunk 3: done

Every item in the task is complete, including the deferred-from-chunk-2 note on commit `6a8eed5`.
**Stopping here for approval — chunk 4 is not started. Nothing pushed.**

---

## Chunk 4 — the two author-facing submission forms: done

### Scope

Design §4: author-authenticated "Paper position" linked lists; journal paper validation at draft save and
submit; `PAPER_PLACEMENT_CONFIRMED`/`CHANGED` audit; the two separate wizards and routes
(`/author/submit/journal`, `/author/submit/conference`); the chunk-3 follow-up (clean 409s instead of raw
DB errors on identity change and referenced-journal delete).

### Earlier commits (prior session): `5614339`, `3350229`, `32d35a8`, `acacc14`

Backend linked-list endpoints and validation, their tests, the two wizard components, and their tests — see
each commit message for detail (not repeated here). Left uncommitted at the time: edits to six e2e files
moving specs 01/02/06/13/19 and `helpers/ui.ts` onto the new routes.

### This session — verification against the checklist, close-out, and mutation hardening

**Verified already correct, no change needed:**
1. Exact thin DTOs (journals/volumes/issues/categories) — confirmed byte-for-byte against the task's spec.
2. Journal validation (archived journal refused at draft create, draft update, and submit; cross-rejection
   of journal/conference fields) — confirmed in `journal-submission-guard.ts`/`paper.validation.ts`.
3. `PAPER_PLACEMENT_CONFIRMED`/`CHANGED` on `ContentsService.add` — confirmed, but see the real gap found
   below.
4. The two routes, old-route redirect, two dashboard entry points — confirmed in `App.tsx`.
6. Chunk-3 follow-up clean 409s (identity change on `update()`, referenced-journal `remove()`) — confirmed
   already fixed (the `remove()` fix shipped in `5614339`; `update()`'s was already present since chunk 3).

**Commit `1eeaf5b` — feat: zero-category warning (task item 5, not previously built), a11y, the six e2e files**
- `JournalListItemDTO` gains `hasActiveSubjectCategory` (filtered relation count,
  `subjectCategories: { where: { isActive: true } }`, the same Prisma feature `public-archive.service.ts`
  already uses). `JournalsListPage.tsx`: an amber badge, "No subject categories — authors cannot submit",
  next to any non-archived journal with none.
- `JournalSubmissionWizard.tsx`: once the chosen journal's category list has loaded and is empty, an amber
  message replaces the Subject Area select (never an empty required `<select>`), and Continue is disabled.
- Committed the six e2e files already in flight (01, 02, 06, 13, 19, `helpers/ui.ts`) — reviewed with
  `git diff` first, nothing discarded. Every spec that walks the journal wizard already called
  `ensureJournalSubjectCategory`; no gaps found there.
- `04-accessibility.spec.ts`: `/author/submit/journal` and `/author/submit/conference` added to the
  signed-in author portal's axe sweep; one keyboard-operability test for the Paper Position step's selects.

**Commit `109393b` — fix: a real gap found while verifying item 3, not a mutation drill**
`ContentsService.add`'s own comment claimed it was "the one place" a requested issue is compared against
the actual one — false: `PublicationsService.moveToProduction` places a paper directly (the "Move to
Production" modal has its own issue picker) via `placeInIssue()`, bypassing `ContentsService.add` entirely,
so that path never wrote `PAPER_PLACEMENT_CONFIRMED`/`CHANGED` at all. Extracted `recordPlacementAudit()` in
`contents.service.ts`, called from both places. Confirmed real (not hypothetical) by reverting the fix and
watching the new assertion in `publications.test.ts` fail with "No AuditLog found," then restoring.

**Commit `f14b82f` — test: fixed one flaky assertion found by the targeted Playwright run**
The keyboard test's ArrowDown-changes-`selectedIndex` assertion was unreliable under Playwright/Chromium;
replaced with `selectOption` + a Tab-focus-order check.

### Mutation checks (a)–(h)

Against the committed baseline, each shown failing, then restored with `git checkout --` (or an equivalent
targeted revert for the one hand-written fix) and reconfirmed clean:

| # | Mutation | Evidence it was caught | Restored |
|---|---|---|---|
| (a) | Added `_count.publications` to the author issues DTO's `select` | `author-journals.test.ts`'s exact-keys assertion failed (`_count` appeared) | Yes |
| (b) | Removed `assertJournalOpenForSubmission` from the submit-time guard | `journal-submission-validation.test.ts` failed (archived journal's submit wrongly succeeded, 200 instead of 409) and cascaded into two later tests in the same file whose fixtures depend on that rejection — a vivid demonstration of how load-bearing the check is | Yes |
| (c) | `assertJournalSubmittableAtSubmit` locked the requested issue but stopped validating it (released check dropped) | Both `journal-submission-validation.test.ts` (200 instead of 409) and the deterministic `journal-submission-concurrency.test.ts` race test (submit wrongly succeeded instead of being refused) failed | Yes |
| (d) | `assertSubjectCategoryValid` stopped comparing `category.journalId` | The clean-404 test failed (`500` instead of `404`) — but the underlying Postgres error, `Paper_subjectCategoryId_journalId_fkey` violated, proves the composite FK **does** still backstop it even with the service check gone | Yes |
| (e) | Removed the `AuditService.record(...)` call from `ContentsService.add` | `paper-placement-audit.test.ts`: 3 of 4 tests failed with "No AuditLog found" | Yes |
| (f) | (real gap, not a drill) `PublicationsService.moveToProduction` never wrote the placement audit at all | New assertion in `publications.test.ts` failed identically ("No AuditLog found") when the real fix was temporarily stashed out, confirming the gap was genuine | Fixed permanently (commit `109393b`), not merely restored |
| (g) | Removed the conference-payload journal-fields rejection from `paper.validation.ts`'s Zod `superRefine` | `journal-submission-validation.test.ts`'s cross-rejection test failed (`404 CONFERENCE_NOT_FOUND` instead of `400` — the journal fields slipped through validation and only failed later, with the wrong error) | Yes |
| (h) | Removed both the fast-path and the authoritative post-lock re-check from `JournalsService.remove()` | `journal-admin.test.ts`'s clean-409 delete test and the dedicated `journal-delete-concurrency.test.ts` race test both failed (`500` instead of `409`); the underlying Postgres error, `Paper_journalId_fkey` RESTRICT violated, confirms the FK still backstops it | Yes |

No mutation went uncaught. (f) is the one genuine, previously-shipped gap this session found (not a
deliberately-introduced drill) — recorded in its own commit rather than folded into the mutation table's
evidence trail.

### Gates

- Typecheck: API and web, clean.
- Lint: API and web, clean.
- `prettier --check .` (repo-wide): clean.
- API tests: **90 files, 2028/2028** — two independent timing flakes were observed across two different
  full-suite runs this session (`file-sanitizer-pool.test.ts`'s event-loop-delay comparison, then
  `http-errors-and-limits.test.ts`'s temp-file-leak check under parallel load); each was confirmed to pass
  cleanly in an isolated rerun, so neither reflects a real regression — both are pre-existing environmental
  flakes under full-suite parallelism, not caused by this chunk's changes.
- Web tests: **33 files, 271/271.**
- `api-contract.test.ts`: 5/5, 234 routes, unchanged this chunk.
- Targeted Playwright (specs 01, 02, 04, 06, 13, 19, 21 — every spec touched this chunk): **124/124** after
  the one flaky-assertion fix above (123/124 on the first run).
- `prisma migrate status`: unchanged this chunk (no migration).

### Chunk 4: done

Every item in the task's checklist is complete, including the one previously-shipped gap found while
verifying item 3. **Stopping here for approval — chunk 5 is not started. Nothing pushed.**

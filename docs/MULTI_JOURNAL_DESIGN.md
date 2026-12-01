# Multi-Journal Support & Two Separate Author Application Forms — Design

**Status: approved, with amendments (2026-12-01, see below). No code, schema or migration in this commit —
design only, per the task.**

## Approved amendments (2026-12-01)

The design below is amended as follows; every section past this one has been edited in place to match, so
the document is internally consistent — this list is the record of what changed and why, not a second,
separate spec.

**(a) Chunk order: visibility before any admin route that can create a second journal.** Re-ordered (§10):
schema/backfill (unchanged, first) → public/visibility scoping with its own leak tests → admin journal CRUD
→ the two forms → hardening. No admin route that can create a second journal may exist before
`visibility.ts`, discovery (sitemap/RSS/citation tags/landing page), the release-e-mail `journalName` fix
and the cross-journal leak tests are all in place — chunk 2's own leak tests seed a second journal directly
via Prisma test fixtures, not through an admin route, since that route does not exist yet at that point in
the plan. Each chunk's gates are now stated explicitly.

**(b) A database-level backstop for requested placement, not service checks alone.** §2.4 gains a true
composite foreign key (`Paper.requestedIssueId` + `Paper.journalId` → `Issue(id, journalId)`), which
requires denormalizing `journalId` onto `Issue` itself (mirroring how `ConferenceTrack` denormalizes
`conferenceId` for exactly the same reason, §1.10) — not only `Volume`. Two new triggers: a `Volume`'s
`journalId` is immutable once it has issues, and an `Issue`'s `journalId` is kept in sync with its
`Volume`'s at all times, never independently settable. §8 gains the corresponding tests and a mutation
check.

**(c) `Journal.shortName` unique and immutable once any `Paper` exists.** §2.1/§2.5 updated: `shortName`
becomes *required* (it is load-bearing for paper codes, so it cannot stay optional), `@@unique`, and frozen
by the same trigger shape as `slug` once any `Paper` exists for that journal. No effect on the paper-code
counter's collision-safety (the advisory lock is keyed by `journalId`, never by `shortName`) — the effect
is purely human-facing: without this, two journals could share a `shortName` and produce
identical-looking codes (`JRN-2027-0001` naming two unrelated real papers), which is a citation-ambiguity
bug, not an internal-collision one.

**(d) An explicit, dedicated leak test for release e-mail/RSS/citation naming.** §8 gains its own bullet,
separate from the general cross-journal leak test: with two populated journals, a release e-mail, an RSS
item and a citation tag for journal B's content never name journal A, and vice versa.

**(e) Section 10's open questions are now decisions.** All four resolved: the default journal keeps
`shortName = 'JRN'` and `slug = 'journal'` unless the owner says otherwise before the migration runs;
historical free-text subject categories are not migrated; there is no journal-transfer feature
(withdraw-and-resubmit is the standing workaround); both the existing global sitemap and the new
per-journal sitemaps are kept, neither replacing the other.

**(f) The lock-order rule, named and audited.** A new §11 states the rule found and fixed during C3c
(`ConferenceReleaseService.release()` locked the `Conference` row before its `Paper` rows, which deadlocked
against `ConferenceDecisionsService.record()`/`.clear()` — they lock a `Paper` row first, then touch
`Conference` implicitly via a foreign-key share lock on their `ConferenceDecision` insert): any transaction
that touches both a top-level entity's own row (`Conference`, and now `Journal`) and rows of its children
(`Paper`) must lock the children first. §11 audits every other conference-paper-touching service against
this rule (no second violation found) and states it as the rule new multi-journal code must follow.

**(g) Roadmap.** `docs/COMPLETION_ROADMAP_AND_PROMPTS.md`, updated separately from this document: the two
newly-observed one-off Playwright flakes added next to the existing one, C3 (including its close-out)
marked complete, and this design's own two owner requirements (multi-journal + two forms; "same evaluators
for one paper") added as queued items, in order.

**(h) AGENTS.md.** §3.6 added verbatim from §9 below, plus the one minimal edit to §3.3 — applied directly
to `AGENTS.md` in its own commit; §9 itself is unchanged from the original draft.

---

Scope: N journals ("journal sets"), each with its own `Journal → Volume → Issue → published article`
hierarchy and its own Online First queue (R1); two separate author application forms with their own
routes, "Submit to a journal" and "Submit to a conference," with no shared "choose journal or conference"
step (R3); a journal form whose Step 1 picks Journal → Volume (optional) → Issue (optional) → Subject area,
where the volume/issue choice is a **requested placement**, never a booking, confirmed or changed by the
editor at publication time, audited either way.

Today the system is single-journal by construction, not by configuration: there is no `Journal` entity at
all. A `JournalSettings` singleton (`id` pinned to `1` by a `CHECK`) stands in for "the journal," `Volume.number`
is globally unique, paper codes are `JRN-YYYY-NNNN` with no per-journal concept, and every public-facing
page, feed and citation tag reads that one singleton. Section 1 below is the exact inventory this design is
built against.

---

## 1. Current-state inventory

Grouped by module, with file:line precision. Every item marked **GLOBAL** has no journal-scoping concept
today and is a leak risk once a second journal exists; these are the lines that change.

### 1.1 `JournalSettings` singleton

| What | Where |
|---|---|
| Model | `apps/api/prisma/schema.prisma:672-689` — `id Int @id @default(1)`, `journalName`, `shortName`, `printIssn`, `onlineIssn`, `publisher`, `doiPrefix`, `publicationFrequency`, `issuesPerVolumeHint`, `licenseName`, `licenseUrl`, `contactEmail`, `version`, `updatedAt`, `updatedById` |
| Singleton `CHECK` | `apps/api/prisma/migrations/20261126090000_archive_volumes_issues/migration.sql:142` — `CHECK ("id" = 1)` |
| Service | `apps/api/src/modules/archive/settings.service.ts` — `SettingsService.get`/`.update` (optimistic lock: `FOR UPDATE` + `version`); and **`publicJournalDetails(): Promise<JournalDetailsFields>`** (lines 42-60) — the one chokepoint every public-facing identity read goes through. **GLOBAL**: no parameter, reads `id=1` directly; falls back to `env.JOURNAL_NAME` only for `journalName` if the row is missing. |
| Admin route | `apps/api/src/modules/archive/archive.routes.ts:53-65` — `GET/PUT /admin/archive/settings` (`PUT` behind `requireRecentStepUp()`) |
| Admin page | `apps/web/src/pages/admin/archive/JournalSettingsPage.tsx` |
| **GLOBAL callers of `publicJournalDetails()`** | `discovery.service.ts:75,164` (landing-page citation tags, RSS channel title); `release-email.service.ts:95` (release e-mail's `journalName` placeholder); `public-archive.service.ts:183` (public article DTO's `journal` field) — each calls the bare singleton getter with no journal context, because today there is only one journal to mean. |
| Tests | `archive-admin.test.ts`, `archive-backfill.test.ts` |

### 1.2 `Volume` model

| What | Where |
|---|---|
| Model | `apps/api/prisma/schema.prisma:691-701` — `number Int @unique` (**GLOBAL**, one sequence for the whole system), `year`, `title`, `status VolumeStatus`, `version`, `issues Issue[]` |
| Service | `apps/api/src/modules/archive/volumes.service.ts` — `number` uniqueness enforced purely by the DB column constraint, no scoping |
| Admin pages | `apps/web/src/pages/admin/archive/VolumesPage.tsx`, `IssueBuilderPage.tsx` |
| Public volume/issue links | `?volume=&issue=` query params, asserted still-working by `tests/e2e/17-archive-settings.spec.ts:338` — unambiguous today only because there is one journal |

The single schema line `@@unique` on bare `number` is the one that must become
`@@unique([journalId, number])`.

### 1.3 Paper-code generation — the exact precedent to mirror

**Journal (today, `apps/api/src/modules/papers/paper-code.service.ts`):**
```ts
await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`paper_code_gen_${year}`}))`;
const prefix = `JRN-${year}-`;
// ...find max existing code with that prefix, +1, collision-loop up to 9999
```
Locked **by calendar year only** — no journal concept, so two journals submitting in the same year would
collide on the same `JRN-2027-0001` code today if a second journal existed.

**Conference (the working multi-tenant precedent, `apps/api/src/modules/conferences/conference-code.service.ts`):**
```ts
await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`conference_code_gen_${conference.id}`}))`;
const prefix = `${conference.acronym}${yearSuffix}-`;
// ...identical find-max/+1/collision-loop shape
```
Locked **by the entity's own id** — two conferences never collide even sharing an acronym/year, because the
lock key and the search prefix are both keyed off the specific conference. `ConferenceCodeService` is the
direct template for a new `JournalCodeService`: lock key `journal_code_gen_${journalId}`, prefix
`${journal.shortName}-${year}-`.

### 1.4 `SubmissionWizard` — one form today, not two

`apps/web/src/components/papers/SubmissionWizard.tsx` (1207 lines) is a **single component** handling both
targets. There is no separate "choose journal or conference" screen — R3's violation is subtler than a
shared *step*: it's a radio toggle for `submissionTarget` **inside** Step 1 ("Manuscript Metadata," lines
45-46, 436-455), not a separate choice page, and not yet two separate routes/forms at all.

- **Journal path, Step 1 today:** Title → **Subject Category**, a dropdown over a **hardcoded 8-item array
  in the component itself** (lines 115-124 — not backend-sourced, not per-journal in any way) → Abstract →
  Keywords. No volume/issue picker exists; `requestedIssueId` has no UI or backend field anywhere today.
- **Conference path, Step 1 today:** a conference `<select>` + track `<select>` (lines 458-520), sourced
  from a real API-backed `openConferences` list — **this is the shape the new Journal→Volume→Issue→Subject
  chain should structurally follow.**
- Steps 2 (authors), 3 (files), 4 (review & submit) are shared infrastructure after Step 1's branch and are
  reusable by two separate wizards unchanged.

### 1.5 Public-facing journal-identity surfaces — all **GLOBAL** today

- **Routes:** `apps/api/src/modules/archive/discovery.routes.ts` — site-root `/robots.txt`, `/sitemap.xml`,
  `/rss.xml`, `/articles/:identifier` — **outside** `/api/v1`, no journal slug in any path.
- **Service**, `discovery.service.ts`:
  - `sitemap()` (131-159) — every `Publication`/`Issue` matching the visibility rule, no journal filter.
  - `feed()` (161-197) — same scope; RSS `<title>` = the one global `publicJournalDetails().journalName`.
  - `landingPage()` (74-129) and its `citationTags()` helper (48-67) — per-article Highwire citation tags,
    reading the same global journal name/ISSN regardless of which journal the article actually belongs to.
  - `robots()` (200-213) — static text pointing at the one `sitemap()`.

### 1.6 The visibility rule — the one chokepoint, currently unscoped

`apps/api/src/modules/archive/visibility.ts`'s own doc-comment: *"Every public query, feed, sitemap,
citation, crawler page and file download goes through this module; nothing else decides what the public may
see."* Its three functions, verbatim today:
```ts
export const releasedIssueWhere = (): Prisma.IssueWhereInput => ({
  releasedAt: { not: null },
  status: { in: RELEASED_STATUSES },
});
export const publicRecordWhere = (): Prisma.PublicationWhereInput => ({
  publishedAt: { not: null },
  OR: [{ isOnlineFirst: true }, { issue: { is: releasedIssueWhere() } }],
});
export const liveArticleWhere = (): Prisma.PublicationWhereInput => ({
  AND: [publicRecordWhere(), { isUnpublished: false }],
});
```
None take a journal parameter. **This is the single highest-leverage file**: once `Volume.journalId`
exists, adding a `journalId` parameter here propagates correctness to every consumer at once —
`discovery.service.ts`, `public-archive.service.ts`, and the admin "contents"/"unassigned" queries all
build on these three functions and nothing else decides visibility independently.

**Release pipeline, confirmed global, no journal concept:** `release.service.ts`, `release-email.service.ts`,
`release-gate.ts`, and the scheduler (`apps/api/src/jobs/release-scheduler.ts`) — its sweep claims *any*
`SCHEDULED` issue across the whole table (`SELECT ... FROM "Issue" WHERE status='SCHEDULED' ... FOR UPDATE
SKIP LOCKED`, no journal filter). Scoped per-issue already (it operates on one issue's own row), so it
inherits correctness automatically once `Issue`'s journal (via `Volume.journalId`) exists — it is not,
itself, a leak surface, as §6 explains.

### 1.7 Admin archive settings pages

`JournalSettingsPage.tsx`, `VolumesPage.tsx`, `IssueBuilderPage.tsx`, `UnassignedPage.tsx` (papers awaiting
an issue — globally scoped today); shared hook `apps/web/src/hooks/useArchiveAdmin.ts`; API client
`apps/web/src/services/archive-admin.api.ts`.

### 1.8 Tests to extend or add

`apps/api/tests/citation.test.ts` (Highwire tags read the one journal identity), `archive-admin.test.ts`,
`archive-backfill.test.ts`, `archive-public.test.ts`, `tests/e2e/17-archive-settings.spec.ts` (journal
details form, volumes/issues, the `?volume=&issue=` URL-compatibility assertion directly relevant to §5's
migration requirement). **Precedent to copy exactly**: `apps/api/tests/conference-journal-numbers-unchanged.test.ts`
— a before/after snapshot of every journal-only figure, proven to catch an accidental cross-target leak;
§8 below specs its multi-journal equivalent.

### 1.9 AGENTS.md — no direct contradiction, one soft candidate

AGENTS.md never states a "there is exactly one journal" rule explicitly — the constraint is architectural
(no `Journal` entity), not written down. One line reads singular and would want a one-line edit: **§3.3,
the Admin role bullet** — *"Promote accepted papers to production, manage metadata (DOI, volume, issue,
page numbers), publish to **the** open-access archive."* No other section needs a contradiction-driven
edit; §9 below is purely additive.

### 1.10 The `Conference` model as structural precedent

`apps/api/prisma/schema.prisma:765-804`:
```prisma
model Conference {
  id String @id @default(uuid())
  slug String @unique
  name String
  acronym String
  editionYear Int
  description String
  venue String?
  attendanceMode AttendanceMode @default(IN_PERSON)
  city String?
  country String?
  website String?
  contactEmail String
  timezone String
  submissionDeadline DateTime
  reviewDeadline DateTime?
  notificationDate DateTime?
  cameraReadyDeadline DateTime?
  registrationDeadline DateTime?
  status ConferenceStatus @default(DRAFT)
  version Int @default(1)
  createdById String
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  @@unique([acronym, editionYear])
  @@index([status])
}
```
`ConferenceStatus`: `DRAFT, PUBLISHED, SUBMISSIONS_CLOSED, IN_REVIEW, DECISIONS_RELEASED, CAMERA_READY,
CONFERENCE_HELD, PROCEEDINGS_PUBLISHED, ARCHIVED`. A `Journal` entity should mirror this shape directly: its
own `slug @unique`, a `version` for optimistic locking, a `createdById` audit trail, and a status lifecycle
— all patterns already proven in this exact codebase, not invented fresh.

**Explicitly not checked** (flagged, not guessed): `volumes.service.ts`/`issues.service.ts`/`contents.service.ts`
line-by-line beyond confirming `Volume.number`'s uniqueness scope; every individual query in
`analytics.service.ts` that would need journal-scoping (§6 treats this as a category); whether
`ConflictOfInterest`/affiliation rules carry any latent per-journal assumption (unlikely — they key on
evaluator/paper, not on journal identity — but unverified by direct reading here).

---

## 2. Data model

### 2.1 `Journal` (new)

```prisma
enum JournalStatus {
  ACTIVE
  ARCHIVED
}

/// One journal in the journal set. Mirrors Conference's shape (schema.prisma:765-804) deliberately — same
/// identity-immutability posture, same version/createdBy/status pattern.
model Journal {
  id                   String                @id @default(uuid()) @db.VarChar(36)
  slug                 String                @unique @db.VarChar(100)
  name                 String                @db.VarChar(255)
  /// Required, not optional — load-bearing for the paper-code prefix (§2.5) — and unique (amendment c):
  /// without uniqueness two journals could produce identical-looking codes for two unrelated papers.
  shortName            String                @unique @db.VarChar(60)
  printIssn            String?               @db.VarChar(9)
  onlineIssn           String?               @db.VarChar(9)
  publisher            String?               @db.VarChar(255)
  doiPrefix            String?               @db.VarChar(20)
  publicationFrequency PublicationFrequency?
  issuesPerVolumeHint  Int?
  licenseName          String?               @db.VarChar(255)
  licenseUrl           String?               @db.VarChar(500)
  contactEmail         String?               @db.VarChar(255)
  status               JournalStatus         @default(ACTIVE)
  version              Int                   @default(1)
  createdById          String                @db.VarChar(36)
  createdBy            User                  @relation("JournalCreatedBy", fields: [createdById], references: [id], onDelete: Restrict)
  createdAt            DateTime              @default(now()) @db.Timestamptz
  updatedAt            DateTime              @updatedAt @db.Timestamptz

  volumes           Volume[]
  papers            Paper[]
  subjectCategories JournalSubjectCategory[]

  @@index([status])
}
```

Every field above except `slug`/`status`/`version`/`createdById` is lifted **verbatim** from
`JournalSettings` (§1.1) — the migration (§5) copies them across row-for-row, it does not reinvent them.
The one deliberate deviation is `shortName`'s nullability (amendment c): `JournalSettings.shortName` is
optional; `Journal.shortName` is not, and §5's migration fills it in at creation time for the default
journal regardless of what the old row held. `JournalSettings` itself is retired once every reader in
§1.1's table is repointed at `Journal`.

### 2.2 `JournalSubjectCategory` (new — genuinely new backend work, not a scoping change)

The research found **no existing subject-category table**: `Paper.subjectCategory` is free-text
(`String? @db.VarChar(100)`), and the web wizard's 8-item list is **hardcoded in the component**
(§1.4). "Subject categories per journal" is new structured data, sized accordingly in the chunk plan (§10),
mirroring `ConferenceTrack` (schema.prisma:893-908) exactly:

```prisma
model JournalSubjectCategory {
  id           String  @id @default(uuid()) @db.VarChar(36)
  journalId    String  @db.VarChar(36)
  journal      Journal @relation(fields: [journalId], references: [id], onDelete: Restrict)
  name         String  @db.VarChar(100)
  displayOrder Int     @default(0)
  isActive     Boolean @default(true)

  papers Paper[]

  @@unique([journalId, name])
  @@unique([id, journalId]) // composite FK target, same pattern as ConferenceTrack -> Paper.trackId
  @@index([journalId, displayOrder])
}
```

`Paper.subjectCategory` (the free-text column) is **kept, untouched, for historical rows** — no backfill
attempts to match old free text against the new structured list (confirmed as a decision in §10, amendment
e: forcing a match is a data-cleanup project of its own, not part of this one). A new column,
`Paper.subjectCategoryId` (nullable, composite FK to `(id, journalId)`), is populated only for **new**
journal submissions going forward. The old column's `chk_paper_subject_category_required_for_journal`
constraint (§1's exact quote below) is *loosened*, not dropped: a JOURNAL paper must have **one of**
`subjectCategory` (legacy) or `subjectCategoryId` (new), never neither — new submissions are steered to the
new column entirely at the application layer; nothing requires both.

### 2.3 `Volume.journalId` (new column + narrowed uniqueness) and `Issue.journalId` (new, denormalized)

```prisma
model Volume {
  // ...existing fields...
  journalId String  @db.VarChar(36)
  journal   Journal @relation(fields: [journalId], references: [id], onDelete: Restrict)

  @@unique([journalId, number]) // was: number @unique, globally
  @@unique([id, journalId])     // composite FK target for Issue.journalId and, via Issue, for Paper.requestedIssueId
  @@index([journalId])
}

model Issue {
  // ...existing fields...
  volumeId  String  @db.VarChar(36)
  volume    Volume  @relation(fields: [volumeId, journalId], references: [id, journalId], onDelete: Restrict) // was: fields: [volumeId]
  journalId String  @db.VarChar(36) // denormalized from volume.journalId — amendment b, same reasoning ConferenceTrack already uses for conferenceId
  journal   Journal @relation(fields: [journalId], references: [id], onDelete: Restrict)

  @@unique([id, journalId]) // composite FK target for Paper.requestedIssueId, below
  @@index([journalId])
}
```

**Amendment b, two new triggers:**
```sql
-- A Volume's journalId is immutable once it has issues (same shape as trg_guard_conference_identity,
-- 20261128180700_conference_guards/migration.sql:46-75, quoted verbatim as the template there).
CREATE OR REPLACE FUNCTION fn_guard_volume_journal_immutable() RETURNS TRIGGER AS $$
DECLARE has_issue BOOLEAN;
BEGIN
  SELECT EXISTS (SELECT 1 FROM "Issue" WHERE "volumeId" = OLD.id) INTO has_issue;
  IF has_issue AND NEW."journalId" IS DISTINCT FROM OLD."journalId" THEN
    RAISE EXCEPTION 'A volume''s journal cannot change once it has issues';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_guard_volume_journal_immutable
BEFORE UPDATE OF "journalId" ON "Volume" FOR EACH ROW EXECUTE FUNCTION fn_guard_volume_journal_immutable();

-- An Issue's journalId is never independently settable: it is always its Volume's, checked at every
-- insert/update, never drifting from the row it was denormalized from.
CREATE OR REPLACE FUNCTION fn_guard_issue_journal_matches_volume() RETURNS TRIGGER AS $$
DECLARE volume_journal_id VARCHAR(36);
BEGIN
  SELECT "journalId" INTO volume_journal_id FROM "Volume" WHERE id = NEW."volumeId";
  IF NEW."journalId" IS DISTINCT FROM volume_journal_id THEN
    RAISE EXCEPTION 'An issue''s journal must match its volume''s journal';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_guard_issue_journal_matches_volume
BEFORE INSERT OR UPDATE OF "volumeId", "journalId" ON "Issue" FOR EACH ROW EXECUTE FUNCTION fn_guard_issue_journal_matches_volume();
```

### 2.4 `Paper.journalId` and `Paper.requestedIssueId` (new) — now a true composite FK, amendment b

```prisma
model Paper {
  // ...existing fields...
  journalId        String?  @db.VarChar(36) // required for JOURNAL, NULL for CONFERENCE — CHECK below
  journal          Journal? @relation(fields: [journalId], references: [id], onDelete: Restrict)
  requestedIssueId String?  @db.VarChar(36) // JOURNAL only; a REQUEST, never a booking — see §4.3
  requestedIssue   Issue?   @relation("PaperRequestedIssue", fields: [requestedIssueId, journalId], references: [id, journalId], onDelete: SetNull)
  subjectCategoryId String? @db.VarChar(36)
  subjectCategory2  JournalSubjectCategory? @relation(fields: [subjectCategoryId, journalId], references: [id, journalId], onDelete: Restrict)
}
```
(`subjectCategory2` is a placeholder name for this document only — the real migration renames cleanly;
written this way here only so it does not collide with the existing free-text `subjectCategory` column
while both exist side by side.)

**This is a real, not cosmetic, change from the original draft**: `requestedIssue`'s relation now uses the
composite key `(requestedIssueId, journalId) → Issue(id, journalId)`, so Postgres itself refuses, at
insert or update time, a `Paper` whose requested issue belongs to a different journal than the paper's
own — the database enforces this, not only the service-layer checks at draft-save and submit (§4.5), which
stay in place as the earlier, friendlier-error layer in front of it (the same defence-in-depth posture this
codebase already uses everywhere else, e.g. the three-layer conference-workflow guard).

New `CHECK`s, mirroring `chk_paper_conference_target` exactly (`20261128180700_conference_guards/migration.sql:5-13`,
quoted verbatim as the template):
```sql
-- Symmetric to chk_paper_conference_target, which this does not replace, only runs alongside:
ALTER TABLE "Paper" ADD CONSTRAINT "chk_paper_journal_target" CHECK (
  ("submissionTarget" = 'JOURNAL' AND "journalId" IS NOT NULL)
  OR
  ("submissionTarget" = 'CONFERENCE' AND "journalId" IS NULL)
);
ALTER TABLE "Paper" ADD CONSTRAINT "chk_paper_requested_issue_journal_only" CHECK (
  "requestedIssueId" IS NULL OR "submissionTarget" = 'JOURNAL'
);
-- Loosens, does not drop, chk_paper_subject_category_required_for_journal:
ALTER TABLE "Paper" DROP CONSTRAINT "chk_paper_subject_category_required_for_journal";
ALTER TABLE "Paper" ADD CONSTRAINT "chk_paper_subject_required_for_journal" CHECK (
  "submissionTarget" <> 'JOURNAL' OR "subjectCategory" IS NOT NULL OR "subjectCategoryId" IS NOT NULL
);
```

### 2.5 Per-journal paper-code counter

New `JournalCodeService`, structurally identical to `ConferenceCodeService` (§1.3): advisory lock keyed by
`journal_code_gen_${journalId}`, prefix `${journal.shortName}-${year}-`. **Existing `JRN-` codes are
preserved exactly** by giving the migration-created default journal `shortName = 'JRN'` (§5) — its counter
continues the existing sequence with zero renumbering and zero gap, because the prefix string is byte-for-byte
identical to what `PaperCodeService` already produces today. `PaperCodeService` itself is retired once
every caller is repointed at `JournalCodeService`.

**Effect of amendment c (`shortName` unique) on this counter: none on collision-safety, one on human
readability.** The advisory lock and the search-for-max-code query are both keyed by `journalId`, never by
`shortName` — two journals, even if they somehow shared a `shortName` today, would still never corrupt
each other's sequence or double-assign a number internally. What uniqueness prevents is a *different*
problem: two journals producing the *same-looking* code string (`JRN-2027-0001`) for two unrelated real
papers — a citation-ambiguity bug a human or an external indexer would hit, not a data-integrity one the
database would.

### 2.6 Journal identity immutability — `slug` and `shortName`, default: no transfer feature

Mirroring the conference precedent (`trg_guard_conference_identity`, acronym/editionYear/slug immutable
once a paper exists, quoted in full in §2.3 above): a `Journal`'s `slug` **and, per amendment c, its
`shortName`** both become immutable once any `Volume` or `Paper` references it, enforced by one trigger of
the same shape covering both columns. **An audited admin "transfer a paper to a different journal"
action is explicitly *not* built in this phase** — amendment e confirms this as a decision, not an open
question any more; nothing in R1/R3 asks for it. Until a real operational need surfaces (e.g., a paper
submitted to the wrong journal by mistake), the author/editor
workaround is withdraw-and-resubmit, identical to how a paper is corrected today.

---

## 3. Defaults adopted (flag where a problem is found — none found)

- **All admins manage all journals now, with a hook for journal-scoped editors later.** No `JournalEditor`
  join table in this phase; `AGENTS.md`'s existing admin role is unchanged. The hook: every admin query that
  gains an optional `?journalId=` filter (§6, §7) is already shaped so that a future "this admin only sees
  journal X" restriction is a `WHERE` clause away, not a rewrite — the filter already exists, it would only
  stop being optional.
- **Evaluator pool stays global.** An evaluator's `EvaluatorExpertise` is not journal-scoped, matching how
  it is not conference-scoped today (§2's Program Committee design already treats conference membership as
  a *separate*, per-conference roster layered on top of a global evaluator account — the same pattern
  applies here with no new concept needed: nothing stops a journal from inviting any evaluator).
- **Subject categories are per journal.** Confirmed as new backend work (§2.2), not a scoping change — the
  one place this document's "defaults" section found a real problem worth flagging explicitly, already
  flagged.
- **An archived journal accepts no submissions but keeps its public archive.** Mirrors how an `ARCHIVED`
  conference already behaves (`AGENTS.md` conference text, "an archived conference" precedent) and how
  `IssueStatus.CLOSED` already keeps a released issue's content public after it stops changing
  (`visibility.ts`'s own `RELEASED_STATUSES = [RELEASED, CLOSED]`, §1.6) — the same shape, one level up: a
  journal-level submission gate, not a visibility gate.

No problem was found with any of the four defaults; all four are adopted as stated.

---

## 4. The two forms

### 4.1 Routes and page structure

| Form | Route | Replaces |
|---|---|---|
| "Submit to a journal" | `/author/submit/journal` (new page, new wizard component `JournalSubmissionWizard.tsx`) | The journal half of today's single `SubmissionWizard.tsx` |
| "Submit to a conference" | `/author/submit/conference` (new page, new wizard component `ConferenceSubmissionWizard.tsx`) | The conference half of today's single `SubmissionWizard.tsx` |

The author dashboard gains two entry points (two buttons/cards) in place of today's one "New submission"
action, matching R3's "author dashboard has two entry points" literally. **Steps 2-4** (authors, files,
review & submit) are extracted into shared child components already reusable without change (§1.4 confirms
they do not currently branch on target in any way that would block this); only Step 1 differs structurally
between the two new wizards, and the two wizards no longer share a single top-level component at all — R3's
"no shared choose-journal-or-conference step" is satisfied by there being no shared *entry* component
either, not merely no shared *step*.

Both wizards write to the same `Paper`/`PaperVersion`/`PaperAuthor` tables and the same draft-save/submit
backend routes as today (`POST /papers`, `PATCH /papers/:id`, `POST /papers/:id/submit`, …) — only the
**body shape** of the create/update calls differs (`journalId`/`requestedIssueId`/`subjectCategoryId` vs.
`conferenceSlug`/`trackId`), exactly mirroring how the two targets already share these same routes today
via the `submissionTarget` field.

### 4.2 Journal form, Step 1 — "Paper position"

Linked, cascading choices, each list filtered by the previous:
1. **Journal** (required) — active (`JournalStatus.ACTIVE`) only.
2. **Volume** (optional) — open ones *for that journal* (an admin-defined "open for requests" volume
   status, or simply any volume not yet `CLOSED`, reusing `VolumeStatus` as-is). Default: "No preference —
   editor decides."
3. **Issue** (optional) — not yet released, *for that volume*. Special issues show their theme (the
   existing `Issue.title`/`isSpecialIssue` fields, already present, read-only here). Default: "No preference."
4. **Subject area** (required) — *that journal's* `JournalSubjectCategory` list, active only.

Then unchanged from today: Journal details (title, abstract, keywords) → Authors and files (co-authors,
original + blinded) → Review and submit, producing a code like `JRN-2026-0001` for the default journal or
`{SHORTNAME}-{year}-NNNN` for any other.

### 4.3 Requested placement — not a booking

`Paper.requestedIssueId` is informational only. The editor's own action — adding the paper to an issue at
publication time via the existing `ContentsService.add` (or its successor) — is what actually places it;
the requested value is shown to the editor as a **pre-filled suggestion**, never auto-applied, and the
editor's choice (confirm the request, or place it elsewhere) is **audited** either way: a new audit action,
e.g. `PAPER_PLACEMENT_CONFIRMED` / `PAPER_PLACEMENT_CHANGED`, recording the requested value alongside the
actual one when they differ. Blind-review rules are unaffected — nothing about placement touches the
manuscript, the author roster or evaluator visibility.

### 4.4 Author-facing API for the linked lists

New, author-authenticated (not public — these can leak unreleased issue contents if exposed to visitors),
read-only endpoints, each applying the existing authentication middleware the rest of `/papers/*` already
uses:

| Route | Returns | Leak rule |
|---|---|---|
| `GET /journals` | Active journals: `id, slug, name, shortName` | Nothing else — no ISSN/publisher/internal detail an author doesn't need to pick one |
| `GET /journals/:journalId/volumes?open=true` | That journal's open volumes: `id, number, year, title` | Never which papers are already placed in a volume |
| `GET /journals/:journalId/issues?volumeId=&notReleased=true` | That volume's not-yet-released issues: `id, number, title, isSpecialIssue` | **Never issue contents** — no article list, no page ranges, no count of papers already assigned. An author must never learn how full an issue is or who else is in it. |
| `GET /journals/:journalId/subject-categories` | That journal's active categories: `id, name` | — |

Each of these four is a **new, narrow DTO**, not a reuse of any admin-facing issue/volume shape (which
includes exactly the contents an author must never see) — a fresh, deliberately thin read model, the same
posture the conference module already takes with its own public-facing track/committee listings.

### 4.5 Validation at save and at submit

Mirrors the conference precedent exactly (`assertConferenceSubmittable`, re-checked at submit "because the
conference may have closed... since the draft began," per that service's own comment): at **draft save**,
a soft check (the chosen journal is active, the chosen issue if any still belongs to the chosen
journal/volume and is not released); at **submit**, the same check re-run **authoritatively** inside the
submit transaction, because time has passed since the draft was last saved and any of those facts could
have changed — an issue released between draft-save and submit must be caught at submit, not silently
accepted (an explicit §8 test case).

---

## 5. Migration plan

1. **Create the default journal** from the current `JournalSettings` singleton row (if present) or from
   `env` fallbacks (if the row never existed) — a straight field-for-field copy (§2.1's table), plus
   `slug` derived from `shortName` if set (lowercased, slugified) else a fixed literal `"journal"`, and
   **`shortName` forced to `'JRN'`** regardless of what `JournalSettings.shortName` held, specifically so
   §2.5's paper-code continuity holds exactly. (If the owner's real `shortName` differs and they want codes
   to start reflecting it, that is a deliberate follow-up rename, never automatic here — renaming
   mid-sequence would not break anything since the lock key is `journalId`, not the shortName string, but
   it is out of scope for *this* migration, which must not change a single existing code.)
2. **Backfill** `Volume.journalId` = default journal's id, for every existing row.
3. **Backfill** `Paper.journalId` = default journal's id, for every row where `submissionTarget = 'JOURNAL'`;
   leave `NULL` for `CONFERENCE` rows (already `NULL`-compatible with the new `CHECK`).
4. **Add constraints only after backfill**: `NOT NULL` is not applied to `Volume.journalId` in the same
   migration that adds the column (same two-step pattern the conference core-schema migration already used
   for `Paper.submissionTarget` et al.) — add the column nullable, backfill, then a second migration adds
   `NOT NULL` plus the `@@unique([journalId, number])` index, after confirming (a read-only check, not a
   migration) that zero rows remain with a null `journalId`.
5. **Keep old public URLs working**: today's bare `/archive`, `/articles/:identifier`, `/sitemap.xml`,
   `/rss.xml` keep resolving exactly as today, now implicitly scoped to the **default journal** — an
   explicit alias, not a redirect, so no bookmarked/e-mailed link breaks. New per-journal routes
   (`/journals/:slug/...`, §7) are additive; the default journal is reachable both ways.
6. **Hand-named migrations**, each checked against `date -u` at build time against the latest committed
   migration folder, per the project's own migration-order guard (`migration-order.test.ts`) — no fixed
   names proposed here since this design predates the build date.
7. **Rollback notes**, per step: step 1 (create journal) — delete the one row, no dependents yet. Step 2-3
   (backfill) — purely additive (new nullable FK columns + their values); rolling back means dropping the
   columns, losing no pre-existing data. Step 4 (constraints) — drop the `NOT NULL`/unique constraints and
   the composite-FK columns; again, no data loss, since nothing in steps 1-3 altered an existing column's
   values. No step is destructive to anything that existed before this migration began.
8. **Prove the numbers**: a dedicated migration test (§8) seeds a populated pre-migration-shaped database,
   runs the full sequence, and asserts the default journal's volume count, issue count, published-article
   count and every existing `conference-journal-numbers-unchanged.test.ts`-style figure are
   **byte-for-byte unchanged** — the migration must be provably invisible to every existing number, not
   merely "probably fine."

---

## 6. Guards to preserve, now journal-scoped — every query that must gain a `journalId` filter, and the
leak if one is missed

| Mechanism | File | Scoping needed | Leak if missed |
|---|---|---|---|
| Visibility rule | `visibility.ts`'s three functions (§1.6) | Add a `journalId` parameter to `releasedIssueWhere`/`publicRecordWhere`/`liveArticleWhere`, threaded from the issue's `Volume.journalId` | **The highest-leverage fix in this design** — miss it here and every single downstream consumer leaks simultaneously: journal B's released issue would appear live on journal A's public pages, sitemap, RSS and search |
| Discovery: sitemap | `discovery.service.ts:sitemap()` | Per-journal route (§7) calling visibility with that journal's id | A combined sitemap mixing journals is itself not wrong (search engines don't care), but a **per-journal** sitemap filtered to the wrong journal's content would mislabel articles under the wrong title/ISSN |
| Discovery: RSS feed | `discovery.service.ts:feed()` | Same — plus the `<title>` must read *that* journal's `publicJournalDetails(journalId)` | A subscriber to journal A's feed seeing journal B's new articles, or the feed's own title naming the wrong journal |
| Discovery: citation tags | `discovery.service.ts:citationTags()` | Resolve `journalId` from the article's own `Paper.journalId`, not the bare global call | **Direct citation-metadata corruption** — Google Scholar indexing an article under the wrong journal name/ISSN is a real, hard-to-fix-after-the-fact harm, not a cosmetic bug |
| Discovery: landing page | `discovery.service.ts:landingPage()` | Same as citation tags | Same |
| Release gate / release service | `release-gate.ts`, `release.service.ts` | **None needed structurally** — already operates on one `Issue` at a time, which carries its own `journalId` via `Volume`; correctness is inherited automatically once §2.3 exists | None, *provided* nothing in these files ever queries `Issue`/`Volume` *without* going through the one issue already in scope — confirmed true today (§1.6) |
| Release scheduler sweep | `release-scheduler.ts` | **None needed** — claims issues by id (`FOR UPDATE SKIP LOCKED`), journal-agnostic by design, same reasoning as the row above | None — the sweep's job is "find any due issue," which is correctly journal-blind by nature, same as it is today across the one journal |
| Release e-mail outbox | `release-email.service.ts` | The `journalName` placeholder (§1.1) must resolve the *released issue's own* journal, not the global singleton | An author receiving a release e-mail that names the wrong journal — a real, visible, confusing leak even though it costs no data |
| Admin queues (papers list, analytics) | `analytics.service.ts` (already filters `submissionTarget: JOURNAL`, §1 confirms the exact line) and the papers admin-queue query | Gain an **optional** `?journalId=` filter (not mandatory — "all admins manage all journals," §3) | Low: no cross-admin confidentiality issue since all admins already see everything; the only "leak" is a UX one (journal A's figures inflating what looks like a journal-B-only report if an admin forgets the filter exists) |
| Paper-code counter | `JournalCodeService` (§2.5) | Lock key and prefix both keyed by `journalId` | Two journals' codes colliding, or one journal's sequence jumping/skipping if a shared lock key is reused by mistake — directly analogous to why `ConferenceCodeService` locks by `conference.id`, not acronym |
| Admin "contents"/"unassigned" queries | Builds on `visibility.ts` (§1.6) | Inherits correctly once the chokepoint is fixed, **provided** the unassigned-papers query itself filters by `journalId` when an admin is working within one journal's issue builder | A paper from journal B appearing in journal A's "add article to this issue" picker |

---

## 7. Routes and pages

| Route | Auth | Purpose |
|---|---|---|
| `GET/POST /admin/journals` | Admin | List / create a journal |
| `GET/PATCH /admin/journals/:id` | Admin | Detail / update (ISSNs, publisher, etc. — the retired `JournalSettingsPage.tsx`'s fields, now per-journal) |
| `POST /admin/journals/:id/archive` | Admin, `requireRecentStepUp()` | `ACTIVE → ARCHIVED` (mirrors conference archive's step-up gating) |
| `DELETE /admin/journals/:id` | Admin, `requireRecentStepUp()` | Only while it has no volumes/papers (mirrors conference delete) |
| `GET/POST/PATCH/DELETE /admin/journals/:id/subject-categories[/:categoryId]` | Admin | CRUD, mirrors `TracksService`'s existing conference-track routes file-for-file |
| `GET /admin/papers?journalId=` (existing route, new optional param) | Admin | Admin queue filter (§6) |
| `GET /admin/archive/volumes?journalId=`, `.../issues?journalId=` (existing, new optional param) | Admin | Same |
| `GET /journals` | Author (new, §4.4) | Linked-list picker, active journals only |
| `GET /journals/:journalId/volumes`, `.../issues`, `.../subject-categories` | Author (new, §4.4) | Linked-list picker, leak rules per §4.4's table |
| `GET /journals` (public variant, no auth) | Public | Journal list page, `/journals` |
| `GET /journals/:slug` | Public | Per-journal landing page (current issue, about, ISSNs) — the retired global landing page's content, now parameterised |
| `GET /journals/:slug/sitemap.xml`, `.../rss.xml` | Public | Per-journal feeds (§6) |
| `GET /articles/:identifier` | Public, **unchanged route shape** | Resolves the article's own journal internally; no slug needed in this URL at all, since one article belongs to exactly one journal — only the *listing* pages need the slug in the path, not the per-article citation page |
| `GET /sitemap.xml`, `/rss.xml`, `/archive` (existing, unchanged) | Public | §5's alias — implicitly the default journal, kept working |

`docs/API_CONTRACT.md` impact: every row above is new or gains a documented optional parameter; the
contract's route count grows by the admin CRUD set (≈6), the author-facing linked-list set (4), and the
public per-journal set (3) — roughly +13 rows, exact count fixed when built and verified by
`api-contract.test.ts`, same as every prior phase in this codebase.

---

## 8. Test plan

- **Cross-journal leak tests**: two journals, A and B, each with its own volume/issue/papers. Assert: A's
  public pages/sitemap/RSS/search/citation tags never contain B's content and vice versa; A's author-facing
  linked lists (§4.4) never return B's volumes/issues; A's admin queue, unfiltered, legitimately *does* show
  B's papers too (per §3's "all admins manage all journals" default — this is confirmed as *correct*, not a
  leak, by an explicit test asserting the opposite would be wrong).
- **Amendment d — release e-mail, RSS item and citation tag naming, as their own dedicated test.** With the
  same two populated journals A and B: a release e-mail for one of A's issues names journal A, never B,
  in its subject and body; an RSS item for one of A's articles sits under journal A's feed with journal A's
  channel title, never B's; a citation tag (`citation_journal_title`, ISSN) for one of A's articles reads
  journal A's identity, never B's — and the matching three assertions with A and B swapped.
- **Amendment b — the requested-placement database backstop.** A direct (non-HTTP) attempt to create or
  update a `Paper` whose `requestedIssueId` points at an issue of a *different* journal than the paper's
  own `journalId` is refused by the composite foreign key itself, not merely by the service-layer check
  (bypass the service layer with a raw Prisma/SQL call to prove the database, not just the application,
  refuses it); an attempt to change a `Volume`'s `journalId` once it has issues is refused by
  `trg_guard_volume_journal_immutable`; an attempt to insert or update an `Issue` with a `journalId` that
  does not match its `Volume`'s is refused by `trg_guard_issue_journal_matches_volume`. **Mutation check**:
  temporarily drop the composite FK (or disable either trigger), show the corresponding test now succeeds
  when it must not, then restore with a clean `git diff` — the same technique this codebase already uses
  for every other defence-in-depth guard.
- **Per-journal numbering concurrency**: parallel paper submissions to the *same* journal in the *same*
  year never collide (mirrors the existing `conference-code-concurrency.test.ts` exactly, same shape, new
  entity); parallel submissions to *different* journals in the same year produce independent sequences with
  no cross-journal gap or jump.
- **Requested-issue validation**: wrong journal (the chosen issue belongs to a different journal than the
  chosen journal) refused at both draft-save and submit; an issue already released refused at both; an
  issue released *between* draft-save and submit — draft-save passed when it was still open, submit must
  still catch it, refusing with a clear "no longer available" reason rather than silently dropping the
  request or accepting a stale placement.
- **Migration test on a populated DB**: seed pre-migration-shaped data (the `JournalSettings` singleton,
  several volumes/issues/papers, some published, some not), run the full migration sequence, assert the
  default journal exists with the exact copied fields, every old row's new `journalId` points at it, and
  every old public URL (bare `/archive/...`, `/sitemap.xml`, `?volume=&issue=` links) still resolves to
  exactly the same content as before.
- **A static check that every public query is journal-scoped**: same grep-based technique as this
  project's existing static allow-list tests (e.g. `conference-decision-leak-tests.test.ts`'s "only the
  allow-listed modules reference `ConferenceDecision`" check) — walk `discovery.service.ts`,
  `public-archive.service.ts` and `visibility.ts`'s own call sites, and assert every one either imports a
  `journalId`-aware variant or appears on an explicit, reviewed allow-list of the few that are correctly
  journal-blind by construction (the release scheduler and release gate, per §6's table).
- **`journal-numbers-unchanged` equivalent**: a before/after snapshot (pre- vs. post-migration) of every
  journal-only analytics figure for the default journal, proven unchanged — the direct structural copy of
  `conference-journal-numbers-unchanged.test.ts`, applied to journals instead of conferences.

---

## 9. AGENTS.md — proposed text

A new §3.6 (purely additive; §1.9 found no existing text that contradicts it beyond the one-line edit
below):

> **§3.6 — Multi-journal support.** The system supports N journals, each with its own `Journal → Volume →
> Issue → published article` hierarchy and its own Online First queue. A journal paper's `journalId` is
> required and immutable once any volume or paper references that journal's identity (slug); a conference
> paper's `journalId` is always `NULL` (AGENTS.md §3.4's existing `CONFERENCE`/`JOURNAL` split is
> unchanged, now with a real journal behind the `JOURNAL` side instead of an implicit singleton). Every
> admin manages every journal; there is no per-journal editor role in this phase. Evaluators remain a
> single global pool, invited to review for any journal exactly as for any conference. A volume or issue
> an author requests at submission time is a **request, never a booking**: the editor confirms or changes
> the actual placement at publication, and the choice — whichever it is — is always audited. An archived
> journal accepts no new submissions but keeps its public archive, exactly as an archived conference does.
> Every public-facing page, feed, sitemap and citation tag is scoped to the one journal it is about; no
> public surface may show one journal's content as though it belonged to another.

One existing line gets a minimal edit, per §1.9: AGENTS.md §3.3's Admin-role bullet, *"...publish to the
open-access archive"* → *"...publish to the journal's open-access archive."*

---

## 10. Chunk plan, risks, and decisions

### Chunk plan (5 chunks, each independently committable with its own gates) — re-ordered, amendment a

**(a)'s rule, stated once:** no admin route that can create a second journal may exist before the
journal-scoped visibility rule, discovery (sitemap/RSS/citation tags/landing page), the release-e-mail
`journalName` fix and the cross-journal leak tests are all in place. That moves "public-facing" from
position 4 to position 2.

1. **Schema + migration**: `Journal`, `JournalSubjectCategory`, `Volume.journalId`/its new composite
   unique, `Issue.journalId` and its two triggers (§2.3), `Paper.journalId`/`requestedIssueId`'s composite
   FK/`subjectCategoryId`, the new `CHECK`s (§2.4), backfill, constraints added only after backfill (§5).
   No routes yet. **Gates**: the migration test (§8), the `journal-numbers-unchanged` equivalent, the
   amendment-b composite-FK/trigger tests and their mutation check, typecheck/lint/Prettier.
2. **Public-facing visibility scoping, moved up from position 4**: the visibility-rule journal-scoping
   (§6), per-journal landing/sitemap/RSS/citation routes (§7), the release-e-mail `journalName` fix. **No
   admin journal-creation route exists yet at this point** — this chunk's own cross-journal leak tests
   (§8, including amendment d's dedicated release-e-mail/RSS/citation test) seed their second test journal
   directly via Prisma fixtures, the one deliberate exception in this plan to the project's usual
   "exercise everything through the real HTTP route" test convention, made necessary by the ordering
   amendment (a) itself requires. **Gates**: the full cross-journal leak-test suite (§8), the static
   journal-scoping check (§8), full API suite.
3. **Admin backend + pages**: journal CRUD (step-up on archive/delete), subject-category CRUD, admin queue
   `?journalId=` filters, `JournalCodeService` replacing `PaperCodeService`. Only now does a real admin
   route exist that can create a second journal — safe, because chunk 2 already proved nothing leaks
   across one. **Gates**: the per-journal numbering-concurrency test (§8), full API suite.
4. **Author-facing backend + the two separate forms**: the four linked-list endpoints (§4.4), the two new
   wizard components and routes (§4.1), requested-issue validation at draft and submit (§4.5, §8), the
   editor "confirm or change placement" action and its audit entries (§4.3). **Gates**: the
   requested-issue validation test matrix (§8), full API + web suites, axe on both new wizard screens.
5. **Tests + hardening + full gates**: anything not already covered chunk-by-chunk above, a full
   whole-repo gate run (typecheck, lint, Prettier, API, web, contract, both journal-numbers-unchanged
   equivalents, full Playwright on a fresh database twice), and `docs/API_CONTRACT.md` brought fully up to
   date for every new/changed route.

### Risks

- **Chunk 2's fixture-only leak tests** (above) are a deliberate, temporary exception to this project's
  "test through the real route" convention — acceptable because chunk 3 (admin CRUD) re-proves the same
  ground through the real route once it exists, but worth naming so it is not mistaken for a shortcut no
  one decided on.
- `JournalSubjectCategory` (§2.2) is new backend work wearing a "just add scoping" disguise — sized as its
  own sub-item inside chunk 3/4, not assumed to be a trivial rename.
- Retiring `JournalSettings`/`PaperCodeService` entirely (rather than leaving them as unused dead code) touches
  every file in §1.1's "GLOBAL callers" table; each needs its own small, reviewable diff, not a single
  sweeping rename commit.
- Amendment b's `Issue.journalId` denormalization is a second place (after `Volume.journalId`) that must
  never drift from its source of truth — `trg_guard_issue_journal_matches_volume` is the only thing
  preventing that, so its own mutation check (§8) is load-bearing, not optional polish.

### Decisions (amendment e — were open questions, now resolved)

1. **Default journal's slug/shortName**: `shortName = 'JRN'`, `slug = 'journal'`, unless the owner says
   otherwise before the migration runs (§5 unchanged).
2. **Historical `subjectCategory` free text**: not migrated into the new structured list (§2.2) — old
   papers keep their free-text value forever; no best-effort matching pass, now or later, unless asked for
   as its own separate task.
3. **Journal "transfer" action** (§2.6): no such feature. Withdraw-and-resubmit is the standing workaround
   if a paper is ever submitted to the wrong journal.
4. **Combined vs. per-journal sitemap**: both — the existing global sitemap (§5's alias) stays, and the new
   per-journal sitemaps (§7) are additive, not a replacement.

---

## 11. Cross-cutting lock-order rule (amendment f)

**The rule: lock the children before the parent.** Any transaction that touches both a top-level entity's
own row (`Conference` today; `Journal` once this design is built) *and* rows of its children (`Paper`) must
acquire the children's locks first, then the parent's — never the reverse.

**Where this came from.** Building C3c (`conference-release.service.ts`), `ConferenceReleaseService.release()`
originally locked the `Conference` row first (`lockConference`), then every `Paper` row of that conference
(`SELECT ... FOR UPDATE`). `ConferenceDecisionsService.record()`/`.clear()` (`conference-decisions.service.ts`)
lock one `Paper` row first (`PaperStatusService.lock`), then their `ConferenceDecision` insert's foreign key
to `Conference` takes an implicit share lock on that conference row — the exact reverse order. A real
concurrent run of the two (`release()` racing a `record()`/`clear()` call) reproducibly deadlocked with
Postgres error `40P01`; Postgres correctly detected it and aborted one side. The fix, applied in C3c: lock
every paper of the conference *before* locking the conference row itself, matching `record()`/`clear()`'s
order — proven by a deterministic test (`conference-release-concurrency.test.ts`) that holds a real,
uncommitted lock open and polls `pg_stat_activity` for genuine blocking, not a timing guess.

**Audit of every other conference-paper-touching service, against this rule:**

| Service | Locks `Conference`? | Locks/touches `Paper`? | Order | Verdict |
|---|---|---|---|---|
| `ConferenceReleaseService.release()` | Yes, `lockConference` | Yes, every paper, `FOR UPDATE` | **Fixed to paper-first** | Compliant (after the fix) |
| `ConferenceDecisionsService.record()`/`.clear()` | Implicitly, via `ConferenceDecision`'s FK insert | Yes, `PaperStatusService.lock`, first | Paper-first already | Compliant, was never the problem |
| `ConferencesService.transitionTo` (publish/archive/close-submissions/start-review/reopen-submissions) | Yes, `lockConference` | **No** — never reads or writes a `Paper` row in the same transaction | N/A | Compliant (nothing to order) |
| `ConferenceCommitteeService` (invite/cancel) | No | No — touches `ConferenceCommitteeMember` only | N/A | Compliant |
| `AssignmentsService` (assignEvaluators/replaceSlot/assignSlot) | No — reads the conference with a plain `findUniqueOrThrow`, never `FOR UPDATE` (`assignments.service.ts:428`) | Yes, locks the paper | N/A | Compliant — a plain read never contends for the same lock a `FOR UPDATE` would |

**No second violation found.** The one fixed in C3c was the only one; this table is the evidence, not an
assumption.

**The rule, restated for multi-journal.** Nothing in this design currently proposes a transaction that
locks both a `Journal` row and `Paper` rows together — chunk 3's journal CRUD touches only `Journal` and
`JournalSubjectCategory`; chunk 4's placement-confirmation action touches `Paper`/`Issue`, never `Journal`
directly. If a future feature ever needs to (an `AssignmentsService`-style per-journal action that also
locks the journal row, for instance), it must lock the papers first — this section exists so that code is
written correctly the first time, not discovered the same way C3c's bug was.

# Archive Settings — design and decisions

Volumes, issues, journal details, Online First and scheduled release. Sections 1 and 2 are the analysis made before any
code changed (at commit `dab8ad7`). Sections 3 to 6 describe **what was built**. Payment is out of scope: nothing for it
was designed or added.

**State: implemented.** The three decisions in section 2 were made by the owner on 2026-11-26 (the recommended option
each time).

## 1. What existed before this work (commit `dab8ad7`)

| Topic | Finding (read in the code) |
|---|---|
| `Publication` model | `paperId` unique (FK `RESTRICT`), `doi` unique, **`volume Int`, `issue Int` (required)**, `articleNumber`, `startPage`, `endPage`, `cameraReadyFileKey`, `publishedAt`, retraction fields. Indexes `(volume, issue)`, `(publishedAt)` |
| Database rules | CHECK: a published row needs a camera-ready file; CHECK: a retraction needs a reason and date. Triggers: a paper enters `IN_PRODUCTION` only from `ACCEPTED` and `PUBLISHED` only from `IN_PRODUCTION`; a `Publication` row exists only for an accepted-or-later paper (Rule 14) |
| Move to production | `POST /admin/publications`: locks the paper, requires `ACCEPTED`, creates the row, paper → `IN_PRODUCTION` |
| Publish | `POST /admin/publications/:id/publish` (multipart `cameraReadyPdf`) is the **only** way to upload the camera-ready PDF. It validates signature and scans, stores under `published/<id>/<uuid>.pdf`, then in one transaction publishes, audits and notifies. E-mail is sent after commit; a failure is only logged |
| Metadata edits | Refused once `publishedAt` is set ("part of the citation record") |
| Retraction | Sets `isUnpublished` and a reason; the paper stays `PUBLISHED`. The article **stays visible** in public search and detail with a retraction notice; the PDF returns `410` |
| Public archive | "Public" means `publishedAt IS NOT NULL` (retracted included). `/volumes` groups by the two integers |
| Citations | `citation.service.ts` requires numeric `volume` and `issue`; journal name comes from `env.JOURNAL_NAME` |
| PDF page count | **Not stored.** `pdf-lib` (already a dependency) can read it. Its `EncryptedPDFError` must be detected by message (ES5 build) |
| E-mail and notifications | Typed senders in `notification-emails.ts`; `NotificationService` runs inside the transaction. There is no outbox table, so "send exactly once" needs new bookkeeping |
| Scheduler | `jobs/scheduler.ts` runs the **reminder** sweep with `setInterval`, only if `ENABLE_SCHEDULER=true` (default false), with no catch-up at start. Nothing releases content on a schedule |
| How the SPA is served | Only the Vite dev server. The API serves no static files and there is no server rendering or production web server in the repo. **Crawlers cannot receive per-article meta tags from the SPA** |
| `robots.txt` | A static file in `apps/web/public`; it has `Disallow: /api/`, which would also block the public PDF URL |
| Route contract test | `listRoutes` only returns `/api/v1/...` routes |

### Every reader of `Publication.volume` / `Publication.issue`

- **API:** `publications.service.ts` (DTO, list filter, create, audit), `publications.validation.ts` (create, update, admin
  query, archive query), `public-archive.service.ts` (summary, filters, volumes grouping, citation), `citation.service.ts`
  (BibTeX and APA).
- **Shared types:** `publications.ts` (`PublicationDTO`, payloads, public article DTOs, `ArchiveVolumeDTO`).
- **Web:** `PublicationModals.tsx` (typed inputs), `AdminProductionPage.tsx` (citation column), `ArchivePage.tsx`,
  `ArticlePage.tsx`, `HomePage.tsx` (latest articles), `admin.api.ts`, `archive.api.ts`, `useArchive.ts`.
- **Tests:** `publications.test.ts`, `citation.test.ts`, `db.test.ts`, `review-quality-rating.test.ts`,
  `blinded-scrub-fail-closed.test.ts`, `tests/e2e/01-peer-review-lifecycle.spec.ts` (types volume and issue).
- **Seeds:** none exist. **Migrations:** the initial one creates the columns and the index.

### Data at the time of the analysis
`journal_db` (read-only counts): **0 publications**, 0 accepted/in-production/published papers, 13 migrations applied,
none pending. A copy of it therefore cannot exercise the backfill; a second copy seeded with old-style rows is needed.
`npm audit` before any change: 7 (2 critical, 2 high, 3 moderate).

## 2. Conflicts and the owner's decisions

1. **Data backfill in a migration.** `AGENTS.md` rule 3 ends: "Database migrations must alter schema only and must never
   contain credentials." The brief asks for a migration that creates `Volume` and `Issue` rows from existing data.
   Two earlier migrations already update existing rows (`20261105095500`, `20261118110000`).
   - *Recommended:* backfill inside a migration, deriving every value from existing rows (no seeded content, no
     credentials). `prisma migrate deploy` then cannot leave published articles hidden.
   - *Alternative:* migrations change schema only and you run a separate idempotent `npm run archive:backfill`. Until it
     runs, previously published articles would not be public.
   - **Decided: in a migration.** It derives everything from existing rows and seeds nothing else.
2. **Retracted articles.** The brief's visibility rule says a publication is public only if it is **not unpublished**.
   Today a retracted article stays public as a notice (no PDF); tests require it, and the brief itself asks for a
   "retracted" notice in the issue and for existing response shapes to keep working.
   - *Recommended:* keep the notice. A retracted article that had been released stays in lists, detail, citation and the
     issue contents, marked retracted, with no PDF; it is left out of RSS, the sitemap and Google Scholar tags.
     Nothing unreleased is ever shown.
   - *Alternative:* apply the rule literally: retracted articles disappear (`404`), and the issue only says that an article
     was retracted. This changes today's behaviour and its tests.
   - **Decided: keep the notice.**
3. **Playwright "on the existing dev DB".** The test setup **empties** its database. Against `journal_db` that would
   destroy your data, which `AGENTS.md` forbids without approval.
   - *Recommended:* run the suite against a throwaway **copy** of `journal_db` without emptying it.
   - *Alternative:* run on a fresh database only.
   - **Decided: on a copy.** `journal_db` is only ever read.

## 3. What was built

### 3.1 Schema
- **`JournalSettings`** — one row, enforced by `CHECK (id = 1)`; created on first read from the configured journal name
  (no migration seeds it). `journalName`, `shortName`, `printIssn`, `onlineIssn` (format and check digit),
  `publisher`, `doiPrefix` (`^10\.\d{4,9}$`), `publicationFrequency`
  (`MONTHLY, BIMONTHLY, QUARTERLY, SEMIANNUAL, ANNUAL, CONTINUOUS`), `issuesPerVolumeHint`, `licenseName`, `licenseUrl`
  (https), `contactEmail`, `version`, `updatedAt`, `updatedById`.
- **`Volume`** — `number` unique and positive, `year`, `title?`, `status` (`DRAFT, OPEN, CLOSED`), `version`, timestamps.
- **`Issue`** — `volumeId` (FK `RESTRICT`), `number` unique within the volume, `title?`, `description?`,
  `plannedReleaseAt?`, `scheduledReleaseAt?`, `releasedAt?`, `releasedById?`, `status`
  (`DRAFT, OPEN, SCHEDULED, RELEASED, CLOSED`), `releaseFailureReason?`, `releaseFailedAt?`, `isSpecialIssue`,
  `guestEditors?`, `editorialNote?`, `coverImageKey?`, `version`, timestamps.
- **`Publication`** gains `issueId?` (FK `RESTRICT`), `orderInIssue?`, `isOnlineFirst`, `cameraReadyPageCount?` and
  `legacyBackfilledAt?` (marks rows the backfill attached, so running it again cannot undo a later removal).
  The columns `volume` and `issue` **stay, nullable and deprecated** (`legacyVolume`/`legacyIssue` in Prisma): dropping
  them destroys data and gains nothing now.
- **`ReleaseEmail`** — the release e-mail outbox, one row per (`issueId`, `publicationId`), unique: `recipient`,
  `recipientName`, `status` (`PENDING, SENT, FAILED`), `createdAt`, `claimedAt?`, `sentAt?`, `error?`.
- `Issue` also has `releaseAttempts` (unexpected scheduler errors since the last schedule).
- `NotificationType` gains `ARCHIVE_UPDATE`.

### 3.2 Database rules (raw SQL)
- Unique `(issueId, orderInIssue)` as a **deferrable** unique constraint. NULLs never collide, so it covers only rows with
  both values, and a reorder can swap positions inside one transaction (a partial index cannot be deferred).
- Issue trigger: `releasedAt` is set exactly for `RELEASED`, or `CLOSED` after release; once set it never changes;
  afterwards only `RELEASED → CLOSED`, with the same volume and issue number; a released issue cannot be deleted; an
  issue closed before release cannot be reopened or released.
- Publication trigger: if the issue is released, `issueId` and `orderInIssue` cannot change, and no publication can be
  inserted or moved into it. There is deliberately no correction route: retraction keeps the slot.
- Volume trigger: once a volume has a released issue, its number and year cannot change.
- CHECKs: one settings row; `releasedAt` agrees with the status; a scheduled issue has a date; a position needs an issue.
- FKs `RESTRICT`: a volume with issues, or an issue with publications, cannot be deleted.

### 3.3 State machines

| Issue from | To | Action and conditions |
|---|---|---|
| `DRAFT` | `OPEN` | open |
| `OPEN` | `SCHEDULED` | schedule: future date and the release gate passes |
| `SCHEDULED` | `OPEN` | unschedule, or a scheduled release that fails the gate (the reason is stored and shown) |
| `OPEN`, `SCHEDULED` | `RELEASED` | release now, or the scheduler; gate passes |
| `RELEASED` | `CLOSED` | close (stays public) |
| `DRAFT`, `OPEN` | `CLOSED` | close, only when empty (never public) |

Contents can be edited in `DRAFT` and `OPEN` only. A scheduled issue is locked, so what was scheduled is what releases.
Volumes: `DRAFT → OPEN → CLOSED`; closing is refused while the volume has a scheduled issue; delete only when empty.

### 3.4 The visibility rule (one module, used by every public query)
- **Released issue:** `releasedAt` is set and status is `RELEASED` or `CLOSED`. (The brief says `RELEASED`; taken
  literally, closing a released issue would hide it.)
- **Public record:** `publishedAt` set **and** (`isOnlineFirst` **or** its issue is released).
- **Live article:** public record **and** not retracted. RSS, sitemap, Scholar tags and PDFs use this.
- **No draft leak:** for an Online First article assigned to an unreleased issue, every public response shows **no**
  volume, issue, page range or position, only "Online First".

### 3.5 Publishing paths
- `PUT /admin/publications/:id/camera-ready` uploads or replaces the PDF **without** publishing (the release gate needs
  it; before this work only publishing could upload).
- `publish`: an article with no issue is published as Online First. An article waiting in an **unreleased** issue is
  refused (`409 ISSUE_NOT_RELEASED`): release the issue, or publish it as Online First on purpose. This fails closed
  instead of publishing early by accident.
- `publish-online-first`: publishes ahead of an unreleased issue. Refused while that issue is scheduled, and for an
  article of a released issue. It accepts a new PDF or uses the stored one.
- Release publishes every unpublished article of the issue in one transaction (`publishedAt = releasedAt`, paper
  `IN_PRODUCTION → PUBLISHED`). An already published Online First article keeps its `publishedAt`.
- Adding an `ACCEPTED` paper to an issue moves it to production through the existing gate.
- Nothing can be added to a released issue. One case remains from old data: the backfill can produce a released issue
  that still holds an unpublished article. The ordinary `publish` step publishes it there.

### 3.6 Release gate (one function; used by schedule, release-now and the scheduler)
Blocks when: the issue is not `OPEN`/`SCHEDULED`; the volume is `CLOSED`; there is no article; an article's paper is not
in production or published; it lacks a camera-ready PDF or a complete page range; ranges overlap within the issue; an
article number repeats within the issue; a DOI is malformed. DOI and article number stay optional, as today.

### 3.7 Page ranges
Computed from the article order and each PDF's page count (stored at upload, read once from the file for older rows).
The first page is chosen by the editor, 1 by default. A preview shows the proposal and any overlap; applying it is a
separate, audited action. Nothing is changed silently; an unreadable PDF is reported, and nothing after it is placed.

### 3.8 Scheduler and e-mail
- `jobs/release-scheduler.ts`: one sweep at start-up (catch-up), then every `RELEASE_SWEEP_INTERVAL_SECONDS` (60),
  enabled by `ENABLE_RELEASE_SCHEDULER` (on by default, off in tests, which call it with an injected clock). It is
  separate from the reminder job and its `ENABLE_SCHEDULER` switch.
- Each due issue is claimed with `FOR UPDATE SKIP LOCKED` inside the transaction that releases it, so two instances
  cannot release it twice.
- A release-gate failure returns the issue to `OPEN`, stores and shows the reason, audits it and notifies
  administrators: no retry loop. An unexpected error leaves it scheduled for the next sweep, at most 5 times, then it is
  treated as a failure in the same way.
- **E-mail is an outbox, at most once.** The release transaction writes one `ReleaseEmail` row per article that is not
  retracted, for its corresponding author, plus an in-app notice if that author has an account. After commit, a sender
  claims a row (`claimedAt`, a conditional update only one process can win) and then sends it. Rows nobody claimed are
  sent by the next sweep, so a restart between release and sending loses nothing.
- The remaining trade-off: if the process dies **between claim and send**, that one e-mail is not sent and its row stays
  `PENDING` with a `claimedAt`. A failed send is recorded as `FAILED`, audited, **never retried** and never undoes the
  release. The issue page shows sent, waiting and failed counts; there is no "send again" button.

### 3.9 Migrations
| Migration | What it does |
|---|---|
| `20261126090000_archive_volumes_issues` | Schema only, additive |
| `20261126090100_archive_backfill` | Section 3.12; idempotent |
| `20261126090200_archive_guards` | Triggers, created after the backfill |
| `20261126090300_release_email_outbox` | Schema only: the e-mail rows become an outbox, with a partial index on unclaimed rows |

Verification: `apps/api/prisma/verify_archive_backfill.sql`; test: `apps/api/tests/archive-backfill.test.ts`, which
upgrades an old schema holding old-style rows. `prisma migrate diff` reports three differences between a migrated
database and `schema.prisma`: two that existed before (the conflict-of-interest composite key and one foreign-key name)
and the new deferrable constraint `uq_publication_issue_order`, which Prisma cannot express (it does not report the
partial index). `prisma migrate dev` would try to drop these, so use `prisma migrate deploy`.

### 3.10 Routes
The full list with request and response shapes is in `docs/API_CONTRACT.md` (sections 2.10 to 2.12); a test fails when it
and the routers differ.

Admin, under `/admin/archive`: `settings`; `volumes` and `volumes/:id` with `close`; `issues` and `issues/:id` with
`open`, `schedule`, `unschedule`, `release`, `close`, `articles`, `order`, `candidates`, `preview`,
`page-ranges/{preview,apply}` and `cover`; `unassigned`. Admin publications: `camera-ready`, `publish-online-first`,
`assign-issue`. Public: `/public/archive/{issues, issues/:id, issues/:id/cover, current-issue, online-first}`. Crawlers,
at the site root: `/articles/:identifier`, `/sitemap.xml`, `/rss.xml`, `/robots.txt` (the route inventory used by the
contract and authorization tests now includes them).

Changes to settings, volumes and issues carry `expectedVersion`; the publication metadata edit accepts
`expectedUpdatedAt` (the web app sends it). A mismatch is `409 STALE_VERSION` and nothing changes. Every change locks in
one order: issue rows by id, then the volume, then paper rows.

### 3.11 Google Scholar and caching
The API serves a small, complete landing page at `/articles/:identifier` with the `citation_*` tags, the title, authors
and abstract, and a normal link to the web app. **No automatic redirect**: crawlers follow redirects, which would send
them back to the page without tags. `robots.txt` moved from `apps/web/public` to the API; it allows the public archive
PDF URLs and names the sitemap. In production the web server must forward these root paths to the API (the Vite dev
server does). **Indexing by Google Scholar cannot be guaranteed or tested here**; only the tags, the sitemap and the
feed are verified.

Public responses are cached briefly: 60 s for the archive reads, 5 minutes for crawler pages and the feed, 1 hour for
the PDF download (as before this work). Only successful answers are publicly cacheable. A browser test found that a
`404` was sent with a public cache header, so an address visited before release stayed "not found" in that browser; the
pre-existing detail and volumes routes did the same. Fixed.

### 3.12 Backfill
For each distinct old `volume`: a `Volume` with that number; `year` = year of its earliest `publishedAt`, otherwise of
its earliest `createdAt` (every such case is listed in the report). For each distinct (`volume`, `issue`): an `Issue`,
`RELEASED` with `releasedAt` = earliest `publishedAt` if any article is published, otherwise `OPEN`. `orderInIssue` by
`startPage` (missing last), then `publishedAt`, then `createdAt`. Only rows without `issueId` are touched; inserts skip
existing numbers; `publishedAt`, `doi`, `articleNumber` and pages are never written. Rows it attaches are marked
(`legacyBackfilledAt`), so running it again cannot put back an article an editor later removed. Years are read in UTC.
The database triggers are created after the backfill.

## 4. Web
- **Editors** (`Archive Settings` in the sidebar): Journal details; Volumes & issues; the issue builder (add papers,
  reorder by drag or by "Move up"/"Move down" with focus kept and the new position announced, page-range proposal,
  release checklist, cover, preview, schedule, release); Unassigned papers. Publications now choose an issue from a
  picker; no volume or issue number is typed anywhere.
- **Public:** the archive browses by volume and issue; issue pages (contents, cover, editorial note, special-issue
  banner, retraction notice); Current issue; Online First; article pages with volume, issue and pages. The editors'
  preview and the public page share one contents component. Old `?volume=&issue=` links still filter and also link to
  the matching issue page.
- Two defects found by the new browser tests were fixed: the shared dialog moved focus to its Close button whenever its
  parent re-rendered, and the cached `404` above.

## 5. Decisions made where the brief was silent, and deviations
| Topic | Decision | Reason |
|---|---|---|
| "Released issue" | `releasedAt` set and `RELEASED` **or** `CLOSED` (the brief says `RELEASED`) | Closing a released issue must not hide it |
| Retracted articles | Kept as a notice (the brief's rule says "not unpublished") | Owner's decision, section 2 |
| Backfill | Inside a migration | Owner's decision, section 2 |
| Unique order | Deferrable unique constraint instead of a partial unique index | A partial index cannot be deferred, so positions could not be swapped |
| Old `volume`/`issue` columns | **Kept**, nullable and deprecated | Dropping them destroys data |
| Extra column | `legacyBackfilledAt` | Makes re-running the backfill safe |
| Camera-ready upload | New route | The gate needs the PDF before publication |
| Legacy publish | Refused for an article in an unreleased issue | Fail closed |
| Visibility change timing | Public routes moved to the new rule in the Step 2 commit | Step 2 made unreleased placement possible |
| Scheduled issues | Locked until unscheduled | What was scheduled is what releases |
| Closing | An unreleased issue only when empty; a volume not while it has a scheduled issue | No article is stranded |
| Closed volume | Only its title can change | Its issues are citation records |
| Online First in an unreleased issue | No placement shown publicly; applying page ranges sets its pages (audited) | No draft leak |
| Release gate | DOI and article number stay optional; also blocks a repeated article number, a malformed DOI and a PDF missing from storage | Matches existing rules and the files on disk |
| Page overlap | Checked within one issue; first page defaults to 1 | Journals differ on numbering across issues |
| Covers | PNG or JPEG by content, 5 MB, private; extra editor and public routes | Needed to show them |
| E-mail | Outbox, at most once, failures not retried (added migration `…090300`) | A lost e-mail is better than a duplicate |
| Scheduler | On by default, 60 s, at most 5 retries of an unexpected error | |
| Journal settings | Row created on first read, not seeded | Migrations seed nothing |
| Notifications | New type `ARCHIVE_UPDATE` | |
| Crawlers | Landing page without redirect; `robots.txt` served by the API; dev proxy for the root paths | Section 3.11 |

## 6. Risks and known limits
- **Hidden work:** the rule hides anything not Online First and not in a released issue, so a backfill mistake would hide
  published articles. The backfill test and the verification SQL compare public articles before and after.
- **A released issue cannot be corrected.** Its contents, order, number and release date are fixed by the database.
  A mistake is handled by retraction; there is no "unrelease".
- **Page numbers of Online First articles** can be set when they join an issue; this changes what a citation of that
  article shows, as in most journals. Audited with old and new values.
- **Caches:** after a release or a retraction a reader's browser or a proxy can show the earlier state until its copy
  expires (section 3.11). A retracted PDF already cached can be served for up to an hour; this was so before.
- **Cover images** are stored privately under generated keys; image metadata is not stripped.
- **Google Scholar** indexing cannot be guaranteed or tested.
- **No production web server** exists in the repository, so the root routes are verified through the dev proxy only.
- **The scheduler is in-process.** If no API instance is running at the scheduled time, release happens at the next
  start. Several instances are safe for releases and e-mails (database claims; two concurrent sweeps are tested in one
  process, not across separate servers). Rate limits are per process, and the public PDF route is rate-limited, which a
  crawler can hit.

## 7. New dependencies
None. Page counts use `pdf-lib` (already installed); drag-and-drop uses the browser's own events beside the keyboard
buttons. The API tests call the `psql` and `xmllint` programs, which must be on the machine that runs them.

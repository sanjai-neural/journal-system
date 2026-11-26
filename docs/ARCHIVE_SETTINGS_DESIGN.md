# Archive Settings — design note (Step 0)

Volumes, issues, journal details, Online First and scheduled release. This note records the analysis of the code as it
stands at commit `dab8ad7`, the proposed design, and the places where the task brief conflicts with `AGENTS.md` or with
the existing code. **No source file has been changed yet.** Payment is out of scope and is not designed here.

**State: the three decisions in section 2 were made by the owner on 2026-11-26** (the recommended option each time).

## 1. What exists today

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

### Current data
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

## 3. Design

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
- **`ReleaseEmail`** — one row per (`issueId`, `publicationId`), unique: the claim that stops a second send.

### 3.2 Database rules (raw SQL)
- Unique `(issueId, orderInIssue)` as a **deferrable** unique constraint. NULLs never collide, so it covers only rows with
  both values, and a reorder can swap positions inside one transaction (a partial index cannot be deferred).
- Issue trigger: `releasedAt` is set exactly for `RELEASED`, or `CLOSED` after release; once set it never changes;
  afterwards only `RELEASED → CLOSED`; a released issue cannot be deleted.
- Publication trigger: if the issue is released, `issueId` and `orderInIssue` cannot change, and no publication can be
  moved into it. There is deliberately no correction route: retraction keeps the slot.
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
- New `PUT /admin/publications/:id/camera-ready` uploads the PDF **without** publishing (the release gate needs it, and
  today only publishing can upload).
- Existing `publish`: with no issue → publishes as Online First; into a released issue → publishes into it; into an
  **unreleased** issue → refused (`409`, release the issue or use Online First). This fails closed instead of publishing
  early by accident.
- Release publishes every unpublished article in the issue in one transaction (`publishedAt = releasedAt`, paper
  `IN_PRODUCTION → PUBLISHED`). An already published Online First article keeps its `publishedAt`.
- Adding an `ACCEPTED` paper to an issue moves it to production through the existing gate.

### 3.6 Release gate (one function; used by schedule, release-now and the scheduler)
Blocks when: the issue is not `OPEN`/`SCHEDULED`; the volume is `CLOSED`; there is no article; an article's paper is not
in production or published; it lacks a camera-ready PDF or a complete page range; ranges overlap within the issue; an
article number repeats within the issue; a DOI is malformed. DOI and article number stay optional, as today.

### 3.7 Page ranges
Computed from the article order and each PDF's page count (stored at upload, read once from the file for older rows).
The first page is chosen by the editor, 1 by default. A preview shows the proposal and any overlap; applying it is a
separate, audited action. Nothing is changed silently; an unreadable PDF is reported.

### 3.8 Scheduler and e-mail
- A second small job in `jobs/`: once at start-up (catch-up), then every `RELEASE_SWEEP_INTERVAL_SECONDS` (60), enabled
  by `ENABLE_RELEASE_SCHEDULER` (on by default, off in tests, which call it with an injected clock).
- Each issue is claimed with `FOR UPDATE SKIP LOCKED` inside the release transaction, so two instances cannot release it
  twice. A gate failure returns it to `OPEN` with the reason, audits it and notifies administrators: no retry loop.
- After commit, each corresponding author gets one e-mail. A unique `ReleaseEmail` row is claimed **before** sending, so
  a second send is impossible. The trade-off: if the process dies between claim and send, that e-mail is not sent; the
  row stays visibly unsent. A failed send never undoes the release.

### 3.9 Migrations (Step 1)
`20261126090000_archive_volumes_issues` (schema only, additive), `20261126090100_archive_backfill` (section 3.12) and
`20261126090200_archive_guards` (triggers, created after the backfill). Verification:
`apps/api/prisma/verify_archive_backfill.sql`; test: `apps/api/tests/archive-backfill.test.ts`, which upgrades an old
schema holding old-style rows. `prisma migrate diff` reports three differences between the database and
`schema.prisma`: two that existed before (the conflict-of-interest composite key and one foreign-key name) and the new
deferrable constraint `uq_publication_issue_order`, which Prisma cannot express. `prisma migrate dev` would try to drop
it, so use `prisma migrate deploy`.

### 3.10 Routes
Admin, under `/admin/archive`: `settings` (GET, PUT); `volumes` (GET, POST), `volumes/:id` (PATCH, DELETE),
`volumes/:id/close`; `issues` (GET, POST), `issues/:id` (GET, PATCH, DELETE), `issues/:id/{open,schedule,unschedule,release,close}`,
`issues/:id/articles` (POST), `issues/:id/articles/:publicationId` (DELETE), `issues/:id/order` (PUT),
`issues/:id/candidates`, `issues/:id/preview`, `issues/:id/page-ranges/{preview,apply}`,
`issues/:id/cover` (GET, PUT, DELETE); `unassigned`.
Admin publications: `camera-ready` (new), `publish-online-first`, `assign-issue`.
Public: `/public/archive/{issues, issues/:id, issues/:id/cover, current-issue, online-first}`.
Crawlers, at the site root: `/articles/:identifier`, `/sitemap.xml`, `/rss.xml`, `/robots.txt`.
Every change carries `expectedVersion`; a mismatch is `409 STALE_VERSION`. The route list test will be extended to cover
the root routes.

### 3.11 Google Scholar
Recommended: the API serves a small, complete landing page at `/articles/:identifier` with the `citation_*` tags, the
title, authors and abstract, and a normal link to the SPA. **No automatic redirect**: crawlers follow redirects, which
would send them back to the page without tags. `robots.txt` moves to the API, allows the public archive PDF URLs and names
the sitemap. In production the web server must forward these root paths to the API. **Indexing by Google Scholar cannot
be guaranteed or tested locally**; only the tags, the sitemap and the feed can be verified.

### 3.12 Backfill
For each distinct old `volume`: a `Volume` with that number; `year` = year of its earliest `publishedAt`, otherwise of
its earliest `createdAt` (every such case is listed in the report). For each distinct (`volume`, `issue`): an `Issue`,
`RELEASED` with `releasedAt` = earliest `publishedAt` if any article is published, otherwise `OPEN`. `orderInIssue` by
`startPage` (missing last), then `publishedAt`, then `createdAt`. Only rows without `issueId` are touched; inserts skip
existing numbers; `publishedAt`, `doi`, `articleNumber` and pages are never written. The database triggers are created
after the backfill.

## 4. Risks
- **Hidden work:** the new rule hides anything not Online First and not in a released issue, so a backfill mistake would
  hide published articles. It is verified by counting public articles before and after.
- **Page numbers of Online First articles** can be set when they join an issue; this changes what a citation of that
  article shows, as in most journals. Audited with old and new values.
- **Cover images** are stored privately under generated keys; image metadata is not stripped.
- **Rate limits** are per process; the public PDF route is rate-limited, which a crawler can hit.
- **No production web server** exists in the repository, so the root routes are verified through the dev proxy only.
- The release job is in-process: if no API instance is running at the scheduled time, release happens at the next start.

## 5. New dependencies
None planned. Page counts use `pdf-lib`; drag-and-drop can use the browser's own drag events beside the keyboard buttons.

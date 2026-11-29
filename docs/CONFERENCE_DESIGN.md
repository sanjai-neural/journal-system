# Conference Submission (Phase C1 + C2) — analysis and design

**State: Step 0 approved with amendments (owner, 2026-11-28); Steps 1–6 in progress.** Section 0 records the
amendments and supersedes the conflicting parts of sections 1–6 below; those sections are otherwise left as the
Step 0 analysis, for history.

Reviewing, decisions, camera-ready, presentation and proceedings are explicitly out of scope (phases C3–C5). This phase
stops a conference paper after admin screening and blocks it from every journal-only workflow.

## 0. Approved amendments (owner, 2026-11-28)

The Step 0 design was approved with nine amendments, lettered A–I below. Each supersedes the corresponding part of
sections 1–6. Everything in Step 0 not listed here stands unchanged: deadline boundary inclusive, extension
revocation rules, no backfill migration, composite FK for track, templates as PDF/DOCX only, per-conference
advisory lock for codes with its own concurrency test, no 2FA step-up invented.

### A. Edition year, acronym and code
- `Conference.editionYear Int` (required). The admin UI suggests `startDate`'s year, else `submissionDeadline`'s
  year, but it is a plain stored column the editor can change until the first paper exists — not computed.
- `acronym` is `2–12` uppercase letters `A–Z` (Zod regex `/^[A-Z]{2,12}$/`), unique **together with** `editionYear`
  (`@@unique([acronym, editionYear])`), not unique alone — the same acronym can recur in a later edition's year.
  `slug` stays globally unique on its own.
- Paper code = `acronym + last two digits of editionYear + "-" + NNNN"`, e.g. a conference with `acronym="ICAI"`,
  `editionYear=2027` gives `ICAI27-0001` **even if its `submissionDeadline` falls in 2026** (edition year, not
  deadline year, drives the code — supersedes §3.2's original "`submissionDeadline`'s year" choice).
- `acronym`, `editionYear` and `slug` become immutable once any `Paper` references the conference. `slug` is
  **also** immutable once the conference has ever left `DRAFT` (i.e. `status <> 'DRAFT'`) — the state machine (§3.4)
  has no transition back to `DRAFT`, so "has been published" and "status is currently not DRAFT" are the same
  condition, checked directly with no extra flag. One trigger, `trg_guard_conference_identity`, covers all three
  columns with these two different conditions; a migration test updates each column in both the allowed and
  forbidden cases.
- The old §5 risk bullet about acronym collisions is **replaced**: `@@unique([acronym, editionYear])` makes
  "ICAI" collide only if two conferences claim the same edition year, which is refused at insert/update time by the
  database — not a residual risk, a prevented case, verified by a uniqueness-violation test.

### B. Defence in depth for the journal-workflow guards
Three layers, not one:
1. **Entry-point guards** (§1.9/§3.6, unchanged): each of the 10 service functions refuses a `CONFERENCE` paper
   immediately after its existing lock.
2. **`PaperStatusService.transition` backstop**: when `paper.submissionTarget === 'CONFERENCE'`, `transition` itself
   refuses any `to` outside `{DRAFT, SUBMITTED, ADMIN_SCREENING, DESK_REJECTED, AWAITING_REVIEWER_ASSIGNMENT,
   WITHDRAWAL_REQUESTED, WITHDRAWN}` — so withdrawal and desk-rejection keep working, but nothing can walk a
   conference paper further even through a future bug that skips an entry-point guard.
3. **Database trigger** `trg_guard_conference_status`, `BEFORE UPDATE OF status ON "Paper"`: rejects any new status
   outside that same seven-value set when `submissionTarget = 'CONFERENCE'`. This is the layer nothing in the
   application can bypass, including a future raw SQL script or a bug in layer 2.
4. **Route-sweep test**: enumerates every admin/author route with a `:paperId`/`:paperId`-shaped param from the
   route table (the same introspection `api-contract.test.ts` already does), calls each against a seeded
   `CONFERENCE` paper, and fails unless the route is on an explicit allow-list (`start-screening`, `desk-screening`,
   `withdraw`, `withdrawal`, and read-only routes: get paper, list papers, versions, authors, download, timeline,
   validate). A route added later with no list entry fails the test by default — closed, not open, allow-list.

**Noted, not changed**: `PapersService.submitPaper` updates `Paper.status` directly
(`papers.service.ts` lines 416–422) rather than through `PaperStatusService.transition`, pre-existing and unrelated
to this work. It only ever writes `DRAFT→SUBMITTED`, which is in the allowed set for both journal and conference
papers, so layer 2's backstop is not bypassed by it in any way that matters; it is restated here only so the gap is
not mistaken for something this phase introduced.

### C. AGENTS.md §3.4 — final text (applied verbatim)

> ### 3.4. Conference Papers (Phases C1–C5)
>
> A paper submitted to a conference (`Paper.submissionTarget = CONFERENCE`) follows conference rules for its
> workflow, in place of the journal workflow. It is screened by an Admin exactly as a journal paper is, then — in
> phases not yet built — reviewed, decided, made camera-ready, presented and published through its own conference
> workflow. Until those phases exist, a conference paper must never enter any journal-only workflow (evaluator
> assignment, review rounds, editorial decisions, direct publication, production, publication/archive, issue
> assignment); every such route, the status service and the database refuse it. The following apply to conference
> papers exactly as to journal papers, without exception: double-blind anonymity (authors never see reviewer
> identities; evaluators never see author identities or the original manuscript), editor-only confidential
> evaluator comments, immutable manuscript versions, private file storage with authorised downloads, backend
> enforcement, and the audit trail. Only the journal-specific orchestration and publication rules (two-evaluator
> assignment, journal editorial decisions, the publication gate) are replaced by conference equivalents, which must
> be written and approved before the corresponding phase is built.

Appended to §5.1 (exactly as originally proposed in Step 0, unchanged by this amendment):

> A conference paper uses the same `PaperStatus` values and the same transition table. In phases C1–C2 it is never
> moved past `AWAITING_REVIEWER_ASSIGNMENT`; later conference phases define their own transitions from there.

**Rule-number mapping** (named rule in the text → AGENTS.md §4 rule number):

| Named in §3.4 | Rule(s) |
|---|---|
| Evaluator assignment, review rounds, editorial decisions, direct publication, production, publication/archive, issue assignment (refused) | Rules 5, 10, 11, 13, 14 (the mechanics these rules govern) |
| Double-blind anonymity | Rule 8 |
| Editor-only confidential evaluator comments | Rule 9 |
| Immutable manuscript versions | Rule 12 |
| Private file storage with authorised downloads | Rule 17 |
| Backend enforcement | Rule 16 |
| Audit trail | Rule 15 |
| Two-evaluator assignment (replaced later) | Rule 5 |
| Journal editorial decisions (replaced later) | Rules 10, 11 |
| Publication gate (replaced later) | Rule 14 |

**Rules not named in §3.4 that I flag as affected and worth your attention:**
- **Rule 4 (multi-author support)** — not named, but applies unchanged: `PaperAuthor` is reused as-is for
  conference papers. No action needed; listed so it is not mistaken for an oversight.
- **Rules 6 (Independent Reviews), 7 (Cross-Reviewer Blindness) and 13 (Version-Linked Reviews & Rounds)** — these
  govern the review machinery itself. §3.4 refuses conference papers from the journal's review machinery, but does
  not yet say what a conference's *own* review machinery must preserve. When C3 is designed, it should restate
  (not silently drop) independent review, cross-reviewer blindness and version-linked rounds for conferences — §3.4
  says "conference equivalents... must be written and approved," which covers this, but I am flagging it explicitly
  so the equivalents are not written without these three.
- **Rules 1–3 (registration and account provisioning)** — unaffected; conference submission uses the same author
  accounts, the same invite-only evaluator model (not yet exercised), and the same admin bootstrap. No change.

### D. Notification and e-mail inventory (every reused flow a conference paper can trigger)
| Event | In-app | E-mail | Change needed |
|---|---|---|---|
| Draft created | none | none | — |
| Submit (`papers.service.ts` `submitPaper`) | author + every admin, generic text, no "journal" wording | `notificationEmails.submissionReceived` | **Yes** — brand name in the header/footer comes from `env.JOURNAL_NAME` via `dispatch()`; add an optional brand-name override so a conference submission uses the conference's name |
| Start screening (`screening.service.ts` `startScreening`) | none | none | — |
| Desk screening — proceed (`deskScreen`) | author, generic text | none | — |
| Desk screening — reject (`deskScreen`) | author, generic text | `notificationEmails.deskRejected` | **Yes** — same brand-name override |
| Withdrawal requested (`paper-withdrawal.service.ts` `requestWithdrawal`) | admins, generic text | none | — |
| Withdrawal resolved (`resolveWithdrawal`) | author, generic text | `notificationEmails.withdrawalResolved` | **Yes** — same brand-name override |
| Withdrawal resolved → cancel open assignments | evaluators | `notificationEmails.assignmentCancelled` | **Unreachable for conference papers in this phase** (no assignments exist); left unchanged |

Every in-app notification message already checked contains no "journal" wording (they say "editorial screening,"
"manuscript," etc.) — only the three e-mails above need a change, and only in the **brand name** passed to the
shared `dispatch()`/`renderGenericEmail` helper (`notification-emails.ts`), not in their paragraph text. Each of the
three gets a conference-wording test asserting the conference's name appears and `env.JOURNAL_NAME`/the word
"journal" does not.

### E. Deadline semantics (refined)
- A manual `SUBMISSIONS_CLOSED` blocks **every** author, including one holding an extension: the check is
  `conference.status === 'PUBLISHED'` **and** `now <= effectiveDeadline`, in that order — status is checked first
  and independently, so an extension is never consulted once the conference is closed.
- Both `createDraft` and `submitPaper` run this same check for a `CONFERENCE` target (§1.6/§3.8 originally checked
  only at submit; draft creation now checks it too, so an author cannot even start a draft after close or past
  deadline).
- A `ConferenceDeadlineExtension.newSubmissionDeadline` must be strictly later than `conference.submissionDeadline`
  and no later than the nearest later configured deadline, checked in this order: `reviewDeadline` if set, else
  `notificationDate` if set, else unbounded. Enforced in the Zod schema at creation and re-asserted in the service
  under the conference's lock (the configured deadlines could change between validation and commit).

### F. Deadline CHECK (full pairwise, not adjacent-only)
`chk_conference_deadline_order` compares **every pair** among `{submissionDeadline, reviewDeadline,
notificationDate, cameraReadyDeadline, startDate, endDate}` (15 pairs), each as `(a IS NULL OR b IS NULL OR a <=
b)`, so a gap (e.g. `reviewDeadline` unset) cannot hide an inconsistency between the dates on either side of it.
`endDate >= startDate` is one of those 15 pairs, not a separate constraint. `timezone` is validated in Zod against
`Intl.supportedValuesOf('timeZone')` (Node 22, available in this repo's runtime); an invalid zone is `400
VALIDATION_ERROR`, tested with a fabricated zone string.

### G. Delete semantics
`DELETE /admin/conferences/:id` is allowed only for `status = DRAFT` with zero papers (checked under the
conference's row lock). One transaction deletes `ConferenceTrack`, `ConferenceFile` and
`ConferenceDeadlineExtension` rows (FK `Restrict` from `Paper` already guarantees zero papers reference them, since
zero papers reference the conference), then the `Conference` row itself; stored conference files are deleted from
disk **after** commit (the same "commit first, clean up storage after, log a failure rather than roll back" pattern
used elsewhere, e.g. draft deletion in `papers.service.ts`). Tested with a conference that has tracks and files.

### H. Checksum and subject category
- **Manuscript checksum already exists**: `PaperVersion.fileChecksum String @db.VarChar(64)`, computed as
  `crypto.createHash('sha256')` in `file-storage.service.ts` (`sha256()` helper, line 208; written at line 307).
  **No new column or migration is needed** — the duplicate-file rules (§3.8) are based on this existing column.
- **`Paper.subjectCategory`** becomes nullable (`String?`) with a new CHECK,
  `chk_paper_subject_category_required_for_journal`: `submissionTarget <> 'JOURNAL' OR subjectCategory IS NOT
  NULL`. Journal behaviour is unchanged (still required, same validation message, same place). For a conference
  paper it is optional and hidden from the wizard; the track is the categorisation instead.
  `submission-checklist.ts` is updated so its subject-category check is skipped for `CONFERENCE` papers and a track
  check is added instead; both paths get a test.

### I. Attendance mode, dashboard counts, supplementary files
- `isVirtual`/`isHybrid` booleans are **replaced** by `attendanceMode AttendanceMode` (`IN_PERSON`, `VIRTUAL`,
  `HYBRID`), default `IN_PERSON` — one field, not two independent booleans that could both be true or both false
  ambiguously.
- Author dashboard (`papers.repository.ts` `getDashboardMetrics`): the existing counts are filtered to
  `submissionTarget: 'JOURNAL'` so they read exactly as before for an author with no conference papers; a new,
  separate set of conference counts is added alongside, not merged into the journal ones.
- Supplementary files (new, §1.8/§3.8): PDF or ZIP by magic bytes only, scanned by the existing malware scanner,
  **never extracted, parsed or rendered** beyond that; served with `Content-Disposition: attachment` and
  `X-Content-Type-Options: nosniff`; same size cap as today's `MAX_SUPPLEMENTARY_FILE_SIZE`; downloadable by the
  admin and the owning author only — not by an evaluator, consistent with the Step 0 decision that supplementary
  material is withheld from evaluators until a C3 decision says otherwise.

## 1. What the code does today (read-only findings, with file:line)

### 1.1 Paper status machine
- `apps/api/src/modules/papers/paper-status.machine.ts` — `PAPER_STATUS_TRANSITIONS` (lines 9–28) is the transition
  table (`DRAFT→SUBMITTED→ADMIN_SCREENING→{DESK_REJECTED|AWAITING_REVIEWER_ASSIGNMENT}→...`, every in-flight state also
  reaching `WITHDRAWAL_REQUESTED→WITHDRAWN`). `OVERRIDE_STATUS_TRANSITIONS` (34–38) and the direct-publish allow-lists
  (44–58) are separate tables, selected by `canTransition`'s `override`/`directPublish` flags (92–104).
- `apps/api/src/modules/papers/paper-status.service.ts`, `PaperStatusService`: `lock()` (35–42) takes
  `SELECT ... FOR UPDATE`; `transition()` (44–93) calls `assertTransition`, and for moves into `IN_PRODUCTION`/
  `PUBLISHED` also calls the Rule 14 publication-evidence gate, then updates the row and unconditionally writes an
  audit entry (`PAPER_STATUS_CHANGED`) — status change and audit commit atomically in the caller's `tx`.
- Caveat: `PapersService.submitPaper` (`papers.service.ts` 304–499) does **not** go through
  `PaperStatusService.transition` for `DRAFT→SUBMITTED` — it updates the row directly and writes its own audit entry.
  All other status changes I inspected (screening, withdrawal) go through the shared service. The conference submit
  path reuses this same function, so it inherits this existing (pre-existing, not introduced by this work) deviation.

**Every status a conference paper can reach in this phase — `DRAFT`, `SUBMITTED`, `ADMIN_SCREENING`,
`DESK_REJECTED`, `AWAITING_REVIEWER_ASSIGNMENT`, `WITHDRAWAL_REQUESTED`, `WITHDRAWN` — is already a legal transition in
the existing table.** No new `PaperStatus` transition is needed; conference papers simply must never be moved past
`AWAITING_REVIEWER_ASSIGNMENT` in this phase (enforced by the new guards in §3.6, not by the status machine).

### 1.2 Paper code generation and concurrency
`apps/api/src/modules/papers/paper-code.service.ts`, `PaperCodeService.generateCode` (18–70): acquires a PostgreSQL
**transactional advisory lock** `pg_advisory_xact_lock(hashtext('paper_code_gen_<year>'))`, held until commit; reads
the current max `JRN-YYYY-NNNN` sequence for the year, increments, and loop-checks for collisions up to `9999`
(`ANNUAL_SEQUENCE_EXHAUSTED`). Called from `PapersService.createDraft` inside `prisma.$transaction`. No dedicated
concurrency test exists for it today (only incidental references in other tests) — the conference code generator
will need its *own* concurrency test, there is no existing one to extend.

### 1.3 Admin screening / desk-reject
`apps/api/src/modules/editorial/screening.service.ts`: `startScreening` (18–28, `SUBMITTED→ADMIN_SCREENING` via
`PaperStatusService.transition`) and `deskScreen` (36–130: validates `decisionNotes` ≥ 10 chars for `DESK_REJECT`,
auto-advances `SUBMITTED→ADMIN_SCREENING` if needed, transitions to `DESK_REJECTED` or
`AWAITING_REVIEWER_ASSIGNMENT`, writes its own audit entry, notifies the author, e-mails after commit). This is
reused as-is for conference papers — no new screening logic needed, only routing (§3.6) so journal and conference
queues can be filtered separately in the admin UI.

### 1.4 Withdrawal
`apps/api/src/modules/papers/paper-withdrawal.service.ts`: `requestWithdrawal` (author, 15–73) and `resolveWithdrawal`
(admin, 80–229) — lock, ownership/status checks, transition, cancel open assignments on approval, audit, notify.
Reused as-is; a conference paper in this phase can only have assignments if a future phase adds them, so the
"cancel open assignments" branch is a no-op for conference papers today.

### 1.5 Audit logging
`apps/api/src/modules/audit/audit.service.ts`, `AuditService.record(client, entry)` (24–38) — the shared helper,
though some call sites (e.g. `papers.service.ts` `createDraft`/`submitPaper`) write `tx.auditLog.create(...)`
directly instead. New conference actions (create/publish/close/archive conference, track CRUD, file upload,
deadline extension, screening) will use `AuditService.record` for the new admin-only conference entities, and
follow the existing direct-`tx.auditLog.create` pattern only inside `papers.service.ts` functions that already do so,
for consistency with the surrounding code rather than introducing a second convention there.

### 1.6 Draft creation and submit validations
`papers.service.ts`: `createDraft` (20–70, requires `isEmailVerified`, generates the code inside the same
transaction) and `submitPaper` (304–499: ownership, `DRAFT` status, e-mail verification, title/abstract/category/
keyword/author-roster/corresponding-author checks, manuscript + blinded-manuscript presence, and
`blindedScrubVerifiedAt` must be set). `submission-checklist.ts` mirrors these checks for the pre-submission UI.
**This is the function Step 3 extends** with conference-specific checks (conference visibility/status, deadline,
track) alongside the existing ones — not a parallel function.

### 1.7 File storage and upload validation
`apps/api/src/modules/papers/file-storage.service.ts`: files are written under
`manuscripts/<paperId>/<versionId>/{manuscript|blinded|rebuttal}-<uuid>.<ext>` with `wx` flag (never overwrites);
`published/<publicationId>/...`, `covers/<issueId>/...`, `applications/<applicationId>/...` for the other kinds.
`validateBuffer` (155–206) calls `validateMagicBytes` (PDF `%PDF`, or `PK\x03\x04` for the DOCX family) and, for
DOCX, `validateDocxStructure` (confirms the real OOXML central directory, not just the extension). Every file is
scanned by `assertFileClean` (`file-scanner.service.ts`) — fail-closed (`503` on scanner error, `422
MALWARE_DETECTED`). Size limits are defined in two places (`file-storage.service.ts` and
`file-upload.middleware.ts`) and enforced at parse time and again on the buffer.

Conference files (CFP, guidelines, templates, covers-equivalent) will use the **same** `saveManuscript`-style helper
under a new `conferences/<conferenceId>/<kind>-<uuid>.<ext>` path, the same `validateBuffer`/`assertFileClean`
pipeline, and the same size-cap pattern — not a new storage mechanism.

### 1.8 Supplementary files
Confirmed: **no supplementary-file feature exists today.** The only "supplementary" hits in the repo are size-cap
constants (`MAX_SUPPLEMENTARY_FILE_SIZE` / `MAX_SUPPLEMENTARY_BYTES`) that currently size the **rebuttal letter**
upload, not a distinct file kind. Conference supplementary files are new: a new nullable upload slot, validated like
the manuscript (magic bytes) but for **PDF and ZIP**. The existing magic-byte check already recognizes the
`PK\x03\x04` signature (it is how DOCX/OOXML is first identified before the stricter structure check); a generic ZIP
kind will reuse that same magic-byte check **without** the DOCX-specific `[Content_Types].xml`/`word/document.xml`
structure requirement. This is a small, justified extension of the existing validator, not a new system.

### 1.9 Journal-only workflow entry points that must refuse conference papers
| Action | File : line | Lock point to add the guard after |
|---|---|---|
| Assign both evaluators | `modules/assignments/assignments.service.ts` `assignEvaluators` : 473 | paper lock, line 488 |
| Replace a vacated slot | same file, `replaceSlot` : 626 | lock, line 642 |
| Fill/change/clear one slot | same file, `assignSlot` : 891 | lock, line 907 |
| Render a decision | `modules/editorial/decisions.service.ts` `renderDecision` : 133 | lock, line 144 |
| Override a decision | same file, `overrideDecision` : 248 | lock, line 260 |
| Editor-only round | same file, `startEditorOnlyRound` : 384 | lock, line 386 |
| Direct publication | `modules/editorial/direct-publish.service.ts` `publishDirectly` : 81 | lock, line 89 |
| Move to production | `modules/publications/publications.service.ts` `moveToProduction` : 236 | lock, line 247 |
| Publish / Online First | same file, `publish` : 442 | `withLocked` helper, line 211 |
| Add paper to an issue | `modules/archive/contents.service.ts` `ContentsService.add` : 166 | paper lock, line 176 |

Each gets one guard, immediately after the existing lock: `if (paper.submissionTarget === 'CONFERENCE') throw
conferenceNotSupported();` — a tiny helper mirroring `direct-publish.service.ts`'s local `conflict(message, code)`
pattern (lines 41–42), using the existing `AppError` shape (`middlewares/error.middleware.ts`), with a new
`ErrorCode.CONFERENCE_PAPER_NOT_SUPPORTED_YET` entry in `constants/http.constants.ts` next to
`INVALID_STATUS_TRANSITION`, and the equivalent addition to `docs/API_CONTRACT.md`'s error-code list.

### 1.10 Journal queues, dashboards and analytics that must exclude conference papers
| Surface | File : line of the query to add `submissionTarget: 'JOURNAL'` to |
|---|---|
| `GET /admin/papers` | `modules/editorial/editorial.queries.ts` `listPapers` : 215 (base filter array, 216) |
| `GET /admin/papers/stage-counts` | same file, `stageCounts` : 402 (`groupBy` where, 405) |
| `GET /papers/metrics/dashboard` (author) | `modules/papers/papers.repository.ts` `getDashboardMetrics` : 159 (six `count` calls, 162+) |
| `GET /admin/production-queue` | `modules/publications/publications.service.ts` `productionQueue` : 111 (query, 112) |
| `GET /admin/publications` | same file, `list` : 134 (where, 142–157) |
| `GET /admin/analytics/dashboard` | `modules/analytics/analytics-dashboard.service.ts` `dashboard` (status `groupBy` 232, submissions-over-time raw SQL 228–231, direct count 272–277) |
| `GET /admin/analytics/overview` | `modules/analytics/analytics.service.ts` `overview` (raw SQL 52, decision `groupBy` 58–65) |
| `GET /public/archive/papers` (and siblings) | `modules/publications/public-archive.service.ts` `search` : 40 (`publicRecordWhere()`, 41) — conference papers never reach a `Publication` row in this phase, so this is a belt-and-braces filter, not a behaviour change today |

**Precedent for exactly this kind of filter** is `reviewPath` (`PEER_REVIEWED` vs `EDITORIAL_DIRECT`), already threaded
through the same two analytics files as a sibling condition in the same `where`/`groupBy` clauses (e.g.
`analytics.service.ts` line 52's raw SQL, `analytics-dashboard.service.ts` lines 232–249). `submissionTarget:
'JOURNAL'` will be added the same way, alongside those existing conditions, not as a new pattern.

### 1.11 Web: wizard, navigation, public routing, email, hard-coded strings
- **Wizard**: one state-driven component, `apps/web/src/components/papers/SubmissionWizard.tsx` (steps at 311–316:
  Details → Authors → Manuscript File → Review & Submit). Step 1 (358–494) is where a Journal/Conference choice and
  conference/track pickers are added; step 3 (618–786) is where the optional supplementary-file input is added.
- **Admin nav**: `apps/web/src/components/layout/PortalLayout.tsx`, `PORTAL_NAV.ADMIN` (70–113). A new
  **Conferences** item is inserted after **Archive Settings** (after line 107), same `NavItem` shape (icon, label,
  `children` for the builder's sub-pages).
- **Public routing**: `apps/web/src/App.tsx` route table; public data flows through
  `apps/web/src/services/archive.api.ts` (`archiveApi`) hitting `/public/archive/...`. New public conference routes
  (`/conferences`, `/conferences/:slug`) and a new `conference.api.ts` follow the same shape.
- **My submissions**: `apps/web/src/pages/papers/PaperListPage.tsx` + `PaperCard.tsx`, status rendered by the shared
  `PaperStatusBadge.tsx` (`PAPER_STATUS_STYLE` map). A type badge ("Journal" / conference name) is added to
  `PaperCard`, no change to the status map since no new `PaperStatus` is introduced.
- **E-mail**: `apps/api/src/services/email/notification-emails.ts`, typed functions dispatched through one
  `dispatch()` helper that already injects `env.JOURNAL_NAME`. New conference e-mails (submission confirmation, admin
  notification) are added the same way, but interpolate the **conference name**, not `JOURNAL_NAME`, into the subject
  and body — so wording never says "journal" for a conference paper.
- **Hard-coded journal-only strings that must not leak onto conference surfaces**: the `JRN-` prefix builder
  (`paper-code.service.ts` — conference papers never go through this function, they get their own code generator);
  PDF producer string `'Journal Management System'` in `decision-letter.pdf.ts` and `review-certificate.pdf.ts`
  (not reachable by conference papers in this phase, since they stop before any decision or review); the archive page
  title "Journal archive" (`ArchivePage.tsx`, unrelated — conferences get their own public page, not the archive);
  citation/RSS/sitemap wording in `discovery.service.ts` and `citation.service.ts` (also unreached — conference
  papers never publish in this phase).
- **Accessibility pattern to follow**: `apps/web/src/components/admin/direct/DirectPublishDialog.tsx` — ref-based
  focus management (`confirmRef`, `reasonRef`, a `moved` guard so autofocus never fires on mount), exercised by
  `tests/e2e/18-direct-publication.spec.ts` with `AxeBuilder`. The Conference builder's dialogs (publish/close/
  reopen/archive confirmations) will follow this exact shape.

### 1.12 Admin 2FA step-up
**Confirmed: none exists.** `docs/EDITORIAL_DIRECT_PUBLICATION_DESIGN.md` §1.6 already recorded this ("No session
records when the second factor was last verified... nothing is invented"), and nothing has changed since. Per the
brief's own instruction, **no step-up mechanism is added** for conference publish/archive/delete actions; they rely
on the existing mandatory admin 2FA sign-in only, like direct publication does. This is listed as a known limit in
§6.

## 2. Conflicts with AGENTS.md

None of AGENTS.md's 17 rules are violated by this design:
- **Rule 5 / 3.3 reviewer orchestration** and **Rule 14 publication gate** govern reviewing, deciding and
  publishing — a conference paper in this phase never reaches a review round, a decision, or `ACCEPTED`/
  `IN_PRODUCTION`/`PUBLISHED`, so neither rule is engaged, let alone broken.
- **Rule 12 (immutable versions)**, **Rule 15 (audit trail)**, **Rule 16 (backend enforcement)**, **Rule 17 (private
  storage)** are all satisfied by reusing the existing Paper engine, audit service and storage pipeline unchanged.
- No existing `PaperStatus` transition, enum value, or table changes.

**The one AGENTS.md change proposed** (not applied yet — for your approval before Step 1), adding a new §3.4 and a
note in §5.1, exactly as the brief authorizes ("ADDING a new section saying conference papers follow separate
conference rules"):

> ### 3.4. Conference Papers (Phases C1–C5)
>
> A paper submitted to a conference (`Paper.submissionTarget = CONFERENCE`) follows separate conference rules, not
> the journal rules in sections 3–5: it is screened by an Admin exactly as a journal paper is, then — in phases not
> yet built — reviewed, decided, made camera-ready, presented and published through its own conference workflow.
> Until those phases exist, a conference paper must never enter any journal-only workflow (evaluator assignment,
> review rounds, editorial decisions, direct publication, production, publication/archive, issue assignment); every
> such route refuses it. Rules 5–11 and 14 describe the **journal** review and publication workflow and do not
> apply to a conference paper until its own equivalent rules are written.

> *(§5.1, appended after the existing status diagram):* A conference paper uses the same `PaperStatus` values and the
> same transition table. In phases C1–C2 it is never moved past `AWAITING_REVIEWER_ASSIGNMENT`; later conference
> phases define their own transitions from there.

No other rule text changes.

## 3. Final design

### 3.1 Schema (additive only)

```prisma
enum SubmissionTarget { JOURNAL CONFERENCE }
enum ConferenceStatus { DRAFT PUBLISHED SUBMISSIONS_CLOSED IN_REVIEW DECISIONS_RELEASED CAMERA_READY CONFERENCE_HELD PROCEEDINGS_PUBLISHED ARCHIVED }
enum ConferenceFileKind { CALL_FOR_PAPERS GUIDELINES TEMPLATE OTHER }

model Conference {
  id                     String           @id @default(uuid()) @db.VarChar(36)
  slug                   String           @unique @db.VarChar(100)
  name                   String           @db.VarChar(255)
  acronym                String           @unique @db.VarChar(20)
  description            String           @db.Text
  venue                  String?          @db.Text
  isVirtual              Boolean          @default(false)
  isHybrid               Boolean          @default(false)
  city                   String?          @db.VarChar(100)
  country                String?          @db.VarChar(100)
  website                String?          @db.VarChar(500)
  contactEmail           String           @db.VarChar(255)
  timezone               String           @db.VarChar(50)   // IANA, e.g. "Asia/Kolkata"
  startDate              DateTime?        @db.Timestamptz
  endDate                DateTime?        @db.Timestamptz
  submissionDeadline     DateTime         @db.Timestamptz
  reviewDeadline         DateTime?        @db.Timestamptz
  notificationDate       DateTime?        @db.Timestamptz
  cameraReadyDeadline    DateTime?        @db.Timestamptz
  registrationDeadline   DateTime?        @db.Timestamptz
  status                 ConferenceStatus @default(DRAFT)
  version                Int              @default(1)
  createdById            String           @db.VarChar(36)
  createdBy              User             @relation(fields: [createdById], references: [id], onDelete: Restrict)
  createdAt              DateTime         @default(now()) @db.Timestamptz
  updatedAt              DateTime         @updatedAt @db.Timestamptz

  tracks               ConferenceTrack[]
  files                ConferenceFile[]
  deadlineExtensions   ConferenceDeadlineExtension[]
  papers               Paper[]

  @@index([status])
}

model ConferenceTrack {
  id             String     @id @default(uuid()) @db.VarChar(36)
  conferenceId   String     @db.VarChar(36)
  conference     Conference @relation(fields: [conferenceId], references: [id], onDelete: Restrict)
  name           String     @db.VarChar(255)
  description    String?    @db.Text
  topics         String[]
  displayOrder   Int        @default(0)
  isActive       Boolean    @default(true)

  papers Paper[]

  @@unique([conferenceId, name])
  @@unique([id, conferenceId])   // composite FK target for Paper.trackId, same pattern as PaperVersion/ReviewRound
  @@index([conferenceId, displayOrder])
}

model ConferenceFile {
  id            String              @id @default(uuid()) @db.VarChar(36)
  conferenceId  String              @db.VarChar(36)
  conference    Conference          @relation(fields: [conferenceId], references: [id], onDelete: Restrict)
  kind          ConferenceFileKind
  title         String              @db.VarChar(255)
  fileKey       String              @db.VarChar(500)   // UUID-named, private storage
  fileName      String              @db.VarChar(255)
  sizeBytes     Int
  contentType   String              @db.VarChar(100)
  uploadedById  String              @db.VarChar(36)
  uploadedBy    User                @relation(fields: [uploadedById], references: [id], onDelete: Restrict)
  createdAt     DateTime            @default(now()) @db.Timestamptz

  @@index([conferenceId, kind])
}

model ConferenceDeadlineExtension {
  id                       String     @id @default(uuid()) @db.VarChar(36)
  conferenceId             String     @db.VarChar(36)
  conference               Conference @relation(fields: [conferenceId], references: [id], onDelete: Restrict)
  authorUserId             String?    @db.VarChar(36)   // null = conference-wide
  authorUser               User?      @relation(fields: [authorUserId], references: [id], onDelete: Restrict)
  newSubmissionDeadline    DateTime   @db.Timestamptz
  reason                   String     @db.VarChar(1000)  // >= 25 chars, enforced in Zod
  revokedAt                DateTime?  @db.Timestamptz
  revokedById              String?    @db.VarChar(36)
  revokedReason            String?    @db.Text
  createdById              String     @db.VarChar(36)
  createdBy                User       @relation(fields: [createdById], references: [id], onDelete: Restrict)
  createdAt                DateTime   @default(now()) @db.Timestamptz

  @@index([conferenceId, authorUserId])
}

// Additions to the existing Paper model (nothing removed or renamed):
//   submissionTarget   SubmissionTarget @default(JOURNAL)
//   conferenceId        String?
//   conference          Conference?      @relation(fields: [conferenceId], references: [id], onDelete: Restrict)
//   trackId              String?
//   track                ConferenceTrack? @relation(fields: [trackId, conferenceId], references: [id, conferenceId], onDelete: Restrict)
//   conferenceSequence   Int?              // the NNNN actually assigned, for audit/display; paperCode stays the one unique code column
```

**Why no backfill migration is needed.** Adding `submissionTarget SubmissionTarget @default(JOURNAL)` as `NOT NULL`
with a default causes PostgreSQL to fill every existing row with `JOURNAL` as part of the single `ALTER TABLE`
statement — there is no separate data-writing step, so there is nothing that could violate AGENTS.md Rule 3's
"migrations alter schema only," and no idempotency question arises (there is no DML to repeat). This is simpler than,
and preferred over, a follow-up backfill migration like the archive settings work needed (that backfill *derived*
new `Volume`/`Issue` rows from existing data, which a column default cannot do; this case is a single column with a
constant default, a strictly simpler situation). The migration's verification SQL will simply assert
`SELECT count(*) FROM "Paper" WHERE "submissionTarget" IS DISTINCT FROM 'JOURNAL'` is `0` immediately after.

**CHECK constraints (raw SQL migration, after the additive schema migration):**
- `chk_paper_conference_target`: `submissionTarget = 'CONFERENCE'` iff `conferenceId IS NOT NULL AND trackId IS NOT
  NULL`; `submissionTarget = 'JOURNAL'` iff both are `NULL`.
- `chk_conference_deadline_order`: when present, `submissionDeadline <= reviewDeadline <= notificationDate <=
  cameraReadyDeadline <= startDate <= endDate` (each comparison only checked when both sides are non-null, so a
  conference that only sets `submissionDeadline` and `startDate` is still checked for that one pair).
- `chk_conference_extension_reason`: `length(reason) >= 25` (mirrors `directReason` on `EditorialDecision`).
- Trigger `trg_guard_conference_acronym`: `BEFORE UPDATE` — refuses changing `acronym` once
  `EXISTS (SELECT 1 FROM "Paper" WHERE "conferenceId" = OLD.id)`.
- Track-belongs-to-conference is enforced by the **composite foreign key** `(trackId, conferenceId) → (id,
  conferenceId)` on `ConferenceTrack`, Prisma-expressible, the same pattern already used for
  `PaperVersion`/`ReviewRound` — no trigger needed for this part, and it avoids the "schema-drift" risk the brief
  warns about.
- Deleting a `Conference` or `ConferenceTrack` that has papers is refused by the ordinary `onDelete: Restrict` FK —
  no trigger needed.

### 3.2 Paper code generation
`ConferenceCodeService.generateCode(tx, conferenceId)`, parallel to (not shared with) `PaperCodeService`:
`pg_advisory_xact_lock(hashtext('conference_code_gen_' || conferenceId))`, sequence scoped to that conference only
(so two conferences have independent counters, satisfying the brief's test requirement directly from the lock key),
format `${acronym}${yearSuffix}-${NNNN}` where `yearSuffix` is the last two digits of the conference's
`submissionDeadline` year (the one date every conference always has, so the format never depends on an optional
field), e.g. `ICAI27-0001`. Same 9999-exhaustion ceiling and error shape as the journal generator
(`CONFERENCE_SEQUENCE_EXHAUSTED`). Written into the existing `Paper.paperCode` column (still globally unique) — no
new "code" column besides `conferenceSequence`, which just records the raw `NNNN` for display/audit.

### 3.3 Visibility rule
One function, `modules/conferences/conference-visibility.ts`, `isConferencePublic(conference)`:
`status !== 'DRAFT'` (i.e. `PUBLISHED, SUBMISSIONS_CLOSED, IN_REVIEW, DECISIONS_RELEASED, CAMERA_READY,
CONFERENCE_HELD, PROCEEDINGS_PUBLISHED, ARCHIVED`), used by every public query and every public file-download route —
mirrors `modules/archive/visibility.ts`'s role for the journal archive. A `DRAFT` conference is `404`, never `403`,
from every public route, exactly like a `DRAFT` paper is `404` to editors in the direct-publish design.

### 3.4 State machine (this phase)
`DRAFT → PUBLISHED → SUBMISSIONS_CLOSED → {reopen → PUBLISHED} ; any of DRAFT/PUBLISHED/SUBMISSIONS_CLOSED →
ARCHIVED`. The five later states (`IN_REVIEW` … `PROCEEDINGS_PUBLISHED`) exist in the enum now (per the brief) but no
transition into them is implemented in this phase — they are reserved for C3–C5.

### 3.5 Deadline semantics
- **Effective deadline** for one author on one conference = `max(conference.submissionDeadline, any matching
  ConferenceDeadlineExtension.newSubmissionDeadline)`, where "matching" means `authorUserId = this author` (if any
  such extension exists) **or** `authorUserId IS NULL` (conference-wide), taking the single latest
  `newSubmissionDeadline` among whichever extensions apply, ignoring any that were revoked.
- **Boundary rule — decided inclusive**: `now <= effectiveDeadline` passes (the instant of the deadline itself still
  counts), computed with an injectable clock (`type Clock = () => Date`, the exact pattern already used by
  `jobs/release-scheduler.ts:24`, default parameter `clock: Clock = () => new Date()`), so tests can pin `now` to
  exactly the boundary.
- **Revocation**: allowed at any time before use; it has no effect on a paper already submitted under that
  extension (submission is a point-in-time fact, not re-validated later). Audited as
  `CONFERENCE_DEADLINE_EXTENSION_REVOKED` with a reason.

### 3.6 Journal-workflow guards
One helper, `modules/papers/conference-guard.ts`, `assertJournalWorkflow(paper)`, throwing `AppError(409,
'CONFERENCE_PAPER_NOT_SUPPORTED_YET')` when `paper.submissionTarget === 'CONFERENCE'`. Called at every entry point
in §1.9's table, immediately after the existing paper lock, before any other business check — so a conference paper
is refused before any side effect, not left half-processed.

### 3.7 Routes (new)
**Admin**, under `/admin/conferences`: list/create/get/update/delete; `publish`, `close-submissions`,
`reopen-submissions`, `archive`; tracks (`CRUD` + `reorder`); files (`CRUD`); deadline-extensions (`create`/`list`/
`revoke`); `:id/papers` (screening queue with filters/counts); screening actions reuse
`/admin/papers/:paperId/start-screening` and `/admin/papers/:paperId/desk-screening` unchanged (they already work on
any `Paper`, regardless of `submissionTarget`).
**Public**, under `/public/conferences`: list, `:slug` detail, `:slug/files/:fileId` download.
**Author**: `POST /papers` gains optional `submissionTarget`, `conferenceSlug`, `trackId`; `POST /papers/:id/submit`
gains the conference-specific validations in §3.8, inside the same function.

### 3.8 Submit validations added to `PapersService.submitPaper`
In addition to every existing check (§1.6), when `submissionTarget === 'CONFERENCE'`: conference `isConferencePublic`
and `status === 'PUBLISHED'`; `now <= effective deadline` (§3.5); track `isActive` and belongs to this conference;
duplicate-file check (same author, same conference, same manuscript checksum → block,
`CONFERENCE_DUPLICATE_SUBMISSION`); cross-submission checksum match for the same author anywhere else → a
non-blocking advisory in the checklist response, never an error, and never naming the other paper beyond "you have
submitted this file before."

### 3.9 Author "my submissions" and withdrawal
No new endpoint: `GET /papers` and `GET /papers/:paperId` already return the full `Paper` row; the DTO gains
`submissionTarget`, and (when conference) `conference.name`, `conference.acronym`, `track.name`. `PaperCard` renders
a type badge from these fields. Withdrawal (`POST /papers/:paperId/withdraw`, admin resolution) is unchanged — it
already works on any `Paper`.

## 4. Decisions made where the brief was silent

| Topic | Decision | Reason |
|---|---|---|
| `topics` on `ConferenceTrack` | `String[]` array, not a child table | Matches the existing `Paper.keywords String[]` precedent; a child table would add a join for a field with no independent lifecycle (no per-topic metadata requested) |
| Backfill | No separate migration — a column default fills existing rows in the same `ALTER TABLE` | Simpler than, and strictly safer than, a DML migration; nothing to make idempotent |
| Conference paper code format | `${acronym}${yearSuffix}-${NNNN}`, `yearSuffix` from `submissionDeadline`'s year | The only date every conference always has; stable even if later dates are added |
| Code sequence scope | Per-conference lifetime (not per calendar year) | A `Conference` row is one edition, not a recurring entity, unlike the journal |
| Track-belongs-to-conference | Composite FK (Prisma-expressible), not a trigger | Matches the existing `PaperVersion`/`ReviewRound` pattern exactly; avoids the schema-drift risk the brief names |
| Deadline boundary | Inclusive (`now <= deadline` passes) | Simpler comparison; matches common "by end of day" academic practice |
| Deadline extension revocation | Allowed any time before use; never retroactively invalidates an already-submitted paper | Submission is a fact about the past |
| Templates file kind | PDF and DOCX only, not generic ZIP | Only PDF magic-bytes and DOCX/OOXML structure checks exist today; a bare ZIP has no structure validator |
| Supplementary files | New minimal feature: PDF + a new generic-ZIP magic-byte check (reusing the existing `PK\x03\x04` signature test, without the DOCX-specific internal-structure check) | The brief asks for PDF/ZIP; ZIP structure validation beyond the magic bytes is not justified for an opaque archive |
| Track deactivation/deletion guard | Service-level check with a clear error, not a database trigger | No other AGENTS.md-mandated invariant requires DB enforcement here; keeps parity with how track CRUD is otherwise handled |
| `paperNumber` (global autoincrement) | Left shared across journal and conference papers | It is an internal counter, not displayed; splitting it serves no requirement in this brief |
| Admin 2FA step-up | Not added | Confirmed none exists in the repo; the brief says not to invent one |

## 5. Risks and known limits
- **Supplementary files are not shown to evaluators** in this phase by design — the moment conference reviewing
  (C3) is built, someone must decide whether supplementary material is blinded, shown, or withheld; it can reveal
  author identity (file names, document properties) if handed to an evaluator unreviewed.
- **Two-reviewer limit is unchanged and untouched**; conference reviewing in C3 will need its own decision about
  reviewer count, independent of this phase.
- **Deadline boundary is inclusive**; a conference that wants a strict cutoff must set its deadline one instant
  earlier than intended, there is no separate "grace" setting.
- **Conference paper codes are never checked for cross-conference acronym collisions** in display (e.g. two
  conferences with acronyms "ICAI" in different years would both produce "ICAI27-0001"-shaped codes only if they
  also shared a deadline year) — acronym uniqueness (`@unique`) already prevents two *simultaneous* conferences from
  colliding, but the format does not encode the conference id, only its acronym and year; this is accepted as
  normal academic practice (conference codes are human-facing, not globally unique identifiers across all time).
- **No recent-2FA step-up** on conference publish/archive/delete, same limit the editorial-direct-publication
  design already documented and the brief instructs not to invent.
- **No payments or registration fees**, as scoped.

## 6. New dependencies
None anticipated. Everything above reuses existing libraries (`pdf-lib`, the file scanner, Prisma, Zod) already in
the project. `jszip` is also reused (for the supplementary-ZIP magic-byte check and the e2e test fixture); it was
already a dependency of `@journal/api` before this phase, for the existing DOCX/OOXML structure check — confirmed
not a new addition.

## 7. Implementation outcomes (final decisions, after Chunks 1–3)
Everything in sections 1–6 above was built as designed, with the amendments in the "Approved amendments" section,
except for the following refinements made or discovered during implementation and verification:

| Topic | What changed from the design above | Why |
|---|---|---|
| Timezone validation | §3.1/§F said "a real IANA zone"; implemented first against `Intl.supportedValuesOf('timeZone')`, which turned out to omit common aliases (`Asia/Kolkata` — only the legacy `Asia/Calcutta` is "canonical" in ICU's list — and `UTC` itself). Switched to accepting whatever `Intl.DateTimeFormat` actually constructs without throwing. | Found by the Chunk 1 browser check: creating a real conference with `Asia/Kolkata` failed validation even though it is a correct, common IANA zone. |
| Admin conference screening queue | Not specified in section 3 whether `GET /admin/conferences/:id/papers` excludes `DRAFT` papers. | Found while writing the journal-numbers-unchanged test (Chunk 3): it did not, unlike the journal's own `GET /admin/papers`. Fixed to match — a draft is private to its author regardless of target, with no exception carved out anywhere else in this system. |
| Amendment D (notification/e-mail wording) | Designed in the amendments but not actually wired into `papers.service.ts`/`screening.service.ts`/`paper-withdrawal.service.ts` until Chunk 1's gap-closing pass. | Found by re-reading the amendment against the running code rather than trusting the earlier "done" status. |
| Conference-file download URLs | Raw `href`s from `conferences-admin.api.ts`/`conferences-public.api.ts` lacked the `/api/v1` prefix the rest of the codebase (`archive.api.ts`) uses for the same pattern, so the Vite dev server served them as a static path instead of proxying. | Found by the Chunk 1 browser check (a failed Playwright download assertion). |
| `playwright.config.ts` | Gained an optional `TEST_DATABASE_URL` override for `databaseUrl`, mirroring `apps/api/vitest.config.ts`'s existing convention. | Added in Chunk 3 to let the whole Playwright suite run once against a throwaway copy of the real dev database, to prove this phase's work (and the rest of the app) behaves identically on realistic, non-empty data — not only on the pristine, truncated E2E database. `prepare-env.ts`'s own truncate step stays guarded by the literal database name and is never invoked for such a copy run. |

No other deviation from the approved design or amendments was found. The full evidence table (each amendment A–I to
its file and test) and the mutation-check results are in `docs/CONFERENCE_PROGRESS.md`.

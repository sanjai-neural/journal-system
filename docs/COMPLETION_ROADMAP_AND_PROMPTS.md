# Completion Roadmap and Prompts

Owner's working plan for completing the Journal Submission, Peer Review & Publication Management System. Updated
2026-12-09. This file is the **single source of truth for phase numbering and status**.

## 1. One phase numbering

From now on the only phase names are **A, B, C, D (D1/D2) and E**. Older labels belong to the original delivery plan and
are kept as history; they map onto the new scheme like this:

| Legacy label (where it appears) | What it covered | Canonical phase |
|---|---|---|
| Phases 1–2 (`IMPLEMENTATION_PLAN.md`) | Monorepo foundation, PostgreSQL schema, immutability triggers | **Foundation** — delivered before Phase A, re-verified by it |
| Phase 3, sub-phases 3A–3F (`IMPLEMENTATION_PLAN.md`, `PHASE_3F_*`, `*_IMPLEMENTATION_PLAN.md`) | Authentication, sessions, invitations, recovery, frontend auth | **Foundation** |
| "Phase 4" in `IMPLEMENTATION_PLAN.md` | Frontend design system and shells | **Foundation** |
| "Phase 4", Tier 2B / 2C (`PHASE_4_*` reports and plans) | Manuscript submission engine. *Note: the same label "Phase 4" therefore meant two different things in the old documents; the submission engine is `IMPLEMENTATION_PLAN.md` Phase 5.* | **Core workflow** |
| Phases 5–10 (`IMPLEMENTATION_PLAN.md`) | Author submission, reviewer assignment, evaluator review, decisions and revisions, notifications and audit, publication and archive | **Core workflow** — built, audited in Phase A (`PHASE_5_TO_8_AUDIT_REPORT.md`), proven end to end in Phases B and C |
| Phase 11 (`IMPLEMENTATION_PLAN.md`) | Testing, security hardening, deployment | Testing: Phases A–C. Hardening and deployment: **Phase E** |
| "Phase C — Production readiness" (this file before 2026-11-16) | Docker, CI, Redis, MFA, runbooks | Renamed **Phase E** |

## 2. Phases and status

| Phase | Goal | Status |
|---|---|---|
| **A** Secure, verify, re-baseline | Nothing lost, everything proven, docs match code | **Closed** |
| **B** Prove the peer-review workflow | Every lifecycle step works end to end with backend-enforced rules | **Closed** |
| **C** Role portals and evaluator onboarding | Separate entry pages per role; apply → approve → invite for evaluators | **Closed (approved 2026-11-16)** |
| **D1** Reviewer and author tools | Profiles, certificates, comparison views, decision letters… | **Built — awaiting approval** |
| **D2** Admin and platform tools | Analytics, bulk actions, settings, 2FA, search, SSE… | **Superseded — see "D2, resolved" below. Several D2 items shipped as their own named, separately-approved features (2FA/user mgmt, audit CSV/analytics, journal settings, volume/issue builder, archive release RSS); the rest (e-mail templates, bulk assignment, global search, SSE notifications, dark mode) are carried forward under §7.5 of `docs/PROJECT_HANDOFF.md`, not tracked as "D2" anymore** |
| Multi-journal | `Journal → Volume → Issue`, per-journal subject areas, two separate submission forms, journal-scoped public pages | **Done** (5 chunks) |
| Conference phases C1–C3 | Submission, screening, Program Committee review, decision secrecy, batch release | **Done** (C4/C5 deferred/dropped by owner) |
| Recent-2FA step-up | TOTP re-verification for ~20 sensitive admin routes | **Done** |
| Evaluator continuity | Same two evaluators across a paper's revision rounds | **Done** (3 chunks) |
| Polish batch 1 | Step-up rate limit per user+IP, account self-service, dependency audit, flaky-test root causes, this doc reconciliation | **Done** (items 1–4; item 5 is this pass) |
| **E** Production readiness | Containers, CI, Redis, backups, observability, release | Not started |

### Phase A — closed
- 16 phase-scoped commits plus the local branch `backup/phase-a-start`. **Nothing has been pushed**; the repository has one
  remote (`origin`) that the owner pushes to manually.
- Typecheck, lint, API and web unit tests and Playwright run and recorded; `docs/PHASE_5_TO_8_AUDIT_REPORT.md` written —
  all 17 business rules **VERIFIED** with file and test evidence.
- Fixed: production config guards (recovery secret, `https` CORS origin, `TRUST_PROXY=true` refused, unset-proxy warning),
  malformed/oversized request bodies now `400`/`413` (were `500`), the hard-coded OS user name is gone from the code,
  lint warnings 115 → 0 (typed `AppError`, `requireUser(req)`), Prettier applied in one isolated commit.
- Added: a role matrix over **every real route** (`authorization-matrix.test.ts`, mutation-checked), per-role/per-state
  download matrix, admin-bootstrap CLI tests.
- Documentation (closed 2026-11-16): README rewritten; `API_CONTRACT.md` and `PHASE_4_API_CONTRACT.md` merged into one contract
  that is **verified against the router by a test**; this single phase numbering. `GET /health` now performs a real database
  check.

### Phase B — closed
The audit found no PARTIAL or MISSING lifecycle rule, so no gap-closing code was needed. What was missing was proof of
round 2 **in the browser**; `tests/e2e/06-round-two.spec.ts` now drives it: submit → screen → assign two evaluators → both
review → minor revision → v2 with response letter → second round on v2 → both review → accept, asserting at every stage —
on the rendered page and on the raw author-facing JSON — that reviewer identities, recommendations and confidential comments
never reach the author, and that round 2 evaluates exactly version 2 (Rule 13). The first Playwright lifecycle spec
(`01-peer-review-lifecycle.spec.ts`) additionally covers production, publication and the public archive.

### Phase C — closed
| # | Item | Evidence |
|---|---|---|
| 1 | Separate entry pages on one backend | `/author/login`, `/author/register`, `/evaluator/login`, `/evaluator/accept-invitation`, `/admin/login`; `POST /auth/login` requires `portal`, administrators use `POST /auth/admin/login`; a valid account of the wrong role gets the identical generic `401` (password verified first). The admin page has no register link, a bare header and footer, `noindex`, and no public page links to it. Admin sign-in: 5 failed attempts / 15 min / IP, every attempt and block audited. Tab-sync, CSRF and refresh rotation unchanged. |
| 2 | Public `/become-an-evaluator` and `EvaluatorApplication` | Model + migration `20261116120000` (PENDING/APPROVED/REJECTED, internal notes, timestamps, DB constraints, one open application per address, final decisions enforced by trigger); multipart endpoint with the CV through the private pipeline (magic bytes, 5 MB, malware scan), Zod validation, 3/hour/IP limit, honeypot, queue ceiling, confirmation e-mail; identical answers for known and unknown addresses |
| 3 | Admin queue | List/detail/CV download/approve/reject; approve reuses the normal invitation under a row lock; reject e-mail never contains the internal notes; every action audited; evaluators still cannot self-register |
| 4 | Landing page and navigation | Three-audience home page using real archive data only; responsive navbar with an accessible mobile menu; skip link; footer of real links; WCAG 2.x AA verified with axe-core on the public, sign-in, application, admin and signed-in pages |
| 5 | Tests | `portal-login.test.ts`, `evaluator-applications.test.ts` (mutation-checked), Playwright `03-portal-entry-pages`, `04-accessibility`, `05-evaluator-onboarding` |

### Phase D1 — built, awaiting approval
| # | Item | Evidence |
|---|---|---|
| 1 | Evaluator profile, availability switch, workload, personal reminder lead time | `GET/PATCH /evaluator/profile`, `GET /evaluator/workload`; migration `20261117100000` (CHECK 1–14); the reminder sweep honours each evaluator's lead time; `evaluator-profile.test.ts` |
| 2 | Review history and certificate of reviewing (PDF) | `GET /evaluator/history`, `GET /evaluator/assignments/:id/certificate` (code and round only; no title, authors, scores or recommendation); `evaluator-history.test.ts` inflates the PDF to check its text |
| 3 | Admin-only review quality rating | Migration `20261117120000` (own table, CHECK 1–5, trigger: ADMIN only, SUBMITTED review only); `PUT /admin/assignments/:id/quality-rating`; leak sweep over every author, evaluator, public, notification and e-mail surface, mutation-checked, plus a structural test that pins which files may read it; `review-quality-rating.test.ts` |
| 4 | Keyword-based evaluator suggestions | `GET /admin/papers/:id/evaluator-suggestions`; built on the real candidate list so conflicts, an author's affiliation, unavailable and at-capacity evaluators are excluded; transparent scoring; `evaluator-suggestions.test.ts` |
| 5 | Author pre-submission checklist | `GET /papers/:id/validate` now returns `items[]` and `advisories[]`; accessible component (status in words, fix buttons); `submission-checklist.test.ts` |
| 6 | Revision comparison | `GET /papers/:id/revisions/compare`; reuses the author-feedback projection; `revision-comparison.test.ts` |
| 7 | Decision letter (PDF) | `GET /papers/:id/decision-letter`; same projection; `decision-letter.test.ts` (found and fixed a line-break bug in the shared PDF text helper) |
| 8 | Status timeline | Already existed (`GET /papers/:id/timeline`, `PaperTimeline`); now asserted in the browser and covered by axe |
| 9 | ORCID sign-in and similarity check | **Disabled by design.** Interfaces, disabled adapters that throw, fail-closed configuration, `GET /public/features`, `docs/INTEGRATIONS.md`; no OAuth route, column or DTO field exists; `integrations.test.ts`, `config-env.test.ts` |
| 9b | PDF Unicode (D1 follow-up) | Bundled OFL fonts (Noto Sans, Noto Sans Tamil, a TrueType Noto Sans SC subset; `apps/api/assets/fonts`), per-character fallback, HarfBuzz subsetting for CJK; Greek, Polish, Tamil and Chinese names are printed as written (`pdf-unicode.test.ts` reads the PDFs back and checks the embedded outlines). Open: Arabic, Hebrew, Indic scripts other than Tamil, Thai, Korean print as `?` |
| 10 | Browser tests | `tests/e2e/07-reviewer-tools.spec.ts` with axe on every new page and dialog |

### Phase D2 — resolved (the original 6-pair grouping is retired; each pair's items are tracked individually below)
The original plan bundled six unrelated feature pairs under one "D2" label. That grouping stopped
being useful once some pairs shipped as their own named, separately-approved phases (journal archive
settings, multi-journal) while others remain simple backlog items with no design work done. Each
original pair is listed here for history, with its items' real, current status; **the true remaining
work is §7.5 of `docs/PROJECT_HANDOFF.md`**, not this table.

| Pair | Features | Status |
|---|---|---|
| 1 | Administrator two-factor authentication (TOTP); user management | **Done.** 2FA: mandatory, enrolment needs a one-time code issued out of band, replay guard, lockout, ten recovery codes, reset by another administrator, `npm run admin:2fa-reset`; `totp.test.ts` checks the RFC vectors. Users: list, deactivate/reactivate with a recorded reason, sessions revoked in the same transaction, never yourself or the last active administrator (service and database trigger); also closes a hole where a deactivated evaluator could still act through an old e-mailed invitation link |
| 2 | Audit-log CSV export; analytics; evaluator deactivation with slot replacement | **Done.** CSV: same filters as the viewer through one builder, streamed, row-capped (newest first, truncation reported), spreadsheet-safe in every column, UTF-8 BOM, audited before sending and excluding its own record by id (a same-millisecond race found by repeated runs). Analytics: real data only (`null`, never 0; sample sizes; aggregates only, no names; pinned-timestamp tests). Deactivating an evaluator cancels their open assignments in the same transaction, lists the vacated slots and refills them through the existing replace flow, so no paper is left waiting |
| 3 | Editable e-mail templates; journal settings | Journal settings **done** — superseded by the full multi-journal `Journal` entity below (the standalone "journal settings" singleton was itself later dropped, see Multi-journal chunk 5). E-mail templates **not started** — carried forward, §7.5 of the handoff |
| 4 | Bulk assignment; volume/issue builder | Volume/issue builder **done**, now per-journal (multi-journal chunk 1–3). Bulk assignment **not started** — carried forward, §7.5 |
| 5 | Global search; real-time notifications | Both **not started** — carried forward, §7.5 |
| 6 | Dark mode; public RSS and citation export | RSS **done** (built with the archive task, now journal-scoped); BibTeX and APA export already existed. Dark mode **not started** — carried forward, §7.5 |

### Journal Archive Settings — built, awaiting approval
A separate owner task (2026-11-26) that delivers parts of pairs 3, 4 and 6. Design, decisions and limits:
`docs/ARCHIVE_SETTINGS_DESIGN.md`. Payment is not part of it.

| # | Item | Evidence |
|---|---|---|
| 1 | Journal details, volume and issue records, backfill of old typed numbers (old columns kept) | Four migrations `20261126090000`–`20261126090300`, `verify_archive_backfill.sql`, `archive-backfill.test.ts` |
| 2 | Admin API: settings, volumes, issues, contents, order, page ranges, cover, release gate; stale-write refusal; audit | `archive-admin.test.ts`, `archive-rules.test.ts` (release gate and visibility rule mutation-checked) |
| 3 | One public visibility rule; public issues, current issue, Online First; crawler pages, sitemap, RSS, robots | `archive-public.test.ts` |
| 4 | Scheduled release and release e-mails (at most once) | `release-scheduler.test.ts` |
| 5 | Editors' and public pages | `tests/e2e/17-archive-settings.spec.ts` with axe; web unit tests |

### Editorial direct publication — approved (2026-11-26)
A separate owner task (2026-11-26). An administrator may publish without peer review on a separate, labelled, audited
path; peer review stays the default. `AGENTS.md` Rule 14 and sections 3.3 and 5.1 were amended with the owner's
approval. Design, decisions and limits: `docs/EDITORIAL_DIRECT_PUBLICATION_DESIGN.md`.

| # | Item | Evidence |
|---|---|---|
| 1 | Review path, decision basis, database guards, backfill | Migrations `20261127090000`, `20261127090100`, `verify_direct_publication.sql`, `direct-publication-migration.test.ts` |
| 2 | Direct-publish route, one publication-evidence rule, evaluator access ends | `direct-publication.test.ts` (checks mutation-tested) |
| 3 | Public notice on every public surface; analytics counted by path | `direct-publication-public.test.ts`, `direct-publication-analytics.test.ts` |
| 4 | Dialog, row menu, badge, filter, author wording | `directPublish.test.tsx`, `tests/e2e/18-direct-publication.spec.ts` with axe |

### Conference submission (C1+C2) — approved (2026-11-29)
A separate owner task (2026-11-28/29). Reuses the existing journal `Paper` engine end to end (not a parallel system):
a conference paper is a `Paper` with `submissionTarget = CONFERENCE`, screened by the same admin desk-screening action as a
journal paper, then blocked by three layers of defence from ever entering a journal-only workflow (evaluator assignment,
review rounds, editorial decisions, direct publication, production, publication, issue assignment) until the phases that
define conference-specific equivalents (C3–C5) are built and approved. AGENTS.md §3.4 (added) and §5.1 note record this.
Design, the Step 0 analysis and nine approved amendments (A–I): `docs/CONFERENCE_DESIGN.md`. Full session-by-session detail,
the amendment-to-evidence table, the mutation checks and the dev-DB-copy Playwright run: `docs/CONFERENCE_PROGRESS.md`.

| # | Item | Evidence |
|---|---|---|
| 1 | Schema: `Conference`, `ConferenceTrack`, `ConferenceFile`, `ConferenceDeadlineExtension`; `Paper` gains `submissionTarget`/`conferenceId`/`trackId`/`conferenceSequence`; `subjectCategory` becomes nullable; identity (acronym/editionYear/slug) locked once a paper exists, by a service check **and** a database trigger | Migrations `20261128180600_conference_core_schema`, `20261128180700_conference_guards`, `20261129000000_conference_supplementary_files`; verified twice against throwaway copies of the dev database (clean backfill of every existing paper to `JOURNAL`, idempotent re-deploy) |
| 2 | Admin backend: CRUD, lifecycle (`DRAFT → PUBLISHED → SUBMISSIONS_CLOSED → …`), tracks, CFP/file upload, deadline extensions (conference-wide or per-author), publish checklist, per-conference sequential paper codes (collision-safe under an advisory lock) | `apps/api/src/modules/conferences/*`; `conference-core.test.ts`, `conference-code-concurrency.test.ts` |
| 3 | Public + author backend: one visibility rule (draft conferences 404, never 403), effective-deadline calculation (base deadline + any non-revoked extension), the admin screening queue (drafts never listed, same convention as the journal queue), the three-layer journal-workflow guard | `conference-visibility.ts`, `conference-deadline.ts`, `conference-guard.ts` + `paper-status.service.ts` backstop + DB trigger; `conference-submission.test.ts`, `conference-public.test.ts`, `conference-guards.test.ts` |
| 4 | Frontend: public `/conferences` and `/conferences/:slug`, admin conference builder (Details/Tracks/Files/Extensions tabs, publish checklist), `SubmissionWizard` Journal/Conference toggle with conference and track pickers, timezone-aware deadline display, supplementary-file upload, "my submissions" badge, author-dashboard conference count | `apps/web/src/pages/admin/conferences/*`, `apps/web/src/pages/public/Conferences*`, `SubmissionWizard.tsx`, `PaperCard.tsx`, `AuthorDashboardPage.tsx` |
| 5 | Tests | 1674 API tests, 253 web tests, `tests/e2e/19-conference.spec.ts` (16 tests, axe-clean); a byte-for-byte journal-numbers-unchanged comparison; 5 mutation checks (visibility rule, deadline check, journal-workflow guard, status backstop + DB trigger, acronym immutability), each shown failing then restored; the full existing Playwright suite re-run clean on a fresh database and once more against a throwaway copy of the real dev database |

Open items for this task specifically (future phases, not started, must not be built without their own approved design):
- [x] **C3** — conference peer review, decision recording/secrecy and batch release, per
  docs/CONFERENCE_REVIEW_DESIGN.md and AGENTS.md §3.5. Program Committee, assignment, review rounds
  (C3a); `ConferenceDecision` recording/replace/clear, kept secret until release (C3b); batch
  release — blocking checklist, all-or-nothing transaction, step-up, e-mail outbox with failed-row
  retry (C3c); close-out — deterministic lock-based concurrency tests (and the real paper-vs-conference
  lock-order deadlock they found and fixed), stuck-outbox-row recovery, the no-corresponding-author-e-mail
  proof, and a measured (not guessed) release-performance number at 200 papers. Full detail, test counts
  and mutation checks: `docs/CONFERENCE_C3_PROGRESS.md`.
- [ ] **C4** — camera-ready window, registration flag, presentation details and slides, `PRESENTED`/`NO_SHOW`
  (editorial decisions themselves are now C3's, done above). **Deferred by owner decision, 2026-11-29** — not
  to be built as its own phase.
- [ ] **C5** — conference proceedings publication. Will include a minimal camera-ready PDF upload; will **not** require
  registration or presentation in its release gate. Open decisions for C5: whether registration or presentation is
  required for proceedings at all, who is allowed to upload the camera-ready file, and whether/how a remote presentation
  and its slides are handled and made visible. AGENTS.md §3.4 requires C5's design to be written and approved before it
  is built.
- [ ] Payments were explicitly out of scope for C1+C2 and remain unaddressed.
- [x] Recent-2FA step-up: done, including conference publish/archive/delete and conference batch decision
  release (C3c) — see below.

### Multi-journal support & two separate author application forms — done (2026-12-08)
Design approved with amendments, 2026-12-01: `docs/MULTI_JOURNAL_DESIGN.md`, AGENTS.md §3.6. A `Journal`
entity (`Journal → Volume → Issue → published article`, mirroring `Conference`'s shape), two separate
submission forms with no shared "choose journal or conference" step, and a requested-volume/issue
placement that is never a booking. All five chunks of the design doc's plan shipped:

| Chunk | Scope | Evidence |
|---|---|---|
| 1 | Schema, migration, backfill of every existing paper to a default journal | `docs/MULTI_JOURNAL_PROGRESS.md` |
| 2 | Public journal-scoped visibility, leak tests (6 mutation checks) | `docs/MULTI_JOURNAL_PROGRESS.md` |
| 3 | Admin journal CRUD, subject categories, `JournalCodeService`, settings repointed at `Journal`, archived-journals public section (7 mutation checks) | `docs/MULTI_JOURNAL_PROGRESS.md` |
| 4 | Author-facing: two submission wizards, journal Paper Position step, editor-confirmed placement audit, zero-active-category warning (8 mutation checks) | `docs/MULTI_JOURNAL_PROGRESS.md`; a real gap found and fixed (`moveToProduction`'s own issue picker bypassed the placement audit) |
| 5 | Retire `JournalSettings` for good: decision letters/certificates named the wrong journal (fixed via `resolvePaperBrandName()`), then the table itself dropped (migration `20261208083000_drop_journal_settings`) | `docs/MULTI_JOURNAL_PROGRESS.md`, `docs/PROJECT_HANDOFF.md` §6 |

Last full numbers (chunk 5): API 91 files / 2034 tests, web 33 files / 271, contract 5/5 with 234
routes, Playwright two fresh-DB runs clean, 30 migrations.

### Same evaluators follow one paper (evaluator continuity) — done (2026-12-09)
Design doc: `docs/EVALUATOR_CONTINUITY_DESIGN.md`. The owner's A/B/C decisions were confirmed as
proposed: (A) "ready to publish" is an evaluator-set advisory signal only, never a decision by
itself — the admin's editorial decision is unchanged as the sole authority; (B) an evaluator does not
see the other's earlier-round reports; (C) a paper is capped at 3 real review rounds, after which the
admin must accept or reject outright. All three chunks shipped:

| Chunk | Scope | Evidence |
|---|---|---|
| 1 | Schema (`ReviewPanelMember`), migration, backfill | `docs/EVALUATOR_CONTINUITY_PROGRESS.md` |
| 2 | Services/routes: continue-with-panel, vacant-slot handling, round cap, `endReview`, 21 mutation checks (a–u) | `docs/EVALUATOR_CONTINUITY_PROGRESS.md` |
| 3 | UI ("Continue with the same panel" dialog, readyToPublish banner/badges, End Review flow), full e2e journey (`tests/e2e/22-evaluator-continuity-journey.spec.ts`), accessibility coverage, 5 more mutation checks (v–z) | `docs/EVALUATOR_CONTINUITY_PROGRESS.md` |

Final numbers (chunk 3): API 97 files / 2104 tests, web 38 files / 287 tests, full Playwright suite
on a fresh DB run twice (264/264 both times, zero flakes). One pre-existing flake named during this
work, unrelated to evaluator continuity: `tests/paper-placement-audit.test.ts` timing out under full-
suite load — see the Polish batch 1 section below for its current (still-unreproduced) status.

### Recent-2FA step-up for sensitive admin actions — done (2026-11-29)
A separate owner task. `UserSession.stepUpVerifiedAt` records when an admin's session last re-proved a fresh TOTP
code; `requireRecentStepUp(maxAgeSeconds = 300)` gates direct publish, publish/publish-online-first/unpublish,
archive settings/schedule/release, conference publish/archive/delete, user deactivate and admin 2FA reset — 12
routes — refusing with `403 STEP_UP_REQUIRED` with no side effects. `POST /auth/admin/step-up` reuses the existing
TOTP verification, replay guard and lockout verbatim. The web client retries the original request once, transparently,
after an accessible modal prompt. Design and full evidence: `docs/STEP_UP_DESIGN.md`, `docs/STEP_UP_PROGRESS.md`.

| # | Item | Evidence |
|---|---|---|
| 1 | Schema, migration, middleware, route, session-rotation carry-forward | Migration `20261129150500_admin_step_up`; `require-recent-step-up.ts`; `session.service.ts` |
| 2 | Every sensitive route gated; the feature's own failure modes (wrong/replayed/locked-out code, no 2FA enrolled, non-admin, no secret ever logged) | `admin-step-up.test.ts` (15 tests); the ~14 existing test files that call a now-protected route, fixed to step up first |
| 3 | Migration-folder-sort-order guard; `npm run bootstrap` | `migration-order.test.ts`; root `package.json` |
| 4 | Web retry-after-step-up logic; accessible modal; the full prompt-and-retry flow and axe, in a real browser | `apps/web/tests/api-client.test.ts` (6 tests); `tests/e2e/20-step-up.spec.ts` (5 tests, axe-clean) |
| 5 | Mutation checks (middleware removed from one route; expiry disabled), each shown failing then restored | `docs/STEP_UP_PROGRESS.md` |
| 6 | Tests | 1709 API tests, 259 web tests, full Playwright suite (221 tests) re-run clean on a fresh database |

### Open items (no code yet)
- [ ] Author notice / withdrawal window before direct publication. Today the paper goes straight to production, where the
  author cannot request withdrawal.
- [x] Intermittent, one-off flakes on a full fresh-database Playwright run. Addressed by Polish batch 1
  item 4 (below): `16-submission-stages.spec.ts`'s sorting assertion was a real root-cause bug (a
  direct-publication badge's text bleeding into the same cell as the sorted paper code), now fixed and
  verified clean (`14-evaluator-slots.spec.ts` had the identical bug, also fixed); `03-portal-entry-pages.spec.ts`
  and `04-accessibility.spec.ts` were re-run in isolation and found already clean, needing no change.
  `paper-placement-audit.test.ts`'s 30s-timeout-under-full-suite report and an `e2e 19-conference` login
  timeout report could **not** be reproduced in three full-suite/isolated runs each — left open, named
  honestly rather than papered over; see `docs/POLISH_PROGRESS.md` item 4.
- [x] The step-up rate limit (`ADMIN_2FA_MAX_FAILED_PER_IP`) keyed on IP alone, so administrators behind one
  NAT/VPN could share a lockout budget. Resolved by Polish batch 1 item 1: the step-up verify route is now
  limited by **both** `userId` and IP independently (both must be under their own cap); see
  `docs/POLISH_PROGRESS.md` item 1.
- [ ] CI must fetch full git history (not a shallow clone) for `tests/migration-order.test.ts` to mean anything —
  on a shallow clone, every migration folder fails the "found in git history" check before the ordering
  comparison even runs, so the guard would need to be skipped or the clone depth changed in the CI config.
- [x] Eight of the candidate routes from the 2026-11-29 read-only audit were added to the recent-2FA step-up
  gate on 2026-11-30: `POST /admin/2fa/recovery-codes`, `POST .../users/:id/reactivate`,
  `POST /admin/evaluators/invite`, `POST .../evaluator-applications/:id/approve`,
  `POST .../papers/:id/decisions/override`, `POST .../archive/issues/:id/close`,
  `POST .../archive/volumes/:id/close`, `GET /admin/audit-logs/export`. See `docs/STEP_UP_PROGRESS.md` for the
  exact test counts and the mutation check.
- [ ] The rest of that audit's candidates are deliberately left uncovered — routine editorial actions, not
  gated this round: `DELETE .../archive/volumes/:id`, `DELETE .../archive/issues/:id`,
  `DELETE .../conferences/:id/tracks/:id`, `DELETE .../conferences/:id/files/:id`,
  `DELETE .../archive/issues/:id/articles/:id`, `DELETE /admin/evaluators/invitations/:id`,
  `POST .../evaluator-applications/:id/reject`, `POST .../papers/:id/decisions` (the first, non-override
  decision), `POST .../papers/:id/withdrawal`, `POST .../papers/:id/desk-screening`,
  `POST .../conferences/:id/reopen-submissions`, `POST .../conferences/:id/close-submissions`,
  `POST .../conferences/:id/deadline-extensions`, `POST .../conferences/:id/deadline-extensions/:id/revoke`,
  `PATCH /admin/conferences/:id`. Admin account creation has no HTTP route at all (bootstrap CLI only), so
  nothing to gate there. Full detail: `docs/STEP_UP_PROGRESS.md`.

### Polish batch 1 — done (2026-12-09)
A separate owner task, not a design-approved feature phase. Full detail, mutation table and gate
numbers: `docs/POLISH_PROGRESS.md`.

| # | Item | Status |
|---|---|---|
| 1 | Step-up rate limit by both user and IP | Done |
| 2 | Change password / change e-mail (signed-in); `/account-security` page | Done. **Deviation flagged**: required two migrations despite the task saying none should be needed — reusing the existing `AuthToken` single-use pattern for the e-mail-change link needed one nullable column to carry the pending new address; see `docs/POLISH_PROGRESS.md` item 2 for the full reasoning |
| 3 | Dependency audit: smallest safe upgrades | Done. Advisories 22 → 14; the remaining 14 all trace to four packages that only resolve via a major bump (`vitest`, `eslint`, `react-router-dom`, `zod`), left alone per instruction |
| 4 | Flaky test root causes | Partly done: the `SubmissionsList`/DirectBadge text-pollution bug (14-evaluator-slots, 16-submission-stages) found and fixed at the root; 03/04 confirmed already robust. `paper-placement-audit.test.ts` and `19-conference`'s login timeout could not be reproduced in this environment — named, not silently retried away |
| 5 | Docs reconciliation | This pass: this file, `ARCHITECTURE.md`, `DATABASE_DESIGN.md`, `PRODUCT_REQUIREMENTS.md`, `PROJECT_HANDOFF.md` §6–§8 |

### Known limits (carried forward)
- axe has not scanned wizard steps 1–3, the "Add author" modal or the evaluator scorecard; the paper-detail page, wizard step 4,
  the decision studio and the assignment dialog were scanned in D1. No manual screen-reader pass has been done.
- Eligibility, benefits and FAQ wording on `/become-an-evaluator` is a draft for the editorial office to confirm.
- Rate-limit counters live in process memory (single instance). `/auth/refresh` allows 60 per IP per 15 minutes by default
  and every page load uses one, so offices behind one NAT address should raise `REFRESH_RATE_LIMIT_MAX`.
- The 90-day re-application cool-down is a default; applicant-data retention and erasure are not defined.
- Docker, CI, Redis rate limiting, S3 storage, backups and structured logging do not exist yet (Phase E). (Admin TOTP 2FA and recent-2FA step-up are already built — see D2 pair 1 and "Recent-2FA step-up" above; what's missing for Phase E is the *infrastructure* items only.)

## 3. Prompts

Paste one at a time; approve each phase before the next.

### Prompt A — Secure, verify, re-baseline (done)
Read AGENTS.md, README.md, docs/PRODUCT_REQUIREMENTS.md and this file. Follow the AGENTS.md protocol. Execute Phase A only:
(1) show `git status`, propose atomic phase-scoped commit groups, wait for approval, commit, create a backup branch;
(2) run typecheck, lint, API and web tests and `npm run e2e`, reporting exact results; (3) audit every module and page and
write `docs/PHASE_5_TO_8_AUDIT_REPORT.md` with each of the 17 business rules VERIFIED / PARTIAL / MISSING with file and
test evidence; (4) fix production config guards, upload error mapping and limits, hard-coded identities and any
download/RBAC gaps, with supertest tests on the real routers; (5) reduce `any`, then run Prettier in one isolated commit;
(6) update the README and merge the API contracts and phase numbering. No new features. End with a pass/fail table and stop.

### Prompt B — Prove the peer-review workflow (done)
Read `docs/PHASE_5_TO_8_AUDIT_REPORT.md` and AGENTS.md. Execute Phase B only: close every PARTIAL or MISSING item in the
peer-review lifecycle (screening, slot 1/2 assignment, conflicts of interest, accept/decline, blinded evaluator download bound
to the round's version, six 1–5 scores, confidential vs author-visible comments, submit/lock, decisions, override with a
20+ character reason and history, revisions v2+ and round 2, withdrawal, publication gate in service and database, archive,
citations, notifications, reminders, audit-log viewer). Backend enforces everything; evaluators never see author identity or
the original file; authors never see reviewer identity or confidential comments; evaluator 1 cannot see evaluator 2 before
submitting. Add tests for cross-reviewer blindness, DTO leaks, state transitions and transactions, and extend Playwright to
the full journey including round 2. Stop for approval.

### Prompt C — Role portals and evaluator onboarding (done)
Read AGENTS.md and the audit report. Execute Phase C only. (1) Separate entry pages on one backend: `/author/login` and
`/author/register`; `/evaluator/login` and `/evaluator/accept-invitation`; `/admin/login` (no register link, not linked from
public pages, `noindex`). The server rejects a valid account of the wrong role with a generic error. Keep tab-sync, CSRF and
refresh rotation. Admin login gets stricter rate limits and audit entries. (2) Public page `/become-an-evaluator` with
benefits, eligibility, process, FAQ and an application form (name, e-mail, affiliation, discipline, keywords, ORCID, CV
upload, no-conflict declaration), an `EvaluatorApplication` model with a migration, Zod validation, rate limiting, CV through
the private-file pipeline and a confirmation e-mail. (3) Admin queue: approve creates the existing evaluator invitation and
e-mails it; reject sends a polite e-mail; audit every action; evaluators still cannot self-register. (4) Redesign the public
landing page and navigation for the three audiences, WCAG AA and responsive. (5) Tests: wrong-role login rejection,
application abuse limits, approval-to-invitation flow, and a Playwright journey (apply, admin approves, accept invitation,
evaluator logs in). No fake data. Stop for approval.

### Prompt D1 — Reviewer and author tools (built; awaiting approval)
Phase C is approved. Execute Phase D1 only, one feature at a time (plan, implement, test, short report).
Reviewer: expertise/profile page, availability toggle, workload view, deadline reminders, review history, downloadable review
certificate (PDF), admin-only quality rating (never visible to authors), keyword-based evaluator suggestions for admins
(excluding conflicts and the authors' affiliations).
Author: pre-submission checklist, revision comparison view (version 1 vs 2 metadata and response letter), downloadable decision
letter PDF, status timeline. ORCID sign-in and similarity checking are OPTIONAL: design them behind adapter interfaces and wire
a real provider only if credentials are supplied; never fake results.
Keep double-blind rules: no feature may reveal reviewer identity to authors or author identity to evaluators. Add migrations,
tests and DTO-leak tests. Stop for approval.

### Prompt D2 — Admin and platform tools (not started)
Phase D1 is approved. Execute Phase D2 only, one feature at a time.
Admin: analytics dashboard (turnaround, acceptance rate, reviewer load), bulk assignment, editable e-mail templates, journal
settings, volume/issue builder, audit-log filters and CSV export, user management (deactivate, role-safe).
Platform: TOTP two-factor authentication mandatory for admins, dark mode, global search with role-safe results, real-time
notifications (SSE) on top of the existing inbox, public journal site with RSS and citation export.
Every endpoint role-checked on the backend, audited and tested. Extend Playwright. Stop for approval.

### Prompt E — Production readiness (not started; formerly "Prompt C" in the original roadmap)
Phase D is approved. Execute Phase E only: (1) verify blinded-file metadata sanitisation for PDF and DOCX with tests and wire the
scanner hook; (2) Redis-backed rate limiting, secure cookie and proxy configuration, an admin MFA proposal, an `npm audit`
review; (3) multi-stage non-root Dockerfiles, docker-compose and GitHub Actions CI running typecheck, lint, tests and
Playwright; (4) backup/restore runbook, structured logging, readiness and liveness probes, an optional S3 storage adapter
behind the existing storage interface; (5) load smoke test and responsive/accessibility checks; (6) final docs and release
checklist. Verify that a fresh clone builds and runs from the README, with evidence for each item. Stop for sign-off.

# PROJECT HANDOFF — Journal Submission, Peer Review & Publication Management System

Written 2 December 2026 for the owner (Sanjai S) so that ANY future engineer or AI model can continue and finish
this project, even years later. Read this whole file first, then the "Starter prompt" at the bottom.
Sections 6, 7 and 8 were refreshed 9 December 2026 (evaluator continuity and Polish batch 1); the rest is as
originally written.

How to use: paste this file (or the Starter prompt plus a path to this file) as the first message to a new AI
session that has access to the repository. The repository is the source of truth. This file is the map.
If this file and the repository disagree, the repository (AGENTS.md, code, docs/) wins; then tell the owner.

---------------------------------------------------------------------------------------------------------

## 1. What the product is

A full-stack web application that runs the complete academic-paper lifecycle: author registration and
manuscript submission, administrator screening, assignment of two independent evaluators, DOUBLE-BLIND peer
review, editorial decisions, revisions and re-review, acceptance, production, and publication. It replaces
manual e-mail-based journal operations. Three portals: Author, Evaluator, Admin/Editor.

It also supports CONFERENCES (call for papers, tracks, Program Committee review, batch release of accept/reject
decisions). Conference proceedings were DROPPED by the owner. Payments are deferred (section 9).

The product is being generalised from one journal to N journals (admin creates journals; Journal > Volumes >
Issues > published articles, plus Online First per journal).

Treat it as a production-oriented publishing platform handling unpublished intellectual property, not a college
CRUD project: strict phase gates, verified security boundaries, reproducible test evidence.

## 2. Stack (verify against package.json and the lockfile; versions drift)

- Monorepo, npm workspaces: apps/api, apps/web, packages/shared-types. REST API under /api/v1.
- Frontend: React + TypeScript + Vite + Tailwind CSS + TanStack Query. React Router.
- Backend: Node.js + Express + TypeScript (strict) + Zod validation.
- Database: PostgreSQL + Prisma ORM (migrations in apps/api/prisma/migrations, hand-named, applied with
  `prisma migrate deploy`). Three databases are used: journal_db (dev), journal_test_db (API tests),
  journal_e2e_test_db (Playwright).
- Auth: Argon2id passwords, short-lived JWT access tokens (15 min), HttpOnly refresh cookies (7 days) with
  rotation and replay detection (session-family revocation), RBAC, CSRF + Origin validation, database-backed
  session validation, recent-2FA "step-up" (section 5.4).
- Files: private storage outside the web root, random UUID keys, signature/structure validation, authenticated
  and authorised downloads. Evaluators only ever get the blinded file.
- Tests: Vitest (API unit + integration), Supertest, Playwright (end to end), web tests (Vitest). TypeScript
  strict. ESLint. Prettier.
- Node was v22 when this was written.

## 3. Roles

- AUTHOR: public registration with e-mail verification; manages profile, drafts, coauthors; uploads original and
  blinded manuscripts; submits; tracks status; uploads revisions; sees decisions and author-visible comments.
- EVALUATOR / REVIEWER: invitation only; accepts/declines; downloads blinded manuscript; submits six scores
  (1-5: originality, technical quality, methodology, results analysis, writing, references), confidential
  comments for editors, comments for authors, and a recommendation (Accept, Minor, Major, Reject).
- ADMIN / EDITOR: privately provisioned; screens, desk-rejects, assigns exactly two independent evaluators,
  monitors reviews, reads confidential feedback, makes the FINAL decision (evaluators only recommend), manages
  users/invitations/journals/conferences/publication, views reports and the audit log.

## 4. Authoritative documents inside the repository (read in this order)

1. AGENTS.md: the project rules, including the 17 numbered business rules (blind review, Rule 14 publication
   gate, etc.), sections 3.4 (conference), 3.5 (conference review), 3.6 (multi-journal). AUTHORITY.
2. docs/COMPLETION_ROADMAP_AND_PROMPTS.md: roadmap and prompt history (reconciled 9 December 2026 — multi-journal,
   evaluator continuity and Polish batch 1 all marked done; the stale "Phase D2" grouping retired).
3. docs/MULTI_JOURNAL_DESIGN.md (about 800 lines) and docs/MULTI_JOURNAL_PROGRESS.md: the multi-journal design
   and per-chunk records (mutation tables, gates, deviations).
4. docs/CONFERENCE_DESIGN.md, CONFERENCE_PROGRESS.md, CONFERENCE_REVIEW_DESIGN.md, CONFERENCE_C3_PROGRESS.md.
5. docs/STEP_UP_DESIGN.md, STEP_UP_PROGRESS.md; ARCHIVE_SETTINGS_DESIGN.md;
   EDITORIAL_DIRECT_PUBLICATION_DESIGN.md.
6. docs/API_CONTRACT.md: every route; a contract test checks it against the real router (230 routes at chunk 3).
7. Older phase reports (PHASE_3F_*, PHASE_4_*, PROJECT_STATUS_REPORT.md): history only.
7a. docs/SECURITY_REVIEW.md: the security review pass (base `f08451e`) — threat model, findings table
   (severity/evidence/status/test), the react-router-dom 7 upgrade attempt and revert, the zod 4 deferral
   plan, and a "before go-live" checklist. Read before touching auth, authorization, validation, or
   dependency versions.
8. docs/ARCHITECTURE.md, DATABASE_DESIGN.md, PRODUCT_REQUIREMENTS.md: each got a concise "what changed since
   this was written" section added 9 December 2026 (multi-journal, conferences, step-up, evaluator continuity).
   Their original body sections are historical and were not otherwise rewritten — still verify specifics against
   the schema and code, not against the older prose.

## 5. Key technical decisions and patterns (why the code looks the way it does)

### 5.1 Double-blind review
Evaluators receive only the blinded file; originals are never exposed. Authors never learn evaluator identity.
Confidential evaluator comments reach only editors. An evaluator cannot see the other's review before submitting
their own. These are enforced in the backend with leak tests; frontend hiding is never relied on. The
"blinded manuscript prepared" confirmation is enforced by the backend, not just a checkbox.

### 5.2 Status machine and three-layer guard for conference papers
Paper.submissionTarget is JOURNAL or CONFERENCE. Manuscript status transitions are controlled by backend rules.
Conference papers are protected in three layers: assertJournalWorkflow / conference-guard.ts, the
CONFERENCE_ALLOWED_STATUSES list in paper-status.service.ts, and the DB trigger trg_guard_conference_paper_status.

### 5.3 Conference model
Per-conference paper codes (advisory-lock counter, e.g. ICAI27-0001). ConferenceCommitteeMember is a per-
conference Program Committee roster; assignment only from ACCEPTED members; chair-conflict check through the
shared ConflictService. Explicit "start review" moves SUBMISSIONS_CLOSED to IN_REVIEW.
ConferenceDecision is ACCEPT/REJECT only, with a current-decision partial unique index and an override chain.
RECORDING a decision changes nothing else (no Paper row, no notification, no e-mail). BATCH RELEASE
(ConferenceReleaseService) needs recent step-up, a blocker checklist (every live paper needs a current decision),
runs in ONE all-or-nothing transaction, stamps releasedAt BEFORE transitioning papers, creates in-app
notifications inside the transaction, and queues e-mails in an outbox (claim-before-send, failed/stuck rows
listed with retry). Released decisions are immutable (DB trigger). Only ACCEPTED/REJECTED with a matching
released decision is permitted by the DB trigger.

### 5.4 Recent-2FA step-up
UserSession.stepUpVerifiedAt, requireRecentStepUp (300 s), error 403 STEP_UP_REQUIRED, and the web client
automatically opens a modal and retries (apiRequest / authenticatedFetch / apiDownload). Applied to sensitive
admin routes (about 20), including journal archive/unarchive/delete and conference release.

### 5.5 LOCK ORDER RULE (a real deadlock was found and fixed)
Lock the CHILDREN before the PARENT: Paper rows first, then the Conference (or Journal) row. Any new transaction
that touches both must follow it. See MULTI_JOURNAL_DESIGN.md section 11.

### 5.6 Multi-journal design (AGENTS.md 3.6)
Journal entity (slug and shortName unique, immutable once referenced), JournalSubjectCategory (per journal),
Volume.journalId with unique(journalId, number), Issue.journalId (denormalised, composite FK to its Volume),
Paper.journalId (required for JOURNAL, NULL for CONFERENCE, CHECK chk_paper_journal_target),
Paper.requestedIssueId (composite FK; journal papers only; a REQUEST, never a booking), Paper.subjectCategoryId.
Paper codes per journal via JournalCodeService (advisory lock keyed by journalId; default journal shortName JRN so
old JRN-YYYY-NNNN codes continue). shortName is uppercase letters/numbers only, so code prefixes cannot overlap.
No "transfer paper between journals" feature (withdraw and resubmit). All admins manage all journals. The
evaluator pool is global. An archived journal accepts no submissions but keeps its public archive. Public pages
are scoped by journalId through required parameters (visibility.ts) with a static test that fails if any call
omits it. Old bare public URLs alias the default journal; per-journal routes live under /journals/:slug.
Decisions: default journal slug "journal", shortName "JRN"; old free-text subjects are not migrated.

### 5.7 Migration practice
Hand-named migrations that sort after the latest (check `date -u`), applied with `migrate deploy`; two-step
add-nullable / backfill / then constrain; a migration-order guard test (needs FULL git history in CI);
take a pg_dump before migrating any database with real data.

### 5.8 Testing practice (this is what kept quality high; keep doing it)
- Exact test counts reported every time. `prettier --check .` over the WHOLE repo (changed-files-only once let
  7 unformatted files through).
- MUTATION CHECKS for security/secrecy/concurrency work: deliberately break the code, show the test FAIL,
  restore with `git checkout --`, confirm clean. A mutation not seen failing is NOT caught: fix the test.
- Concurrency tests are deterministic: two transactions, polling pg_stat_activity, never sleeps.
- Leak tests seed a second journal / other-role users and assert exact response keys (DTO exact-key tests).
- Test helpers: TRUNCATE ... CASCADE on User wipes Journal through the foreign key, so helpers (db.ts,
  tests/e2e/prepare-env.ts) recreate the default journal. NEVER run a bare TRUNCATE on a real database.
- Full Playwright on a fresh database at the end of a feature; targeted specs while working.

## 6. STATUS as of 9 December 2026 (verify with `git log`)

DONE, approved and committed (nothing pushed since the 25 Nov backup; local main about 107 commits ahead of origin):
- Journal core, archive settings, editorial direct publication (Rule 14: peer-reviewed path OR editorial direct).
- Recent-2FA step-up.
- Conference C1-C3c: core, submission, screening, Program Committee, reviewing, decision recording and secrecy,
  batch release with outbox, concurrency close-out.
- Multi-journal, all 5 chunks (base commit for this section: `d4514dd`):
  - Chunk 1 (schema + migration + backfill), chunk 2 (public scoping + leak tests, 6 mutation checks),
    chunk 3 (admin journal CRUD, subject categories, JournalCodeService, settings repointed at Journal, queue
    filter, archived-journals public section; 7 mutation checks).
  - Chunk 4 (author-facing: the two separate submission forms, journal Paper Position step, editor-
    confirmed placement audit, zero-active-subject-category warning on admin and author UI). 8 commits: 5614339,
    3350229, 32d35a8, acacc14, 1eeaf5b, 109393b, f14b82f, e2155fc. 8 mutation checks (a-h) all shown failing then
    restored (see docs/MULTI_JOURNAL_PROGRESS.md). Along the way, found and fixed a real gap: `moveToProduction`'s
    own issue picker placed papers without the placement audit `ContentsService.add` wrote (109393b).
  - Chunk 5 (retire `JournalSettings` for good). 3 commits: 8275be8 (decision letters and review
    certificates were naming the platform default journal/conference, not the paper's own — fixed with a shared
    `resolvePaperBrandName()` helper), 04b68db (field-parity verified by query, `pg_dump` taken, then ONE hand-named
    migration `20261208083000_drop_journal_settings` dropped the table; deployed to all three databases), b3c70d2
    (AGENTS.md §3.6 finalised).
  Last full numbers (chunk 5): API 91 files / 2034 tests, web 33 files / 271, contract 5/5
  with 234 routes, Playwright two fresh-DB runs (237+1 flake+7 blocked, then 240+1 flake+4 blocked — each flake a
  different, previously-unseen spec; both reproduced only under full-suite parallel load and passed cleanly on an
  isolated fresh-DB rerun, so neither is a regression), 30 migrations, latest migration
  20261208083000_drop_journal_settings.
- **Evaluator continuity** (requirement 2 — §7.2's old entry; now shipped), all 3 chunks (base commit for this
  section: `4d5c543`). Design: `docs/EVALUATOR_CONTINUITY_DESIGN.md`. Owner decisions A/B/C (ready-to-publish
  advisory only, no sight of earlier rounds' reports, 3-round cap) confirmed as proposed and built exactly as
  specified.
  - Chunk 1: schema (`ReviewPanelMember`), migration, backfill script.
  - Chunk 2: services/routes — continue-with-panel, vacant-slot handling on an unavailable evaluator, the 3-round
    cap, `endReview` with step-up and an open-reviews confirm gate; 21 mutation checks (a–u), including a close-out
    pass that strengthened 4 coverage gaps a first build log had left open.
  - Chunk 3: UI (`ContinuePanelDialog`, readyToPublish banner/badges, End Review flow, a continuity indicator on
    the submissions table), full e2e journey (`tests/e2e/22-evaluator-continuity-journey.spec.ts` — round 1 →
    round 2 continuity with a vacant-slot replacement → round 3 hitting the cap → decision-letter download proving
    only the downloading evaluator's own comment is present → a conference paper proving no continuity UI ever
    appears there → step-up/open-reviews gates on End Review), accessibility coverage, 5 more mutation checks (v–z).
  Final numbers (chunk 3): API 97 files / 2104 tests, web 38 files / 287 tests, full Playwright suite on a fresh
  DB run twice — 264/264 passed both times, zero flakes. One pre-existing flake named during this work (unrelated
  to continuity): `paper-placement-audit.test.ts` timing out under full-suite load — carried into Polish batch 1
  below, still unreproduced there.
- **Polish batch 1** (base commit `4d5c543`, the same base evaluator continuity closed on). Full detail, mutation
  table, advisory counts and gate numbers: `docs/POLISH_PROGRESS.md`.
  - Item 1: step-up rate limit now keyed by **both** userId and IP (independently), not IP alone. Commit `164b96c`.
  - Item 2: change-password and change-e-mail for any signed-in role, plus a shared `/account-security` page.
    **Deviation, flagged plainly**: this needed two migrations despite the task instructing "should need none;
    if it does, stop and ask first" — reusing the existing `AuthToken` single-use pattern for the e-mail-change
    link (as the task also explicitly asked for) required one new nullable column to carry the pending new
    address; the alternative (a parallel token table) seemed a larger departure from "reuse the existing pattern."
    Commits `6e6ea8f`, `fac75b8`, `c8b0fe7`.
  - Item 3: dependency audit — `npm audit` advisories 22 → 14 via `@typescript-eslint/*` bumps and scoped
    `overrides` (cross-spawn, ws, and minimatch only under `typescript-estree`); the remaining 14 all trace to
    four packages that only resolve via a major bump (vitest, eslint, react-router-dom, zod), left alone per the
    task's explicit instruction. Commit `ac39b5b`.
  - Item 4: flaky-test root causes, not retries. Found and fixed a real bug — `SubmissionsList`'s paper-code cell
    also held the `DirectBadge`'s text, which bled into two e2e specs' (`14-evaluator-slots`, `16-submission-stages`)
    exact-equality sort assertions whenever an editorially-direct-published paper was visible; scoped a
    `data-testid="paper-code"` to fix it, and fixed an unrelated accessibility regression (missing `aria-label`)
    the same verification pass turned up on the new Navbar link from item 2. `paper-placement-audit.test.ts`'s
    30s-timeout report and an `19-conference` login-timeout report could not be reproduced in three runs each —
    named honestly, no code changed for either. Commit `6adc11e`.
  - Item 5: this doc reconciliation pass (this file's §6–§8, `docs/COMPLETION_ROADMAP_AND_PROMPTS.md`,
    `docs/ARCHITECTURE.md`, `docs/DATABASE_DESIGN.md`, `docs/PRODUCT_REQUIREMENTS.md`).
- **Security review pass** (base `f08451e`). Full detail: `docs/SECURITY_REVIEW.md`.
  - Area A (authorization): a real gap — `startScreening`/`deskScreen` and `renderDecision`/
    `overrideDecision`/`startEditorOnlyRound` never checked `ConflictService.assertAdminNoConflict`,
    unlike their sibling paths, so a conflicted admin could screen or decide on their own paper.
    Fixed, with 7 new mutation-proven tests. Commit `0936ef7`.
  - Area B (authentication): registration revealed whether an e-mail was already taken (409 vs 201).
    Fixed to return an identical success shape either way, notify the real account owner, and create
    nothing. Commit `73d4d64`.
  - Area C (input/output): several Zod schemas (the shared `uuidSchema`/ORCID helper, plain e-mails,
    2FA codes, datetime/ISSN/DOI/acronym fields, and `evaluatorIds`/`specializations`/`scores` arrays)
    had no explicit upper bound. Fixed, plus a new shared walker (`src/utils/zod-bounds.ts`) and a test
    that fails the build if a future schema adds an unbounded field. Raw-SQL, path-traversal, SSRF,
    XSS, CSV/e-mail-header injection, open-redirect and upload/zip-bomb surfaces were all reviewed —
    no other fix needed. Commit `b96977c`.
  - Area F (dependencies): react-router-dom 7 upgrade attempted and **reverted** — it reliably breaks
    `AdminPapersPage`'s URL-filter checkbox interaction (confirmed by isolated 3× runs on both
    versions); the open-redirect/ReDoS advisory it would have fixed is otherwise mitigated by a new
    allow-list regression test (commit `59fbc78`) and this app's own usage pattern (no user-controlled
    redirect target ever reaches `navigate()`/`<Link>`). zod 3→4 deferred (29 files touch `zod`
    directly, over the "~15 files, fully mechanical" bar) — plan in `docs/SECURITY_REVIEW.md`.
  - Areas D/E/G: reviewed directly (headers, secrets scan of the working tree and full git history,
    the `AuditLog` append-only trigger's existing attack test) — no fix needed; two honest gaps
    documented rather than built (cache-header/robots re-check not done this pass; no data-retention
    or account-deletion feature exists at all).

## 7. REMAINING WORK, in order, with full requirements

### 7.1 (done — multi-journal chunks 4 and 5 shipped; see §6).

### 7.2 (done — evaluator continuity, all 3 chunks shipped; see §6).
Owner decisions A/B/C were confirmed as proposed and built: (A) ready-to-publish is a recommendation
only, the admin still decides; (B) evaluators do not see the other's earlier-round reports; (C) a
3-round cap, then the admin must accept or reject outright.

### 7.3 (done — Polish batch 1, all 5 items; see §6, `docs/POLISH_PROGRESS.md`).
One item inside it stayed open rather than being forced closed: the author notice/withdrawal window
before direct publication needs an owner decision (see §11) and was not built; two flaky-test reports
(`paper-placement-audit.test.ts`, an `19-conference` login timeout) could not be reproduced and were
named rather than silently retried away. Both carry forward to §7.5/§11 below. Measuring real SMTP
latency was not attempted this round either — still carried forward.

### 7.4 PHASE E, production readiness (the project is not deployable before this)
Dockerfile(s), CI (checkout with fetch-depth 0 so the migration-order guard works), Redis-backed rate limiting,
automated backups plus a tested restore, structured logging, production file storage, hosting choice (OWNER
DECISION), production admin provisioning, secrets management, HTTPS, security headers review.

### 7.5 After first deployment (additive)
Editable e-mail templates per journal, bulk evaluator assignment, global search, real-time notifications,
dark mode.

### 7.6 PAYMENTS (saved for last; project doc payments-deferred-plan.md)
Razorpay. Five owner decisions needed first: what is charged, payee, international authors, refund/waiver
policy, receipts or GST invoices.

### 7.7 Deferred or dropped
Conference C4 (camera-ready, registration, presentation) is deferred (conference-phase-c4-deferred.md).
Conference C5 (proceedings) was DROPPED by the owner on 2 Dec 2026. Do not build it.

## 8. Known limits and risks

- `tests/e2e/16-submission-stages.spec.ts` and `tests/e2e/14-evaluator-slots.spec.ts`'s sorting
  assertions had a real root-cause bug (a direct-publication badge's text bleeding into the sorted
  paper-code cell) — fixed in Polish batch 1 item 4. `03-portal-entry-pages.spec.ts` and
  `04-accessibility.spec.ts` were re-checked and are already robust (unique stamped data per spec).
  Two other flaky reports — `paper-placement-audit.test.ts`'s 30s-timeout-under-full-suite, and an
  `19-conference` login timeout — could **not** be reproduced in three runs each in this environment;
  still open, with no known root cause.
- No Dockerfile, CI or Redis yet. No TOTP key rotation. PDF scripts beyond Latin, Greek, Polish, Tamil, Chinese
  untested. `npm audit`: 14 advisories remain, all tracing to four packages that need a major-version bump
  (vitest, eslint, react-router-dom, zod). react-router-dom 7 was attempted and reverted in the security
  review pass (breaks `AdminPapersPage`'s URL-filter interaction); zod 4 deferred (29 files). See
  `docs/SECURITY_REVIEW.md` for exploitability assessment and an upgrade plan for each.
  Dark mode unbuilt.
- No account-deletion, data-export (DSAR) or retention-expiry feature exists anywhere — a product decision
  still to be made, not a bug (`docs/SECURITY_REVIEW.md`, G-3/G-4).
- The migration-order guard test needs full git history.
- In chunk 3, two service checks (referenced-journal delete, identity change) were only caught by DB
  constraints (a raw 500 instead of a clean 409): chunk 4 was told to fix this; verify.
- The step-up IP-only rate-limit risk (several admins behind one NAT sharing a lockout budget) is resolved —
  it is now keyed by both userId and IP independently (Polish batch 1 item 1).
- `JournalSettings` no longer exists (table dropped in multi-journal chunk 5); nothing in this document or
  the schema still depends on it.

## 9. How work is done here (the control loop; keep it)

The owner builds with an AI coding assistant (Claude in VS Code) and uses a second AI chat to plan, write prompts,
and REVIEW. Loop: (1) the planner writes a precise, chunked prompt; (2) the owner pastes it into the coding
assistant; (3) the coding assistant reports commits, gate numbers, mutation table; (4) the reviewer VERIFIES by
reading git log, diffs, progress docs and code (not just trusting the report); (5) approve, or send a close-out
prompt; (6) next prompt. Prompts are chunked and committed with progress files because the owner hits usage limits
(5-hour windows); every chunk must be independently committable and resumable.

Prompt template that works: Task header + design reference; Decisions (final); Working rules; Build (exact
scope, DTO keys, error behaviours); Tests (matrix); Mutation table (break -> which test must catch it); Gates;
Commits (feat, tests, mutation hardening, progress doc); Report format (hashes, counts, mutation table,
deviations, open questions); "do not push".

Reviewer checklist each time: counts reconcile with the previous report; every required mutation shown failing;
leak/secrecy tests exist for any new read path; migrations hand-named and safe; API_CONTRACT updated in the same
commit as routes; lock order respected; prettier repo-wide; no secrets in commits; nothing pushed.

Standing owner rules: NO git push without the owner's approval (the owner pushes). Keep credentials, tokens and
private manuscript files out of the repo and out of chats. The GitHub repository must stay PRIVATE. Concise
answers; end replies with one line stating what was skipped and the risk.

## 10. BACKUP AND RESTORE (do this now; repeat after each chunk)

1. Git: the local repository is ahead of GitHub by about 63 commits. Push to a backup branch (origin/main on
   GitHub is an unrelated README-only commit): `git push origin main:refs/heads/backup/journal-main-2026-12-02`.
   Make that backup branch GitHub's default branch. Repository must be PRIVATE.
2. Offline copy: `git bundle create journal-$(date +%F).bundle --all`.
3. Database (dev data, if it matters): `pg_dump -Fc journal_db -f journal_db-$(date +%F).dump`.
4. Manuscript storage folder (`storage/` in the repo root, gitignored): copy or tar it. Never commit it.
5. Secrets: .env files are NOT in git. Store them separately in a password manager. Without them the app cannot
   run (database URL, JWT secrets, SMTP, cookie keys, any encryption keys such as the 2FA/TOTP secret key).
   LOSING THE TOTP ENCRYPTION KEY LOCKS OUT ALL 2FA USERS.
6. Encrypt the second copy and keep it on a different disk or cloud: put the bundle, dump, storage tarball
   (never the .env in the same archive) in a tar and encrypt with gpg or age.
7. RESTORE TEST (do it once, it proves the backup works): clone from the bundle into a new folder; `npm ci`;
   create an empty Postgres database; `pg_restore -d <new db> journal_db-<date>.dump`; copy .env; run
   `npx prisma migrate status` and the test suites.
8. Commit this file into the repo as docs/PROJECT_HANDOFF.md and push with the backup branch.

## 11. Open owner decisions

- Hosting target (before Phase E). Author notice/withdrawal window before direct publication (still pending —
  not built in Polish batch 1).
- Five payment decisions (when payments start).

Resolved since the last version of this section: Requirement 2's A/B/C (confirmed as proposed, built — §6, §7.2);
step-up rate limit per user + IP (built — §6, §7.3).

## 12. STARTER PROMPT (paste this to a new AI together with this file)

You are taking over an in-flight, security-sensitive full-stack project, the Journal Submission, Peer Review &
Publication Management System, described in PROJECT_HANDOFF.md (attached or at docs/PROJECT_HANDOFF.md). The repo
is the source of truth. Do these in order and do not write code until step 5:
1. Read AGENTS.md fully (the 17 business rules are law), then docs/MULTI_JOURNAL_DESIGN.md,
   docs/MULTI_JOURNAL_PROGRESS.md, and PROJECT_HANDOFF.md sections 5 to 9.
2. Run `git status`, `git log --oneline -30`, and `git diff --stat`. Compare with section 6 of the handoff and tell
   me exactly where the repository actually is (what is committed, what is uncommitted, what is unverified).
3. Install dependencies, confirm the three databases exist, run `prisma migrate status` on each, and run typecheck,
   lint, `prettier --check .`, the API tests, the web tests, and the contract test. Report real numbers. Do not
   assume anything passes.
4. Sections 7.1–7.3 (multi-journal, evaluator continuity, Polish batch 1) are all done — see section 6 for what
   shipped and section 11 for what still needs an owner decision. Continue with section 7.4 (Phase E) onward,
   or with any open item named in section 8 or 11, as the owner directs.
5. Work in small committed chunks with a progress file; follow the testing practice in section 5.8 (exact counts,
   mutation checks shown failing then restored, deterministic concurrency tests, leak tests); never push; never
   commit secrets; keep double-blind guarantees fail-closed; update docs/API_CONTRACT.md in the same commit as route
   changes; follow the lock-order rule and the migration practice.
6. If any requirement is ambiguous, ask me before building; if the repo contradicts this handoff, trust the repo
   and tell me.

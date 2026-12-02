# PROJECT HANDOFF — Journal Submission, Peer Review & Publication Management System

Written 2 December 2026 for the owner (Sanjai S) so that ANY future engineer or AI model can continue and finish
this project, even years later. Read this whole file first, then the "Starter prompt" at the bottom.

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
2. docs/COMPLETION_ROADMAP_AND_PROMPTS.md: roadmap and prompt history (partly stale after multi-journal).
3. docs/MULTI_JOURNAL_DESIGN.md (about 800 lines) and docs/MULTI_JOURNAL_PROGRESS.md: the multi-journal design
   and per-chunk records (mutation tables, gates, deviations).
4. docs/CONFERENCE_DESIGN.md, CONFERENCE_PROGRESS.md, CONFERENCE_REVIEW_DESIGN.md, CONFERENCE_C3_PROGRESS.md.
5. docs/STEP_UP_DESIGN.md, STEP_UP_PROGRESS.md; ARCHIVE_SETTINGS_DESIGN.md;
   EDITORIAL_DIRECT_PUBLICATION_DESIGN.md.
6. docs/API_CONTRACT.md: every route; a contract test checks it against the real router (230 routes at chunk 3).
7. Older phase reports (PHASE_3F_*, PHASE_4_*, PROJECT_STATUS_REPORT.md): history only.
8. STALE (do not trust, update when touched): docs/ARCHITECTURE.md, DATABASE_DESIGN.md, PRODUCT_REQUIREMENTS.md.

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

## 6. STATUS as of 2 December 2026 (verify with `git log`)

DONE, approved and committed (nothing pushed since the 25 Nov backup; local main about 63 commits ahead of origin):
- Journal core, archive settings, editorial direct publication (Rule 14: peer-reviewed path OR editorial direct).
- Recent-2FA step-up.
- Conference C1-C3c: core, submission, screening, Program Committee, reviewing, decision recording and secrecy,
  batch release with outbox, concurrency close-out.
- Multi-journal chunk 1 (schema + migration + backfill), chunk 2 (public scoping + leak tests, 6 mutation checks),
  chunk 3 (admin journal CRUD, subject categories, JournalCodeService, settings repointed at Journal, queue
  filter, archived-journals public section; 7 mutation checks).
  Last full numbers (chunk 3): API 85 files / 1977 tests, web 32 files / 264, contract 5/5 with 230 routes,
  Playwright 243 + 1 fixed (244 specs), 29 migrations, latest migration 20261201181500_journal_guards.

IN PROGRESS: multi-journal CHUNK 4 (author-facing: the two separate submission forms, journal paper position,
editor-confirmed placement). Four commits exist:
 5614339 feat backend, 3350229 test (endpoints, validation matrix, placement, concurrency),
 32d35a8 feat the two wizards, acacc14 test the wizards.
NOT yet done for chunk 4 (verify; the owner's report had not been reviewed): the eight mutation checks (a-h) and
their record, the chunk-3 follow-up (service-level clean 409 for referenced-journal delete and identity change),
the progress-doc commit, and gates. The working tree held UNCOMMITTED edits to tests/e2e files
(01-peer-review-lifecycle, 02-access-control, 06-round-two, 13-blinded-fail-closed, 19-conference, helpers/ui.ts),
probably updating specs to the new /author/submit/journal and /author/submit/conference routes. Review them with
`git diff` before committing; do not discard them blindly.

## 7. REMAINING WORK, in order, with full requirements

### 7.1 Finish chunk 4 (see above), then CHUNK 5
Chunk 5: verify by query that every JournalSettings field exists on the default Journal row; pg_dump first; ONE
migration dropping the JournalSettings table; remove its model/seed/helpers and unused env.JOURNAL_NAME
fallbacks; keep the static "no journalSettings reference" test; finalise AGENTS.md 3.6 (design section 9);
reconcile API_CONTRACT.md for the whole series; fix only docs made wrong by multi-journal; full gates incl. full
Playwright on a fresh DB TWICE; list any spot where one journal's data could still reach the wrong audience.

Chunk 4 spec (design section 4):
 - Two entry points on the author dashboard; routes /author/submit/journal and /author/submit/conference; no
   shared choose-venue step. Journal form: 1 Paper position (Journal active-only required; Volume optional filter;
   Issue optional, unreleased only; Subject area required, per journal) -> 2 Journal details -> 3 Authors and
   files (original + blinded) -> 4 Review and submit. Conference form: Conference and track (open calls) ->
   Paper details -> Authors and files (blinded, original, supplementary) -> Review and submit.
 - Author-facing read endpoints return exact thin DTOs (journals: id, slug, name, shortName; volumes: id,
   number, year, title; issues: id, number, title, isSpecialIssue, volumeId; categories: id, name). NEVER article
   lists, page ranges or counts: an author must not learn how full an issue is.
 - Draft save = soft checks; submit = same checks re-run inside the submit transaction. Archived journal accepts
   no drafts or submissions. requestedIssueId is a request only. Editor placement is audited as
   PAPER_PLACEMENT_CONFIRMED or PAPER_PLACEMENT_CHANGED (requested + actual ids). Owner decisions: volume/issue
   optional ("No preference, editor decides"), author picks at issue level with volume as a filter, subject areas
   per journal.

### 7.2 REQUIREMENT 2: the same evaluators follow ONE paper from start to end
(project doc: evaluator-same-paper-requirement.md). The SAME two evaluators review a paper in round 1 and every
revision round until the end. Each gives a final "ready to publish" check. The admin can decline or end the paper
at any stage. An unavailable evaluator is replaced by the admin (audited). All blind rules unchanged.
Owner decisions STILL UNCONFIRMED (proposed defaults): (A) ready-to-publish is a recommendation only; the admin
still decides, and the admin screen highlights when both say ready; (B) evaluators do NOT see the other's earlier
reports in later rounds; (C) cap of 3 review rounds, then the admin must accept or reject.
Process: short design doc first (needs the owner's A/B/C), then backend, then UI + e2e.

### 7.3 Polish batch
Reconcile the roadmap (stale Phase D2 grouping); step-up rate limit per user AND IP (currently per IP);
author notice/withdrawal window before direct publication (owner decision pending); change-password and
change-email for signed-in users; dependency upgrades (npm audit: zod, react-router); fix flaky Playwright specs
(16-submission-stages, 03-portal-entry-pages, 04-accessibility) and specs that assume an empty database;
refresh stale docs (ARCHITECTURE.md, DATABASE_DESIGN.md, PRODUCT_REQUIREMENTS.md); measure real SMTP latency
(e-mail currently sends inline after commit; fine at about 200 papers with the in-memory mailer).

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

- Several Playwright specs assume an empty DB; intermittent flakes in specs 16, 03, 04.
- No Dockerfile, CI or Redis yet. No TOTP key rotation. PDF scripts beyond Latin, Greek, Polish, Tamil, Chinese
  untested. npm audit advisories (zod, react-router). Dark mode unbuilt.
- The migration-order guard test needs full git history.
- In chunk 3, two service checks (referenced-journal delete, identity change) were only caught by DB
  constraints (a raw 500 instead of a clean 409): chunk 4 was told to fix this; verify.
- Interim state before chunk 5: the JournalSettings table still exists but nothing reads or writes it.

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

- Requirement 2: A (ready-to-publish is a recommendation only), B (no sight of earlier reports), C (3-round cap).
- Hosting target (before Phase E). Author notice window before direct publication. Step-up limit per user + IP.
- Five payment decisions (when payments start).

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
4. Finish multi-journal chunk 4 verification (mutation checks a-h, the clean-409 follow-up, progress doc), then
   chunk 5, as specified in section 7.1. Then continue with 7.2 onward ONLY after I confirm the open decisions.
5. Work in small committed chunks with a progress file; follow the testing practice in section 5.8 (exact counts,
   mutation checks shown failing then restored, deterministic concurrency tests, leak tests); never push; never
   commit secrets; keep double-blind guarantees fail-closed; update docs/API_CONTRACT.md in the same commit as route
   changes; follow the lock-order rule and the migration practice.
6. If any requirement is ambiguous, ask me before building; if the repo contradicts this handoff, trust the repo
   and tell me.

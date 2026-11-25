# Project Status & Gap Report

Journal Submission, Peer Review & Publication Management System. Evidence collected on 2026-11-24/25 from the repository at
`main` = `ad06f8a`, with a clean working tree. This report is read-only analysis: no source, migration, test or configuration
file was changed to produce it.

**Evidence tags.** **VERIFIED** = a command run for this report proved it (a test or tool result is quoted).
**PARTIAL** = read in code but not exercised, or exercised only in part. **UNVERIFIED** = not checked, or could not be checked.
Older documents were not trusted: every claim below was re-derived from the code or from a command.

> **Update 2026-11-25: the blinded-manuscript scrub now fails closed.** Finding S1 and gap G2 below are fixed (own
> commit, own tests). While testing it a second, worse defect appeared and was fixed too (S5): a "scrubbed" PDF still
> contained the author's name inside an unlinked XMP packet. Sections 3.4 (rule 8), 4.1, 4.2, 4.3, 7, 8(b), 9 and the
> prompts in 10 are updated; numbers: API tests 44 files / 1,124 passed, web 47, Playwright 147 passed. Everything else in
> this report is as of `ad06f8a`.

---

## Executive summary

1. **The core product works.** Every command run for this report is green: typecheck, lint (0 problems), Prettier, 1,099 API tests,
   47 web tests, 146 Playwright tests, and a production build. `GET /health` returns `200 healthy`. All 16 paper statuses
   are reachable in code and referenced by tests; the API contract (121 routes) matches the router. **VERIFIED**
2. **Honest completion estimate: about 75 %** (section 9). The core workflow is about 94 % complete, security about 83 %,
   UI/UX about 68 %, tests about 59 %, production readiness about 34 %.
3. **Biggest risk, outside the code: the work is not backed up.** `origin/main` is `2775da5`, a commit that does not exist in this
   repository, so none of the 56 local commits is on the remote and a plain push would probably be rejected. Nothing is
   uncommitted, but the only copy lives on this computer. **VERIFIED** (section 1)
4. **The blinded-manuscript scrub used to fail open; it now fails closed (fixed 2026-11-25).** A failed scrub used to store the original bytes as the "blinded" copy; now the upload is refused (422) and nothing is stored. **VERIFIED** (section 4.3, S1 and S5)
5. **Dependency advisories.** `npm audit` reports 15 (2 critical, 2 high, 11 moderate). Three affect production code: `zod`
   (high), `react-router`, `react-router-dom` (moderate). The critical ones are test tooling only. **VERIFIED**
6. **Missing account basics:** a signed-in user cannot change their password or e-mail address; only the forgot-password flow
   exists. **VERIFIED**
7. **Not started (by plan):** D2 pairs 3 to 6 (e-mail templates, journal settings, bulk assignment, volume/issue builder, global
   search, real-time notifications, dark mode, RSS) and all of Phase E (Docker, CI, Redis, backups, logging).
8. **Documentation drift:** `ARCHITECTURE.md`, `DATABASE_DESIGN.md` and `PRODUCT_REQUIREMENTS.md` do not mention five of the
   23 models or most later features; two lines of the roadmap are stale. **VERIFIED**
9. **One discrepancy in the brief:** `PRODUCT_REQUIREMENTS.md` lists **5** strategic objectives, not 8, and no list of 8 exists
   anywhere in the repository. Section 3 maps the five that exist.
10. **Recommended first moves:** reconcile and back up the remote (done 2026-11-25), make the blinded scrub fail closed (done 2026-11-25), add change-password,
    then continue D2 pair 3 (section 10).

---

## 1. History

56 commits on `main`, from 2026-11-02 to 2026-11-17 (`git log`). One extra local branch: `backup/phase-a-start` at `25baf9b`.
No tags, no stash.

| Phase                                           | What was delivered                                                                                                                                                                                                                                                                                                                                   | Commits                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start (2)                                       | Constitution and requirement documents; first project files                                                                                                                                                                                                                                                                                         | `d34f1a3`, `75f0a0f`                                                                                                                                                                                                                                                                                                                                       |
| Foundation (16), committed 2026-11-16           | Tooling, shared types, schema and migrations, platform core, auth, papers, review and decisions, publication/archive/notifications/audit/analytics/reminders, router mount, web foundation, author/evaluator/admin portals, public archive, Playwright harness, design documents. These 16 are the "16 phase-scoped commits" the roadmap mentions. | `2fbe7c2` `335a823` `3075b23` `690e70e` `a02f5d3` `e86a398` `099eb6d` `07683b9` `f6b3c88` `12e4d7b` `3929606` `765c4bf` `c7fa149` `37ca043` `9c7a3b4` `25baf9b`                                                                                                                                                                                           |
| **A** audit and fixes (10)                      | 400/413 instead of 500 for bad bodies; production config guards; role matrix and download matrix tests; typed `AppError`; removal of `any`; Prettier over the repository; 17-rule audit report; real database check in `/health`; one API contract plus README                                                                                        | `fae78d1` `28686d1` `e69b43c` `e636a5c` `cd6c97e` `1772390` `67fa7a5` `ca1bea3` `ca09c5e` `8f6d0ba`                                                                                                                                                                                                                                                       |
| **B** workflow proof (1)                        | Round 2 driven in the browser with author-privacy assertions                                                                                                                                                                                                                                                                                         | `c45a59f`                                                                                                                                                                                                                                                                                                                                                  |
| **C** portals, applications, WCAG (8)           | Role-specific sign-in; evaluator applications (API and admin queue); landing page and navigation; WCAG fixes; axe, keyboard and responsive specs; onboarding journey                                                                                                                                                                                 | `910c556` `3f7c5da` `80663bb` `4cdb12f` `0c461bd` `d930878` `474627d` `8b4da3e`                                                                                                                                                                                                                                                                            |
| **D1** reviewer and author tools (12)           | Evaluator profile/availability/workload; history and certificate PDF; admin-only quality rating; keyword suggestions; pre-submission checklist; revision comparison; decision letter PDF; ORCID/similarity adapters (disabled); docs; bell fix; spec uniqueness; Unicode PDFs                                                                         | `6d978ce` `35fdfd6` `4f5f1d7` `e73eea5` `2a29c66` `3fe8a99` `7f69ace` `4e01a1e` `e3a65de` `94593be` `38fd7c5` `22f4eb9`                                                                                                                                                                                                                                   |
| **D2** admin and platform tools, so far (7)     | Mandatory admin TOTP 2FA (`0cfd9ba`); user management with last-admin guard (`b75ff13`); audit CSV export (`daf4882`); analytics dashboard (`8ef50fc`); deactivation cancels open assignments and lists slots to refill (`db2c806`); spec 09 fix (`9956148`); roadmap (`ad06f8a`)                                                                   | `0cfd9ba` `b75ff13` `daf4882` `8ef50fc` `db2c806` `9956148` `ad06f8a`                                                                                                                                                                                                                                                                                      |

Check: 2 + 16 + 10 + 1 + 8 + 12 + 7 = 56. **VERIFIED**

**Uncommitted work:** none (`git status --short` prints nothing, before and after every test run). **VERIFIED**

**Remote and backup.** `origin` is `https://github.com/sanjai-neural/journal-system.git`. `git ls-remote origin` answers
`2775da5a… refs/heads/main`. That object does not exist in this repository (`git cat-file -t` fails), so it is not an ancestor of
`ad06f8a`. Consequences: **VERIFIED** that none of the 56 commits is on `origin/main`; **UNVERIFIED** what the remote commit
contains (it may be a hosting-created initial commit); a normal `git push` would likely be refused as non-fast-forward.
`main` has no upstream configured and the clone has no remote-tracking refs. I did **not** fetch, because that would write
into `.git`. A force-push would destroy the remote commit and should not be used without a decision from the owner.
The only other copy is the local branch `backup/phase-a-start`, which is older than most of the work.

---

## 2. Current baseline

Commands run now, in this order, from the repository root unless noted.

| Check                      | Result                                                                                                                                               | Tag      |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Shared types build         | exit 0                                                                                                                                               | VERIFIED |
| `npm run typecheck`        | exit 0, 0 `error TS` lines, 3 workspaces                                                                                                             | VERIFIED |
| `npm run lint`             | exit 0, no warnings or errors printed, 3 workspaces                                                                                                  | VERIFIED |
| `npm run format:check`     | exit 0, "All matched files use Prettier code style!"                                                                                                 | VERIFIED |
| API tests (vitest)         | **43 files, 1,099 tests passed**, 0 failed, 42.8 s, on `journal_test_db`                                                                             | VERIFIED |
| Contract test alone        | 5 of 5 passed; the document says 121 routes and the router has 121                                                                                   | VERIFIED |
| Web tests (vitest)         | **9 files, 47 tests passed**, 1.4 s                                                                                                                  | VERIFIED |
| `npm run build`            | exit 0; 1,811 modules; JS 612.5 kB (166.1 kB gzip) in one chunk; CSS 40.7 kB; Vite warns the chunk is over 500 kB; no lazy routes (0 uses of `lazy`) | VERIFIED |
| `GET /api/v1/health`       | `200`, `{"status":"healthy","services":{"database":"connected","storage":"available"},"databaseLatencyMs":0,...}`, API on test database               | VERIFIED |
| `GET /health` (no prefix)  | `404 NOT_FOUND` (correct: the route is under `/api/v1`)                                                                                              | VERIFIED |
| Playwright, run 1          | **146 passed**, 0 failed, 0 skipped, 0 flaky, 4.8 min, 1 worker, 0 retries, on `journal_e2e_test_db`                                                 | VERIFIED |
| Playwright, run 2          | **146 passed**, 0 failed, 0 skipped, 0 flaky, 6.9 min (slower than run 1 because other commands ran at the same time); database emptied and re-bootstrapped again before the run | VERIFIED |
| Fresh clone, `npm ci`      | Clone of committed `ad06f8a` into a scratch folder: `npm ci` exit 0; shared-types build exit 0; `prisma generate` exit 0 (run explicitly); typecheck exit 0; **API tests 43 files / 1,099 passed**; **web tests 9 files / 47 passed**. Lint, Prettier, build and Playwright were not repeated in the clone | VERIFIED |

**Playwright per spec (run 1):**

| Spec                                | Tests | Passed |
| ----------------------------------- | ----: | -----: |
| 00-smoke                            |     3 |      3 |
| 01-peer-review-lifecycle            |    20 |     20 |
| 02-access-control                   |    24 |     24 |
| 03-portal-entry-pages               |    16 |     16 |
| 04-accessibility                    |    25 |     25 |
| 05-evaluator-onboarding             |    13 |     13 |
| 06-round-two                        |    15 |     15 |
| 07-reviewer-tools                   |    11 |     11 |
| 08-admin-security                   |     6 |      6 |
| 09-admin-users                      |     5 |      5 |
| 10-audit-export                     |     2 |      2 |
| 11-admin-analytics                  |     3 |      3 |
| 12-evaluator-deactivation           |     3 |      3 |
| **Total**                           | **146** | **146** |

**What "fresh" means here.** Shared types were rebuilt; the E2E database was emptied, migrated and re-bootstrapped by
`prepare-env` before each Playwright run; the API test database was already at all 11 migrations (`prisma migrate status`:
"Database schema is up to date") and is emptied by the tests themselves. `node_modules` was **not** reinstalled in the working
copy; the fresh-clone row above covers that.

**Environment incident (not a project defect).** At the start PostgreSQL was down: its lock file `postmaster.pid` named PID 829,
which after a reboot belonged to an unrelated macOS process, so Homebrew's service could not start. I moved the stale lock aside
(kept in the session scratch folder), restarted the service, and PostgreSQL 18.4 recovered cleanly from its log. All three
databases were present. Nothing in the repository was touched.

**Flaky tests.** None observed in the runs above (0 flaky; retries are off, so a flaky test would have shown as a failure).
Earlier in this project spec 09 failed on runs 2 to 5 because it reused names across runs; it was fixed in `9956148`.
One or two runs cannot prove stability: **PARTIAL**.

---

## 3. Feature matrix

Status: **DONE+TESTED** (a passing test now exercises it), **DONE-UNTESTED**, **PARTIAL**, **MISSING**.

### 3.1 Strategic objectives (PRD section 1.2; five, not eight)

| Objective                  | Status       | Evidence                                                                                                                                                                                              |
| -------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Integrity and rigour (double-blind) | DONE+TESTED  | Leak tests in section 4; `download-authorization.test.ts`; E2E 02, 06, 07. The blinded scrub now fails closed (4.3).                                                                                   |
| Traceability and auditability       | DONE+TESTED  | 54 `AuditService.record` call sites plus two other audit write paths, 70 distinct action names; append-only trigger (`db.test.ts` test 16); CSV export; `notifications-audit.test.ts`.            |
| Reliable versioning                 | DONE+TESTED  | `trg_guard_paper_version`; `papers.test.ts`; E2E 06 asserts round 2 evaluates exactly version 2.                                                                                                  |
| Security and data privacy           | PARTIAL      | Strong controls (section 4); open items: in-memory rate limits, dependency advisories, no key rotation.                                                                          |
| Operational efficiency (three portals) | DONE+TESTED | Author, evaluator and admin portals with real data; no placeholder markers found (section 6). Missing: search, bulk actions, settings, real-time updates.                                          |

### 3.2 Roles and capabilities

| Capability                                   | Status        | Evidence                                                                                                                                       |
| -------------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Author: register, verify e-mail, sign in     | DONE+TESTED   | `auth.test.ts`, `email-verification.test.ts`, `portal-login.test.ts`; E2E 01, 03                                                                |
| Author: profile, multiple co-authors, one corresponding author | DONE+TESTED | `author.service.ts`, `paper-authors.service.ts` (audited); partial unique index `idx_one_corresponding_author_per_paper`; `papers.test.ts` |
| Author: submit, checklist, upload PDF/DOCX, original plus blinded copy | DONE+TESTED | `papers.test.ts`, `submission-checklist.test.ts`; E2E 01, 06, 07                                                                    |
| Author: revisions, version history, comparison, decision letter | DONE+TESTED | `revision-comparison.test.ts`, `decision-letter.test.ts`; E2E 06, 07                                                                          |
| Author: withdrawal request                   | DONE+TESTED (API); UI untested in a browser | `status-machine.test.ts`, `editorial-workflow.test.ts`; no E2E spec mentions withdrawal                                       |
| Evaluator: invite-only account               | DONE+TESTED   | `evaluator-invitation.test.ts`; E2E 05                                                                                                         |
| Evaluator application (apply, approve, reject, invite) | DONE+TESTED | `evaluator-applications.test.ts` (853 lines), E2E 05                                                                                         |
| Evaluator: accept/decline, conflict of interest | DONE+TESTED | `assignments.test.ts`; `conflict.service.ts`; E2E 06                                                                                          |
| Evaluator: blinded manuscript, six-criterion scorecard, draft autosave, submit and lock | DONE+TESTED | `reviews.test.ts`; six `ScoreCriterion` values; `trg_guard_review`, `trg_verify_review_completeness`; E2E 06 |
| Evaluator: profile, availability, workload, history, certificate | DONE+TESTED | `evaluator-profile.test.ts`, `evaluator-history.test.ts`; E2E 07                                                                           |
| Admin: pre-provisioned, never public         | DONE+TESTED   | `bootstrap-admin.test.ts`; no admin registration route in the 121; no `INSERT INTO "User"` or credentials in any migration                      |
| Admin: password plus TOTP, recovery codes, lockout, reset | DONE+TESTED | `admin-two-factor.test.ts`, `totp.test.ts`; E2E 08, 09                                                                                  |
| Desk screening (proceed or desk reject)      | DONE+TESTED (API) | `admin-screening.test.ts`; no browser spec drives desk reject                                                                             |
| Assignment: exactly two slots, suggestions, replace, cancel, resend | DONE+TESTED | `assignments.test.ts`, `evaluator-suggestions.test.ts`; `idx_active_assignment_per_slot`; E2E 01, 12                                    |
| Decisions and overrides with reason, history kept | DONE+TESTED (API); UI override untested in a browser | `editorial-workflow.test.ts`; `trg_guard_editorial_decision`; no E2E spec mentions override                          |
| Editor-only round after a revision           | DONE+TESTED (API) | `editorial-workflow.test.ts`, `admin-screening.test.ts`, `revision-comparison.test.ts`; E2E 01 mentions it                               |
| Round 2 on version 2                         | DONE+TESTED   | E2E 06 (15 tests)                                                                                                                              |
| Production and publication, gate on ACCEPTED | DONE+TESTED   | `publications.test.ts`; `trg_guard_paper_publication_gate`, `trg_guard_publication_gate`; E2E 01                                               |
| Unpublish (retract) with reason              | DONE+TESTED (API) | `publications.test.ts`, `db.test.ts`; E2E 02 touches it only for access control                                                          |
| Public archive, search, BibTeX/APA citations | DONE+TESTED   | `publications.test.ts`, `citation.test.ts`; E2E 01, 03                                                                                          |
| In-app notifications (11 types)              | DONE+TESTED   | `notifications-audit.test.ts`; bell test; E2E 07                                                                                                |
| E-mail (console, file, memory, SMTP adapters) | PARTIAL       | Memory/file adapters used in tests; **no test sends through a real SMTP server** (grep: tests mention `smtp` only for configuration)            |
| Reminders and overdue notices                | PARTIAL       | `reminders.test.ts` (idempotent sweep); the scheduler only runs when `ENABLE_SCHEDULER=true` and that **defaults to false**                      |
| Audit log viewer, filters, facets, CSV export | DONE+TESTED  | `audit-export.test.ts`, E2E 10                                                                                                                  |
| Analytics dashboard                          | DONE+TESTED   | `analytics-dashboard.test.ts`, E2E 11                                                                                                           |
| User management, deactivate/reactivate, last-admin guard | DONE+TESTED | `admin-users.test.ts`, `trg_guard_last_active_admin`, E2E 09                                                                            |
| Deactivating an evaluator frees slots, listed for replacement | DONE+TESTED | `evaluator-deactivation.test.ts`, E2E 12                                                                                              |
| Password recovery; sign out everywhere       | DONE+TESTED   | `password-recovery.test.ts`, `logout-all.test.ts`                                                                                               |
| **Change password / change e-mail while signed in** | **MISSING** | grep for `change-password`, `changePassword`, `change-email` in `src`: no match; not in the 121 routes                                  |
| ORCID sign-in, similarity check              | MISSING by design | Disabled adapters, fail-closed config, `GET /public/features`; `integrations.test.ts`. No fake results.                                  |
| Editable e-mail templates, journal settings  | MISSING       | Not started (D2 pair 3)                                                                                                                         |
| Bulk assignment, volume/issue builder        | MISSING       | Not started (D2 pair 4); volumes exist only as fields on a publication                                                                          |
| Global search, real-time notifications       | MISSING       | Not started (D2 pair 5)                                                                                                                         |
| Dark mode, RSS, bulk citation export         | MISSING       | Not started (D2 pair 6); `index.css` holds only two chart-colour variables for a dark theme, no theme and no toggle                              |

### 3.3 Sixteen paper statuses

All 16 exist in `PaperStatus` and are written by service code and referenced by tests. **VERIFIED** (counted with `awk` on the schema; each status has source references and at least two test files).

| Status                         | In code | Tests (files) | Status                       | In code | Tests (files) |
| ------------------------------ | ------: | ------------: | ---------------------------- | ------: | ------------: |
| DRAFT                          |      13 |             2 | REVIEWS_COMPLETED            |       2 |             2 |
| SUBMITTED                      |       4 |             7 | DECISION_PENDING             |       6 |             5 |
| ADMIN_SCREENING                |       5 |             2 | REVISION_REQUIRED            |       6 |             2 |
| DESK_REJECTED                  |       2 |             2 | REVISION_SUBMITTED           |       8 |             3 |
| AWAITING_REVIEWER_ASSIGNMENT   |       6 |             3 | ACCEPTED                     |       5 |            10 |
| UNDER_REVIEW                   |       7 |             7 | REJECTED                     |       2 |             3 |
| IN_PRODUCTION                  |       6 |             3 | PUBLISHED                    |       4 |             3 |
| WITHDRAWAL_REQUESTED           |       8 |             6 | WITHDRAWN                    |       5 |             2 |

### 3.4 Seventeen business rules

| #   | Rule                                  | Status      | Evidence                                                                                                                       |
| --- | ------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Public author registration            | DONE+TESTED | `auth.test.ts`; E2E 01                                                                                                         |
| 2   | Invite-only evaluators                | DONE+TESTED | `evaluator-invitation.test.ts`, `authorization-matrix.test.ts`                                                                 |
| 3   | Protected admin accounts              | DONE+TESTED | `bootstrap-admin.test.ts`; migrations contain no credentials; mandatory 2FA                                                    |
| 4   | Multi-author, one corresponding       | DONE+TESTED | `idx_one_corresponding_author_per_paper`; `papers.test.ts`                                                                      |
| 5   | Exactly two evaluator slots           | DONE+TESTED | `CHECK slotNumber IN (1,2)`, `idx_active_assignment_per_slot`; `assignments.test.ts`                                            |
| 6   | Independent reviews                   | DONE+TESTED | `reviews.test.ts`                                                                                                              |
| 7   | Cross-reviewer blindness              | DONE+TESTED | `reviews.test.ts:454`; E2E 06 (`…only anonymously, and never the confidential note`)                                           |
| 8   | Double-blind                          | DONE+TESTED | Scrub fails closed and is verified; success and failure paths tested (`blinded-scrub-fail-closed.test.ts`, E2E 13) |
| 9   | Confidential comments protected       | DONE+TESTED | `editorial-workflow.test.ts:304`, `decision-letter.test.ts:182`, `revision-comparison.test.ts:194`, E2E 06                      |
| 10  | Recommendation and decision decoupled | DONE+TESTED | Separate `Review` and `EditorialDecision` tables and enums; `editorial-workflow.test.ts`                                        |
| 11  | Override needs reason, history kept   | DONE+TESTED | `editorial-workflow.test.ts`; `trg_guard_editorial_decision`                                                                    |
| 12  | Immutable versions                    | DONE+TESTED | `trg_guard_paper_version`; `db.test.ts`                                                                                        |
| 13  | Reviews tied to a version and round   | DONE+TESTED | `trg_verify_review_round_start`; E2E 06                                                                                        |
| 14  | Publication gate                      | DONE+TESTED | `trg_guard_paper_publication_gate`, `trg_guard_publication_gate`; `publications.test.ts`                                        |
| 15  | Comprehensive audit trail             | DONE+TESTED | See 3.1; every writing service audits (4 services use a different audit path, checked individually)                             |
| 16  | Backend permission enforcement        | DONE+TESTED | `authorization-matrix.test.ts` (every real route, pinned public list)                                                           |
| 17  | Private storage, no blobs in the DB   | DONE+TESTED | 0 `Bytes` columns in the schema; `download-authorization.test.ts`; `storage/` ignored by git                                    |

---

## 4. Security and double-blind audit

### 4.1 Controls

| Control                         | Status      | Evidence                                                                                                                                                                                           |
| ------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Password hashing                | DONE+TESTED | argon2 in dependencies; `auth.test.ts`                                                                                                                                                             |
| Sessions: rotation, replay detection, family revoke | DONE+TESTED | `auth.test.ts:300` and `:401`, `auth-concurrency-recovery.test.ts`, `logout-all.test.ts`                                                                                          |
| Cookies                         | DONE+TESTED | `cookie.util.ts`: `httpOnly`, `sameSite: 'strict'`, `secure` in production                                                                                                                         |
| Token not self-sufficient       | DONE+TESTED | `authorization-matrix.test.ts`: revoked session, deactivated account (403 `ACCOUNT_DISABLED`), database role beats token claim                                                                       |
| CSRF                            | PARTIAL     | `csrf.middleware.ts` accepts `X-Requested-With`, or a trusted Origin, or a trusted Referer; no token. Tests assert `CSRF_VIOLATION` in only 2 files. Acceptable beside SameSite=Strict, but thin.   |
| Rate limits                     | PARTIAL     | 15 limiters, tested in 6 files; counters are **in process memory** (stated in the code); fine for one instance only                                                                                |
| Admin 2FA                       | DONE+TESTED | Challenge token with its own key, replay guard, 5-failure lockout, encrypted secrets, recovery codes; `admin-two-factor.test.ts`, E2E 08                                                           |
| RBAC and ownership              | DONE+TESTED | `authorization-matrix.test.ts` over every route; note its lower bound is `>= 85`, while the contract test pins exactly 121                                                                          |
| File type and size              | DONE+TESTED | Magic-byte check (`%PDF`, `PK\x03\x04`) in `file-storage.service.ts`; formidable size caps; `papers.test.ts`                                                                                      |
| Blinded copy metadata scrub     | DONE+TESTED | Fails closed: the scrub output is independently verified; any failure (throw, timeout, encrypted, corrupt, oversized, unverifiable) refuses the upload with 422 and stores nothing. A stored blinded file carries `blindedScrubVerifiedAt`; submit, assign and evaluator download all require it. `blinded-scrub-fail-closed.test.ts` (25 tests), E2E 13 |
| Malware scanning                | PARTIAL     | `FILE_SCANNER` defaults to `none` (a no-op); a ClamAV client exists, fails closed, and is tested only with a stub (`file-scanner.test.ts`); no real `clamd` run                                    |
| Private storage                 | DONE+TESTED | Server-generated keys, authenticated streaming routes only, storage directories git-ignored, absolute `STORAGE_DIR` required in production                                                        |
| Audit append-only               | DONE+TESTED | `trg_audit_log_write_only` rejects UPDATE/DELETE (`db.test.ts` test 16)                                                                                                                            |
| Input validation and sanitising | DONE+TESTED | Zod on routes; `sanitize.test.ts`; `papers.test.ts:89` (stored XSS); `http-errors-and-limits.test.ts`                                                                                              |
| Secrets handling                | DONE+TESTED | `.env` git-ignored; only `.env.example` files tracked; no secret-like strings found by `git grep`; the public development JWT secret is refused in production                                     |
| Production config guards        | DONE+TESTED | `env.ts` `superRefine`: JWT, recovery and TOTP secrets, https CORS and front-end URL, absolute storage path, SMTP only, trust-proxy rules; `config-env.test.ts`                                   |
| Security headers                | PARTIAL     | `helmet()` with defaults on the API; the web app's own headers depend on whatever serves it (Phase E)                                                                                              |
| Dependencies                    | PARTIAL     | `npm audit`: 15 total. **Production:** `zod` high (memory exhaustion on oversized constrained collections, fix is Zod 4), `react-router` and `react-router-dom` moderate. **Dev only:** vitest and tinypool critical, vite high, others moderate |
| Key and secret rotation         | MISSING     | No TOTP encryption-key rotation (no key version in the code); admin password rotation CLI exists                                                                                                   |
| Data retention and erasure      | MISSING     | Not defined (also listed in the roadmap)                                                                                                                                                            |

### 4.2 Where each secret could leak, and the test that proves it closed

| Secret                                        | Surface checked                                       | Proof                                                                                                                                           |
| --------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **Reviewer identity, to the author**          | Feedback, timeline, decision letter, comparison, notifications, e-mails | `editorial-workflow.test.ts:304`, `decision-letter.test.ts:182`, `revision-comparison.test.ts:194`; E2E 06 (author checks after each stage) and 07 (raw JSON) |
| **Reviewer identity, to the other reviewer**  | Peer-review route, history, profile, workload         | `reviews.test.ts:454–455`, `evaluator-history.test.ts:152`, `evaluator-profile.test.ts:239–240`; E2E 06                                         |
| **Author identity, to evaluators**            | Blinded invitation, assignment, manuscript download, history | `assignments.test.ts:366`, `download-authorization.test.ts:170` (evaluator gets only the scrubbed blinded copy, never the original), `evaluator-history.test.ts:152`; E2E 06 |
| **Author identity, to the public**            | Archive list, detail, citation                        | `publications.test.ts`; the rating sweep scans the archive too                                                                                  |
| **Confidential editor comments, to authors and peers** | Feedback, letter, comparison, peer review, history | `editorial-workflow.test.ts:304`, `decision-letter.test.ts:182`, `revision-comparison.test.ts:194`, `evaluator-history.test.ts:152`; E2E 06     |
| **Admin-only quality rating**                 | Every author, evaluator and public route, all notifications, all e-mails | `review-quality-rating.test.ts`: sweeps those surfaces and every stored notification and outbox e-mail; a structural test lists the only five source files allowed to touch the rating; E2E 07 checks pages and raw JSON |
| **Storage keys, checksums, IP addresses**     | Admin lists, application lists                        | `admin-screening.test.ts:106`, `evaluator-applications.test.ts:510`                                                                             |
| **Account existence**                         | Login, recovery, applications, invitations            | `portal-login.test.ts:142`, `password-recovery.test.ts`, E2E 05 (identical answers)                                                             |
| **Hidden metadata inside the blinded file**   | Stored blinded copy                                   | **Closed, success and failure paths** (`blinded-scrub-fail-closed.test.ts`: names searched for in the raw bytes of the stored file; `papers.test.ts:455–496`). Names printed in the visible text rely on the author's attestation, which is recorded in the audit trail (`papers.test.ts:367`). |

### 4.3 Defects found in this analysis

| #   | Finding                                                                                                                                                                                                                                                                         | Tag      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| S1 | **FIXED 2026-11-25.** `scrubBlinded` used to catch any error and return the unscrubbed buffer, which was stored as the blinded copy with only a warning (never shown in the web app). Now it can only return a verified scrub or throw `BlindedFileRejectedError` (422 `BLINDED_FILE_NOT_ANONYMISABLE`); nothing is written, an earlier draft is untouched, and a coarse reason is audited. | VERIFIED (fixed) |
| S2  | Prisma schema and live database differ (section 5). The diff direction suggests a developer running `prisma migrate dev` would be offered a migration that drops a protective composite foreign key (inferred from the diff, not run).                                                  | VERIFIED (drift) / PARTIAL (consequence) |
| S3  | No change-password or change-e-mail route for a signed-in user.                                                                                                                                                                                                                  | VERIFIED |
| S4  | A reset or lockout of an administrator's 2FA creates an in-app notice for administrators but sends **no e-mail** to the affected person.                                                                                                                                         | PARTIAL  |
| S5 | **FIXED 2026-11-25.** Found while testing S1: the old PDF scrub removed the XMP link from the catalog but pdf-lib still wrote the now-unlinked XMP stream, so a "scrubbed" PDF still contained the author's name (proved with a probe before the fix). Fixed by unlinking metadata everywhere and pruning unreachable objects, plus an independent byte-level and structure verification of the output. | VERIFIED (fixed) |

---

## 5. API and data

| Item                         | Result                                                                                                                                                                                                  | Tag      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Routes                       | **121**: 27 admin, 23 papers, 22 auth, 16 evaluator, 12 publications, 6 evaluator applications, 4 admin users, 4 notifications, 3 admin 2FA, 2 author, 1 integrations, 1 health. The per-file counts sum to 121.   | VERIFIED |
| Contract versus code         | `docs/API_CONTRACT.md` says 121; the contract test (5 tests) fails on any route missing, duplicated or with a different access level, and passed                                                        | VERIFIED |
| Models                       | 23: User, AuthorProfile, EvaluatorExpertise, UserSession, AuthToken, InvitationToken, EvaluatorApplication, Paper, PaperAuthor, PaperVersion, ReviewRound, ReviewAssignment, ReviewQualityRating, ReviewDraft, Review, ReviewScore, EditorialDecision, Publication, ConflictOfInterest, Notification, AuditLog, AdminTwoFactor, AdminRecoveryCode | VERIFIED |
| Enums                        | 11 (PaperStatus 16 values, AssignmentStatus 6, six score criteria, 11 notification types, and others)                                                                                                    | VERIFIED |
| Migrations                   | 11, all applied to `journal_test_db` ("Database schema is up to date"); the E2E database applies them on every run. `journal_db` (the development database) was **not** inspected.                       | VERIFIED |
| Triggers                     | 14 live in the test database: audit write-only, editorial decision guard, paper version guard, review guard, review score guard, review completeness, review round start, publication gate (two), application decision guard, last active admin, quality rating guard, 2FA owner guard (two) | VERIFIED |
| Other constraints            | Partial unique indexes (one pending application per e-mail, one active assignment per slot, one corresponding author); CHECKs (slot 1 or 2, rating 1 to 5, keyword count, lowercase e-mail, 2FA counters)  | VERIFIED |
| Schema drift                 | `prisma migrate diff` (live database to `schema.prisma`) shows two differences: the composite foreign key on `ConflictOfInterest(paperAuthorId, paperId)` exists only in the database, and a foreign key on `ReviewRound` has a different name. The database is the stricter side; the risk is the next auto-generated migration. | VERIFIED |
| Binary data in the database  | None (0 `Bytes` columns)                                                                                                                                                                                | VERIFIED |

---

## 6. Frontend

| Area                          | Result                                                                                                                                                                                                                                  | Tag      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Pages                         | 39 page components, 44 distinct route paths. Admin 10, auth 10, papers 5, evaluator 5, public 3, portals 2, author 1, plus home, notifications and unauthorized                                                                          | VERIFIED |
| Real data or facade           | No placeholder markers found (`lorem`, `mock`, `fake`, `coming soon`, `not implemented`, `dummy`: 0 hits in web source). Pages read the API; analytics shows dashes, not zeros, for empty data (E2E 11).                                   | PARTIAL  |
| axe scanned (real browser)    | 28 listed paths in spec 04 (10 public, 5 author, 4 evaluator, 9 admin) plus dialogs and detail views in specs 07 to 12: decision studio, assignment dialog, certificate page, comparison, decision letter, enrolment steps, users, export, analytics, deactivation | VERIFIED |
| axe **not** scanned           | No scan was found in specs 04 or 07 to 12 for: `/verify-email`, `/reset-password`, `/unauthorized`, `/archive/:identifier`, `/evaluator/invitations/:token`, `/evaluator/assignments/:id` (the scorecard), `/author/papers/:id/revision`. The roadmap's own limits add wizard steps 1 to 3 and the "Add author" dialog. No manual screen-reader pass. | PARTIAL (searched the spec files, did not run each page) |
| Dark mode                     | **Not implemented.** No toggle, no `dark:` classes, no theme tokens; only two chart variables are prepared. The "WCAG AA in both modes" requirement therefore cannot be met yet.                                                         | VERIFIED |
| Responsive                    | Tested only on public pages at 320, 375, 768 and 1280 px, plus the mobile menu and a 200 %-zoom check. Portal tables and forms are **not** tested at small widths.                                                                       | PARTIAL  |
| Performance                   | One 612 kB JavaScript chunk, no route-level code splitting                                                                                                                                                                               | VERIFIED |
| Web unit tests                | 47 tests in 9 files for about 17.7 k lines of web source: thin                                                                                                                                                                           | VERIFIED |

---

## 7. Quality debt

| Item                         | Finding                                                                                                                                                                                                         | Open?                   |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `any`                        | 0 in production source (the one grep hit is a comment); 9 in tests (`as any` casts and one `any[]`)                                                                                                              | Minor                   |
| Lint warnings                | 0                                                                                                                                                                                                                | Closed                  |
| Suppressions                 | 6 `eslint-disable-next-line` (4 are `react-hooks/exhaustive-deps`, 1 unused var, 1 `no-var`); no `@ts-ignore`                                                                                                    | Minor                   |
| `console.log`                | 52, all in CLI scripts, server start-up, the scheduler and the console e-mail adapter; none in request handlers. No structured logger.                                                                           | Phase E                 |
| Large files                  | `auth.service.ts` 1,119 lines; `SubmissionWizard.tsx` 995; `assignments.service.ts` 875; `session.service.ts` 723; `auth.controller.ts` 652. Largest test: `db.test.ts` 1,879.                                  | Open (refactor risk)    |
| Three audit write paths      | `AuditService.record`, `AuthRepository.createAuditLog` and direct `tx.auditLog.create`; all work, but a future change could miss one                                                                              | Open                    |
| Duplicated routes            | Evaluator invitation routes exist under both `/auth/evaluators/*` and `/admin/evaluators/*` (documented aliases), plus `/auth/invitations/accept` for `/auth/evaluators/accept`                                   | Accepted, documented    |
| Stale documents              | `ARCHITECTURE.md` and `DATABASE_DESIGN.md` last changed 2026-11-16 and mention none of AdminTwoFactor, AdminRecoveryCode, ReviewQualityRating, EvaluatorApplication or ReviewDraft (0 hits each); `PRODUCT_REQUIREMENTS.md` last changed 2026-11-03 and its acceptance list still says "Step 1 next". Roadmap line 28 still says D1 is "awaiting approval" and line 95 still lists "admin MFA" as not existing. About 20 `PHASE_*` and plan documents are historical. | Open                    |
| Earlier limit: PDF scripts   | The scrub removes metadata, not embedded scripts or visible text; no active-content removal for uploaded PDFs                                                                                                   | Open (PARTIAL: read only) |
| Earlier limit: TOTP key rotation | No support (no key id or previous-key setting in the code)                                                                                                                                                  | **Open**                |
| Earlier limit: e-mail on 2FA reset | Not sent (in-app notice only)                                                                                                                                                                              | **Open**                |
| Earlier limit: deactivated evaluators' open assignments | Fixed in `db2c806`: cancelled, listed, refilled; `evaluator-deactivation.test.ts` and E2E 12 pass                                                                                     | **Closed**              |
| Earlier limit: older E2E specs assume a fresh database | Specs 01 to 06 use run-stamped identifiers and contain no fixed e-mail addresses; two full runs here each began with a reset database. Behaviour on a dirty database was **not** re-run.        | PARTIAL                 |
| Earlier limit: in-memory rate limits | Unchanged                                                                                                                                                                                                | Open (Phase E)          |
| Earlier limit: axe gaps      | Unchanged (section 6)                                                                                                                                                                                            | Open                    |
| Test depth                   | No coverage measurement run; no real SMTP, real ClamAV or load test; scrub-failure path now tested; authorization matrix route bound is `>= 85`, not exact                                                          | Open                    |

---

## 8. Remaining work

Size: S = under a day, M = one to three days, L = more. Risk is the chance of breaking existing behaviour or a rule.

### (a) D2 leftovers (each pair stops for approval)

| Pair | Feature                                  | Size | Risk                                              | Depends on                         |
| ---- | ---------------------------------------- | ---- | ------------------------------------------------- | ---------------------------------- |
| 3    | Editable e-mail templates (allow-list, escaping, preview) | M    | Medium: template injection, accidental identity in a body | Existing templates, `EmailService`  |
| 3    | Journal settings                         | M    | Medium: settings touch many modules               | None; do with the templates        |
| 4    | Bulk assignment                          | M    | High: must keep two-slot rule, conflicts, concurrency | Assignment service                 |
| 4    | Volume and issue builder                 | M    | Medium: publication gate and DOI fields           | Publications                       |
| 5    | Global search, role-safe                 | M    | **High**: the easiest place to leak identities    | Role policy for every searched field |
| 5    | Real-time notifications (SSE, no token in the URL) | M | Medium: auth for streams; single-instance only until Redis | Notifications; Phase E for scale  |
| 6    | Dark mode, AA in both modes              | M    | Medium: touches every component; needs axe in both modes | Design tokens (none exist yet)     |
| 6    | Public RSS and citation export           | S    | Low: public data only, published articles only    | Archive, citation service          |

Already done and so removed from this list: CSV audit export, analytics dashboard, evaluator deactivation with slot replacement.

### (b) Bugs and gaps found in this analysis

| #  | Item                                                          | Size | Risk if ignored        | Depends on        |
| -- | ------------------------------------------------------------- | ---- | ---------------------- | ----------------- |
| G1 | Reconcile `origin/main` and back up the 56 commits            | S    | **Loss of all work**   | Owner decision    |
| G2 | **DONE 2026-11-25.** Blinded scrub: fail closed, tests with corrupt, encrypted, timed-out and identity-bearing files | S to M | was a double-blind breach | None |
| G3 | Change password and change e-mail (re-authentication, revoke other sessions, audit, notice to the old address) | M | Medium | None |
| G4 | `zod` high advisory: bound every array and string in schemas now; plan a Zod 4 upgrade | S then M | Medium (denial of service) | Validation schemas |
| G5 | `react-router` advisories: check the fixed version range and upgrade | S to M | Low to medium        | Web tests, E2E    |
| G6 | Refresh `ARCHITECTURE.md`, `DATABASE_DESIGN.md`, `PRODUCT_REQUIREMENTS.md`, fix two roadmap lines | S | Misleading docs | None |
| G7 | Align `schema.prisma` with the database (composite FK, FK name) through a reviewed migration | S | Dropped constraint on next `migrate dev` | None |
| G8 | E-mail the administrator when their 2FA is reset or locked    | S    | Low                    | E-mail service    |
| G9 | TOTP encryption-key rotation (key id, re-encrypt command)     | M    | Low now, high later    | Admin 2FA         |
| G10| axe on the seven unscanned routes, wizard steps and the "Add author" dialog; responsive checks for portal pages | M | Accessibility regressions | E2E harness |
| G11| Tests: real SMTP (test server), `clamd` stub-to-real, exact route bound, web component tests | M | Silent regressions | None |
| G12| Browser tests for withdrawal, desk reject and decision override | M   | UI regressions unseen  | E2E harness       |
| G13| Split `auth.service.ts`, `SubmissionWizard.tsx`; route-level lazy loading; one audit write path | M to L | Refactor risk | Tests above first |

### (c) Phase E (not started; needs approval)

| Item                                                 | Size | Risk   | Depends on                |
| ---------------------------------------------------- | ---- | ------ | ------------------------- |
| CI pipeline (typecheck, lint, format, tests, E2E, audit) | M    | Low    | Postgres service in CI    |
| Docker images and compose                            | M    | Low    | None                      |
| Redis rate limiting (and shared counters for SSE)    | M    | Medium | Docker                    |
| Backups and a tested restore, including `storage/`   | M    | Medium | Deployment target         |
| `npm audit` clean-up                                 | S to M | Medium | G4, G5                  |
| Structured logging, metrics, alerting                | M    | Low    | None                      |
| Load test                                            | M    | Low    | Docker, a staging copy    |
| Deployment, TLS, proxy settings, runbook, scheduler on | L  | Medium | All above                 |
| Optional S3-compatible storage adapter               | L    | Medium | Storage interface         |

### (d) Nice to have

Manual screen-reader pass; two-factor for evaluators and authors; real ORCID sign-in and similarity check (kept disabled until a provider is chosen); data-retention and erasure policy; per-user data export; internationalised interface; PDF active-content removal.

### Recommended order

G1, G2, G3, G4 and G5, G6 and G7, then D2 pair 3, G8 to G12 interleaved with D2 pairs 4 to 6, then Phase E (CI and Docker first), then G13 under test cover.

---

## 9. Percent complete

Method: each area is a checklist; an item scores 1 when done and tested, a fraction when partial (the fraction is my judgement and is shown), 0 when missing. Weights reflect what the project is for.

| Area                   | Score (arithmetic)                                                                                                                                                                                  | %     | Weight |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----: | -----: |
| Core workflow          | 21 items: 19 full (blinded files now count in full) + reminders/e-mail 0.75 + account self-service 0 = 19.75 of 21 | 94.0 |    35 % |
| Security               | 20 controls: 14 full (hashing, sessions, cookies, 2FA, RBAC, leak closure, file validation, private storage, audit, secrets, config guards, Zod, sanitising, blinded scrub), CSRF 0.75, rate limits 0.6, malware scan 0.5, dependencies 0.5, rotation 0.25, retention 0 = 14 + 2.6 = 16.6 of 20 (security headers are not scored separately) |  81.8 |    25 % |
| UI/UX                  | 10 items: three portals and public site 4, automated accessibility 0.8, manual accessibility 0, responsive 0.5, dark mode 0, states and feedback 0.75, forms and toasts 0.75 = 6.8 of 10               |  68.0 |    15 % |
| Tests                  | 9 items: API unit 1, API integration 1, E2E 1, axe 0.9, web component 0.4, coverage measured 0, mutation checks 0.5, failure-path and external-service tests 0.5 (scrub failures now covered; SMTP, ClamAV still not), load 0 = 5.3 of 9 | 58.9 |    10 % |
| Production readiness   | 12 items: config guards 1, health 1, graceful shutdown 1, SMTP 0.25, dependencies 0.3, scheduler 0.5; Docker, CI, Redis, backups, logging, runbook 0 = 4.05 of 12                                     |  33.8 |    15 % |

Overall = 0.35 × 94.05 + 0.25 × 83.0 + 0.15 × 68.0 + 0.10 × 58.9 + 0.15 × 33.75
= 32.92 + 20.75 + 10.20 + 5.89 + 5.06 = **74.8 %**. (Before the fail-closed change this was 74.0 %.)

Read it as: the product a journal office could use in a pilot is about three quarters built; most of the missing quarter is
production hardening and the D2 convenience features, not the review workflow. A second view: of the 14 D2 features in the
roadmap, 5 are built (36 %). These percentages are judgement calls with the arithmetic shown, not measurements.

---

## 10. Recommendations

| #  | Action                                                                                          | Why                                                           |
| -- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| 1  | Reconcile `origin` and push a backup (no force-push)                                            | Every commit exists only on one computer                      |
| 2  | ~~Make the blinded-file scrub fail closed and test corrupt files~~ done 2026-11-25                | Closed the only known double-blind hole                       |
| 3  | Add change-password and change-e-mail for signed-in users                                       | Basic account safety; also needed before real users           |
| 4  | Bound every Zod schema collection now and plan the Zod 4 upgrade; review the `react-router` advisories | The only production-relevant advisories                  |
| 5  | Refresh the three stale design documents and two roadmap lines                                  | Misleading documents waste the next reader's time             |
| 6  | Align `schema.prisma` with the database through a reviewed migration                            | Prevents an accidental constraint drop                        |
| 7  | Approve D2 pair 3 (e-mail templates and journal settings)                                       | Continues the planned order                                   |
| 8  | Add axe coverage for the unscanned routes and responsive checks for portals before dark mode    | Dark mode doubles the surface that needs scanning             |
| 9  | Start Phase E with CI and Docker, then Redis rate limiting and the scheduler setting            | Turns "works here" into "works anywhere"; rate limits are per process today |
| 10 | Add browser tests for withdrawal, desk reject and override, and a real SMTP test                | Features that exist in the interface but no browser run drives |

### Proposed next prompts for the first three

**Prompt 1: backup.**
"Back up the repository safely. Do not force-push and do not rewrite history. Run `git fetch origin` (this is allowed for this
task), show me what `origin/main` (`2775da5`) contains and how it relates to our `main` (`ad06f8a`): unrelated history,
an initial README commit, or real work. Propose two or three safe options with the exact commands (for example pushing to a new
branch such as `backup/main-2026-11-25`, or merging the remote's initial commit with `--allow-unrelated-histories`), and wait for
my choice before pushing anything."

**Prompt 2: fail-closed blinded scrub (DONE 2026-11-25; kept for the record).**
"Make the blinded-manuscript metadata scrub fail closed (Rule 8). If the scrub throws or cannot be verified, the upload must not
become an evaluator-visible blinded copy: choose and justify one of (a) reject the upload with a clear message, or (b) store it
but mark the version as needing editor action so it can never be sent to an evaluator until an administrator approves it.
Add tests for a truncated PDF, a corrupt DOCX, a DOCX with an oversized entry and a PDF with encrypted metadata; add an audit
entry for the failure; document it in `API_CONTRACT.md`. Run typecheck, lint, Prettier, all API and web tests and Playwright
from a fresh environment, report exact numbers, and stop for approval."

**Prompt 3: account self-service.**
"Add `POST /auth/change-password` and a two-step change of e-mail address for signed-in users of every role. Require the current
password (and for administrators a current authenticator code); apply the existing password policy; revoke all other sessions on
a password change; for an e-mail change, verify the new address with a single-use token and send a notice to the old address;
audit and notify every step; rate-limit both; never reveal whether an address is taken. Update `API_CONTRACT.md` in the same commit
as the routes, add API, web and Playwright tests with axe on the new pages, run everything from a fresh environment, report exact
numbers, and stop for approval."

---

## Appendix: how this report was produced

Commands run: `git log`, `git status`, `git ls-remote`, `git cat-file`, `brew services`, `pg_isready`, `psql`,
`prisma migrate status`, `prisma migrate diff`, `npm run build -w @journal/shared-types`, `npm run typecheck`, `npm run lint`,
`npm run format:check`, `npm run test -w @journal/api`, `npm run test -w @journal/web`, `npm run build`, the contract test alone,
`curl` against a short-lived API instance on a spare port and the test database, `npm run e2e` (twice), `npm audit`, a `git clone` of `HEAD` into a scratch folder with `npm ci`, typecheck and the API and web tests there, and
read-only `grep`, `awk` and `wc` over the source, tests, migrations and documents. The only file created is this report.
Raw outputs were kept in the session scratch folder, not in the repository.

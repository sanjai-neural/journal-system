# Completion Roadmap & VS Code Claude Prompts

Prepared 2026-11-16 from a read-only inspection of the working tree.

## Real state (verified today)
- `npm run typecheck`: passes (shared-types, api, web).
- `npm run lint`: real ESLint now, 0 errors, 115 warnings (mostly `any`).
- `prettier --check`: 141 files fail.
- Playwright last run (`test-results/.last-run.json`): passed.
- Not run by me: API/web Vitest (no PostgreSQL in my sandbox), browser UI.
- Git: 2 commits (last 2026-11-03), 159 uncommitted entries. Backup risk.
- `PROJECT_CURRENT_STATE_ANALYSIS.md` (2026-11-15) is OUTDATED. It says phases 5-8 do not exist. They now exist in code:
  modules assignments, editorial, reviews, publications, notifications, analytics, jobs/scheduler, file-scanner,
  papers/file-sanitizer, paper-revisions, paper-withdrawal; web pages for admin, evaluator, public archive.
  No docs/PHASE_5+ reports exist, so this work is undocumented and unaudited.
- BUG-01 (evaluator accept path) looks fixed: web now calls /auth/evaluators/accept.
- BUG-02 (download links) probably fixed: DownloadButton.tsx exists. Re-verify.

## Phase A - Secure, Verify, Re-baseline
Goal: nothing lost, everything proven, docs match code.
1. Commit working tree in atomic commits; push to a remote backup branch.
2. Run full API + web Vitest and `npm run e2e`; record results.
3. Audit phases 5-8 code against AGENTS.md 17 rules; write one report.
4. Fix open items: prod config guards (H-1/H-2), upload error mapping (M-3), upload limits (M-4),
   remove hard-coded OS username `sanjais`, real-router RBAC tests, download tests per role.
5. Lint warnings (`any`) to zero in new code; run Prettier once in an isolated commit.
6. Reconcile docs: one phase numbering, one API contract, refreshed README.
Exit gate: all tests green, report approved, tree committed.

## Phase B - Finish & Prove the Peer-Review Workflow
Goal: every lifecycle step works end to end with backend-enforced rules.
1. Screening, desk reject, slot 1/2 assignment, replace, accept/decline, COI.
2. Evaluator blinded download bound to review round version; 6-criterion scoring; submit/lock.
3. Cross-reviewer blindness + author/evaluator DTO leak tests (confidential comments).
4. Decisions, override with reason + history, revision v2+, round 2, withdrawal.
5. Publication gate (Rule 14) enforced in service AND database; DOI, archive, citation export.
6. Notifications + emails for submit/assign/decision/publish; reminders; audit-log viewer.
7. Replace any remaining facade UI with real data; accessibility pass.
Exit gate: Playwright journey author -> admin -> 2 evaluators -> decision -> revision -> publish passes.

## Phase C - Production Readiness & Release
1. Blinded-file metadata sanitisation verified (PDF Author/Creator, DOCX core.xml); antivirus hook.
2. Redis rate-limit store, trust proxy, secrets handling, admin MFA, `npm audit` gate.
3. Dockerfiles (multi-stage, non-root), docker-compose, CI (typecheck, lint, test, e2e).
4. Backups/restore runbook, logging, health/readiness, optional S3 adapter.
5. Performance + load smoke test, browser/responsive checks.
6. Final docs, release checklist, v1.0 tag.
Exit gate: fresh-clone build, CI green, deploy to staging, owner sign-off.

## Prompts
See the three prompts below. Paste one at a time into Claude Code in VS Code; approve each phase before the next.

### Prompt A
Read AGENTS.md, README.md, docs/PRODUCT_REQUIREMENTS.md, docs/COMPLETION_ROADMAP_AND_PROMPTS.md and PROJECT_CURRENT_STATE_ANALYSIS.md (note it is outdated: phases 5-8 now exist in code). Follow the AGENTS.md protocol. Execute Phase A only.

1. Show `git status`; propose atomic phase-scoped commit groups and wait for my approval before committing. Then create a backup branch.
2. Run `npm run typecheck`, `npm run lint`, API and web Vitest, and `npm run e2e`. Report exact results; do not claim anything you did not run.
3. Inspect every module under apps/api/src/modules and every page under apps/web/src/pages. Produce docs/PHASE_5_TO_8_AUDIT_REPORT.md: for each of the 17 business rules, status (VERIFIED / PARTIAL / MISSING) with file and test evidence.
4. Fix, in small steps: production config guards (no default JWT secret/DB URL, trust proxy), upload error mapping and size limits, hard-coded OS username, any download or RBAC gaps found. Add supertest tests for papers, author, admin and download authorisation per role on the REAL routers.
5. Reduce `any` usage in new code, then run Prettier in one isolated commit.
6. Update README and merge the two API contracts and two phase numbering schemes into one.
Do not start new features. End with a pass/fail table and stop for approval.

### Prompt B
Phase A is approved. Read docs/PHASE_5_TO_8_AUDIT_REPORT.md and AGENTS.md. Execute Phase B only: close every gap marked PARTIAL or MISSING for the peer-review lifecycle (screening, assignment slots 1/2, COI, accept/decline, blinded evaluator download bound to the review round's version, six 1-5 scores, confidential vs author-visible comments, submit/lock, decisions, override with 20+ char reason and history, revisions v2+ and round 2, withdrawal, publication gate enforced in service and DB, archive, citations, notifications/emails, reminders, audit-log viewer).
Rules: backend enforces everything; evaluators never see author identity or the original file; authors never see reviewer identity or confidential comments; evaluator 1 cannot see evaluator 2 before submitting. Work one sub-feature at a time: plan, implement, test, short report. Add tests for cross-reviewer blindness, DTO leaks, state-machine transitions and transactions. Extend Playwright to cover the full journey (author submit -> admin screen -> two evaluators -> decision -> revision -> round 2 -> accept -> publish). Remove any facade UI. Do not claim tests passed unless you ran them. Stop for approval at the end.

### Prompt C
Phase B is approved. Execute Phase C only: production readiness. (1) Verify blinded-file metadata sanitisation for PDF and DOCX with tests and wire the scanner hook. (2) Redis-backed rate limiting, secure cookie/proxy config, admin MFA proposal, `npm audit` review. (3) Multi-stage non-root Dockerfiles, docker-compose, GitHub Actions CI running typecheck, lint, tests and e2e. (4) Backup/restore runbook, structured logging, readiness probe, optional S3 storage adapter behind the existing storage interface. (5) Load smoke test and responsive/accessibility checks. (6) Final docs and release checklist. Verify a fresh clone builds and runs from the README. Report evidence for each item and stop for sign-off.

---
# REVISED ROADMAP (2026-11-16, owner decisions)
Decisions: evaluators join by apply -> admin approves -> invitation (stays invite-only); separate login pages per role on one secure backend; all four feature groups wanted; new features start AFTER Phase A.

Order: A (finish) -> B (lifecycle proof) -> C (role portals + evaluator onboarding) -> D (feature expansion) -> E (production readiness = old Prompt C).

### Prompt C - Role portals and evaluator onboarding
Phase B is approved. Read AGENTS.md and the audit report. Execute Phase C only.
1. Separate entry pages, one backend: /author/login and /author/register; /evaluator/login and /evaluator/accept-invitation; /admin/login (no register link, not linked from public pages, noindex). Each page calls the same auth API but the server rejects a valid account of the wrong role with a generic error. Keep tab-sync, CSRF and refresh-rotation behaviour. Admin login gets stricter rate limits and audit entries.
2. Public landing page /become-an-evaluator: benefits, eligibility, process, FAQ, application form (name, email, affiliation, discipline, keywords, ORCID, CV upload, declaration of no conflicts). Add EvaluatorApplication model + migration (status PENDING/APPROVED/REJECTED, reviewer notes, timestamps), Zod validation, rate limit, CV through the existing private-file pipeline, email confirmation.
3. Admin queue to review applications; Approve creates the existing evaluator invitation and emails it; Reject sends a polite email. All actions audited. Evaluators still cannot self-register.
4. Redesign the public landing page and navigation for the three audiences; keep accessibility (WCAG AA) and responsive behaviour.
5. Tests: role-mismatch login rejection, application abuse limits, approval-to-invitation flow, Playwright journey applicant -> admin approve -> accept invitation -> evaluator login.
No fake data. Stop for approval.

### Prompt D1 - Reviewer and author tools
Phase C is approved. Execute Phase D1 only, one feature at a time (plan, implement, test, short report):
Reviewer: expertise/profile page, availability toggle, workload view, deadline reminders, review history, downloadable review certificate (PDF), admin-only quality rating (never visible to authors), keyword-based evaluator suggestions for admins (exclude conflicts and authors' affiliations).
Author: pre-submission checklist, revision comparison view (version 1 vs 2 metadata and response letter), downloadable decision letter PDF, timeline of status. ORCID sign-in and similarity-check are OPTIONAL: design them behind adapter interfaces and only wire a real provider if I supply credentials; do not fake results.
Keep double-blind rules: no feature may reveal reviewer identity to authors or author identity to evaluators. Add migrations, tests and DTO-leak tests. Stop for approval.

### Prompt D2 - Admin and platform tools
Phase D1 is approved. Execute Phase D2 only, one feature at a time:
Admin: analytics dashboard (turnaround, acceptance rate, reviewer load), bulk assignment, editable email templates, journal settings, volume/issue builder, audit-log filters + CSV export, user management (deactivate, role-safe).
Platform: TOTP 2FA mandatory for admins, dark mode, global search with role-safe results, real-time notifications (SSE) on top of the existing inbox, public journal site with RSS and citation export.
Every endpoint role-checked on the backend, audited, and tested. Extend Playwright. Stop for approval.


---
# STATUS — updated 2026-11-16

## Phase A — Secure, verify, re-baseline: CLOSED for code, one documentation item open
Done: 16 phase-scoped commits + local branch `backup/phase-a-start` (not pushed); typecheck/lint/tests/Playwright run and recorded; `docs/PHASE_5_TO_8_AUDIT_REPORT.md` written (17 business rules VERIFIED with file and test evidence); config guards (recovery secret, https CORS origin, trust-proxy), 400/413 mapping for malformed/oversized bodies, hard-coded OS username gone from code, route-by-role authorization matrix over all real routes, download matrix, bootstrap-CLI tests; lint warnings 115 -> 0; Prettier applied in one isolated commit.
**Open:** README refresh, merging `API_CONTRACT.md` with `PHASE_4_API_CONTRACT.md`, and unifying the two phase-numbering schemes (Phase A step 6). Left for a single documentation pass so it can describe Phase C's endpoints too.

## Phase B — Finish and prove the peer-review workflow: NOT EXECUTED as a phase
The audit found no PARTIAL or MISSING rule in the lifecycle, and the lifecycle journey is covered by 20 Playwright tests and the API suites. Round-2 appears in API tests (`editorial-workflow.test.ts`) but **not in the Playwright journey** (the browser journey accepts after a revision without a second round). Decision for the owner: accept this as sufficient, or add a round-2 browser test.

## Phase C — Role portals and evaluator onboarding: COMPLETE, awaiting approval
| # | Item | Result | Evidence |
|---|------|--------|----------|
| 1 | Separate entry pages on one backend | Done | `/author/login`, `/author/register`, `/evaluator/login`, `/evaluator/accept-invitation`, `/admin/login`; `POST /auth/login` requires `portal` (AUTHOR/EVALUATOR); administrators use `POST /auth/admin/login`. Wrong role = identical generic 401 (password verified first); `portal-login.test.ts` 22 tests, mutation-checked (13 fail without the role check); Playwright `03-portal-entry-pages` 16 tests |
| 1 | Admin page hardening | Done | no register/apply link and bare header+footer, `noindex, nofollow`, absent from every public page and `robots.txt`; 5 failed attempts/15 min/IP, every attempt and every block audited (`ADMIN_LOGIN_*`); tab-sync, CSRF and refresh rotation verified unchanged |
| 2 | Public `/become-an-evaluator` + application model | Done | `EvaluatorApplication` model + migration `20261116120000` (PENDING/APPROVED/REJECTED, notes, timestamps, DB constraints, one open application per address, decisions immutable by trigger); multipart endpoint with CV through the private pipeline, Zod validation, 3/hour/IP limit, honeypot, queue ceiling, confirmation e-mail; no enumeration oracle (CV inspected before any address lookup) |
| 3 | Admin queue | Done | list/detail/CV download/approve/reject; approve reuses the normal invitation under a row lock (stays PENDING if the invitation cannot be sent); reject e-mail never contains the internal notes; submission, CV download, approval, rejection and e-mail failures audited; evaluators still cannot self-register |
| 4 | Landing page and navigation | Done | three-audience home page with real archive data only, responsive navbar with accessible mobile menu, skip link, footer of real links, WCAG AA |
| 5 | Tests | Done | `evaluator-applications.test.ts` 40 tests (mutation-checked), Playwright `05-evaluator-onboarding` 13 tests (apply -> approve -> accept invitation -> evaluator sign-in; rejection; audit), `04-accessibility` 25 tests |

Final verification of this phase: typecheck 0 errors; lint 0 problems; API 786 tests (27 files); web 42 tests (8 files); Playwright 101 tests (smoke 3, lifecycle 20, access control 24, portals 16, accessibility 25, onboarding 13).

### Not covered / known limits
- axe was run on the public, sign-in, application, admin-queue and portal landing pages. **Not scanned:** wizard steps 2-4, the "Add author" modal, paper-detail pages and the evaluator scorecard (they need seeded data). A manual screen-reader pass has not been done; automated tools find only part of the problems.
- Eligibility, benefits and FAQ wording on `/become-an-evaluator` is a draft grounded in implemented behaviour; the editorial office should confirm the policy text.
- The 90-day re-application cool-down and the 3/hour application limit are defaults (`APPLICATION_RATE_LIMIT_MAX`, `MAX_PENDING_APPLICATIONS`); applicant data retention/erasure is not defined.
- Rate limiters keep counters in memory (single instance). `/auth/refresh` allows 60 per IP per 15 min by default and every page load uses one, so offices behind one NAT address should raise `REFRESH_RATE_LIMIT_MAX`; per-account keying belongs in the production phase.
- `GET /api/v1/health` still reports `database: "not_configured"` (scaffold) — Phase E.
- Docker/CI, S3, Redis rate limiting, MFA and the other production items remain Phase E.

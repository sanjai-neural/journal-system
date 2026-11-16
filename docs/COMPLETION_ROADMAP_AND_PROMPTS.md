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

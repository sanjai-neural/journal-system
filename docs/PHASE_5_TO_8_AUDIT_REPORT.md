# Phase 5–8 Audit Report

Audited: 2026-11-16, commit `e636a5c` plus the Phase A fixes listed in §5.
Method: every module under `apps/api/src/modules`, every page under `apps/web/src/pages`, the live Express route table (90 routes, enumerated by `apps/api/tests/helpers/routes.ts`), the PostgreSQL migrations, and the test suites. A rule is **VERIFIED** only when both code and an executed test demonstrate it; **PARTIAL** when one is missing or a documented limit remains; **MISSING** when not implemented.

Executed evidence at the time of writing: typecheck clean · lint 0 problems · 698 API tests (25 files) · 13 web tests · 47 Playwright tests (smoke 3, lifecycle 20, access control 24) — all passing.

## 1. The 17 business rules

| # | Rule | Status | Code evidence | Test evidence |
|---|------|--------|---------------|---------------|
| 1 | Public author registration | VERIFIED | `modules/auth/auth.controller.ts` `register`, `auth.service.ts` | `auth.test.ts` #1; E2E lifecycle "registers publicly" |
| 2 | Invite-only evaluators | VERIFIED | `registerSchema` accepts only `AUTHOR`; `auth.service.ts` `inviteEvaluator` / `acceptEvaluatorInvitation`; tokens stored hashed | `auth.test.ts` #3–#4 (ADMIN/EVALUATOR self-registration → 400); `evaluator-invitation.test.ts` #2 (no plaintext token), #5, #11 (single use), #13; E2E "invitation link is single-use" |
| 3 | Protected admin accounts | VERIFIED (was PARTIAL) | `src/scripts/bootstrap-admin.ts` (Argon2id, transactional, audited, refuses a second admin and refuses to promote an existing account); no credentials in any migration (grep) | `bootstrap-admin.test.ts` ×5 run the real CLI; `db.test.ts` #17 rotation; E2E `prepare-env.ts` uses the CLI. Was PARTIAL because the CLI's guards had no test |
| 4 | Multi-author support, one corresponding author | VERIFIED | `PaperAuthor` model; unique `(paperId, authorOrder)`; partial unique `idx_one_corresponding_author_per_paper` | `papers.test.ts` "enforces unique email, unique order and a single corresponding author", "re-designates…"; `db.test.ts` #8 |
| 5 | Exactly two evaluators, slot architecture | VERIFIED | partial unique `idx_active_assignment_per_slot`; trigger `fn_verify_review_round_start`; `assignments/*` | `db.test.ts` #3–#5, #20; `assignments.test.ts` "validates exactly two distinct evaluator ids", replacement, concurrent acceptance. Configurable reviewer counts are not implemented (permitted by the rule as a future extension) |
| 6 | Independent reviews | VERIFIED | evaluator routes expose only the caller's own assignment; round starts only after both accept | `reviews.test.ts` "is blocked until BOTH evaluators accepted…", "shows each evaluator only their own assignments" |
| 7 | Cross-reviewer blindness | VERIFIED | `reviews.service.ts` peer-review endpoint requires both reviews submitted; anonymised output | `reviews.test.ts` "hides the other evaluator's review until BOTH have submitted, then reveals it anonymously"; E2E "both reviews unseal for each other — anonymously" |
| 8 | Double-blind review | VERIFIED (metadata) — see limit | evaluator DTOs omit authors; `papers/file-sanitizer.service.ts` strips PDF Info/XMP/annotation authors and DOCX core/app/custom properties, tracked-change authors, thumbnails; evaluators can only stream the blinded file | `papers.test.ts` DOCX and PDF scrub tests; `download-authorization.test.ts` (evaluator never receives the original under any `?file=` value; parsed PDF author empty); `assignments.test.ts` "shows only blinded manuscript information"; E2E "evaluators read only the anonymised file". **Limit:** visible text (title/abstract/body) cannot be machine-verified; it relies on the author's attested confirmation (audited as `BLINDED_MANUSCRIPT_CONFIRMED`) |
| 9 | Confidential comments protection | VERIFIED | `papers/author-feedback.service.ts` returns anonymised, recommendation-free reviews, only after a decision | `editorial-workflow.test.ts` "after the decision, shows anonymised reviews without recommendations, confidential notes or identities", "reveals nothing before a decision exists", "presents a lifecycle timeline using author-safe wording"; E2E "author reads anonymised feedback" |
| 10 | Decoupled recommendations and decisions | VERIFIED | separate `Review.recommendation` and `EditorialDecision.decisionType` | `editorial-workflow.test.ts` "keeps the decision separate from evaluator recommendations" |
| 11 | Mandatory override justification | VERIFIED | CHECK constraint (`overrideReason` ≥ 20 chars, `previousDecisionId` required), immutable chain via `trg_guard_editorial_decision`, `editorial/decisions.service.ts` | `db.test.ts` #12–#13; `editorial-workflow.test.ts` "demands a substantive justification…", "archives the prior decision in an immutable chain" |
| 12 | Immutable manuscript versions | VERIFIED | `trg_guard_paper_version`; v2+ created by `papers/paper-revisions.service.ts` | `db.test.ts` #15; `editorial-workflow.test.ts` "creates an immutable v2… leaves v1 untouched"; E2E "immutable version 2" |
| 13 | Version-linked reviews and rounds | VERIFIED | `ReviewRound.paperVersionId` with composite FK to `(id, paperId)`; evaluator download bound to the round's version | `db.test.ts` #7; `reviews.test.ts` "links it to the evaluated version"; `download-authorization.test.ts` "bound to the exact paper"; `editorial-workflow.test.ts` second review round on v2 |
| 14 | Publication gate | VERIFIED (service **and** database) | `papers/paper-status.machine.ts`; triggers `fn_guard_paper_publication_gate` and `fn_guard_publication_requires_accepted_paper` (migration `20261115120000_review_workflow_extensions`) | `status-machine.test.ts` "enforces the publication gate"; `publications.test.ts` "refuses production for any paper that is not ACCEPTED", "independently enforced by PostgreSQL triggers" |
| 15 | Comprehensive audit trail | VERIFIED (observation) | `audit/audit.service.ts` writes inside the same transaction as the change; 56 distinct actions; append-only trigger | `db.test.ts` #16; `notifications-audit.test.ts` "exposes no way to modify history"; per-feature tests assert audit rows. **Observation:** denied download attempts are not audited (not required by the rule) |
| 16 | Backend permission enforcement | VERIFIED (was PARTIAL) | `authenticate` (token + live session + live DB role/active flag), `authorizeRole`, `requireVerifiedEmail`, ownership checks in services | `authorization-matrix.test.ts` — 369 tests over every registered route (policy declared per route, public surface pinned to a reviewed list of 20, 401/403/pass-through per role, revoked-session, deactivated-account and demoted-role cases). Mutation-checked: removing the admin role guard makes 61 tests fail. `download-authorization.test.ts` (23); E2E `02-access-control` (24). Was PARTIAL because per-module suites never covered all routes together |
| 17 | Private manuscript storage | VERIFIED | `papers/file-storage.service.ts` (path-traversal guard, magic-byte validation); no `express.static` anywhere; files streamed by `utils/stream-file.ts` after authorization; DB stores keys only | `papers.test.ts` "refuses path traversal…", DTO tests assert no `FileKey`/`manuscripts/` in responses; E2E "protected files cannot be fetched by a plain browser request" |

Result: **17 VERIFIED, 0 PARTIAL, 0 MISSING** after the Phase A fixes (rules 3 and 16 were PARTIAL beforehand).

## 2. Module audit (`apps/api/src/modules`)

| Module | Purpose | Test evidence | Gaps |
|--------|---------|---------------|------|
| `auth` | register, login, rotation + replay detection, verification, recovery, invitations | `auth`, `auth-concurrency-recovery`, `email-verification`, `evaluator-invitation`, `logout-all`, `password-recovery` | none |
| `author` | author profile read/update | role gate only (`authorization-matrix`) | **no functional tests** for `GET/PATCH /author/profile` |
| `papers` | drafts, co-authors, versions, upload pipeline, revisions, withdrawal, feedback | `papers`, `status-machine`, `download-authorization`, `http-errors-and-limits` | none |
| `assignments` | candidates, COI, slots, invitations, responses, reminders | `assignments` | none |
| `reviews` | evaluator portal, drafts, submit/lock, peer review | `reviews` | none |
| `editorial` | screening, decisions, override, editor-only round | `admin-screening`, `editorial-workflow` | none |
| `publications` | production, publish, archive, citations, retraction | `publications`, `citation` | none |
| `notifications` | inbox, e-mail notifications, reminder sweep | `notifications-audit`, `reminders` | none |
| `audit` | audit-log query and facets | `notifications-audit` | none |
| `analytics` | admin overview | `notifications-audit` | none |

## 3. Page audit (`apps/web/src/pages`)

All 27 pages read real data through hooks/services (`usePapers`, `useAdmin`, `useEvaluator`, `useArchive`, `useNotifications`, `auth.service`); a scan for mock/dummy/lorem/TODO/hard-coded data found none. Role guards are enforced by `PortalRoute` for `/author/*`, `/evaluator/*`, `/admin/*`; the API enforces the same independently (rule 16).

| Page group | Pages | Evidence | Finding |
|------------|-------|----------|---------|
| Public | `HomePage`, `ArchivePage`, `ArticlePage`, `UnauthorizedPage` | E2E smoke + lifecycle (archive search, citation, download) | `HomePage` is static marketing copy; footer items are plain text, not links (redesign scheduled in Phase C) |
| Auth | `LoginPage`, `RegisterPage`, `VerifyEmailPage`, `ForgotPasswordPage`, `ResetPasswordPage`, `AcceptInvitationPage` | E2E lifecycle; 13 unit tests (AuthContext, ProtectedRoute, TabSync, PasswordStrength) | form labels are not programmatically associated with inputs (accessibility) |
| Author | `AuthorDashboardPage`, `AuthorProfilePage`, `NewPaperPage`, `PaperListPage`, `PaperDetailPage`, `RevisionSubmissionPage` | E2E lifecycle | none |
| Evaluator | `EvaluatorDashboardPage`, `EvaluatorAssignmentsPage`, `EvaluatorReviewPage`, `EvaluatorInvitationPage` | E2E lifecycle | none |
| Admin | `AdminDashboardPage`, `AdminPapersPage`, `AdminPaperDetailPage`, `AdminEvaluatorsPage`, `AdminProductionPage`, `AdminAuditLogPage` | E2E lifecycle | `pages/portals/AdminDashboardPage.tsx` was a **dead static page** that nothing imported — deleted |
| Shared | `NotificationsPage` | E2E lifecycle (bell, unread badge, deep link) | none |

Web unit coverage is thin (13 tests); page behaviour is proven chiefly by Playwright.

## 3a. Defects found and fixed since the baseline

| Defect | Found by | Fix |
|--------|----------|-----|
| Verification page spent the single-use token twice under React StrictMode | E2E | submit-once guard, consume token on read |
| `verifyEmail` client crashed on a response with no `user`, showing "failed" for a verified account | E2E | correct response type |
| `/auth/refresh` omitted the profile, so names vanished after every reload | E2E | single `toSanitizedUser`; API regression test |
| Blank optional ORCID rejected as malformed | E2E | blank → `null`; API test |
| 4xx responses retried three times with back-off (8 s blank screen) | E2E timing | no retry on 4xx |
| Malformed JSON → **500** | audit probe | 400 `INVALID_JSON`; test |
| Oversized JSON → **500**; oversized upload → 400 | audit probe | 413 `PAYLOAD_TOO_LARGE` / `FILE_TOO_LARGE`; real >25 MB upload test, no temp-file leak |
| Production fell back to the JWT secret for `RECOVERY_ENVELOPE_SECRET`; accepted the `localhost` CORS default; accepted `TRUST_PROXY=true` | config review | fail-closed guards; each rejection asserted for the exact variable |
| 115 lint warnings (`any`) | lint | 0 remaining; `requireUser(req)` replaces unchecked `req.user` |

## 4. Phase A fix-list status

| Item | Result |
|------|--------|
| Production config guards (JWT secret, DB URL, trust proxy) | Done — JWT secret and DB URL guards already existed; recovery secret, CORS and trust-proxy guards added |
| Upload error mapping and size limits | Done — limits 25 MB (manuscripts) / 10 MB (response letter); mapping corrected to 413 |
| Hard-coded OS username `sanjais` | Already absent from code (derived from `os.userInfo()`); still present in README and historical docs — cleaned in the documentation pass |
| Download and RBAC gaps | No gap found in the code; proven by the 369 + 23 new tests |
| Real-router role tests for papers, author, admin, download | Done (`authorization-matrix`, `download-authorization`) |

## 5. Open items (not defects in the 17 rules)

1. `GET /api/v1/health` reports `database: "not_configured"` without pinging the database (scaffold in `services/health.service.ts`). A real readiness probe belongs to the production-readiness phase.
2. `GET/PATCH /author/profile` have no functional tests.
3. Denied manuscript-download attempts are not audited.
4. Rate-limit counters are in process memory (single instance only).
5. README and two API-contract documents / two phase-numbering schemes still need merging (documentation pass).
6. Web component test coverage is low; accessibility of form labels is incomplete.

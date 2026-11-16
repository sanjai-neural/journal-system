> **Superseded — historical snapshot of 2026-11-15.** It was written before the review workflow, evaluator portal, decisions, publication, applications and role-specific sign-in existed, and its completion estimate and defect list no longer apply. For the current state see [`README.md`](README.md), [`docs/PHASE_5_TO_8_AUDIT_REPORT.md`](docs/PHASE_5_TO_8_AUDIT_REPORT.md) and [`docs/COMPLETION_ROADMAP_AND_PROMPTS.md`](docs/COMPLETION_ROADMAP_AND_PROMPTS.md).

# PROJECT_CURRENT_STATE_ANALYSIS

# Journal Submission, Peer Review & Publication Management System

| | |
| :--- | :--- |
| **Analysis date** | 2026-11-15 |
| **Repository** | `/Users/sanjais/PROJECT WHERHOUS/Journal` (branch `main`, HEAD `75f0a0f`) |
| **Mode** | Read-only analysis. No source, config, schema, migration, or existing-doc file was modified. This report is the only file added to the repo. |
| **Governing document** | `AGENTS.md` (11-step protocol; 17 business rules) |

## How to read this report

Every finding carries one of four verification tags, and none is taken from documentation alone.

| Tag | Meaning in this report |
| :--- | :--- |
| **VERIFIED** | I executed something this session that confirms it (test run, compile, in-process HTTP probe, `prisma migrate status`, `git`). |
| **PARTIALLY VERIFIED** | Source was read and compiles/typechecks, and some indirect evidence exists, but the behaviour itself was not exercised by any test or probe. |
| **UNVERIFIED** | A document claims it, or it is plausible, but I could not confirm it. |
| **NOT IMPLEMENTED** | The code does not exist (confirmed by route/module inspection). |

**Method and coverage limits** (so the confidence level is clear):

- Read in full: `schema.prisma`, the DDL sections of all four migrations, `app.ts`, every route file, every middleware, `env.ts`, the whole `papers` module (service, controller, validation, file storage, versions), the registration / login / evaluator-invite / accept / password-reset / logout-all logic in `auth.service.ts`, `password.service.ts`, `token.service.ts`, `bootstrap-admin.ts`, `App.tsx`, `api-client.ts`, both non-author portal pages, and the Phase 3F closure, Phase 4 known/remaining-issue, and final-correction reports.
- Skimmed, not read line-by-line: `session.service.ts` rotation internals, `token.repository.ts`, `auth.controller.ts`, the email templates/adapters, the web auth pages, `SubmissionWizard.tsx` (1,007 lines), `db.test.ts` (1,878 lines). Where I rely on these, I rely on the passing test suite rather than my own line review, and say so.
- Not run: any browser/UI session, SMTP delivery, `npm audit` (it would transmit the dependency manifest to the npm registry), load tests, Playwright (not installed), Docker (no Dockerfiles exist).
- Side effects of my verification runs: the API test suite `TRUNCATE`s tables in the isolated **`journal_test_db`** as part of its normal setup. The development database `journal_db` was only queried read-only (`prisma migrate status`). Build outputs and an in-process probe script were written to the session scratchpad, not the repo. `git status` was 92 entries before and after.

---

## 1. Executive Summary

**What exists.** A secure, well-tested **authentication and identity foundation** (Phases 1–3) and a **backend-complete, but untested, author submission engine** (Phase 4, Tier 2B). The database schema for the *entire* product, including peer review, decisions, publication, and audit, is already in place with unusually strong DB-level integrity (triggers, partial unique indexes, composite FKs), and every migration is applied to both databases.

**What does not exist.** Everything after an author clicks *Submit*. There is no admin screening, reviewer assignment, evaluator review, scoring, editorial decision, revision round, publication, public archive, notification API, or audit viewer. The Admin and Evaluator portals are static placeholder pages. Of the 43 endpoints in `docs/API_CONTRACT.md`, **20 exist as documented, 1 exists under a different path, and 22 do not exist.**

**Verified numbers (reproduced today):**

| Check | Result |
| :--- | :--- |
| `npm run typecheck` (3 workspaces) | exit 0 |
| Backend Vitest | **8 files, 111 / 111 passed** (4.95 s, against `journal_test_db`) |
| Frontend Vitest | **5 files, 13 / 13 passed** |
| Production compile (API `tsc`, web `vite build`, into scratchpad) | succeeds |
| `prisma validate`, `migrate status` (dev and test DB) | valid; 4/4 migrations applied |
| Prettier | **31 files** fail |
| Lint | **fake** (`echo 'API lint passed'`); ESLint is not installed |

**The headline discrepancy.** The documented totals (111 + 13 = 124 tests) are *identical* to the Phase 3F report. **Phase 4 added zero automated tests.** The whole `papers` module (17 route registrations, file validation, ownership checks, the submission transaction) has no HTTP-level test coverage.

**Two verified integration defects the documentation missed:**

1. **Evaluator invitation acceptance is broken end-to-end.** The web client calls `POST /api/v1/auth/evaluators/accept-invitation`; I confirmed that route returns **404**. The backend serves `/auth/evaluators/accept`. This contradicts the "Phase 3F VERIFIED / closed" claim.
2. **Manuscript download links cannot work.** The UI uses plain `<a href>` links, but the backend authenticates only via an `Authorization: Bearer` header held in JS memory. A link navigation sends none, and I confirmed the endpoint returns **401**.

**Overall completion: approximately 35%** (plan-phase arithmetic 4.15 of 11 ≈ 38%; effort-weighted ≈ 30% because the unbuilt peer-review core is the heaviest block). See the end of the report.

**Critical process risk.** Only 2 commits exist (last: 2026-11-03). **Roughly two weeks of Phase 3B–4 work, 92 changed/untracked paths, exists only in the working tree.**

### Role journey status

| Role | Step | Status |
| :--- | :--- | :--- |
| Author | Register, verify email, log in, sessions, password reset | **VERIFIED** (tests) |
| Author | Create draft, co-authors, upload, validate, submit | **PARTIALLY VERIFIED** (no tests) |
| Author | Download own manuscript from the UI | **Broken** (BUG-02) |
| Author | See reviewer feedback / decision, revise (v2+), withdraw | **NOT IMPLEMENTED** |
| Evaluator | Receive invite (backend) | **VERIFIED** |
| Evaluator | Activate account via UI | **Broken** (BUG-01) |
| Evaluator | Accept/decline assignment, read blinded paper, score, submit review | **NOT IMPLEMENTED** |
| Admin | Bootstrap CLI, log in, invite evaluators (backend) | **VERIFIED** / **PARTIALLY VERIFIED** (bootstrap CLI never executed by tests) |
| Admin | Screen, assign, decide, override, publish, view audit log | **NOT IMPLEMENTED** |

---

## 2. Actual Technology Stack

| Tier | Actual (from `package.json`, `npm ls`, runtime) | Notes |
| :--- | :--- | :--- |
| Monorepo | npm workspaces: `apps/api`, `apps/web`, `packages/shared-types` | Node v22.22.2, npm 10.9.7. No `engines` field. |
| Frontend | React 18.3.1, TypeScript 5.6 strict, Vite 5.4.21, Tailwind 3.4.19, React Router 6, TanStack Query 5, lucide-react | No `react-hook-form` (the Phase 4 plan listed it). |
| Backend | Express 4.22.3, TypeScript strict (NodeNext ESM), Zod 3.25, `helmet` 8.3, `cors`, `cookie-parser`, `morgan`, `express-rate-limit` 8 | In-memory rate limiter store. |
| Auth | `argon2` 0.45 (Argon2id 64 MB / t=3 / p=4), `jsonwebtoken` (HS256), SHA-256-hashed opaque refresh tokens, AES-256-GCM recovery envelope | |
| Database | PostgreSQL 18.4 (local Homebrew), Prisma 5.22.0 | |
| File handling | `formidable` 3.5.4 + hand-written magic-byte and ZIP central-directory checks | The Phase 4 plan listed `multer`, `file-type`, `pdf-lib`, `jszip`, `uuid`; **none are installed or used.** |
| Email | `nodemailer`; strategy adapters `console`, `memory`, `smtp` | Production config guard requires `smtp`. |
| Testing | Vitest 2.1.9, Supertest 7 (API), Testing Library + jsdom (web) | **Playwright is not installed** (0 matches in any `package.json`). |
| Tooling | Prettier 3; ESLint config file present but **ESLint and `@typescript-eslint` are not installed** | `lint` scripts are `echo`. |
| Not present | Dockerfiles, docker-compose, CI config, `playwright.config`, sanitization library (DOMPurify / sanitize-html), antivirus hook, S3 adapter | |

---

## 3. Current System Architecture

**Backend** is a layered modular monolith: `routes → controller → service → repository → Prisma`, organised under `apps/api/src/modules/{auth,author,papers}`. Cross-cutting pieces: `middlewares/` (authenticate, authorize-role, csrf, rate-limit, file-upload, require-verified-email, error handler), `services/email/` (strategy pattern), `utils/cookie.util.ts`, `scripts/` (admin CLIs). Routes mount under `/api/v1` (`routes/index.ts`): `/health`, `/auth`, `/admin`, `/author`, `/papers`.

**Request security chain:** `helmet` → `cors` (single origin, credentials) → `cookie-parser` → JSON/urlencoded parsers (10 MB) → router → `authenticate` (verifies JWT, then **re-checks the DB session and the live user row**, so role/active status are never trusted from the token) → `authorizeRole` → `requireVerifiedEmail` → `validateCsrf` (mutations) → controller (Zod parse) → service (ownership + state checks, transactions) → Prisma.

**Frontend** is a Vite SPA: `AuthContext` (9 formal lifecycle states, memory-only access token), `api-client.ts` (monotonic session generation, single 401 retry), `tab-sync.service.ts` (Web Locks multi-tab coordination), `ProtectedRoute` (role guard + verification banner), pages under `pages/{auth,author,papers,portals}`, and `usePapers` hooks over TanStack Query.

**File storage:** private filesystem, `storage/manuscripts/<paperId>/<versionId>/{manuscript,blinded}-<uuid>.{pdf,docx}`. Keys are server-generated. Files are streamed only through the authenticated download route. `storage/` contents are git-ignored. Files are never stored in the DB (Rule 17 **PARTIALLY VERIFIED**: code reviewed; no test).

**Deviations from `AGENTS.md` §6.1:**

- `routes/admin.routes.ts` lives outside the module pattern and delegates to `AuthController`.
- Five alias or duplicate route registrations exist: the `/auth/evaluators/{invite,invitations,invitations/:id}` copies of the `/admin` routes, `/auth/invitations/accept`, and `/papers/:id/files/:vid/download`.
- No `validations/` coverage for route **params** (§6.2 requires it).
- Several files are large: `SubmissionWizard.tsx` (1,007 lines), `auth.service.ts` (994), `session.service.ts` (734), `auth.controller.ts` (598), `papers.service.ts` (505).

---

## 4. Implemented Features

### 4.1 Verified by executed tests (111 backend + 13 frontend, all passing today)

| Feature | Evidence (file → tests) | Tag |
| :--- | :--- | :--- |
| 18-model / 9-enum schema, FKs, partial unique indexes, CHECKs, immutability and completeness triggers, append-only `AuditLog` | `tests/db.test.ts` (29); `prisma migrate status` = up to date on both DBs | **VERIFIED** |
| Admin credential rotation (transactional: update, revoke sessions, audit) | `db.test.ts` test 17 → `executeAdminCredentialRotation` | **VERIFIED** |
| Public Author registration; role forced to AUTHOR; Admin/Evaluator self-registration rejected; password policy | `tests/auth.test.ts` (24) | **VERIFIED** |
| Login with Argon2id, constant-time dummy verify for unknown email, inactive-account rejection | `auth.test.ts` | **VERIFIED** |
| Refresh-token rotation with `familyId` lineage, **replay detection revoking the whole family + `SECURITY_ALERT` audit**, concurrent-refresh single-winner | `auth.test.ts`, `auth-concurrency-recovery.test.ts` (8) | **VERIFIED** |
| Cookie-free idempotent refresh recovery, cookie reconciliation, stale-predecessor logout without false replay alert | `auth-concurrency-recovery.test.ts` | **VERIFIED** |
| Logout, logout-all (atomic, audited) | `auth.test.ts`, `logout-all.test.ts` (7) | **VERIFIED** |
| Email verification: 256-bit token, SHA-256-only at rest, single-use, expiry, wrong-purpose, concurrent consumption, resend anti-enumeration, rate limit, audit, transport-failure resilience | `email-verification.test.ts` (18) | **VERIFIED** |
| Password recovery: anti-enumeration, 1 h single-use token, atomic session revocation | `password-recovery.test.ts` (9) | **VERIFIED** |
| Evaluator invite-only provisioning: admin-only, single-use token, email locked to invite, revoke, list, delivery-failure rollback | `evaluator-invitation.test.ts` (14) | **VERIFIED** (via the `/auth/evaluators/*` aliases only; see §8) |
| JWT forgery/expiry rejection; live DB session cross-check; `authorizeRole`; `requireVerifiedEmail`; login brute-force limiter (429) | `auth.test.ts` | **VERIFIED** (RBAC tested on synthetic routes, see §11) |
| Security headers (CSP, HSTS, `nosniff`) | in-process probe, this session | **VERIFIED** |
| Frontend: `AuthContext` states, `ProtectedRoute` guards, `PasswordStrength`, Web Locks tab-sync reauth mandate, app shell render | `apps/web/tests/*` (13) | **VERIFIED** (units only) |

### 4.2 Implemented in code, not exercised by any test

| Feature | Evidence | Tag |
| :--- | :--- | :--- |
| Author profile `GET/PATCH /author/profile` | `author.routes.ts`, `author.service.ts` | **PARTIALLY VERIFIED** |
| Paper draft CRUD with `JRN-YYYY-NNNN` codes under `pg_advisory_xact_lock` | `papers.service.ts`, `paper-code.service.ts` | **PARTIALLY VERIFIED** |
| Co-author roster (add/update/remove/set-corresponding), exactly-one-corresponding enforced in submit and by DB partial unique index | `paper-authors.service.ts`; index `idx_one_corresponding_author_per_paper` is tested in `db.test.ts` | **PARTIALLY VERIFIED** |
| Manuscript upload: 25 MB cap, PDF/DOCX magic bytes, extension match, OOXML central-directory validation (rejects arbitrary ZIPs), separate blinded file, SHA-256, server-side blinded-confirmation, orphan-file cleanup | `file-storage.service.ts`, `file-upload.middleware.ts`, `paper-versions.service.ts` | **PARTIALLY VERIFIED** |
| Submission pre-validation and atomic submit (row lock, 9-point check, lock versions, audit, notifications) | `papers.service.ts:submitPaper` | **PARTIALLY VERIFIED** |
| Authorised, role-aware, audited streaming download (Author = original, Admin = original, Evaluator = blinded and only with an assignment, fail-closed) | `paper-versions.service.ts:downloadManuscript` | **PARTIALLY VERIFIED** |
| Admin bootstrap CLI (env-driven, Argon2id, refuses if an admin exists, audited) | `scripts/bootstrap-admin.ts`; no test imports it | **PARTIALLY VERIFIED** (read, never executed) |
| Author dashboard, paper list/detail, 5-step `SubmissionWizard`, profile page | `apps/web/src/pages/{author,papers,portals}`, `components/papers` | **PARTIALLY VERIFIED** (typecheck + build only; no browser run) |

---

## 5. Partially Implemented Features

| Feature | What exists | What is missing | Evidence |
| :--- | :--- | :--- | :--- |
| **Double-blind (Rule 8)** | Separate blinded file, mandatory for submission, author must affirm anonymisation (enforced in middleware and service), evaluator downloads fail closed, storage keys never serialised in DTOs | **No automated metadata/content sanitisation.** The blinded file is author-supplied. The only machine check is that its SHA-256 differs from the original. PDF `Author/Creator` and DOCX `docProps/core.xml` pass through untouched. Admitted as "Phase 5 enhancement" in `PHASE_4_TIER_2B_KNOWN_ISSUES.md` §2.1. | `file-storage.service.ts:199-213`, `paper-versions.service.ts` |
| **Immutable versions (Rule 12)** | DB trigger `trg_guard_paper_version`; submit locks versions | Only `versionNumber: 1` can ever be created (`paper-versions.service.ts:116`). While a paper is a DRAFT the single version is mutated in place by design. No v2+, `rebuttalFileKey` unused. | |
| **Audit trail (Rule 15)** | Writes for auth, draft create/update/delete, upload, blinded confirmation, download, submit | No read API, no viewer; covers only the flows that exist | `routes/*`: 0 audit routes |
| **Notifications** | `Notification` rows written on submit (author + every active admin) | No list/read/mark-read API, no UI bell. 8 of 9 `NotificationType` values are never used. Admin link `/admin/submissions/:id` resolves to the static dashboard. | `papers.service.ts:431,448` |
| **Evaluator invitation** | Account-provisioning invites with 7-day tokens | Not linked to any paper assignment (`InvitationToken.assignmentId`, purpose `REVIEW_INVITATION` unused). Admin-supplied `discipline` is validated but only written to the audit log. `message` is accepted but never used. | `auth.service.ts:545-640` |
| **Design system** | Tailwind tokens, ad-hoc styled pages | `components/ui/` contains only `HealthCard.tsx`. No Button/Input/Modal/Table/Toast/Skeleton primitives (Phase 4 plan §Phase 4). | `ls apps/web/src/components/ui` |
| **Author status tracking** | Status badge, metrics, version list | No reviewer feedback tab, decision letter, revision deadline | |
| **Admin / Evaluator portals** | Routed, role-guarded shells | **Static facades**, see BUG-05 | `AdminDashboardPage.tsx`, `EvaluatorDashboardPage.tsx` |

---

## 6. Features Not Yet Implemented (confirmed absent)

Confirmed by listing `apps/api/src/modules` (only `auth`, `author`, `papers` exist) and every route file (admin router has exactly 3 routes).

- **Admin:** paper list/detail and filters, desk screening (`SUBMITTED → ADMIN_SCREENING → DESK_REJECTED | AWAITING_REVIEWER_ASSIGNMENT`), evaluator directory/search/workload, reviewer assignment with Slot 1/Slot 2 and slot replacement, deadline management, conflict-of-interest flagging.
- **Evaluator:** assignment invitation page, accept/decline, COI declaration, assignment queue, blinded reader, 6-criterion scorecard, partitioned comments, draft-save, submit/lock, auto-advance to `REVIEWS_COMPLETED` / `DECISION_PENDING`, cross-reviewer blindness endpoints.
- **Editorial:** decision studio, `ACCEPT / MINOR / MAJOR / REJECT` decisions, override with justification and history (DB rules exist; no service), author-visible feedback delivery.
- **Revisions:** v2+ upload, rebuttal letters, second review rounds, `REVISION_SUBMITTED` flow, withdrawal (`WITHDRAWAL_REQUESTED → WITHDRAWN`).
- **Publication:** production queue, DOI/volume/issue/pages, camera-ready upload, publish/unpublish, public archive, search, citation export. **The Rule 14 publication gate has no enforcement anywhere:** no service, and no DB trigger or CHECK ties `Publication` to `Paper.status`.
- **Cross-cutting:** notifications API/UI, email on submit/assignment/decision (only auth emails exist), reminder/deadline scheduler (`ASSIGNMENT_REMINDER` type is unused), audit-log viewer, analytics, malware scanning, metadata sanitisation, S3 adapter.
- **Quality/ops:** Playwright E2E, ESLint, CI, Docker/production images, Redis rate-limit store, dependency audit.

---

## 7. Database Architecture and Relationships

**Status: VERIFIED** (`prisma validate` OK; `migrate status`: 4 migrations, "Database schema is up to date" on `journal_db` **and** `journal_test_db`; 29 DB integrity tests pass).

**18 models, 9 enums** (`schema.prisma`): `UserRole, PaperStatus (16 values), AssignmentStatus, ReviewRecommendation, EditorialDecisionType, ScoreCriterion, RoundStatus, NotificationType, AuthTokenType`.

```
User 1─1 AuthorProfile            User 1─1 EvaluatorExpertise
User 1─N UserSession (familyId, replacedBySessionId 1:1 chain)
User 1─N AuthToken (EMAIL_VERIFICATION | PASSWORD_RESET)    InvitationToken (email, purpose, optional assignmentId)
User 1─N Paper (submittingUserId, RESTRICT)
Paper 1─N PaperAuthor (authorOrder, optional userId, exactly one corresponding)
Paper 1─N PaperVersion (versionNumber, manuscriptFileKey, blindedFileKey, rebuttalFileKey, checksum, isLocked)
Paper 1─N ReviewRound ──(paperVersionId,paperId) composite FK──> PaperVersion(id,paperId)
ReviewRound 1─N ReviewAssignment (slotNumber 1|2, evaluatorId) 1─0..1 Review 1─N ReviewScore (6 criteria)
ReviewRound 1─N EditorialDecision (isCurrent, isOverride, previousDecisionId 1:1 chain, overrideReason)
Paper 1─0..1 Publication (doi unique, isUnpublished + reason)
ConflictOfInterest (evaluator, paper, paperAuthor composite FK)    Notification    AuditLog (append-only)
```

**Custom DDL in migrations (not expressible in `schema.prisma`)**, all covered by `db.test.ts`:

| Mechanism | Name |
| :--- | :--- |
| Partial unique indexes | `idx_active_assignment_per_slot`, `idx_one_corresponding_author_per_paper`, `idx_current_decision_per_round`, `idx_coi_evaluator_paper` |
| CHECKs | slot ∈ {1,2}; score 1–5; decision override (≥20-char reason + previous link); unpublish consistency (≥20-char reason); invitation purpose; `chk_user_email_verified_consistency`; `chk_session_not_self_replacing`; COI paper/author consistency |
| Composite FKs | `ReviewRound → PaperVersion(id, paperId)`; `ConflictOfInterest → PaperAuthor(id, paperId)` |
| Triggers | `trg_guard_paper_version`, `trg_guard_review`, `trg_guard_review_score`, `trg_guard_editorial_decision`, `trg_audit_log_write_only`, `trg_verify_review_completeness`, `trg_verify_review_round_start` (both slots accepted before round starts) |

**Business-rule coverage in the data layer:**

| Rule | DB-enforced | Service-enforced |
| :--- | :--- | :--- |
| 4 multi-author, one corresponding | yes | yes (Phase 4) |
| 5 two slots, one active per slot | yes | **no service** |
| 10 recommendation vs decision decoupled | yes (separate enums/tables) | no service |
| 11 override history + reason | yes | **no service** |
| 12 immutable versions | yes (trigger) | partial (v1 only) |
| 13 round references exactly one version | yes (composite FK) | no service |
| 14 publication gate | **no** | **no** |
| 15 audit append-only | yes (trigger) | write side partial |

**Schema observations** (not defects today):

- `PaperVersion.blindedFileKey` is non-nullable, so "no blinded file" is stored as the empty string `''` (`file-storage.service.ts:199`). A nullable column would be safer.
- `InvitationToken.purpose` is a free `VARCHAR` plus CHECK; `docs/IMPLEMENTATION_PLAN.md` describes an `InvitationPurpose` enum that does not exist. The code also references a purpose `'EVALUATOR_INVITATION'` that the CHECK forbids; that branch is dead code (`auth.service.ts:664`, `:763`).
- `ReviewAssignment` carries no `paperVersionId` of its own. The version is reachable through `reviewRound`, which satisfies Rule 13 indirectly.
- **UNVERIFIED risk:** partial indexes and triggers live only in raw SQL. I did not run `prisma migrate diff` / `migrate dev`, so I cannot say whether a future auto-generated migration would try to drop them. Check this before the next schema change.
- Verified earlier suspicion: the initial migration created `Review.evaluatorId`, but migration 2 drops it (`20261103051000_…:6-8`). **No drift.**

---

## 8. API Implementation Status

**41 route registrations exist** (18 auth, 3 admin, 2 author, 17 papers, 1 health), including 5 aliases. Contract: `docs/API_CONTRACT.md` (43 endpoints) plus `docs/PHASE_4_API_CONTRACT.md`.

### 8.1 Contract vs reality

| # | Contract endpoint | Status | Evidence |
| :-: | :--- | :--- | :--- |
| 1 | `POST /auth/register` | **VERIFIED** | auth.test.ts |
| 2 | `POST /auth/login` | **VERIFIED** | auth.test.ts |
| 3 | `POST /auth/refresh` | **VERIFIED** | auth.test.ts, concurrency suite |
| 4 | `POST /auth/logout` | **VERIFIED** | |
| 5 | `POST /auth/logout-all` | **VERIFIED** | logout-all.test.ts |
| 6 | `POST /auth/verify-email` | **VERIFIED** | email-verification.test.ts |
| 7 | `POST /auth/resend-verification` | **VERIFIED** | |
| 8 | `POST /auth/forgot-password` | **VERIFIED** | password-recovery.test.ts |
| 9 | `POST /auth/reset-password` | **VERIFIED** | |
| 10 | `POST /auth/accept-evaluator-invitation` | **PATH MISMATCH**: backend serves `/auth/evaluators/accept` (+ `/auth/invitations/accept`); the web client calls `/auth/evaluators/accept-invitation` (404). | `auth.routes.ts:51,56`; `auth.service.ts:137` (web); probe |
| 11 | `GET /auth/me` | **VERIFIED** | |
| 12 | `POST /admin/evaluators/invite` | **PARTIALLY VERIFIED**: handler tested via `/auth/evaluators/invite` alias; the `/admin` route is never hit by a test | `admin.routes.ts`; tests |
| 13 | `GET /admin/evaluators/invitations` | **PARTIALLY VERIFIED** (alias tested once) | |
| 14 | `DELETE /admin/evaluators/invitations/:id` | **PARTIALLY VERIFIED** (tests use `POST /auth/evaluators/revoke`) | |
| 15 | `POST /papers` | **PARTIALLY VERIFIED** | no HTTP test |
| 16 | `GET /papers` | **PARTIALLY VERIFIED** | |
| 17 | `GET /papers/:paperId` | **PARTIALLY VERIFIED** | |
| 18 | `POST /papers/:paperId/submit` | **PARTIALLY VERIFIED** | |
| 19 | `POST /papers/:paperId/withdraw` | **NOT IMPLEMENTED** | |
| 20 | `POST /papers/:paperId/authors` | **PARTIALLY VERIFIED** | |
| 21 | `PUT /papers/:paperId/authors/reorder` | **NOT IMPLEMENTED** (reorder only via `PATCH …/authors/:id` `authorOrder`) | |
| 22 | `POST …/versions/upload` | **PARTIALLY VERIFIED**, implemented as `POST /papers/:id/files` per the Phase 4 contract | |
| 23 | `GET …/versions/:versionId/download` | **PARTIALLY VERIFIED** server-side; **UI usage broken** (BUG-02) | probe: 401 without header |
| 24–43 | `GET /admin/papers`; `POST /admin/papers/:id/desk-screening`; `GET /admin/evaluators`; `POST …/assignments`; slot replace; `GET /evaluator/invitations/:token`; respond; conflict; `GET /evaluator/assignments`; submit review; `GET /admin/papers/:id/reviews`; decisions; override; `POST /papers/:id/revisions`; publications create/publish/unpublish; `GET /public/archive/papers`; archive download; `GET /admin/audit-logs` | **NOT IMPLEMENTED** (20 endpoints) | `ls modules`; probe: `/public/archive/papers` → 404 |

**Tally (43 total):** 20 implemented as documented (10 **VERIFIED**: #1–9 and #11; 10 **PARTIALLY VERIFIED**: #12–18, #20, #22, #23), 1 with a divergent path (#10), 22 not implemented (#19, #21, #24–43).

> Probe caveat: `POST /admin/papers/x/desk-screening` returned **401**, not 404, because the admin router applies `authenticate` to *every* `/admin/*` path before 404 handling. A 401 on an admin path is **not** evidence that the endpoint exists. The admin router registers exactly three routes (`admin.routes.ts:12-27`).

### 8.2 Implemented but absent from the main contract

`POST /auth/refresh-recovery`, `POST /auth/reconcile-cookie`, `GET|PATCH /author/profile`, `PATCH|DELETE /papers/:id`, `GET /papers/:id/authors`, `PATCH|DELETE /papers/:id/authors/:authorId`, `PATCH …/set-corresponding`, `GET /papers/:id/versions`, `GET /papers/:id/validate`, `GET /papers/metrics/dashboard`, plus the five aliases. Most are in `PHASE_4_API_CONTRACT.md` (17 paper/author endpoints) but `API_CONTRACT.md` and `PHASE_4_API_CONTRACT.md` now disagree on several paths (upload, reorder, evaluator accept).

### 8.3 HTTP paths actually exercised by backend tests

`/auth/{login, register, refresh, refresh-recovery, reconcile-cookie, verify-email, resend-verification, forgot-password, reset-password, logout, logout-all, me, evaluators/invite, evaluators/accept, evaluators/revoke, evaluators/invitations}`, `/health`, an unknown route, and three **synthetic** test routes (`/test-admin-only`, `/test-verified-action`, `/test-author-manuscript-submission`). **No `/papers`, `/author`, or `/admin` path is requested by any test.**

---

## 9. Frontend Implementation Status

**Routes** (`App.tsx`): 8 public (`/`, login, register, verify-email, forgot/reset-password, accept-invitation, unauthorized); 6 author; 2 evaluator (both render the same dashboard); 2 admin (both render the same dashboard); unknown paths fall through to `HomePage`.

| Area | State | Tag |
| :--- | :--- | :--- |
| Auth pages (login, register, verify, forgot, reset), `AuthContext`, `api-client`, tab sync, token scrubbing in `index.html` | Implemented; core logic unit-tested | **VERIFIED** (logic) / **UNVERIFIED** (rendered pages in a browser) |
| Accept-invitation page | Implemented but **calls a non-existent endpoint** (BUG-01) | **Broken** |
| Author dashboard, paper list, new paper, `SubmissionWizard`, paper detail, profile | Implemented | **PARTIALLY VERIFIED** (typecheck/build only) |
| Manuscript download (wizard + detail) | **Broken** (BUG-02) | **Broken** |
| Evaluator portal | Static: three hard-coded `0` counters, a placeholder "No Active Review Assignments", rubric reference text | **NOT IMPLEMENTED** (facade) |
| Admin portal | Static: four hard-coded `0` counters and **"Desk Queue Is Clear: all submitted manuscripts have been screened and assigned"** | **NOT IMPLEMENTED** (facade) |
| UI primitives / layouts per plan (`Button`, `Modal`, `Table`, `Toast`, role layouts) | Absent | **NOT IMPLEMENTED** |
| Accessibility, responsive behaviour, WCAG | Never audited or tested | **UNVERIFIED** |
| E2E | None | **NOT IMPLEMENTED** |

Observed code-quality notes: 21 `any` usages in `apps/web/src` (AGENTS.md §2: "zero any types" for the frontend); `SubmissionWizard.tsx` is 1,007 lines; the web `build` script runs `tsc && vite build` (build verified into a scratch directory: 1,656 modules, JS 353.38 kB / 93.32 kB gzip, CSS 27.65 kB).

---

## 10. Authentication and Security Audit

### 10.1 Controls confirmed working

| Control | Evidence | Tag |
| :--- | :--- | :--- |
| Argon2id (64 MB, t=3, p=4); policy ≥12 chars + upper/lower/digit/symbol; constant-time dummy verify | `password.service.ts`; auth tests | **VERIFIED** |
| Admin never self-registered; evaluator invite-only | `registerSchema` (`role` literal `AUTHOR`, `.strict()`); tests | **VERIFIED** |
| JWT HS256 with explicit `algorithms`, issuer, audience; 15 min TTL; DB session + live-user re-check on every request | `token.service.ts`, `authenticate.ts:29-95` | **VERIFIED** (tests) |
| Refresh token: 256-bit random, SHA-256 at rest, `httpOnly`, `SameSite=Strict`, path `/api/v1/auth`, `Secure` in production; rotation, reuse detection, family revocation | `cookie.util.ts`, tests | **VERIFIED** |
| Verification / reset / invite tokens: 256-bit, hashed, single-use, atomic conditional consumption | tests (concurrent races) | **VERIFIED** |
| Anti-enumeration on login, resend, forgot-password | tests | **VERIFIED** |
| Zod `.strict()` on every auth body; Zod on paper bodies and query | `auth.validation.ts`, `paper.validation.ts` | **PARTIALLY VERIFIED** (papers) |
| Parameterised SQL only: 10 `$executeRawUnsafe` calls all use `$1…` bound parameters; no string interpolation | `token.repository.ts`, `session.service.ts`, `auth.repository.ts` | **VERIFIED** (read) |
| Email templates HTML-escape interpolated values | `services/email/templates` (12 escape calls) | **PARTIALLY VERIFIED** |
| Ownership enforced in the service for every paper read/write (`submittingUserId !== userId → 403`) | `papers.service.ts`, `paper-versions.service.ts`, `paper-authors.service.ts` | **PARTIALLY VERIFIED** |
| `helmet` headers incl. CSP/HSTS/nosniff; single-origin CORS | probe | **VERIFIED** |
| Secrets not committed: only `.env.example` files are tracked; `.env` ignored | `git ls-files` | **VERIFIED** |
| Env validation fail-fast outside defaults; production requires `smtp`, https `FRONTEND_URL`, `SMTP_HOST` | `env.ts` | **PARTIALLY VERIFIED** |
| CSRF: custom header / origin / referer / Bearer / JSON content-type gate on cookie and mutation routes, combined with `SameSite=Strict` and path-scoped cookie | `csrf.middleware.ts` | **PARTIALLY VERIFIED** (adequate; see L-3) |

### 10.2 Security findings, ranked

#### CRITICAL BLOCKERS: none that are exploitable today in a local dev setup. The two items below are **production blockers**.

**H-1: Fail-open production configuration (HIGH, production blocker).**
- `env.ts:38-42` gives `JWT_ACCESS_SECRET` a **hard-coded default** (`dev_jwt_access_secret_super_secure_…`). The production `superRefine` (`env.ts:62` onward) does not require it to be set, so a production deployment that forgets the variable silently signs tokens with a string that is public in the repo.
- `grep` confirms neither the root `.env` nor `apps/api/.env` defines `JWT_ACCESS_SECRET`, so **the current dev server already runs on the default**.
- The same secret is also the HKDF salt for the refresh-recovery envelope (`session.service.ts:54-66`), a second use of the same key material.
- Mitigating factor: `authenticate` also requires a live DB session `sid` owned by `sub`, so a forged token additionally needs a valid session UUID. This is real but should not be the last line of defence.
- `DATABASE_URL` likewise falls back to `postgresql://sanjais@localhost:5432/journal_db` (`env.ts:16`), and `STORAGE_DIR` defaults to `process.cwd()/../../storage` (`env.ts:35`), which depends on the launch directory. `UPLOAD_BASE_DIR` is read straight from `process.env`, bypassing Zod (`file-storage.service.ts`).
- **Fix direction:** in production, require `JWT_ACCESS_SECRET`, `DATABASE_URL`, `STORAGE_DIR` (absolute) with no defaults; derive a separate key for the envelope.

**H-2: No `trust proxy` + in-memory, IP-only rate limiting (HIGH, production blocker).**
- `grep` finds no `trust proxy` anywhere. Behind any reverse proxy or load balancer, `req.ip` is the proxy's address, so **every client shares one bucket**. The login limiter (10 failures / 15 min, `skipSuccessfulRequests`, `rate-limit.middleware.ts:18`) can then be tripped by a single attacker to lock out all users. Audit-log IPs would also be wrong.
- The store is per-process memory (acknowledged in the file header), so limits fragment across instances and reset on restart. There is no per-account lockout, so distributed credential stuffing is only throttled per IP.
- **No rate limiter exists on any `/papers` route**, including upload and download.

#### MEDIUM

**M-1: Evaluator download is not bound to the round's version (latent authorisation flaw).** `paper-versions.service.ts:267-277` grants a blinded download of **any** version of a paper if the evaluator holds *any* `ACCEPTED / IN_PROGRESS / SUBMITTED` assignment on that paper, ignoring `reviewRound.paperVersionId` and round state. It is latent today because nothing can create assignments, but it must be fixed in the same change that introduces assignments (Rule 13).

**M-2: Double-blind integrity rests on author honesty (Rule 8).** See §5. No metadata stripping, no content or name scan, no author-name check against `PaperAuthor` rows. For a journal whose core promise is double-blind review, this is the largest product-level security gap.

**M-3: Upload error mapping leaks internals and mislabels faults.** `paper-versions.service.ts:206` converts **any** non-`AppError` (e.g., a Prisma/DB error) into `400 INVALID_FILE_TYPE` with the raw `err.message`, in production too. Server faults appear as client errors and DB error text reaches the client.

**M-4: Upload resource exposure.** `file-upload.middleware.ts` loads each uploaded file fully into memory (up to 25 MB × 2 files per request), sets `maxFileSize` per file but no `maxTotalFileSize`, and no limiter protects the route. `express.json` / `urlencoded` accept 10 MB bodies on every endpoint (`app.ts:34-35`), including the auth endpoints that need kilobytes.

**M-5: No dependency vulnerability scan was run (UNVERIFIED).** Phase 11's own criterion is "zero high/critical in `npm audit`". Run it deliberately (it contacts the registry).

#### LOW / hardening

- **L-1:** `FileStorageService.getAbsolutePath` uses `resolved.startsWith(baseDir)` with no trailing separator (`file-storage.service.ts:253`), so a sibling directory such as `/…/storage-evil` would pass. Not exploitable today (server-generated keys), but easy to harden with `path.relative`.
- **L-2:** Registration returns `409 EMAIL_CONFLICT` for existing accounts (`auth.service.ts:51-62`), an account-enumeration oracle that is inconsistent with the otherwise anti-enumeration design. Likewise, access to another author's paper returns `403` rather than `404` (existence oracle; low because IDs are UUIDs).
- **L-3:** `validateCsrf` passes any request carrying `X-Requested-With`, a Bearer token, or a JSON content type. With `SameSite=Strict` and the path-scoped cookie this is adequate; keep the cookie attributes as the real control.
- **L-4:** Route params (`paperId`, `authorId`, `versionId`) are never Zod-validated (AGENTS §6.2); safe because Prisma parameterises, but non-conforming. No HTML sanitisation library exists although §6.2 mandates one (React escaping covers the current render paths; rich text/comments will need it).
- **L-5:** Upload middleware leaks formidable temp files when the `manuscript` field is missing but a blinded file was sent (`file-upload.middleware.ts:63-72` returns before cleanup).
- **L-6:** Download audit entry is written before streaming; a mid-stream error calls `next(err)` after headers are sent (`papers.controller.ts`).
- **L-7:** TOCTOU in upload: the `DRAFT` check (`paper-versions.service.ts:34`) runs before the row lock (`:69`) and is not re-checked inside the transaction. DB constraints/trigger prevent corruption, but the loser gets a misleading error (see M-3).
- **L-8:** No MFA, no admin-login notification, no breached-password check, no IP/device binding for the ADMIN role.
- **L-9:** `test` DB safety guard only checks that the URL *contains* "test"; only `db.test.ts` has it, and every suite `TRUNCATE`s all tables. Use a stricter allow-list (database name regex + localhost only).
- **L-10:** `requireActiveAccount` middleware is dead code (never imported); `authenticate` already enforces `isActive`.

### 10.3 Authorization matrix, as implemented

| Resource | AUTHOR | EVALUATOR | ADMIN | Anonymous |
| :--- | :--- | :--- | :--- | :--- |
| `/papers/*` (CRUD, authors, upload, validate, submit) | own papers only; verified email for mutations | 403 | 403 | 401 |
| `GET …/download` | own papers, original file | blinded file, only with an assignment (see M-1) | original file, any paper | 401 |
| `/author/profile` | own | 403 | 403 | 401 |
| `/admin/*` | 403 | 403 | 3 invite routes | 401 |

---

## 11. Testing and Build Status

### 11.1 Commands run today (2026-11-15) and results

| Command | Result | Tag |
| :--- | :--- | :--- |
| `npm run typecheck` (shared-types, api, web) | **exit 0** | **VERIFIED** |
| `npx vitest run` in `apps/web` | **5 files, 13 tests passed** (0.95 s). stderr noise: React `act()` warnings, Router v7 future-flag warnings | **VERIFIED** |
| `npx vitest run` in `apps/api` | **8 files, 111 tests passed** (4.95 s) vs `journal_test_db`. The `prisma:error` lines in output are expected negative-path assertions (constraint violations the tests *want*) | **VERIFIED** |
| API `tsc -p apps/api --outDir <scratch>` | no errors; 54 JS files emitted | **VERIFIED** (equivalent to `npm run build`) |
| `vite build --outDir <scratch>` | success, 1,656 modules | **VERIFIED** |
| `npx prisma validate` | schema valid | **VERIFIED** |
| `prisma migrate status` (dev DB, test DB) | 4 migrations, "up to date" on both | **VERIFIED** |
| `npm run format:check` | **31 files fail**, all Phase 3 files; Phase 4 files are clean (docs said 32) | **VERIFIED** |
| `npm run lint` | prints a hard-coded "passed" string. ESLint is not installed. | **Not a real check** |
| In-process probe (scratchpad) | evaluator-accept path 404; download w/o header 401; `/public/archive/papers` 404; Helmet headers present | **VERIFIED** |
| Playwright / E2E | not installed, no tests | **NOT IMPLEMENTED** |
| `npm audit`, SMTP delivery, browser/UI run, load test | not run | **UNVERIFIED** |

I did **not** run the repo's literal `npm run build` because it writes `dist/` into the repository; the equivalent compile steps were run into the scratchpad instead. The existing repo `dist/` folders appear to predate a few later source edits (`paper-versions.service.ts` and `usePapers.ts` have newer modification times than the shared-types build of 2026-11-14 18:10), so do not treat them as proof of the current source.

**Doc-claim reconciliation:** the Phase 3F report's "124 / 124, 111 backend + 13 frontend" **reproduces exactly**. The same numbers in the Phase 4 reports prove that Phase 4 added no tests.

### 11.2 Coverage map

| Area | Tests | Gap |
| :--- | :-: | :--- |
| DB schema/triggers/constraints | 29 | none material |
| Core auth, sessions, replay, logout-all | 24 + 8 + 7 | `DELETE /auth/evaluators/invitations/:id`, `/admin/*` aliases untested |
| Email verification / password recovery / evaluator invites | 18 / 9 / 14 | SMTP adapter never exercised against a server |
| Health | 2 | |
| **Papers module (CRUD, authors, upload, download, submit, code generation)** | **0** | **everything** |
| `FileStorageService` (magic bytes, DOCX validator, traversal) | 0 | the planned "executable renamed `.pdf`" test |
| Author profile | 0 | |
| RBAC on real routers | 0 | RBAC is tested only on **synthetic** routes; the real `papers`/`admin` routers are never requested |
| Bootstrap CLI | 0 | |
| Frontend pages (Login, Register, Wizard, Detail, …), `api-client` 401 retry | 0 | only 5 unit files |
| E2E journey | 0 | |

**Open Tier 2C items from `PHASE_4_TIER_2B_KNOWN_ISSUES.md` §4, all still undone:** (1) 20-way concurrent paper-code uniqueness, (2) executable renamed `.pdf` rejected, (3) atomic submission rollback, (4) Author B cannot touch Author A's draft, (5) Evaluator/Admin cannot create drafts.

---

## 12. Known Bugs and Technical Debt

### 12.1 Defects

| ID | Severity | Defect | Evidence | Tag |
| :--- | :--- | :--- | :--- | :--- |
| **BUG-01** | HIGH | **Evaluator invite acceptance 404s.** Web calls `/api/v1/auth/evaluators/accept-invitation`; backend registers `/evaluators/accept` and `/invitations/accept`; the contract documents a third path. Invited evaluators cannot activate accounts through the UI, blocking all evaluator onboarding. | `apps/web/src/services/auth.service.ts:137`, `auth.routes.ts:51,56`, `API_CONTRACT.md:292`; probe → 404 | **VERIFIED** |
| **BUG-02** | HIGH | **Manuscript download links return 401.** Plain `<a href target=_blank>` to the API; `authenticate` accepts only `Authorization: Bearer` and the access token lives only in JS memory. Needs `fetch` with the header → Blob → object URL. | `PaperDetailPage.tsx:245`, `SubmissionWizard.tsx:609`, `papers.api.ts:137-139`, `authenticate.ts:29-42`; probe → 401 | **VERIFIED** (server response); in-browser **UNVERIFIED** |
| BUG-03 | MED | Upload catch-all maps every unknown error to `400 INVALID_FILE_TYPE` with raw message. | `paper-versions.service.ts:206` | PARTIALLY VERIFIED (code) |
| BUG-04 | MED | **Untrue UI/API message:** submit response says "You will receive a confirmation email shortly", but the `papers` module contains **0** email sends. | `papers.controller.ts:334` | PARTIALLY VERIFIED |
| BUG-05 | MED | **Facade dashboards.** Admin shows hard-coded `0`s and states the desk queue is clear even when `SUBMITTED` papers exist. This contradicts AGENTS §1 ("zero tolerance for … aesthetic facades"). | `AdminDashboardPage.tsx`, `EvaluatorDashboardPage.tsx` | VERIFIED (read) |
| BUG-06 | LOW | Admin notification deep-link `/admin/submissions/:id` has no real target; notifications cannot be read at all. | `papers.service.ts:448` | PARTIALLY VERIFIED |
| BUG-07 | LOW | Temp-file leak when `manuscript` is absent but `blindedManuscript` present. | `file-upload.middleware.ts:63-72` | PARTIALLY VERIFIED |
| BUG-08 | LOW | Evaluator invite `message` is ignored; `discipline` is only audited, not persisted on the invitation. | `auth.service.ts:545-640` | PARTIALLY VERIFIED |
| BUG-09 | LOW | `README.md` is stale: reports "74 passing tests" (actual 124) and lists Phases 3E/3F as "upcoming" (both done). | `README.md:311-315` | VERIFIED |

### 12.2 Technical debt

1. **Uncommitted work (process risk, CRITICAL).** `git log` shows 2 commits (2026-11-02, 2026-11-03). `git status`: 27 modified + 65 untracked entries; `git diff --stat` → 27 files, +1,730 / −204, plus all new auth, papers, and web modules. A disk failure or stray `git checkout .` would lose Phases 3B–4. The project owner has deferred commits (Phase 3F closure: "Zero Git Commits"), but the exposure has grown.
2. **Fake quality gates.** `lint` scripts are `echo`; `.eslintrc.cjs` is inert; 31 Prettier violations; 110 `any` in `apps/api/src`, 21 in `apps/web/src`.
3. **Documentation drift.** `IMPLEMENTATION_PLAN.md` numbers Phase 4 = Design System and Phase 5 = Author Submission, while `docs/PHASE_4_*` define Phase 4 = Manuscript Submission Engine and push screening/assignment to Phase 5, scoring to 6, revisions to 7. `README.md` is stale. `API_CONTRACT.md` and `PHASE_4_API_CONTRACT.md` disagree on several paths. The Phase 4 plan's dependencies (`multer`, `file-type`, `pdf-lib`, `jszip`, `uuid`, `react-hook-form`) are not what was built.
4. **Surface-area duplication:** five alias routes; admin routes living in `AuthController`.
5. **Large files** (see §3) that will become merge hot-spots as Phases 5–7 land.
6. **Documented-but-unbuilt design system** (primitives, role layouts, toasts, skeletons).
7. **Build ergonomics (UNVERIFIED):** the API/web import `@journal/shared-types` through its `dist/`, so a fresh clone probably needs `npm run build --workspace=@journal/shared-types` before `typecheck`/`test`. I did not test a fresh clone.
8. **Placeholder email-failure model for evaluator invites:** a failed send immediately expires the invitation (correct), but there is no retry/outbox.
9. **Hard-coded OS username `sanjais`** in `env.ts` and test fallbacks (`env.ts:15-16,29`, `vitest.config.ts`, `db.test.ts`), which breaks on any other machine.

---

## 13. Phase-by-Phase Progress

The project uses two numbering schemes (see debt item 3). The table follows the `IMPLEMENTATION_PLAN.md` 11-phase plan and annotates the execution-phase names used in `docs/PHASE_*`.

| Plan phase | Execution label in docs | Status | Verification | Score |
| :--- | :--- | :--- | :--- | :-: |
| 1 Foundation | Phase 1 | Complete | **VERIFIED** (typecheck/build/tests) | 100 |
| 2 Database | Phase 2A/2B | Complete; schema, DDL, bootstrap + rotation CLIs | **VERIFIED** (29 tests; migrate status) | 100 |
| 3 Auth & RBAC | Phase 3A–3G | Backend complete; frontend complete except BUG-01 | **VERIFIED** (111 + 13 tests) | 95 |
| 4 Design system | folded into 3F; no primitives | Minimal (shell, navbar, ad-hoc Tailwind) | **PARTIALLY VERIFIED** | 25 |
| 5 Author submission | "Phase 4: Manuscript Submission Engine", Tier 2A ✔, **Tier 2B ✔ implemented**, **Tier 2C ✘ not started** | Implemented, untested, BUG-02, no withdraw/reorder | **PARTIALLY VERIFIED** | 75 |
| 6 Admin screening & assignment | "Phase 5" in Phase 4 docs | Nothing built | **NOT IMPLEMENTED** | 0 |
| 7 Evaluator review | "Phase 6" | Nothing built | **NOT IMPLEMENTED** | 0 |
| 8 Decisions & revisions | "Phase 7" | Nothing built | **NOT IMPLEMENTED** | 0 |
| 9 Notifications & audit | | Audit *writes* for existing flows; 1 notification type written | **PARTIALLY VERIFIED** | 10 |
| 10 Publication & archive | | Schema only | **NOT IMPLEMENTED** | 0 |
| 11 Testing/security/deploy | | Helmet, rate limits, env validation, typecheck exist; no E2E, Docker, CI, lint, audit | **PARTIALLY VERIFIED** | 10 |
| | | **Total** | | **415 / 1100 = 37.7%** |

---

## 14. Recommended Remaining Development Roadmap

Sequenced to respect `AGENTS.md` (one phase at a time, stop for approval) and to retire risk before building on it. Sizes are relative (S/M/L/XL), not calendar estimates.

### Phase 4C: Closure & Stabilisation (S–M) *(finishing the project's own Tier 2C)*
- Commit the working tree in atomic, phase-scoped commits (owner approval required).
- Fix BUG-01 (single canonical accept path across contract, backend, web) and BUG-02 (authenticated blob download).
- Fail-closed production config (H-1) and `trust proxy` + limiter strategy (H-2); fix M-3.
- Write the papers integration suite (supertest): the five Tier 2C scenarios, plus download authorisation per role, submit rollback, status-guard TOCTOU, DTO leak checks (no file keys). Add real-router RBAC tests (papers/admin/author).
- Install real ESLint (flat or `.eslintrc`) and wire `lint`; run Prettier once in an isolated commit.
- Reconcile docs: one phase-numbering scheme, one API contract, refresh README.

### Phase 5: Editorial Screening & Reviewer Assignment (L)
- Admin paper list/detail (admin sees author identity; no evaluator ever does), desk screening transitions, evaluator directory with workload, `ReviewRound` creation bound to one `PaperVersion`, Slot 1/2 assignment with `REVIEW_INVITATION` tokens, accept/decline/replace, COI declaration and flagging, deadline fields.
- **Must include M-1** (bind downloads to `reviewRound.paperVersionId` and round state).
- Backend services for Rule 5/13; schema is already prepared (the `trg_verify_review_round_start` trigger will enforce the two-accepted-slots precondition).
- Frontend: replace the admin facade with real queues; introduce the shared UI primitives here, driven by real screens.
- Notifications API and bell (needed for assignment events); audit-log read endpoint.

### Phase 6: Evaluator Review & Scoring (L)
- Assignment queue, blinded reader, 6-criterion 1–5 scorecard, author-visible vs confidential comments, draft save, submit-and-lock, auto-advance to `REVIEWS_COMPLETED` / `DECISION_PENDING`.
- **Cross-reviewer blindness tests** (Rule 7) are the acceptance gate. Separate DTOs for author-visible vs editor-only fields (Rule 9).

### Phase 7: Editorial Decisions, Overrides, Revisions, Withdrawal (XL)
- Decision studio; decision → status transitions; override with ≥20-char reason and immutable history; author feedback view.
- Revision upload producing immutable v2+, rebuttal file, new `ReviewRound` per version; version-number allocation under lock; withdrawal flow.
- Integration test: round 1 → revision → round 2.

### Phase 8: Production, Publication & Public Archive (L)
- Enforce Rule 14 **in the service and with a DB trigger/CHECK**; metadata, DOI uniqueness, camera-ready upload, publish/unpublish with reason; public archive, search, citation export; private→public storage promotion.

### Phase 9: Notifications/Email, Audit Viewer, Operations (M)
- Email triggers (submit, assignment, decision), reminder scheduler, admin audit viewer with filters, basic analytics.

### Phase 10: Hardening & Release (L)
- Playwright journey (author → admin → evaluators → decision → revision → publish), metadata sanitisation + antivirus hook for blinded files (M-2), Redis-backed limiter, `npm audit` gate, Docker multi-stage non-root images, CI pipeline, backup/restore runbook, optional S3 adapter, MFA for ADMIN.

---

## 15. Immediate Next Steps

*These are recommendations only; none has been started. Per `AGENTS.md` step 11, execution waits for approval.*

1. **Protect the work:** review and commit the existing working tree in atomic commits (or at least push a backup branch).
2. **Fix BUG-01 and BUG-02**, the two verified user-facing breakages in already "closed" phases.
3. **Harden configuration for production**: no default JWT secret / DB URL, set `trust proxy`, decide the rate-limit store (H-1, H-2).
4. **Write the Phase 4 Tier 2C test suite** (papers HTTP/integration tests, file-signature tests, concurrency test, real-router RBAC).
5. **Replace the fake `lint` scripts** with real ESLint; run Prettier in one isolated commit.
6. **Fix upload error mapping** (M-3) and add limiter + total-size cap on upload routes (M-4).
7. **Run `npm audit` deliberately** and record the result.
8. **Reconcile documentation** (phase numbering, contracts, README).
9. **Get owner sign-off on the next feature phase** (Phase 5 above) and a design decision on blinded-file sanitisation (M-2) before evaluators ever receive files.

---

# Closing Assessment

## Overall project completion assessment

**≈ 35% complete** (central estimate).
- Plan-phase arithmetic: 4.15 of 11 phases ≈ 38% (table in §13).
- Effort-weighted ≈ 30%, because the unbuilt Phases 6–8 (the actual peer-review workflow: assignment, review, decision, revision) are the largest and riskiest block and contain **no code**, only schema.
- Foundation quality is high: schema, auth, sessions, and token handling are verified and unusually rigorous. The remaining work is feature-heavy rather than risk-heavy, provided the stabilisation items below are done first.
- This is an estimate and a judgement call, not a measurement.

## Five most important remaining tasks

1. **Reviewer assignment with the two-slot architecture and version-bound access** (Phase 5), including the M-1 fix.
2. **Evaluator review/scoring with cross-reviewer blindness and author/confidential comment separation** (Phase 6).
3. **Editorial decisions, overrides, and revision rounds (v2+)** (Phase 7).
4. **Production/publication with an enforced Rule 14 gate and the public archive** (Phase 8).
5. **Test and release engineering**: Phase 4 integration tests now, then Playwright E2E, real lint, CI, Docker, and dependency audit.

## Recommended next development phase

**Phase 4 Tier 2C, "Closure & Stabilisation"** (§14), *then* **Phase 5, Editorial Screening & Reviewer Assignment**. Building Phase 5 on an untested submission module and two known broken UI paths would compound risk.

## Critical issues to fix before continuing

| # | Issue | Why it blocks |
| :-: | :--- | :--- |
| 1 | **Nothing since 2026-11-03 is committed** (92 paths) | Single point of failure for all Phase 3B–4 work |
| 2 | **BUG-01** evaluator accept path 404 | Evaluator onboarding impossible through the UI, contradicting the "closed and verified" Phase 3F |
| 3 | **BUG-02** download links 401 | Authors cannot retrieve their own files; also the basis for later evaluator reading |
| 4 | **H-1** default JWT secret / DB URL accepted in production | Silent insecure deployment |
| 5 | **H-2** no `trust proxy`, IP-only in-memory limiter | One client can lock out all logins behind a proxy |
| 6 | **Zero tests on the `papers` module** | The submission engine that Phases 5–7 depend on is unverified at runtime |
| 7 | **M-1** evaluator download not version/round-bound | Must be corrected in the same change that first creates assignments |

---
*Prepared as a read-only analysis. No fixes or new features were started. Awaiting approval before any follow-up phase.*

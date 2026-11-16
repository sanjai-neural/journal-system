> **Historical document.** This is the original delivery plan and uses its own numeric phase labels (1–11, with sub-phases such as 3A–3F). The canonical phase scheme (A–E), the mapping from these labels, and the current status are in [`COMPLETION_ROADMAP_AND_PROMPTS.md`](COMPLETION_ROADMAP_AND_PROMPTS.md). Statements below describe the plan as it was written, not the current state of the system; for the current API see [`API_CONTRACT.md`](API_CONTRACT.md).

# End-to-End System Implementation Plan
# Professional Journal Submission, Peer Review & Publication Management System

> **Document Version:** 1.1.0  
> **Status:** Refined Architectural Blueprint (Phase 2A.1)  
> **Execution Strategy:** Phase-by-Phase Modular Monolith Development  
> **Mandatory Rule:** Strict adherence to `AGENTS.md` 11-step execution protocol.

---

## 1. Roadmap Overview & Dependency Graph

```mermaid
graph TD
    P1[Phase 1: Project Foundation] --> P2[Phase 2: Database Architecture]
    P2 --> P3[Phase 3: Auth & RBAC]
    P1 --> P4[Phase 4: Frontend Design System]
    P3 & P4 --> P5[Phase 5: Author Submission Module]
    P3 & P5 --> P6[Phase 6: Admin Management Module]
    P3 & P6 --> P7[Phase 7: Evaluator Review Module]
    P7 --> P8[Phase 8: Decisions & Revisions]
    P8 --> P9[Phase 9: Notifications & Audit]
    P8 --> P10[Phase 10: Publication Portal]
    P9 & P10 --> P11[Phase 11: Testing, Security & Deploy]
```

---

## Phase 1 — Project Foundation

### Objectives
Establish the monorepo structure, unified package management, strict TypeScript configurations, tooling, linting, shared type packages, and unit testing harnesses across frontend and backend.

### Features
- Initialize `npm workspaces` for `apps/web`, `apps/api`, and `packages/shared-types`.
- Setup shared strict `tsconfig.base.json`.
- Configure ESLint, Prettier, and path aliases.
- Scaffold Express.js backend with basic health check endpoint (`/health`).
- Scaffold Vite + React 18+ frontend with Tailwind CSS and base router.
- Configure Vitest test runner for both packages.

### Dependencies
- None (Initial phase).

### Expected Files & Directories
```
├── package.json
├── tsconfig.base.json
├── apps/
│   ├── api/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── src/
│   │   │   ├── app.ts
│   │   │   ├── server.ts
│   │   │   └── config/env.ts
│   │   └── tests/
│   └── web/
│       ├── package.json
│       ├── tsconfig.json
│       ├── vite.config.ts
│       ├── tailwind.config.js
│       ├── src/
│       │   ├── App.tsx
│       │   └── main.tsx
│       └── tests/
└── packages/
    └── shared-types/
        ├── package.json
        ├── tsconfig.json
        └── src/index.ts
```

### Acceptance Criteria
1. `npm install` installs all workspace packages cleanly without circular errors.
2. `npm run build` succeeds across all workspaces in strict TypeScript mode.
3. Express server starts and returns `200 OK` on `GET /health`.
4. Vite dev server renders initial React shell.
5. `npm test` runs Vitest and reports 0 errors.

### Testing Requirements
- Unit tests verifying backend environment configuration loading and error handling.
- Basic test asserting React root component mounts cleanly.

---

## Phase 2 — Database Architecture

### Objectives
Define the complete, refined relational schema in Prisma ORM, generate versioned SQL migrations, configure connection pooling, establish entity relations, enforce database-level immutability and partial unique constraints via custom PostgreSQL DDL, implement the secure one-time Admin bootstrap CLI tool, and configure private storage paths.

### Features
- Complete `prisma/schema.prisma` with 17 relational entities and 8 enums (including `InvitationPurpose` and standard 6-criterion `ScoreCriterion`).
- Explicit 1:N relationship between `PaperVersion` and `ReviewRound` (each round evaluates exactly one version; one version can undergo multiple rounds) backed by composite foreign key `("paperVersionId", "paperId") REFERENCES "PaperVersion"("id", "paperId")`.
- Evaluator slot architecture on `ReviewAssignment`: `slotNumber` (1 or 2) with partial unique index enforcing single active assignment per slot while preserving declined and cancelled assignments in history.
- Unique evaluator per review round constraint preventing dual assignments.
- Decoupled `submittingUserId` on `Paper` and nullable `userId` on `PaperAuthor` with partial unique index enforcing at most one corresponding author per paper.
- Multi-decision history per `ReviewRound` on `EditorialDecision` with self-referencing `previousDecisionId`, non-empty `overrideReason`, and single active decision enforced via `isCurrent` partial unique index.
- Refined `Publication` entity with optional `doi`, strict `ACCEPTED` status gate, unpublish/retraction support, and `citationCount` removed from MVP.
- Exactly 6 evaluation criteria scored on a 1 to 5 integer scale with CHECK constraints and service completeness validation.
- Database immutability triggers for locked `PaperVersion`, submitted `Review`, and write-only `AuditLog`.
- Migration scripts generated for PostgreSQL (schema definitions only; zero hardcoded credentials).
- Foreign keys with strict deletion guards (`RESTRICT` on reviews, decisions, papers).
- Composite indexes for rapid querying by status, role, email, and paper numbers/codes.
- Admin bootstrap CLI tool (`npm run admin:bootstrap` via `apps/api/src/scripts/bootstrap-admin.ts`) reading credentials securely from environment variables.
- Verification of transactional support via `prisma.$transaction`.

### Dependencies
- Phase 1 (Project Foundation).

### Expected Files & Directories
```
apps/api/prisma/
├── schema.prisma
└── migrations/
    └── 20261102_initial_schema/
        └── migration.sql
apps/api/src/
├── scripts/
│   └── bootstrap-admin.ts # Secure one-time bootstrap CLI reading env vars
└── db/
    └── client.ts # Prisma singleton with graceful shutdown hooks
```

### Acceptance Criteria
1. `npx prisma migrate dev` applies successfully without warnings or schema errors.
2. Custom PostgreSQL DDL (partial unique indexes, composite FKs, check constraints, immutability triggers) applied cleanly.
3. `npm run admin:bootstrap` reads environment variables and provisions the default Admin account securely.
4. No passwords or seed accounts are embedded in migrations or source code.
5. Foreign key integrity prevents accidental cascading deletes of submitted reviews.
6. Prisma client exports strongly typed entity models into API workspace.

### Testing Requirements
- Database integration test verifying connection health and successful transaction commits.
- Test verifying foreign key constraint rejection upon simulated invalid relations.
- Test verifying slot assignment partial unique index permits reassignment after decline while blocking dual active assignments.

---

## Phase 3 — Authentication & Authorization

### Objectives
Build a production-grade, secure authentication, authorization (RBAC), and session management architecture with Argon2id password encryption, short-lived JWT access tokens in memory, rotated refresh tokens in `httpOnly` cookies, token replay/reuse detection, single-use email verification, invite-only evaluator provisioning, and complete frontend authentication state management.

### Sub-Phase Breakdown

#### Phase 3A — Authentication Architecture & Implementation Planning (Planning Phase)
- Authoritative specification in `docs/AUTHENTICATION_DESIGN.md`.
- Account lifecycle specifications (Author, Evaluator, Admin).
- Session & token rotation architecture with replay detection.
- Database gap analysis identifying additive schema additions.
- Threat modeling across 15 attack scenarios and 24 test specifications.

#### Phase 3B — Database Additions for Authentication
- Additive Prisma schema changes:
  - `AuthToken` model (`id`, `userId`, `type: EMAIL_VERIFICATION | PASSWORD_RESET`, `tokenHash`, `expiresAt`, `usedAt`, `createdAt`).
  - Add `emailVerifiedAt: DateTime?` to `User`.
  - Add `familyId: String` and `replacedBySessionId: String?` to `UserSession`.
- Safe version-controlled migration deployed to `journal_db` and `journal_test_db`. Zero data loss.

#### Phase 3C — Backend Core Authentication Services & APIs
- Dependencies: `jsonwebtoken`, `cookie-parser`, `@types/jsonwebtoken`, `@types/cookie-parser`.
- Utilities: `password.util.ts` (Argon2id hashing/verification), `token.util.ts` (JWT generation/verification, crypto random tokens).
- Core endpoints:
  - `POST /api/v1/auth/register` (Author self-registration)
  - `POST /api/v1/auth/login` (Credential auth, JWT generation, `httpOnly` secure refresh cookie)
  - `POST /api/v1/auth/refresh` (Session rotation)
  - `POST /api/v1/auth/logout` (Current device session revocation, cookie clear)
  - `GET /api/v1/auth/me` (Current authenticated user profile)
- Middlewares:
  - `authenticate`: JWT extraction and validation.
  - `requireRole`: Strict role boundary checks.
  - `requireActiveAccount`: Blocks suspended accounts.

#### Phase 3D — Email Verification & Evaluator Invitations
- Email service abstraction (`ConsoleEmailAdapter` in dev/test; extensible to SMTP/provider in prod).
- Email verification endpoints:
  - `POST /api/v1/auth/verify-email` (Single-use token verification)
  - `POST /api/v1/auth/resend-verification` (Rate-limited, anti-enumeration)
- Evaluator invitation management:
  - `POST /api/v1/admin/evaluators/invite` (Admin invite generation)
  - `GET /api/v1/admin/evaluators/invitations` (List pending)
  - `DELETE /api/v1/admin/evaluators/invitations/:id` (Revoke invitation)
  - `POST /api/v1/auth/accept-evaluator-invitation` (Evaluator activation, locked email, expertise setup)
- Middlewares:
  - `requireVerifiedEmail`: Mandatory verification guard for paper submissions.

#### Phase 3E — Session Management & Password Recovery
- Session hardening:
  - Refresh token rotation engine with automatic reuse detection.
  - Revocation of entire session family upon token replay attack.
  - `POST /api/v1/auth/logout-all` (All devices session revocation).
- Password recovery workflow:
  - `POST /api/v1/auth/forgot-password` (Anti-enumeration, 1h single-use token).
  - `POST /api/v1/auth/reset-password` (Argon2id update, atomic session revocation, audit logging).

#### Phase 3F — Frontend Authentication Interfaces & Protected Routes
- State management: `AuthContext` with memory-only access token and silent boot refresh.
- Fetch interceptor: Automatic 401 refresh retry logic in `api-client.ts`.
- Components & Views:
  - `LoginPage.tsx`, `RegisterPage.tsx`, `VerifyEmailPage.tsx`, `ForgotPasswordPage.tsx`, `ResetPasswordPage.tsx`, `AcceptInvitationPage.tsx`.
- Route guards:
  - `ProtectedRoute.tsx`: Role checking, redirection with `state.from`, unauthorized 403 page, email verification prompt banner.

#### Phase 3G — Security Testing & Authentication Verification
- 24 automated unit and integration tests in `apps/api/tests/auth.test.ts`.
- Threat model verification (rate limiting, anti-enumeration, token reuse detection, role boundaries).
- Monorepo linting, typechecking, formatting, and build verification.

### Dependencies
- Phase 2 (Database Architecture & Hardening).

### Expected Files & Directories
```
apps/api/src/
├── middlewares/
│   ├── auth.middleware.ts
│   └── rbac.middleware.ts
├── modules/
│   └── auth/
│       ├── auth.controller.ts
│       ├── auth.service.ts
│       ├── auth.routes.ts
│       └── auth.validation.ts
├── services/
│   └── email.service.ts
└── utils/
    ├── password.util.ts
    └── token.util.ts

apps/web/src/
├── contexts/
│   └── AuthContext.tsx
├── routes/
│   └── ProtectedRoute.tsx
└── pages/
    ├── LoginPage.tsx
    ├── RegisterPage.tsx
    ├── VerifyEmailPage.tsx
    ├── ForgotPasswordPage.tsx
    ├── ResetPasswordPage.tsx
    ├── AcceptInvitationPage.tsx
    └── UnauthorizedPage.tsx
```

### Acceptance Criteria
1. Authors can register publicly and obtain email verification tokens.
2. Email verification is mandatory prior to submitting research manuscripts.
3. Evaluators can register strictly through valid single-use invitation tokens with immutable email addresses.
4. Admins cannot be created via public registration.
5. Passwords hashed using Argon2id (64MB memory, 3 iterations, 4 parallelism); zero credentials logged.
6. Refresh tokens delivered strictly via `httpOnly`, `Secure`, `SameSite=Strict` cookies to path `/api/v1/auth`.
7. Refresh token reuse triggers immediate revocation of all user sessions and logs a forensic security alert.
8. Password reset atomically updates credentials and revokes all active sessions.
9. Protected routes reject missing or expired tokens with `401 Unauthorized`.
10. Accessing unauthorized role routes returns `403 Forbidden`.
11. Frontend stores access tokens in memory only and performs silent boot session restoration.

### Testing Requirements
- Comprehensive test suite covering all 24 required scenarios in `docs/AUTHENTICATION_DESIGN.md`.
- Isolated test database (`journal_test_db`) verification.

---

## Phase 4 — Frontend Design System & Shells

### Objectives
Construct the academic SaaS user interface foundation: custom Tailwind design tokens, typography, atomic UI primitives, responsive navigation layouts, toast notifications, and role-aware portal shells.

### Features
- Design system tokens (refined academic typography, high-contrast readable serif abstract styles, slate/navy palettes, status badges).
- UI Primitives: Button, Input, Select, Badge, Modal, Tabs, Card, Table, EmptyState, LoadingSkeleton, Tooltip.
- Auth Layout with Login, Registration, and Invite Acceptance views.
- Role-based portal shells:
  - `AuthorLayout`: Sidebar with My Papers, New Submission, Profile.
  - `EvaluatorLayout`: Sidebar with Pending Invitations, Review Queue, History.
  - `AdminLayout`: Sidebar with Submissions, Screening, Evaluators, Decisions, Publications, Audit Logs.
  - `PublicLayout`: Header with Journal Archive, Search, Current Volume, Login/Submit buttons.
- Global Toast notification context and loading indicators.

### Dependencies
- Phase 1 (Project Foundation).

### Expected Files & Directories
```
apps/web/src/
├── components/
│   ├── ui/
│   │   ├── Button.tsx
│   │   ├── Input.tsx
│   │   ├── Badge.tsx
│   │   ├── Modal.tsx
│   │   ├── Table.tsx
│   │   └── Skeleton.tsx
│   ├── layout/
│   │   ├── AuthorLayout.tsx
│   │   ├── EvaluatorLayout.tsx
│   │   ├── AdminLayout.tsx
│   │   └── PublicLayout.tsx
│   └── feedback/
│       └── Toast.tsx
├── contexts/
│   ├── AuthContext.tsx
│   └── ToastContext.tsx
└── routes/
    ├── AppRouter.tsx
    └── ProtectedRoute.tsx
```

### Acceptance Criteria
1. Responsive design functions across desktop, tablet, and mobile viewport breakpoints.
2. WCAG 2.1 AA accessibility compliance for form inputs, contrast ratios, and modal traps.
3. Unauthenticated users are redirected to login when visiting protected portal routes.
4. Role-based navigation routes users to their corresponding dashboard upon authentication.

### Testing Requirements
- Component unit tests for UI primitives (Button, Modal, Input, Badge).
- Navigation and route protection tests with simulated auth states.

---

## Phase 5 — Author Submission Module

### Objectives
Implement the end-to-end author workflow: drafting paper metadata, managing co-authors (with reordering and corresponding flags), uploading manuscript and blinded files to private storage, and formal submission with status transition to `SUBMITTED`.

### Features
- Paper draft creation (`POST /api/v1/papers`).
- Co-author CRUD with ordering management (`/api/v1/papers/:id/authors`).
- Private manuscript upload handler with Multer, MIME verification, and magic-number validation (`/api/v1/papers/:id/versions/upload`).
- Author submission finalization validating pre-conditions (`POST /api/v1/papers/:id/submit`).
- Author tracking dashboard displaying submission cards, status badges, and version histories.
- Secure streaming download route verifying paper ownership (`/api/v1/papers/:id/versions/:vid/download`).

### Dependencies
- Phase 3 (Auth & RBAC) & Phase 4 (Design System).

### Expected Files & Directories
```
apps/api/src/
├── modules/papers/
│   ├── papers.controller.ts
│   ├── papers.service.ts
│   ├── papers.routes.ts
│   └── papers.validation.ts
├── modules/authors/
│   ├── authors.service.ts
│   └── authors.routes.ts
└── services/storage.service.ts # File streaming & private disk manager
apps/web/src/pages/author/
├── NewSubmissionPage.tsx
├── SubmissionsListPage.tsx
└── SubmissionDetailPage.tsx
```

### Acceptance Criteria
1. Multiple co-authors can be added, reordered, and designated as corresponding authors.
2. Manuscripts are saved in private directory `./storage/manuscripts/` (never in DB).
3. Non-authors cannot access or download manuscript files.
4. Submitting a complete paper transitions status from `DRAFT` $\to$ `SUBMITTED` and records an audit log.

### Testing Requirements
- Service tests validating author ordering and required fields.
- Upload tests verifying MIME rejection for non-PDF/DOCX files.
- Integration tests for draft creation, co-author assignment, and submission finalization.

---

## Phase 6 — Admin Management & Reviewer Assignment Module

### Objectives
Build the Editorial Desk: submission triage, desk screening (`DESK_REJECTED` vs `AWAITING_REVIEWER_ASSIGNMENT`), evaluator search, conflict of interest validation, and assignment orchestration (exactly two distinct evaluators per review round).

### Features
- Executive submission table with faceted filters (status, subject, date range).
- Desk screening review modal with reason logging (`POST /api/v1/admin/papers/:id/desk-screening`).
- Evaluator discovery directory filtering by discipline, keywords, and active workload.
- Assignment orchestrator enforcing assignment of exactly two distinct evaluators per round with secure invitation tokens.
- Reviewer deadline management and cancellation controls.
- Automatic status transition to `UNDER_REVIEW` once both evaluators accept.

### Dependencies
- Phase 5 (Author Submission Module).

### Expected Files & Directories
```
apps/api/src/modules/admin/
├── admin.controller.ts
├── admin.service.ts
├── admin.routes.ts
└── admin.validation.ts
apps/web/src/pages/admin/
├── AdminDashboardPage.tsx
├── DeskScreeningModal.tsx
└── ReviewerAssignmentModal.tsx
```

### Acceptance Criteria
1. Admin can desk-reject submissions with recorded feedback, transitioning status to `DESK_REJECTED`.
2. Admin cannot advance a paper to review without assigning exactly two distinct evaluators in the standard workflow.
3. Evaluators with declared conflicts of interest are flagged and blocked from assignment.
4. Invitations generate unique cryptographic tokens and dispatch invitation emails/records.

### Testing Requirements
- Unit tests validating assignment validation strictly requires exactly 2 distinct evaluators.
- Conflict of interest rejection tests.
- Integration tests for desk screening transitions and assignment flows.

---

## Phase 7 — Evaluator Review Module

### Objectives
Build the Evaluator Portal and double-blind peer review interface: token-based invitation acceptance/decline, conflict of interest declaration, blinded manuscript reader, structured 6-criteria scorecard, partitioned comments (author-visible vs confidential), and review submission locking.

### Features
- Public invitation response page (`/api/v1/evaluator/invitations/:token`).
- Evaluator conflict of interest declaration endpoint (`/api/v1/evaluator/assignments/:id/conflict`).
- Evaluator assignment queue displaying active, pending, and past reviews.
- Double-blind manuscript reader downloading solely the blinded file version.
- Multi-criteria quantitative evaluation form across exactly 6 criteria (Research Originality, Technical Quality, Methodology, Results and Analysis, Writing and Presentation, References and Citations on 1–5 scale).
- Partitioned text areas for Author-Visible Feedback vs Confidential Editorial Remarks.
- Formal recommendation selection (`ACCEPT`, `MINOR_REVISION`, `MAJOR_REVISION`, `REJECT`).
- Submission finalization that locks the review and checks if both reviews are in, transitioning paper to `REVIEWS_COMPLETED` / `DECISION_PENDING`.

### Dependencies
- Phase 6 (Admin Management Module).

### Expected Files & Directories
```
apps/api/src/modules/reviews/
├── reviews.controller.ts
├── reviews.service.ts
├── reviews.routes.ts
└── reviews.validation.ts
apps/web/src/pages/evaluator/
├── InvitationResponsePage.tsx
├── ReviewQueuePage.tsx
└── ReviewWorkspacePage.tsx
```

### Acceptance Criteria
1. Evaluator cannot see author identities, institutional affiliations, or acknowledgments.
2. Evaluator cannot see the other evaluator's comments, scores, or recommendation.
3. Evaluator can declare a conflict of interest, declining the review and notifying the editor.
4. Scorecard enforces all 6 standardized criteria scored between 1 and 5.
5. Submitted reviews become immediately read-only (`isLocked = true`).
6. Once both evaluators submit, paper status transitions to `REVIEWS_COMPLETED` and `DECISION_PENDING`.

### Testing Requirements
- Unit tests validating score constraints (all 6 criteria between 1–5) and comment character thresholds.
- Cross-reviewer blindness test: API rejects attempts by Evaluator A to inspect Evaluator B's report.
- Integration tests for review submission, conflict of interest declaration, and automatic state advancement.
- Integration tests for review submission and automatic state advancement.

---

## Phase 8 — Editorial Decisions & Revision Management

### Objectives
Build the Decision Studio: side-by-side synthesis of independent reviews, formal editorial decision dispatch (`ACCEPT`, `MINOR_REVISION`, `MAJOR_REVISION`, `REJECT`), administrative overrides with mandatory justification, author revision submission ($v_{n+1}$), and point-by-point rebuttal tracking.

### Features
- Decision Studio in Admin portal rendering both evaluator scorecards and confidential notes.
- Editorial decision submission engine creating `EditorialDecision` and updating paper status.
- Decision override workflow requiring prior decision retention and a minimum 25-character justification.
- Author revision view displaying author-visible feedback and decision letters.
- Author revision uploader: creates immutable `PaperVersion` ($v2, v3$), captures `changeSummary`, and attaches rebuttal document.
- Automatic status update to `REVISION_SUBMITTED` triggering a secondary review round or direct acceptance.

### Dependencies
- Phase 7 (Evaluator Review Module).

### Expected Files & Directories
```
apps/api/src/modules/editorial/
├── editorial.controller.ts
├── editorial.service.ts
├── editorial.routes.ts
└── editorial.validation.ts
apps/web/src/pages/admin/
├── DecisionStudioPage.tsx
└── DecisionOverrideModal.tsx
apps/web/src/pages/author/
└── RevisionSubmissionPage.tsx
```

### Acceptance Criteria
1. Authors can never see confidential evaluator comments or evaluator names.
2. Editorial decision accurately updates paper status (`ACCEPTED`, `REVISION_REQUIRED`, `REJECTED`).
3. Administrative override preserves the original decision in `previousDecisionId` and enforces `overrideReason`.
4. Revisions create a new `PaperVersion` without overwriting the previous version's files or database row.

### Testing Requirements
- Unit test for administrative override validation.
- Immutability test: verify version $n$ files remain unchanged after version $n+1$ is uploaded.
- Integration test simulating the round 1 $\to$ revision $\to$ round 2 decision lifecycle.

---

## Phase 9 — Notifications & Audit History

### Objectives
Implement comprehensive system observability and communication: in-app notifications with real-time indicators, email notification triggers, and an immutable administrative audit log viewer.

### Features
- Transactional notification creation across all major workflow milestones.
- In-app notification bell with unread badge and mark-as-read controls.
- Email service adapter generating standardized HTML decision and invitation emails.
- Audit logging middleware capturing actor, role, action, entity, JSONB payload diff, and IP address.
- Administrative Audit Trail viewer with multi-entity filtering, user lookup, and chronological timeline view.

### Dependencies
- Phase 8 (Editorial Decisions & Revision Management).

### Expected Files & Directories
```
apps/api/src/
├── modules/notifications/
│   ├── notifications.controller.ts
│   ├── notifications.service.ts
│   └── notifications.routes.ts
├── modules/audit/
│   ├── audit.controller.ts
│   ├── audit.service.ts
│   └── audit.routes.ts
└── services/email.service.ts
apps/web/src/
├── components/feedback/NotificationBell.tsx
└── pages/admin/AuditLogViewerPage.tsx
```

### Acceptance Criteria
1. Every status change, assignment, file upload, decision, and override writes an immutable `AuditLog` row.
2. The `AuditLog` table exposes no update or delete operations.
3. Users receive notifications upon assignment, revision request, and decision rendering.

### Testing Requirements
- Audit trail verification tests: assert every workflow transition creates corresponding audit entries.
- Notification dispatch and read status integration tests.

---

## Phase 10 — Publication Portal & Public Archive

### Objectives
Build the production pipeline and open-access public journal repository: move accepted papers to production, assign DOI, volume, issue, and page numbers, upload camera-ready PDFs, and publish to the public catalog.

### Features
- Production queue for papers with `ACCEPTED` status.
- Publication metadata form: DOI, Volume, Issue, Article Number, Page Range.
- Final camera-ready PDF uploader.
- Public Journal Archive view: browsable volume/issue catalog and full-text keyword search.
- Public paper detail page with citation formatting (BibTeX, APA) and open-access PDF download.
- Administrative unpublishing / retraction feature (`POST /api/v1/admin/publications/:id/unpublish`) with mandatory recorded reason and audit logging.

### Dependencies
- Phase 8 (Editorial Decisions) & Phase 4 (Design System).

### Expected Files & Directories
```
apps/api/src/modules/publications/
├── publications.controller.ts
├── publications.service.ts
├── publications.routes.ts
└── publications.validation.ts
apps/web/src/pages/
├── admin/
│   ├── ProductionQueuePage.tsx
│   └── RetractionModal.tsx
└── public/
    ├── ArchiveIndexPage.tsx
    ├── VolumeIssuePage.tsx
    └── PublicArticlePage.tsx
```

### Acceptance Criteria
1. Only papers with `ACCEPTED` status can enter production and be published.
2. Published articles are immediately visible in the public archive without authentication.
3. Public users can download the camera-ready PDF.
4. DOIs are uniquely indexed and verified.
5. Admins can unpublish/retract articles with a mandatory justification, preserving citation history and updating public status.

### Testing Requirements
- Unit tests for DOI uniqueness and publication gate rules.
- Public archive search query integration tests.

---

## Phase 11 — Testing, Security Hardening & Deployment

### Objectives
Perform full-stack verification: Vitest unit and integration test suites, Playwright end-to-end user journeys, OWASP security hardening, Docker production builds, and operational runbook.

### Features
- End-to-end Playwright tests simulating complete lifecycle: Author submits $\to$ Admin screens & assigns $\to$ Evaluators review $\to$ Admin requests revision $\to$ Author submits v2 $\to$ Admin accepts $\to$ Admin publishes.
- Security audit: Rate limiting, Helmet headers, CORS policies, XSS input sanitization.
- Production multi-stage Dockerfiles for `apps/api` and `apps/web`.
- Production environment configurations and health check probes.

### Dependencies
- Phases 1 through 10.

### Expected Files & Directories
```
tests/e2e/
├── author-submission.spec.ts
├── peer-review-workflow.spec.ts
└── publication-lifecycle.spec.ts
docker/
├── Dockerfile.api
├── Dockerfile.web
└── docker-compose.prod.yml
```

### Acceptance Criteria
1. Playwright end-to-end tests pass 100% across all browser engines.
2. Zero high or critical vulnerabilities reported by `npm audit`.
3. Docker images build successfully with minimal footprint and non-root execution.
4. Complete system verification evidence documented.

### Testing Requirements
- Full Vitest suite pass rate $\ge 95\%$.
- Full Playwright E2E journey pass rate $100\%$.


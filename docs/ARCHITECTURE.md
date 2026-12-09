# System Architecture Document
# Professional Journal Submission, Peer Review & Publication Management System

> **Document Version:** 1.2.0 (updated 2026-12-09 — see §2.1 for what changed since 1.1.0)
> **Status:** Refined Architectural Blueprint (Phase 2A.1), generalized by the multi-journal, conference, step-up and evaluator-continuity work described in §2.1
> **Classification:** Internal Engineering Standard  
> **Target Environment:** Node.js (LTS), React 18+, PostgreSQL 15+, Vite, TypeScript (Strict)

---

## 1. Architectural North Star & Executive Overview

The Journal Submission, Peer Review & Publication Management System is architected as a **Modular Monolith** organized in an **npm workspaces monorepo**. This topology provides strong type sharing, unified version control, streamlined testing, and simple deployment while preserving strict internal module boundaries, high cohesion, and low coupling.

### Key Architectural Tenets
1. **Double-Blind Confidentiality Barrier:** Strict programmatic barriers prevent authors from viewing reviewer identities and confidential comments, and prevent reviewers from viewing author identities or peer reviews prior to submission.
2. **Authoritative Backend Security:** The client is treated as an untrusted rendering layer. All role boundaries, state transitions, file access controls, and ownership validations are authoritatively enforced in Express middleware and service layers.
3. **Data Integrity & Immutability:** State transitions are governed by a finite state machine (FSM). Manuscript revisions create immutable version snapshots ($v1, v2, \dots, vn$). Decisions and audit histories are write-only/append-only.
4. **Private Storage Isolation:** Research manuscripts represent proprietary, unpublished intellectual property. Manuscripts are never stored in database fields or exposed in public static web roots. Files are served exclusively through authorized, audited streaming routes.

---

## 2.1. What changed since 1.1.0 (read this before trusting the rest of this document)

This document was written for the original single-journal, journal-only design and was not kept in
step with the codebase afterward. The architecture below is still substantially accurate — the
module layering, the double-blind barrier, the auth/session model, and the private-storage design
are all unchanged in shape — but four generalizations were built on top of it and are not reflected
in the diagrams:

1. **Multi-journal (AGENTS.md §3.6).** The system is no longer single-journal. A `Journal` entity
   (its own `Volume → Issue → published article` hierarchy, its own `JournalSubjectCategory` list,
   its own Online First queue) replaces the old implicit single-journal assumption. Every admin
   manages every journal; there is no per-journal editor role. A journal paper's `journalId` is
   required and set once at submission; a conference paper's is always `NULL`. The `journals/`
   module owns this.
2. **Conferences (AGENTS.md §3.4–§3.5).** A `Paper` with `submissionTarget = CONFERENCE` follows a
   parallel conference workflow (own Program Committee roster, own review/decision/batch-release
   machinery) instead of the journal workflow, guarded by three independent layers — a service-level
   check, a status-list backstop, and a database trigger — so a conference paper can never enter a
   journal-only transition (direct publication, production, issue assignment). The `conferences/`
   module owns this.
3. **Recent-2FA step-up.** Sensitive admin actions (direct publication, archive release, conference
   release, user deactivation, 2FA reset, and others) additionally require a fresh TOTP re-verification
   (`UserSession.stepUpVerifiedAt`, `requireRecentStepUp`), independent of the ordinary login session.
   See §6.6.
4. **Evaluator continuity.** For a journal paper, the same two evaluators who reviewed round 1 are, by
   default, carried forward to every later revision round ("continue with the same panel") rather than
   being reassigned from scratch; an unavailable evaluator is replaced into the vacant slot by the
   admin. Each evaluator can mark a round "ready to publish" as an advisory signal only — the editorial
   decision is still the admin's. A paper is capped at a bounded number of real review rounds before
   the admin must accept or reject outright. Everything in §10's blindness/confidentiality guarantees
   is unchanged by this — the same two reviewers, not new ones, is a continuity feature, not a
   relaxation of double-blind review.

The module list in §3 and the module diagram in §2 below reflect only the original journal-only
design; the actual module directory (`apps/api/src/modules/`) additionally has `conferences/`,
`journals/`, `archive/`, `admin-users/`, `evaluator-applications/`, `analytics/`, and `integrations/`
alongside the modules named below.

---

## 2. High-Level System Architecture

```mermaid
graph TB
    subgraph Clients["Client Layer (apps/web)"]
        AuthorUI["Author Portal (React / Vite)"]
        EvaluatorUI["Evaluator Portal (React / Vite)"]
        AdminUI["Editorial & Admin Portal (React / Vite)"]
        PublicUI["Public Journal Archive (React / Vite)"]
    end

    subgraph Gateway["HTTP & API Boundary"]
        ReverseProxy["Reverse Proxy (Nginx / Cloudflare)"]
        RateLimiter["Rate Limiting & Helmet Security"]
        Router["Express API Router (/api/v1)"]
    end

    subgraph BackendModules["Modular Monolith Services (apps/api)"]
        AuthMod["Auth & RBAC Module"]
        PaperMod["Paper & Co-Author Module"]
        ReviewMod["Peer Review & Assignment Module"]
        EditorialMod["Editorial Decision & Revision Module"]
        PubMod["Production & Publication Module"]
        AuditMod["Immutable Audit Trail Module"]
        NotifyMod["Notification Engine (In-App / Email)"]
    end

    subgraph DataTier["Data & Storage Infrastructure"]
        Postgres[(PostgreSQL 15+ via Prisma ORM)]
        PrivateFS[("Private Storage Volume (Local FS / S3 Adapter)")]
    end

    AuthorUI & EvaluatorUI & AdminUI & PublicUI -->|HTTPS / REST API| ReverseProxy
    ReverseProxy --> RateLimiter
    RateLimiter --> Router

    Router --> AuthMod
    Router --> PaperMod
    Router --> ReviewMod
    Router --> EditorialMod
    Router --> PubMod
    Router --> AuditMod
    Router --> NotifyMod

    AuthMod & PaperMod & ReviewMod & EditorialMod & PubMod & AuditMod & NotifyMod -->|Prisma Client / Transactions| Postgres
    PaperMod & ReviewMod & PubMod -->|Secure Stream / Anonymize| PrivateFS
```

---

## 3. Workspace Monorepo Topology

The workspace is structured using native `npm workspaces` with clear boundary separation:

```
journal-system/
├── package.json                 # Monorepo root workspace manifest
├── package-lock.json            # Unified dependency lockfile
├── tsconfig.base.json           # Shared strict TypeScript configuration
├── AGENTS.md                    # System constitution & engineering instructions
├── docs/                        # Architectural specifications & requirements
│   ├── PRODUCT_REQUIREMENTS.md
│   ├── ARCHITECTURE.md
│   ├── DATABASE_DESIGN.md
│   ├── API_CONTRACT.md
│   └── IMPLEMENTATION_PLAN.md
├── apps/
│   ├── api/                     # Backend Express.js application
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── prisma/
│   │   │   ├── schema.prisma    # PostgreSQL Schema
│   │   │   └── migrations/      # Versioned SQL migrations (schema only, zero credentials)
│   │   └── src/
│   │       ├── scripts/
│   │       │   └── bootstrap-admin.ts # One-time secure CLI bootstrap reading env vars
│   │       ├── server.ts        # Server bootstrap & lifecycle
│   │       ├── app.ts           # Express application configuration
│   │       ├── config/          # Environment configuration (Zod validated)
│   │       ├── constants/       # Enums, statuses, business limits
│   │       ├── middlewares/     # Auth, RBAC, error handling, upload
│   │       ├── modules/         # Modular domain modules
│   │       │   ├── auth/
│   │       │   ├── users/
│   │       │   ├── papers/
│   │       │   ├── reviews/
│   │       │   ├── editorial/
│   │       │   ├── publications/
│   │       │   ├── audit/
│   │       │   └── notifications/
│   │       └── utils/           # Crypto, file streaming, tokens
│   └── web/                     # Frontend React + Vite application
│       ├── package.json
│       ├── tsconfig.json
│       ├── vite.config.ts
│       ├── index.html
│       └── src/
│           ├── main.tsx         # Application entry
│           ├── App.tsx          # Root provider & routing layout
│           ├── assets/          # Static logos, fonts, icons
│           ├── components/      # Design system & shared components
│           │   ├── ui/          # Buttons, inputs, modals, cards, badges
│           │   ├── layout/      # Navbar, sidebar, footer, portal shells
│           │   └── feedback/    # Toast, skeletons, empty states
│           ├── contexts/        # AuthContext, NotificationContext
│           ├── hooks/           # Typed queries, mutations, permissions
│           ├── pages/           # Role-based views & public archive
│           │   ├── auth/        # Login, Register, Forgot Password
│           │   ├── author/      # Submission, Manuscript tracking, Revision
│           │   ├── evaluator/   # Invitations, Review queue, Scorecard
│           │   ├── admin/       # Dashboard, Screening, Assignments, Decisions
│           │   └── public/      # Archive, Volume view, Paper detail
│           ├── services/        # Typed API clients (Axios/Fetch wrapper)
│           ├── types/           # Domain models & API DTOs
│           └── utils/           # Date formatters, sanitizers, validators
├── packages/
│   └── shared-types/            # Shared TypeScript contracts & Zod schemas
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── index.ts
│           ├── enums.ts
│           └── dtos.ts
└── storage/                     # Private manuscript repository (Git-ignored)
    ├── manuscripts/
    ├── revisions/
    └── published/
```

---

## 4. Frontend Architecture (`apps/web`)

### 4.1. Technology & Design System
- **Framework:** React 18+ with TypeScript in strict mode.
- **Build Tool:** Vite with fast HMR and optimized production bundling.
- **Styling:** Tailwind CSS with a curated academic theme (custom typography tokens, slate/navy primary hues, emerald for acceptance, amber for revisions, rose for rejection).
- **Client Routing:** React Router v6 with declarative nested route trees protected by dedicated role guards.
- **State & Data Management:** 
  - Server state: TanStack Query (React Query) for aggressive caching, optimistic updates, automatic refetching, and background synchronization.
  - Client state: React Context API for authentication session state and active notification toasts.
- **Form Handling & Validation:** React Hook Form integrated with Zod resolvers for type-safe validation matching backend schemas.

### 4.2. Role-Based Navigation & Route Shields
```mermaid
graph TD
    RootRouter["React Router v6"]
    PublicRoutes["Public Routes (/archive, /papers/:id, /login, /register)"]
    AuthGuard{"Auth Guard (Authenticated?)"}
    RoleGuard{"Role Guard (User Role?)"}
    AuthorPortal["/author/* (Author Routes)"]
    EvaluatorPortal["/evaluator/* (Evaluator Routes)"]
    AdminPortal["/admin/* (Editorial Routes)"]

    RootRouter --> PublicRoutes
    RootRouter --> AuthGuard
    AuthGuard -->|No| LoginRedirect["Redirect to /login"]
    AuthGuard -->|Yes| RoleGuard
    RoleGuard -->|AUTHOR| AuthorPortal
    RoleGuard -->|EVALUATOR| EvaluatorPortal
    RoleGuard -->|ADMIN| AdminPortal
    RoleGuard -->|Mismatch| Unauthorized["403 Access Denied View"]
```

### 4.3. UI Component Architecture
Components are structured into three distinct layers:
1. **Primitives (`components/ui`):** Unstyled or base atomic components (Button, Input, Select, Badge, Modal, Tabs, Card, Tooltip, Dropdown, Table).
2. **Layout Shells (`components/layout`):** `AuthorLayout`, `EvaluatorLayout`, `AdminLayout`, `PublicLayout`, providing responsive sidebars, breadcrumbs, notification bells, and user profile menus.
3. **Domain Widgets:** Complex feature-specific components (`BlindedManuscriptViewer`, `ReviewScorecardForm`, `CoAuthorManager`, `AuditLogTimeline`, `DecisionComposer`).

---

## 5. Backend Module Architecture (`apps/api`)

### 5.1. Layered Modular Monolith
The Express backend enforces a strict unidirectional dependency graph:
```
Routes  ──>  Controllers  ──>  Services  ──>  Repositories / Prisma  ──>  PostgreSQL
   │               │               │
   ▼               ▼               ▼
Middlewares    Zod Schemas     Audit / Events
```

1. **Routes (`routes/*.routes.ts`):** Mount HTTP endpoints, declare URL paths, attach authentication, rate limiting, and role guards.
2. **Controllers (`controllers/*.controller.ts`):** Extract request payloads, execute Zod schema validation, delegate business operations to domain services, and return standardized JSON envelopes.
3. **Services (`services/*.service.ts`):** Encapsulate all business logic, workflow rules, finite state transitions, transaction management, and audit log generation.
4. **Middlewares (`middlewares/*.ts`):** Provide cross-cutting concerns: `authenticate`, `requireRole`, `validateBody`, `validateQuery`, `uploadManuscript`, `errorHandler`.

### 5.2. Standardized JSON Envelope
Every REST endpoint returns a consistent JSON envelope to prevent frontend parsing ambiguity:

```typescript
// Success Response (HTTP 200, 201)
interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta?: {
    page?: number;
    pageSize?: number;
    totalCount?: number;
    totalPages?: number;
  };
}

// Error Response (HTTP 400, 401, 403, 404, 409, 422, 500)
interface ApiErrorResponse {
  success: false;
  error: {
    code: string;           // e.g. "UNAUTHORIZED", "INVALID_STATE_TRANSITION"
    message: string;        // Human-readable explanation
    details?: Array<{ field: string; message: string }>; // Validation errors
  };
  timestamp: string;
}
```

---

## 6. Authentication & Authorization Architecture

```mermaid
sequenceDiagram
    autonumber
    actor User as Client (Web)
    participant Auth as Auth Controller
    participant Service as Auth Service
    participant DB as PostgreSQL
    participant Cookie as HttpOnly Cookie

    User->>Auth: POST /api/v1/auth/login { email, password }
    Auth->>Service: Authenticate user
    Service->>DB: Fetch user by email + passwordHash
    Service->>Service: Verify Argon2id hash
    alt Invalid Credentials
        Service-->>Auth: Authentication Failure
        Auth-->>User: 401 Unauthorized
    else Valid Credentials
        Service->>Service: Generate Access Token (15m, JWT)
        Service->>Service: Generate Refresh Token (7d, UUID)
        Service->>DB: Store hashed Refresh Token session
        Service-->>Auth: Tokens + User Profile
        Auth->>Cookie: Set refreshToken cookie (HttpOnly, Secure, SameSite=Strict)
        Auth-->>User: 200 OK { accessToken, user }
    end
```

### 6.1. Password Security
- Passwords are encrypted using **Argon2id** (memory: 64MB, iterations: 3, parallelism: 4) using constant-time verification.
- Strong password complexity enforced via Zod: minimum 12 characters, at least 1 uppercase letter, 1 lowercase letter, 1 digit, and 1 special symbol. Passwords and hashes are never logged.

### 6.2. Token Lifecycle & Session Management
- **Access Tokens:** Stateless JSON Web Tokens (JWT) signed with HMAC-SHA256 (`process.env.JWT_ACCESS_SECRET`), valid for 15 minutes. Payload: `{ sub: userId, email, role, sessionId, isEmailVerified }`. Stored strictly in frontend React memory, never in `localStorage` or `sessionStorage`.
- **Refresh Tokens:** High-entropy cryptographically secure random 256-bit tokens, valid for 7 days. Stored in database `UserSession` table strictly as SHA-256 hashes. Delivered to the client via `httpOnly`, `Secure`, `SameSite=Strict` cookie (`journal_refresh_token`) restricted to path `/api/v1/auth`.
- **Rotation & Replay Detection:** Refresh tokens are rotated upon each renewal. Each session belongs to a session family (`familyId`). If an already-rotated or revoked token is replayed, the system detects a compromise, immediately revokes all active sessions for that user family, clears cookies, and records a forensic alert in `AuditLog`.

### 6.3. Evaluator Invitation Mechanism
Evaluators are **never** registered publicly. The invitation protocol:
1. Admin generates an invitation for an evaluator email address (`POST /api/v1/admin/evaluators/invite`).
2. Backend creates a secure 256-bit cryptographic token with a 7-day TTL (`InvitationToken` table, storing SHA-256 hash).
3. System emails the evaluator with a secure registration link: `https://journal.domain.com/accept-invitation?token={token}`.
4. Evaluator accesses the link, provides profile credentials (password, affiliation, expertise keywords), and activates the account (`POST /api/v1/auth/invitations/accept`).
5. The invitation token is permanently marked as used (`usedAt = NOW()`) inside an atomic database transaction.

### 6.4. Email Verification & Password Recovery
- **Email Verification:** Mandatory for Authors before paper submission. Dispatches a 24-hour single-use token stored as SHA-256 in the dedicated `AuthToken` table. Verified via `POST /api/v1/auth/verify-email`.
- **Password Recovery:** Dispatches a 1-hour single-use token stored as SHA-256 in `AuthToken`. On reset (`POST /api/v1/auth/reset-password`), the password is updated with Argon2id and all existing active sessions are revoked. Generic responses are returned on forgot-password requests to prevent account enumeration.

### 6.5. Out-of-Band Administrative Credential Governance
Admin accounts must never be created through public registration.
- **Admin Bootstrap CLI:** Initial administrator provisioning is executed via a secure bootstrap CLI command reading environment variables:
  ```bash
  npm run admin:bootstrap
  ```
- **Admin Credential Rotation CLI:** Local-only interactive CLI with masked password input, transaction wrapping, complete session revocation, and audit logging:
  ```bash
  npm run admin:rotate-credentials
  ```
- **Zero Public Exposure:** Administrative account bootstrap and credential rotation are never exposed through HTTP endpoints. Database migrations remain purely schema-focused with zero credentials.

### 6.6. Recent-2FA Step-Up (added after 1.1.0)
A signed-in admin session being valid is not, by itself, enough to perform a sensitive action
(direct publication, archive/issue release, conference release, user deactivation, 2FA reset, and
roughly a dozen others). Those routes additionally call `requireRecentStepUp(maxAgeSeconds = 300)`,
which checks `UserSession.stepUpVerifiedAt` and refuses with `403 STEP_UP_REQUIRED` (no side effects)
if the session's last TOTP re-verification is older than 5 minutes. `POST /auth/admin/step-up` reuses
the existing TOTP verification, replay guard and lockout verbatim — it is not a separate 2FA system.
The web client's shared `authenticatedFetch` wrapper intercepts `403 STEP_UP_REQUIRED` transparently,
opens an accessible modal, and retries the original request once after verification, so no
per-feature step-up UI code is needed. Step-up is rate-limited independently by both `userId` and by
IP (both must be under their own cap) so that one account's lockout cannot starve another's attempt
from the same network, and vice versa.

---

## 7. Database Connection & Transaction Architecture

```mermaid
graph LR
    API["Express API Server"]
    Pool["Prisma Connection Pool (PgBouncer compatible)"]
    Postgres[("PostgreSQL 15+ Database")]

    API -->|Prisma Client| Pool
    Pool -->|Persistent Connections (Max 20-50)| Postgres
```

### 7.1. Prisma Client Singleton
A single shared Prisma Client instance is instantiated and managed across the application lifecycle to avoid connection pool exhaustion:
- Configured with connection pooling limits (`connection_limit=20`).
- Graceful shutdown handlers attached to `SIGINT` and `SIGTERM` to cleanly close open database connections.

### 7.2. Atomic Workflow Transactions
All critical multi-entity operations are wrapped in `prisma.$transaction`:
- **Paper Submission:** Creates `Paper` (with `submittingUserId` and generated `paperCode` e.g. `JRN-2026-0001`), `PaperAuthor` records (enforcing single corresponding author check), initial `PaperVersion` ($v1$), and appends to `AuditLog`.
- **Evaluator Assignment & Slot Quorum:** Assigns evaluators to explicit slots (`slotNumber` 1 and 2). If an evaluator declines, the declined record is retained in history and a replacement evaluator is assigned to that slot. The transaction transitioning `ReviewRound` to `IN_PROGRESS` and `Paper` to `UNDER_REVIEW` verifies that both Slot 1 and Slot 2 are occupied by active, accepted evaluators.
- **Editorial Decision Submission:** Updates `Paper.status`, creates `EditorialDecision` (`isCurrent = TRUE`), updates `ReviewRound.status`, and logs to `AuditLog`.
- **Admin Override:** Atomically sets `isCurrent = FALSE` on the existing decision, inserts new `EditorialDecision` (`isCurrent = TRUE`, `isOverride = TRUE`, `previousDecisionId = oldDecision.id`, `overrideReason`), updates `Paper.status`, and records full state diff in `AuditLog`.
- **Publication & Production:** Verifies paper status is strictly `ACCEPTED`, creates `Publication` with optional `doi`, volume, issue, and moves paper status to `IN_PRODUCTION`.
- **Unpublication / Retraction:** Marks `Publication.isUnpublished = TRUE`, stores non-empty `unpublishReason` and timestamp, and records audit trail without altering historical citations.

---

## 8. Private Manuscript Storage Architecture

```mermaid
graph TD
    Client["Authorized Client (Web Browser)"]
    DownloadRoute["GET /api/v1/papers/:id/versions/:vid/download"]
    AuthMiddleware["Auth & RBAC Middleware"]
    BlindingService["Double-Blind Privacy Filter"]
    StorageAdapter["Storage Service (Local FS / S3 Adapter)"]
    PrivateDisk[("./storage/manuscripts/ (Outside Web Root)")]

    Client -->|Authenticated Request| DownloadRoute
    DownloadRoute --> AuthMiddleware
    AuthMiddleware -->|Verify Ownership or Assignment| BlindingService
    BlindingService -->|Resolve File Path: Blinded vs Full| StorageAdapter
    StorageAdapter -->|Read Stream| PrivateDisk
    PrivateDisk -->|Stream Chunks| StorageAdapter
    StorageAdapter -->|HTTP Stream (Content-Disposition: attachment)| Client
```

### 8.1. Storage Isolation Principles
1. **Never in Database:** Manuscript files are never stored as binary buffers, byte arrays, or base64 strings in PostgreSQL.
2. **Outside Web Root:** Manuscript files reside in `./storage/manuscripts/{paperId}/{versionId}/` or a private S3 bucket without public read access.
3. **No Direct URL Access:** No web server (Nginx/Vite) directly maps static URLs to storage folders. All access passes through Express controller authorization.
4. **File Streaming:** Files are piped directly to the HTTP response stream (`fs.createReadStream().pipe(res)`), ensuring minimal memory consumption even for large manuscripts (up to 50 MB).
5. **Zero Key Leakage:** Manuscript storage keys (`manuscriptFileKey`, `blindedFileKey`) are internal disk locations and are strictly excluded from API response payloads. Clients interact exclusively via opaque resource IDs and secure streaming routes (`GET /api/v1/papers/:id/versions/:vid/download`).

### 8.2. Double-Blind File Masking
When an author uploads a manuscript:
- The system stores the original author manuscript (`manuscript_v1.pdf`).
- Authors are required to submit an anonymized manuscript (without author names, affiliations, or acknowledgments) or the platform flags the file for blinded access.
- When an Evaluator requests the file, the server strictly delivers the **blinded** file path. The original manuscript is only accessible to Editors and the Author.

---

## 9. Notification & Audit Architecture

### 9.1. Notification Engine
- **In-App Notifications:** Stored in the `Notification` table with properties: `id, userId, title, message, type, actionUrl, isRead, createdAt`. Polled every 30 seconds by the frontend TanStack Query hook, or pushed via Server-Sent Events (SSE).
- **Email Notifications:** Handled asynchronously via a modular `EmailService` interface (NodeMailer / SendGrid / AWS SES adapter):
  - Submission confirmation to Author.
  - Desk review notification to Editors.
  - Review invitation and deadline reminders to Evaluators.
  - Revision request and feedback notifications to Author.
  - Official decision notices to Author and Evaluators.
  - Publication notice with DOI.

### 9.2. Immutable Audit Trail
Every state transition and administrative action appends an immutable entry to `AuditLog`:
- **Attributes:** `id, timestamp, userId, userRole, action, entityType, entityId, details (JSONB), ipAddress, userAgent`.
- **Integrity:** The `AuditLog` table has no `UPDATE` or `DELETE` endpoints. Database triggers or application-level guards enforce write-only behavior.

---

## 10. Security Boundaries & Threat Modeling

| Threat Vector | Mitigation Strategy |
| :--- | :--- |
| **Cross-Reviewer Collusion** | Evaluators cannot view any other evaluator's identity, scorecard, or comments until their own review is submitted. |
| **Author De-anonymization** | Author metadata (names, emails, affiliations) is stripped from all API payloads returning to evaluators. Blinded manuscript files are served. |
| **Reviewer De-anonymization** | Reviewer names, emails, and confidential comments are stripped from all API payloads returning to authors. |
| **Unauthorized File Download** | File streaming routes verify JWT identity, paper ownership, or active review assignment prior to streaming bytes. |
| **Malicious File Upload** | Whitelisted MIME types (`application/pdf`, DOCX), magic-number inspection via `file-type`, 25MB file limit, UUID filename hashing. |
| **Cross-Site Scripting (XSS)** | Markdown feedback sanitized with `DOMPurify` / `sanitize-html` before rendering. HttpOnly cookies prevent token theft. |
| **SQL Injection** | Prisma ORM uses parameterized queries exclusively. Zero raw unparameterized SQL queries permitted. |
| **Brute Force & DoS** | `express-rate-limit` throttles authentication endpoints (max 5 requests per minute per IP). |

---

## 11. End-to-End Data Flow

```mermaid
flowchart TD
    subgraph AuthorFlow["Author Portal"]
        A1[Author Registers / Logs in] --> A2[Creates Paper Draft]
        A2 --> A3[Adds Co-Authors & Uploads v1 PDF]
        A3 --> A4[Submits Paper]
    end

    subgraph AdminScreening["Editorial Desk"]
        A4 --> S1[Admin Reviews Submission]
        S1 -->|Reject| S2[Desk Rejected & Author Notified]
        S1 -->|Accept for Review| S3[Admin Invites 2 Evaluators]
    end

    subgraph PeerReview["Evaluator Portal"]
        S3 --> E1[Evaluators Receive Secure Invites]
        E1 --> E2[Accept Assignment]
        E2 --> E3[Download Blinded Manuscript]
        E3 --> E4[Complete Independent Scorecards]
        E4 --> E5[Submit Recommendations]
    end

    subgraph DecisionCycle["Editorial Decision Studio"]
        E5 --> D1[Reviews Complete: Decision Pending]
        D1 --> D2[Admin Synthesizes Both Reviews]
        D2 -->|Revision Needed| D3[Issue REVISION_REQUIRED]
        D2 -->|Accept| D4[Issue ACCEPTED]
        D2 -->|Reject| D5[Issue REJECTED]
    end

    subgraph RevisionLoop["Revision Handling"]
        D3 --> R1[Author Receives Feedback]
        R1 --> R2[Author Uploads v2 + Response Letter]
        R2 --> S3
    end

    subgraph PublicationFlow["Production & Archive"]
        D4 --> P1[Move to IN_PRODUCTION]
        P1 --> P2[Assign DOI, Volume, Issue, Pages]
        P2 --> P3[Publish to Open-Access Public Archive]
    end
```

---

## 12. Verification Against Project Constitution

| Constitution Requirement | Architecture Support Verification |
| :--- | :--- |
| **1. Public Author Registration** | Handled via `/api/v1/auth/register` with email verification pipeline. |
| **2. Invite-Only Evaluators** | Evaluators registered solely via `POST /api/v1/auth/invitations/accept` with a valid, single-use invitation token minted by an admin. |
| **3. Protected Admin Accounts** | Provisioned exclusively via one-time secure CLI (`npm run admin:bootstrap`); public registration disabled. |
| **4. Multi-Author Support** | `Paper.submittingUserId` represents account owner; `PaperAuthor` entity manages ordering, affiliation, optional `userId` for co-authors, and partial unique index enforcing single corresponding author. |
| **5. Two Evaluator Quorum** | Evaluators assigned to Slot 1 and Slot 2. Partial unique index enforces single active assignment per slot while preserving declined history. Transaction verifies both slots accepted before starting review round. |
| **6. Independent Reviews** | Review forms and submissions isolated; no reviewer collaboration channels. |
| **7. Cross-Reviewer Blindness** | Backend DTOs withhold peer reviews until current user's review status is `SUBMITTED`. |
| **8. Double-Blind Review** | Author info stripped for evaluators; evaluator info stripped for authors. |
| **9. Confidential Comments** | Partitioned fields: `commentsForAuthor` vs `confidentialComments` (editor only). |
| **10. Decoupled Decisions** | `ReviewRecommendation` is decoupled from `EditorialDecisionType`. |
| **11. Mandatory Override Reason** | `EditorialDecision` requires `overrideReason` ($\ge 20$ chars), references `previousDecisionId`, and enforces single active decision via `isCurrent` partial unique index. |
| **12. Immutable Versions** | `PaperVersion` records are write-once and locked; revision creates $v_{n+1}$. Guarded by DB trigger. |
| **13. Version-Linked Reviews** | `ReviewRound` links to `PaperVersion` via composite foreign key `(paperVersionId, paperId)` preventing cross-paper version links. Review scorecard explicitly records version. |
| **14. Publication Gate** | Only papers with status `ACCEPTED` can be transitioned to `IN_PRODUCTION`. DOI is optional to support pre-DOI workflows. |
| **15. Comprehensive Audit Trail** | Every state change and action creates a record in `AuditLog`. Write-only enforced by DB trigger. |
| **16. Backend Permission Enforcement** | Authorization middleware verifies all roles, ownership, and tokens. |
| **17. Private Manuscript Storage** | Files stored on disk/S3 outside web root, served solely via authenticated stream. |
| **§3.4–3.5 Conferences** | `submissionTarget`/`conferenceId` on `Paper`; three independent layers (service check, status-list backstop, DB trigger) refuse any journal-only transition for a conference paper; Program Committee review and batch decision release reuse the journal's `ReviewRound`/slot machinery, not a parallel system. |
| **§3.6 Multi-journal** | `Journal` entity with its own `Volume → Issue`, `JournalSubjectCategory` list and Online First queue; `Paper.journalId` required for `JOURNAL`, `NULL` for `CONFERENCE`; public pages scoped by `journalId` through required parameters, with a static test that fails if any call omits it. |
| **Recent-2FA step-up** | `requireRecentStepUp` gates roughly a dozen sensitive admin routes independently of ordinary session validity; see §6.6. |
| **Evaluator continuity** | The same two evaluators are carried forward across a paper's revision rounds by default, with admin-controlled replacement for an unavailable evaluator and a bounded cap on real review rounds; readiness-to-publish is advisory, not a decision. |


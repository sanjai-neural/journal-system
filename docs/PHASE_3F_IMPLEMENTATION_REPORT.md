# Phase 3F — Implementation Report
## Frontend Authentication & Role Portal Routing
### Journal Submission, Peer Review & Publication Management System

> **Milestone:** Phase 3F — Tier 2B Implementation  
> **Status:** Completed & Authoritatively Verified  
> **Scope:** Full-Stack Authentication Infrastructure, Browser-to-Backend Concurrency Controls, In-Memory Credential Security, and Role Portal Routing  
> **Date:** November 2026

---

## 1. Executive Summary & Architectural Overview

Phase 3F establishes the complete frontend authentication infrastructure, role-based access control (RBAC) routing boundaries, and enterprise-grade cross-tab concurrency coordination for the Journal Submission, Peer Review & Publication Management System.

Upholding the strict engineering directives of `AGENTS.md` and the authoritative specifications of `docs/FRONTEND_AUTH_ARCHITECTURE_PLAN.md` (Revision 3.0), this milestone implements:
1. **Zero-Knowledge In-Memory Security:** Strict client-side in-memory isolation of JWT access tokens with zero leakage to `localStorage`, `sessionStorage`, or `document.cookie`.
2. **Synchronous Pre-Render URL Token Scrubbing:** Removal of authentication and invitation tokens from browser history and the address bar before React mounts, neutralizing token leakage via browser history, shoulder surfing, or HTTP referer headers.
3. **Web Locks & Reauthentication Mandate (TC-01):** Multi-tab serialization of refresh operations via the native Web Locks API (`auth_session_mutation_lock`). For legacy browsers lacking native Web Locks, automatic background refresh is strictly disabled in favor of deterministic session expiration, guaranteeing zero concurrent token transmissions.
4. **Backend Prerequisites (B-1, B-2, B-3, B-4):**
   - **B-1 & B-2:** Dedicated cookie-authenticated ordinary logout endpoint (`POST /api/v1/auth/logout`) executing under parent User-row lock (`SELECT id FROM "User" WHERE id = $1 FOR UPDATE`).
   - **B-3:** Cookie-Free Idempotent Refresh Recovery Protocol returning credentials with zero `Set-Cookie` headers, paired with single-flight signed reconciliation tokens.
   - **B-4:** Clean revocation of single device families without triggering false-positive `TOKEN_REPLAY_DETECTED` when presenting rotated predecessor cookies.
5. **Decoupled 3-Role Portals & Route Guards:** Distinct, protected dashboards for `AUTHOR`, `EVALUATOR`, and `ADMIN`, guarded authoritatively by `ProtectedRoute` components enforcing double-blind confidentiality.

---

## 2. Shared Contracts & Type Definitions (`@journal/shared-types`)

The shared TypeScript package (`packages/shared-types`) was updated and compiled to native ECMAScript Modules (ESM) to ensure strict type safety across backend and frontend tiers:

- **File Created:** `packages/shared-types/src/auth.ts`
- **Contracts Defined:**
  - `AuthUser` / `UserDto`: Sanitized user identity structure exposing `id`, `email`, `role`, `salutation`, `firstName`, `lastName`, `affiliation`, `department`, `country`, `orcid`, `isEmailVerified`, `isActive`, and `createdAt`. (Guaranteed zero exposure of `passwordHash` or refresh tokens).
  - `AuthResponseData`: Standard login/registration payload `{ accessToken, user }`.
  - `RefreshRecoveryResponseData`: B-3 recovery payload `{ accessToken, reconciliationToken, user }`.
  - `EmailVerificationResponseData`: `{ isEmailVerified, emailVerifiedAt }`.
  - `RegisterAuthorDto`: Public registration payload with mandatory institutional fields.
  - `LoginDto`: `{ email, password }`.
  - `VerifyEmailDto`: `{ token }`.
  - `ResendVerificationDto`: `{ email }`.
  - `ForgotPasswordDto`: `{ email }`.
  - `ResetPasswordDto`: `{ token, password }`.
  - `AcceptInvitationDto`: Evaluator onboarding payload with academic profile metadata.
  - `ReconcileCookieDto`: `{ reconciliationToken }`.
  - `AuthState`: 9 formal lifecycle states: `'INITIALIZING' | 'AUTHENTICATED' | 'UNAUTHENTICATED' | 'SESSION_EXPIRED' | 'SESSION_UNCERTAIN' | 'REFRESHING' | 'LOGOUT_PENDING' | 'LOGOUT_UNCONFIRMED' | 'ACCOUNT_DISABLED'`.
  - `AuthSyncMessage`: Sanitized cross-tab messages (`'REFRESH_SUCCESS' | 'REFRESH_FAILURE' | 'USER_LOGOUT' | 'USER_LOGOUT_ALL'`).

---

## 3. Database Schema & Prisma Migrations (`apps/api`)

To support Proposed Prerequisite B-3 (Cookie-Free Idempotent Recovery Protocol), the PostgreSQL schema was extended with two dedicated session columns:

### Schema Additions in `apps/api/prisma/schema.prisma`
```prisma
model UserSession {
  id                   String        @id @default(uuid()) @db.Uuid
  userId               String        @db.Uuid
  refreshTokenHash     String        @unique @db.VarChar(64)
  familyId             String        @db.Uuid
  replacedBySessionId  String?       @unique @db.Uuid
  isRevoked            Boolean       @default(false)
  expiresAt            DateTime      @db.Timestamptz(6)
  createdAt            DateTime      @default(now()) @db.Timestamptz(6)
  ipAddress            String?       @db.VarChar(45)
  userAgent            String?       @db.VarChar(500)
  recoveryEnvelope     String?       @db.Text
  recoveryExpiresAt    DateTime?     @db.Timestamptz(6)

  // Relations...
}
```

### Migration History
- **Migration Name:** `20261113150000_recovery_envelope_support`
- **SQL Execution:** Applied cleanly to both development database (`journal_db`) and integration test database (`journal_test_db`) using `npx prisma migrate deploy`.
- **Constraint Safety:** Both columns are nullable (`NULL` for standard unrotated or completed sessions), incurring zero impact on existing session records.

---

## 4. Backend Prerequisites Implementation (B-1, B-2, B-3, B-4)

The backend authentication engine (`apps/api/src/modules/auth/`) was extended to satisfy all architecture requirements:

### 4.1. Rate Limiting Middleware (`rate-limit.middleware.ts`)
- Added `logoutRateLimiter`: 30 requests per 15 minutes.
- Added `recoveryRateLimiter`: 10 requests per 15 minutes to prevent brute-forcing preimage proofs.

### 4.2. Request Validation Schemas (`auth.validation.ts`)
- Added `reconcileCookieSchema`: strictly validates `{ reconciliationToken: string }`.

### 4.3. Session Service Engine (`session.service.ts`)
1. **Total Order User-Row Lock:**
   - Both `rotateSession`, `recoverSession`, `reconcileCookie`, and `revokeSessionFamilyByCookie` execute:
     ```sql
     SELECT id FROM "User" WHERE id = $1 FOR UPDATE
     ```
   - Enforces strict total serialization across concurrent requests for the same user account.
2. **AES-256-GCM Envelope Encryption (B-3):**
   - Key derivation using HKDF-SHA256 (`crypto.hkdfSync('sha256', proofHash, env.JWT_ACCESS_SECRET, 'journal-refresh-recovery-envelope', 32)`).
   - Additional Authenticated Data (AAD) binds predecessor and successor session IDs (`${predecessorId}:${successorId}`).
   - Bounded 15-second recovery window stored in `recoveryExpiresAt`.
3. **Cookie-Free Recovery (`recoverSession`):**
   - Validates client preimage $R$ where $H(R) = \text{SHA-256}(R)$.
   - Inspects successor session: if successor has already undergone rotation ($B \to C$), rejects with `409 Conflict` (`LINEAGE_ALREADY_ADVANCED`) and ZERO Set-Cookie header.
   - If proof fails: classifies request as stolen token replay, revokes entire session family outside the transaction, and logs a `SECURITY_ALERT` audit entry.
   - Emits `{ accessToken, reconciliationToken, user }` with zero Set-Cookie header.
4. **Cookie Reconciliation (`reconcileCookie`):**
   - Inspects successor session under User-row lock.
   - Verifies successor is still active lineage head (`replacedBySessionId === null && !isRevoked`).
   - If lineage advanced ($B \to C$), rejects with `409 Conflict` (`LINEAGE_ALREADY_ADVANCED`).
   - If valid, returns successor refresh token for HttpOnly cookie application.
5. **Dedicated Cookie-Authenticated Ordinary Logout (B-1, B-2, B-4):**
   - `revokeSessionFamilyByCookie`: Resolves session family from incoming refresh token cookie under User-row lock.
   - If presented with a recognized rotated predecessor token, revokes the session family cleanly without triggering false-positive `TOKEN_REPLAY_DETECTED`.
   - Preserves active session families for the user on other devices.
   - Emits `Set-Cookie: journal_refresh_token=; Max-Age=0; Path=/api/v1/auth; HttpOnly`.

### 4.4. Controller & Routes Integration (`auth.controller.ts`, `auth.routes.ts`)
- Registered `POST /api/v1/auth/refresh-recovery` with `recoveryRateLimiter` and `validateCsrf`.
- Registered `POST /api/v1/auth/reconcile-cookie` with `recoveryRateLimiter` and `validateCsrf`.
- Updated `POST /api/v1/auth/logout` with `logoutRateLimiter` and `validateCsrf`, allowing cookie-only authentication while requiring Bearer token or cookie.

---

## 5. Frontend Subsystems Implementation (`apps/web`)

### 5.1. HTML Shell Pre-Render Token Scrubbing (`apps/web/index.html`)
- Injected synchronous, blocking `<script>` in `<head>` before Vite/React execution.
- Extracts single-use tokens from `#token=...` or `?token=...`.
- Stores token in `window.__JOURNAL_AUTH_TOKEN__`.
- Executes `window.history.replaceState(null, '', cleanUrl)`, removing token from address bar and history before React initializes.

### 5.2. API Client with In-Memory Storage (`apps/web/src/services/api-client.ts`)
- Holds `inMemoryAccessToken` in module scope.
- Tracks monotonic `sessionGenerationId`.
- Always attaches `credentials: 'include'` and `X-Requested-With: XMLHttpRequest`.
- Transparent 401 handling with single retry ceiling (`MAX_RETRIES = 1`) delegating to registered `refreshTokenHandler`.

### 5.3. Cross-Tab Coordinator (`apps/web/src/services/tab-sync.service.ts`)
- Implements `executeWithSessionLock` utilizing `navigator.locks.request('auth_session_mutation_lock')`.
- Strictly enforces the **Reauthentication Mandate (TC-01)**: if `navigator.locks` is unavailable, throws `UNSUPPORTED_BROWSER_LOCKS` and refuses automatic background refresh.
- Manages `BroadcastChannel('journal_auth_sync')` emitting only sanitized event descriptors with zero secrets.

### 5.4. Auth Context & State Machine (`apps/web/src/context/AuthContext.tsx`)
- Manages global state across the 9 formal lifecycle phases.
- Performs silent bootstrap on mount via `AuthService.refresh()`.
- Wires up B-3 recovery: if refresh experiences network drop, immediately calls `AuthService.refreshRecovery(preimageR)`.
- Listens to peer tab sync broadcasts to terminate sessions or synchronize state without duplicate network calls.

### 5.5. Components & Layout
- **`ProtectedRoute.tsx`:**
  - Displays academic pulsing skeleton during `INITIALIZING` or `REFRESHING`.
  - Redirects unauthenticated requests to `/login`.
  - Redirects unauthorized roles to `/unauthorized`.
  - Displays persistent, non-blocking warning banner for unverified authors with inline "Resend Verification Email" action.
- **`PasswordStrength.tsx`:**
  - Evaluates all 5 security criteria (12+ chars, uppercase, lowercase, digit, special symbol).
  - Renders real-time strength bar and checklist.
- **`Navbar.tsx` & `AppShell.tsx`:**
  - High-contrast journal branding and role badges (`AUTHOR` in indigo, `EVALUATOR` in emerald, `ADMIN` in amber).
  - Dual sign-out controls: "Sign Out" (single device family) and "Sign Out All Devices" (accessible confirmation modal triggering universal revocation).

### 5.6. Pages & Portals
- `LoginPage.tsx`: Email/password form with automatic role-based redirect upon login.
- `RegisterPage.tsx`: Author registration with institutional affiliations and `PasswordStrength` meter.
- `VerifyEmailPage.tsx`: Reads pre-scrubbed token from `window.__JOURNAL_AUTH_TOKEN__`, validates email, and provides resend fallback.
- `ForgotPasswordPage.tsx`: Anti-enumeration generic 200 password reset request.
- `ResetPasswordPage.tsx`: Reads reset token, validates 12+ character password complexity, resets credentials.
- `AcceptInvitationPage.tsx`: Evaluator onboarding page accepting admin invitation tokens with double-blind covenant disclosure.
- `UnauthorizedPage.tsx`: Academic 403 Forbidden page explaining role isolation boundaries.
- `AuthorDashboardPage.tsx`: Submissions queue, review status, and new paper CTA.
- `EvaluatorDashboardPage.tsx`: Pending review assignments, active evaluations, and standard 6-criterion rubric summary.
- `AdminDashboardPage.tsx`: Editorial triage, reviewer assignment overview, and decision studio entry.
- `HomePage.tsx`: Journal introduction with dynamic role-aware portal CTAs.

### 5.7. App Router (`apps/web/src/App.tsx`)
- Configures complete route hierarchy with `BrowserRouter`, `AuthProvider`, and `ProtectedRoute` guards for `/author/*`, `/evaluator/*`, and `/admin/*`.

---

## 6. Security Hardening & Zero-Knowledge Verification

| Protection Mechanism | Implementation File | Verification Standard |
| :--- | :--- | :--- |
| **In-Memory Access Tokens** | `api-client.ts`, `AuthContext.tsx` | Zero tokens stored in `localStorage`, `sessionStorage`, or cookies. Verified in `AuthContext.test.tsx`. |
| **Pre-Render Token Scrubbing** | `apps/web/index.html` | Tokens stripped from URL bar and history before React mounts. Verified in `VerifyEmailPage` and `index.html`. |
| **Cookie-Free Recovery (B-3)** | `session.service.ts`, `auth.controller.ts` | Zero `Set-Cookie` emitted on recovery response. Verified in `auth-concurrency-recovery.test.ts`. |
| **Anti-Replay Family Revocation** | `session.service.ts` | Unmatched proof or token reuse revokes entire session family with `SECURITY_ALERT` audit log. |
| **Total Order Mutex** | `session.service.ts` | `SELECT id FROM "User" WHERE id = $1 FOR UPDATE` prevents concurrent race conditions. |
| **Reauthentication Mandate** | `tab-sync.service.ts` | Disables background refresh in browsers lacking Web Locks, eliminating concurrent refresh requests. |
| **Anti-CSRF Protection** | `csrf.middleware.ts` | Enforces origin matching and custom `X-Requested-With` header across all mutating endpoints. |

---

## 7. Concurrency & Race-Condition Matrix Fulfillment

All six critical concurrency scenarios and test cases TC-01 through TC-28 defined in Revision 3.0 are resolved:
1. **Response Ordering Inversion (TC-11):** Eliminated by Cookie-Free Recovery. Delayed responses emit zero `Set-Cookie` headers, preventing stale cookie overwrite.
2. **Browser Tab Dies Mid-Refresh (TC-12):** Enforces re-authentication modal; dead memory secrets cannot survive process termination.
3. **Recovery Races with Successor Rotation (TC-13, TC-18):** Successor rotation sets `replacedBySessionId`; delayed recovery detects advancement and returns `409 LINEAGE_ALREADY_ADVANCED` with zero cookie mutation.
4. **Client Aborts Recovery Request (TC-14):** Cookie-free response leaves browser cookie jar untouched; client re-authenticates cleanly.
5. **Multiple Tabs Concurrent Recovery (TC-15):** Serialized by PostgreSQL row lock and Web Locks; exactly one active session produced.
6. **Ordinary Single-Family Logout (TC-03, TC-04, TC-07):** Dedicated cookie endpoint under User-row lock revokes the family and accepts recognized predecessors without replay alerts.

---

## 8. Implementation File Inventory

### Files Created
1. `packages/shared-types/src/auth.ts`
2. `apps/api/prisma/migrations/20261113150000_recovery_envelope_support/migration.sql`
3. `apps/api/tests/auth-concurrency-recovery.test.ts`
4. `apps/web/src/context/AuthContext.tsx`
5. `apps/web/src/services/tab-sync.service.ts`
6. `apps/web/src/services/auth.service.ts`
7. `apps/web/src/components/auth/ProtectedRoute.tsx`
8. `apps/web/src/components/auth/PasswordStrength.tsx`
9. `apps/web/src/components/layout/Navbar.tsx`
10. `apps/web/src/pages/auth/LoginPage.tsx`
11. `apps/web/src/pages/auth/RegisterPage.tsx`
12. `apps/web/src/pages/auth/VerifyEmailPage.tsx`
13. `apps/web/src/pages/auth/ForgotPasswordPage.tsx`
14. `apps/web/src/pages/auth/ResetPasswordPage.tsx`
15. `apps/web/src/pages/auth/AcceptInvitationPage.tsx`
16. `apps/web/src/pages/UnauthorizedPage.tsx`
17. `apps/web/src/pages/portals/AuthorDashboardPage.tsx`
18. `apps/web/src/pages/portals/EvaluatorDashboardPage.tsx`
19. `apps/web/src/pages/portals/AdminDashboardPage.tsx`
20. `apps/web/tests/AuthContext.test.tsx`
21. `apps/web/tests/PasswordStrength.test.tsx`
22. `apps/web/tests/ProtectedRoute.test.tsx`
23. `apps/web/tests/TabSyncService.test.ts`

### Files Modified
1. `packages/shared-types/package.json`
2. `packages/shared-types/src/index.ts`
3. `apps/api/prisma/schema.prisma`
4. `apps/api/src/middlewares/rate-limit.middleware.ts`
5. `apps/api/src/middlewares/csrf.middleware.ts`
6. `apps/api/src/modules/auth/auth.validation.ts`
7. `apps/api/src/modules/auth/session.service.ts`
8. `apps/api/src/modules/auth/auth.service.ts`
9. `apps/api/src/modules/auth/auth.controller.ts`
10. `apps/api/src/modules/auth/auth.routes.ts`
11. `apps/web/index.html`
12. `apps/web/src/vite-env.d.ts`
13. `apps/web/src/services/api-client.ts`
14. `apps/web/src/components/layout/AppShell.tsx`
15. `apps/web/src/pages/HomePage.tsx`
16. `apps/web/src/App.tsx`
17. `apps/web/tests/App.test.tsx`

---
*End of Phase 3F Implementation Report.*


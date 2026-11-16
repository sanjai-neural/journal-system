# Milestone 1: Complete Authentication (Phases 3E + 3F)
# End-to-End Implementation & Verification Plan

> **Document Version:** 1.0.0  
> **Status:** Planning Stage — Awaiting Approval  
> **Target Scope:** Phase 3E (Complete Backend Auth) + Phase 3F (Complete Frontend Auth & Portal Routing)  
> **Completion Gate:** All authentication flows work end-to-end, security tests pass, and all three user roles (`AUTHOR`, `EVALUATOR`, `ADMIN`) are correctly protected across both backend middleware and frontend navigation.

---

## 1. Executive Summary & Architectural Alignment

Milestone 1 unites the final backend authentication components (Phase 3E) with the full frontend authentication application and role-based portal routing (Phase 3F). Upon completion, the system will possess an enterprise-grade, secure, multi-role authentication tier operating with zero mock APIs, zero simulated data, and zero security shortcuts.

### Key Architectural Tenets:
1. **Three Distinct Portals & Strict RBAC:** Authors register publicly; Evaluators join solely via admin cryptographically secure invitations; Admins are pre-provisioned via the secure bootstrap CLI. Backend authorization is authoritative; frontend guards enhance user experience.
2. **Double-Blind Integrity:** Author and Evaluator accounts are strictly segregated. An author cannot be converted to an evaluator, preventing identity contamination and protecting manuscript ownership.
3. **Stateful Hybrid Token Revocation:** Access tokens are statefully validated against active database sessions on every protected request. Universal logout immediately neutralizes access tokens across all devices without waiting for JWT expiration.
4. **Race-Free Session Concurrency:** A PostgreSQL User-Level Row Lock Mutex (`SELECT id FROM "User" WHERE id = $userId FOR UPDATE`) serializes all session creation, rotation, and revocation paths under `READ COMMITTED`, eliminating phantom session survival.
5. **Zero Database Migrations:** Reuses existing Prisma models (`User`, `UserSession`, `AuthToken`, `InvitationToken`, `AuditLog`) with zero schema modifications.

---

## 2. Milestone 1 Scope & Delivery Breakdown

```mermaid
graph TD
    subgraph Milestone 1 Scope
        subgraph Phase 3E: Backend Auth
            B1[Evaluator Invitations & Acceptance]
            B2[Password Recovery & Reset]
            B3[Universal Logout & Row Mutex]
            B4[29 Integration Tests]
        end
        subgraph Phase 3F: Frontend Auth
            F1[Auth Context & Refresh Queue]
            F2[Auth Pages: Login, Register, Verify, Reset, Accept]
            F3[Role Guards & Protected Navigation]
            F4[Author / Evaluator / Admin Dashboards]
            F5[Frontend Component & Integration Tests]
        end
    end
    Phase 3E: Backend Auth -->|API Endpoints & Contracts| Phase 3F: Frontend Auth
```

---

## 3. Tier 1: Phase 3E-B Backend Implementation Plan

### 3.1. Subsystem 1: Evaluator Invitations & Revocation
- **Endpoints:**
  - `POST /api/v1/auth/evaluators/invite` (`ADMIN` only, CSRF protected, rate limited).
  - `POST /api/v1/auth/evaluators/accept` (Public, single-use token consumption, sets password, activates `EVALUATOR` user).
  - `POST /api/v1/auth/evaluators/revoke` (`ADMIN` only, CSRF protected, invalidates unconsumed invite).
- **Key Safeguards:**
  - Prohibits inviting existing author email addresses (`409 EMAIL_ALREADY_REGISTERED_AS_AUTHOR`).
  - Rolls back tokens and returns `502 EMAIL_DELIVERY_FAILED` if SMTP dispatch fails.
  - Generates 256-bit cryptographically secure token, stored as SHA-256 hash in `InvitationToken` with 7-day TTL.
  - Appends audit logs: `EVALUATOR_INVITED`, `EVALUATOR_INVITATION_DELIVERY_FAILED`, `EVALUATOR_INVITATION_ACCEPTED`, `EVALUATOR_INVITATION_REVOKED`.

### 3.2. Subsystem 2: Password Recovery & Reset
- **Endpoints:**
  - `POST /api/v1/auth/forgot-password` (Public, rate limited).
  - `POST /api/v1/auth/reset-password` (Public, single-use token consumption, resets password).
- **Key Safeguards:**
  - Uniform `200 OK` generic response for `/forgot-password` regardless of account existence or SMTP outcome to prevent account enumeration.
  - Bounded random delay jitter ($[100\text{ms}, 250\text{ms}]$) and dummy Argon2 hashing to mitigate timing side-channel attacks.
  - Reuses `AuthToken` with `type: PASSWORD_RESET` and 1-hour expiration.
  - Enforces identical password strength rules as registration (8–128 chars, upper, lower, digit, special char).
  - Revokes all active sessions for the user upon successful password reset using the User Row Mutex.
  - Strictly preserves unverified email status (`isEmailVerified` remains `false`).
  - Appends audit logs: `PASSWORD_RESET_REQUESTED`, `PASSWORD_RESET_SUCCESS`, `PASSWORD_RESET_FAILED`.

### 3.3. Subsystem 3: Universal Session Revocation (Logout-All)
- **Endpoint:**
  - `POST /api/v1/auth/logout-all` (Authenticated, CSRF protected, rate limited).
- **Key Safeguards:**
  - Executes PostgreSQL User-Level Row Lock Mutex (`SELECT id FROM "User" WHERE id = $userId FOR UPDATE`) across all 4 session-mutating paths:
    1. `POST /api/v1/auth/logout-all`
    2. `POST /api/v1/auth/reset-password`
    3. `POST /api/v1/auth/login`
    4. `POST /api/v1/auth/refresh`
  - Invalidate all active sessions in `UserSession` table (`isRevoked: true`).
  - Clears `journal_refresh_token` client cookie.
  - Existing access tokens are immediately rejected with `401 INVALID_SESSION` on subsequent requests via `authenticate.ts`.
  - Appends audit log: `USER_LOGOUT_ALL`.

### 3.4. Backend Test Suite Expansion (29 Integration Tests)
1. `apps/api/tests/evaluator-invitation.test.ts` (10 tests):
   - Admin invites evaluator successfully; audit log generated.
   - Author email rejected with 409 Conflict.
   - Non-admin rejected with 403 Forbidden.
   - Duplicate active invitation rejected.
   - SMTP failure rolls back token and returns 502 Bad Gateway.
   - Evaluator accepts invitation with valid password and activates account.
   - Token cannot be reused (single-use guarantee).
   - Expired invitation cannot be accepted.
   - Admin revokes invitation; evaluator cannot accept revoked invitation.
   - Weak password rejected during acceptance.
2. `apps/api/tests/password-recovery.test.ts` (9 tests):
   - Request reset for existing user returns 200 OK and sends email.
   - Request reset for non-existent user returns identical 200 OK.
   - Reset token successfully changes password and revokes existing sessions.
   - Password reset on unverified account preserves `isEmailVerified: false`.
   - Single-use token cannot be reused.
   - Expired reset token rejected.
   - Weak password rejected by Zod schema.
   - Old password no longer works after reset; new password logs in successfully.
   - Audit logs created for request and success.
3. `apps/api/tests/logout-all.test.ts` (10 tests):
   - User with 3 active sessions calls `/logout-all`; all 3 marked `isRevoked: true`.
   - Access tokens from other devices immediately fail with 401 `INVALID_SESSION`.
   - Revoked refresh token rejected on `/refresh`.
   - `journal_refresh_token` cookie cleared in response.
   - Missing CSRF header rejected with 403 Forbidden.
   - Concurrent refresh and logout-all race handled safely without orphan sessions.
   - Concurrent login bombardment and logout-all mutex serialization test.
   - Cross-user session isolation: User A's logout-all does not affect User B.
   - Forensic audit log `USER_LOGOUT_ALL` created with accurate session count.
   - Replay alert triggered if attempting to rotate a session revoked by logout-all.

---

## 4. Tier 2: Phase 3F Frontend Implementation Plan

### 4.1. Shared Types Synchronization (`packages/shared-types`)
Add missing authentication contract interfaces:
- `AuthUser`: `{ id: string; email: string; role: UserRole; isEmailVerified: boolean; }`
- `AuthSessionState`: `{ user: AuthUser | null; accessToken: string | null; isAuthenticated: boolean; isLoading: boolean; }`
- `LoginRequest`, `RegisterRequest`, `ResetPasswordRequest`, `AcceptInvitationRequest`, `InviteEvaluatorRequest`.

### 4.2. API Client & Session Refresh Interceptor (`apps/web/src/services/api-client.ts`)
- Configures `credentials: 'include'` for all requests.
- Attaches `X-Requested-With: XMLHttpRequest` header to protect state-changing requests against CSRF.
- Dynamically injects `Authorization: Bearer <accessToken>` if token is present in memory.
- Intercepts `401 Unauthorized` responses:
  - If error code is `TOKEN_EXPIRED` or `INVALID_SESSION`, and request is not `/refresh`, initiates a token refresh via `POST /api/v1/auth/refresh`.
  - Employs a single in-flight promise queue to prevent multiple simultaneous refresh calls when several API requests fail concurrently.
  - On refresh success: updates in-memory token, retries original queued requests with the new token.
  - On refresh failure: clears auth state, redirects to `/login`.

### 4.3. Authentication Context & Hook (`apps/web/src/context/AuthContext.tsx`)
- Provides `useAuth()` hook exposing:
  - `user: AuthUser | null`
  - `accessToken: string | null`
  - `isAuthenticated: boolean`
  - `isLoading: boolean`
  - `login(credentials: LoginRequest): Promise<void>`
  - `register(data: RegisterRequest): Promise<void>`
  - `logout(): Promise<void>`
  - `logoutAll(): Promise<void>`
  - `refreshSession(): Promise<boolean>`
- On initial application mount, silently calls `refreshSession()` to restore sessions for returning users without storing sensitive refresh tokens in localStorage.

### 4.4. Frontend Pages & User Interfaces
1. **Login Page (`/login`):**
   - Clean, academic SaaS aesthetic.
   - Email and password inputs with client-side validation.
   - "Remember me" info banner (session managed via secure HttpOnly cookies).
   - Error alert for invalid credentials or unverified email prompt.
   - Quick links to "Forgot Password?" and "Register as an Author".
   - Seamless redirect to requested protected route or default role portal.
2. **Author Registration Page (`/register`):**
   - Full name, affiliation, email, password, and password confirmation.
   - Real-time password strength checklist:
     - At least 8 characters.
     - Uppercase and lowercase letters.
     - At least one number.
     - At least one special symbol.
   - Displays clear notice that evaluator and admin accounts cannot be created here.
   - On success: redirects to `/verify-email` with instructions to check inbox.
3. **Email Verification Page (`/verify-email`):**
   - Reads `?token=...` from URL query parameters.
   - If token is present: automatically submits verification to backend, displays animated loading state, followed by clear success or error banner.
   - If token is absent or invalid: provides a "Resend Verification Email" form with email input and rate-limiting feedback.
4. **Forgot Password Page (`/forgot-password`):**
   - Single email input field.
   - On submission: displays clean, generic anti-enumeration success card ("If an account exists for this email, password reset instructions have been sent").
   - Link back to login.
5. **Reset Password Page (`/reset-password`):**
   - Reads `?token=...` from URL query parameters.
   - Displays password and confirm password fields with strength validator.
   - On submission: consumes token, resets password, displays success notice, and directs user to login.
6. **Evaluator Invitation Acceptance Page (`/accept-invitation`):**
   - Reads `?token=...` from URL query parameters.
   - Presents academic welcome card: "Accept Peer Reviewer Invitation".
   - Full name, academic affiliation, and password setup fields.
   - On submission: consumes invitation token, sets password, logs evaluator in or redirects to evaluator login, with link to Evaluator Portal.

### 4.5. Navigation, Layout & Role-Based Protected Routing
1. **Protected Route Component (`apps/web/src/components/auth/ProtectedRoute.tsx`):**
   - Checks `isLoading`; renders accessible skeleton while session restores.
   - Checks `isAuthenticated`; redirects unauthenticated visitors to `/login?from=...`.
   - Checks `allowedRoles: UserRole[]`; if user's role is not authorized, redirects to `/unauthorized` or their primary role portal.
2. **Global Navigation Bar (`apps/web/src/components/layout/Navbar.tsx`):**
   - Displays Journal branding.
   - For authenticated users:
     - User role badge (`AUTHOR`, `EVALUATOR`, `ADMIN`) with distinct visual styling.
     - User email indicator.
     - Role-specific navigation links:
       - Author: "Submissions", "New Submission"
       - Evaluator: "Review Queue", "Completed Reviews"
       - Admin: "Screening", "Reviewers", "Decisions", "Audit Logs"
     - Action menu: "Sign Out" (single session) and "Sign Out All Devices" (universal revocation).
   - For unauthenticated users: "Sign In" and "Submit Paper (Register)".
3. **Role Portal Landing Shells:**
   - `/author/dashboard`: Welcome view for authors, summary cards (Submissions, In Review, Revisions).
   - `/evaluator/dashboard`: Welcome view for peer reviewers, review queue overview.
   - `/admin/dashboard`: Editorial dashboard overview, submission screening counts, invite evaluator button.

### 4.6. Frontend Testing Suite (`apps/web/tests/`)
1. `apps/web/tests/auth-context.test.tsx`:
   - Validates silent token refresh on boot.
   - Validates login and logout state updates.
   - Validates logoutAll state clearance.
2. `apps/web/tests/protected-route.test.tsx`:
   - Validates redirect to `/login` when unauthenticated.
   - Validates access granted when user has matching role.
   - Validates redirect to unauthorized when user role does not match `allowedRoles`.
3. `apps/web/tests/auth-forms.test.tsx`:
   - Validates login form error handling.
   - Validates registration password complexity requirements.
   - Validates forgot password generic success display.

---

## 5. Execution Protocol & Verification Milestones

Milestone 1 will execute strictly through the phased protocol:

```
[PLAN] (Current Document)
  └── [REVIEW & APPROVE] (User Approval Gate)
        └── [IMPLEMENT STEP 1: Phase 3E Backend Auth]
              ├── Implement Evaluator Invitations & Revocation
              ├── Implement Password Recovery & Reset
              ├── Implement Universal Logout & Mutex Lock
              └── Run Vitest Suite (Target: 74 existing + 29 new = 103 passing tests)
        └── [IMPLEMENT STEP 2: Phase 3F Frontend Auth]
              ├── Synchronize Shared Types
              ├── Implement AuthContext & API Client Interceptors
              ├── Implement Auth Pages (Login, Register, Verify, Reset, Accept)
              ├── Implement ProtectedRoute & Navbar with Role Badges
              ├── Implement Portal Dashboard Shells
              └── Run Web Vitest Suite & TypeScript Checks
        └── [INTEGRATION & E2E VERIFICATION]
              ├── Run Full Monorepo Build (`npm run build`)
              ├── Run Monorepo Typecheck (`npm run typecheck`)
              ├── Run All Monorepo Tests (`npm test`)
              └── Verify Completion Gate
        └── [CLOSE] (Final Milestone 1 Report & Approval for Milestone 2)
```

---

## 6. Risks, Assumptions & Safeguards

| Identified Risk | Severity | Architectural Safeguard |
| :--- | :--- | :--- |
| **Concurrent Login / Logout Race** | High | PostgreSQL `SELECT id FROM "User" WHERE id = $userId FOR UPDATE` mutex serializes all 4 session-mutating paths. |
| **Token Replay Attacks** | High | Single-use tracking (`usedAt IS NOT NULL`), cryptographic SHA-256 hash storage, immediate database invalidation. |
| **Author / Evaluator Privilege Elevation** | High | Strict email address segregation (`409 EMAIL_ALREADY_REGISTERED_AS_AUTHOR`). Authors cannot be converted to Evaluators. |
| **Account Enumeration via Timing** | Medium | Public endpoints return identical generic 200 responses; dummy Argon2 hash operations and bounded random delays equalize execution times. |
| **Frontend Token Leakage** | Medium | Refresh tokens stored in `HttpOnly`, `SameSite=Strict` cookies. Access tokens stored in React memory only (never in `localStorage`). |
| **Deadlocks in PostgreSQL** | Low | Locks are acquired strictly on a single entity (`"User"`) by primary key, preventing circular resource wait conditions. |

---

## 7. Acceptance Criteria for Milestone 1 Completion

Milestone 1 will be considered **COMPLETE** when all the following criteria are verified with concrete command execution evidence:
1. **Backend Integration Tests:** All 29 new backend tests pass in `journal_test_db`, alongside all 74 existing tests (Total: 103 backend tests passing with 0 failures).
2. **Frontend Tests & Typechecks:** All frontend unit/component tests pass with 0 failures; `tsc --noEmit` passes with 0 type errors across `apps/api`, `apps/web`, and `packages/shared-types`.
3. **End-to-End Role Protection:**
   - Author can register, verify email, log in, view author portal, and is blocked from evaluator and admin portals.
   - Evaluator can accept invitation via token, set password, log in, view evaluator portal, and is blocked from author and admin portals.
   - Admin can log in, invite evaluators, revoke invitations, view admin portal, and access admin-only actions.
4. **Session Revocation Integrity:** Calling `/logout-all` terminates all active sessions, instantly invalidates live access tokens, and clears client cookies.
5. **Clean Monorepo Build:** `npm run build` succeeds cleanly across all workspaces.
6. **Zero Schema Alterations:** `prisma migrate status` confirms the database schema is completely up-to-date with 0 pending migrations and 0 schema drifts.


# Phase 3F: Frontend Authentication & Role Portal Routing
# Comprehensive Architecture & Implementation Plan (Revision 3.0 — FINAL ARCHITECTURE BASELINE)

> **Document Version:** 3.0.0  
> **Status:** Architecture Plan — Revision 3.0 (FINAL ARCHITECTURE BASELINE: Consolidated Security Review, Backend Prerequisites & Milestone Closure Baseline)  
> **Target Scope:** Milestone 1, Tier 2 (Phase 3F)  
> **Applicable Guidelines:** `AGENTS.md`, `docs/MILESTONE_1_IMPLEMENTATION_PLAN.md`, `docs/AUTHENTICATION_DESIGN.md`, `docs/API_CONTRACT.md`

---

## Table of Contents
1. [Section 1: Executive Summary, Security Philosophy & Revision History](#section-1-executive-summary-security-philosophy--revision-history)
2. [Section 2: Existing Infrastructure & Backend Ground Truth Verification](#section-2-existing-infrastructure--backend-ground-truth-verification)
   - 2.1 [Technology Stack Configuration](#21-technology-stack-configuration)
   - 2.2 [Backend API Contract & Error Code Reconciliation Matrix](#22-backend-api-contract--error-code-reconciliation-matrix)
   - 2.3 [Frontend and Backend Guarantee Boundaries](#23-frontend-and-backend-guarantee-boundaries)
   - 2.4 [Comprehensive Request Path Trace: /logout-all Execution Path & Predecessor Token Interception](#24-comprehensive-request-path-trace-logout-all-execution-path--predecessor-token-interception)
   - 2.5 [Verified Multi-Device Session Family Architecture (Independent familyId Chains)](#25-verified-multi-device-session-family-architecture-independent-familyid-chains)
   - 2.6 [Comprehensive Request Path Trace & Backend Ground Truth: Ordinary /logout Execution Path & Flaw Analysis](#26-comprehensive-request-path-trace--backend-ground-truth-ordinary-logout-execution-path--flaw-analysis)
3. [Section 3: Cross-Tab Session Synchronization, Web Locks & Crash-Safety Boundaries](#section-3-cross-tab-session-synchronization-web-locks--crash-safety-boundaries)
   - 3.1 [Deep Analysis of Backend Lineage Tracking & The Multi-Tab Race Threat](#31-deep-analysis-of-backend-lineage-tracking--the-multi-tab-race-threat)
   - 3.2 [Architecture: Unified Session Mutation Web Lock (`auth_session_mutation_lock`)](#32-architecture-unified-session-mutation-web-lock-auth_session_mutation_lock)
   - 3.3 [Specification of the 7 Multi-Tab Coordination Behaviors](#33-specification-of-the-7-multi-tab-coordination-behaviors)
   - 3.4 [Crash-Safety Analysis: Tab Termination, Client Abort, Response Delivery Uncertainty & Concession of Limits](#34-crash-safety-analysis-tab-termination-client-abort-response-delivery-uncertainty--concession-of-limits)
   - 3.5 [Unsupported Browser Behavior: Reauthentication Mandate & Rejection of Fallback Leases](#35-unsupported-browser-behavior-reauthentication-mandate--rejection-of-fallback-leases)
4. [Section 4: Cookie, CORS, CSP & Production Deployment Architecture](#section-4-cookie-cors-csp--production-deployment-architecture)
   - 4.1 [The HttpOnly Cookie Security Model & Clear Semantics](#41-the-httponly-cookie-security-model--clear-semantics)
   - 4.2 [Production Deployment Topology: Unified Same-Origin Reverse Proxy](#42-production-deployment-topology-unified-same-origin-reverse-proxy)
   - 4.3 [Development Environment Configuration (Vite Proxy Parity)](#43-development-environment-configuration-vite-proxy-parity)
   - 4.4 [Application Hardening: Content Security Policy & Safe Rendering](#44-application-hardening-content-security-policy--safe-rendering)
5. [Section 5: Shared Contracts & Type Definitions (`packages/shared-types`)](#section-5-shared-contracts--type-definitions-packagesshared-types)
6. [Section 6: Core Frontend Subsystems, State Machine & Failure Uncertainty](#section-6-core-frontend-subsystems-state-machine--failure-uncertainty)
   - 6.1 [Synchronized API Client (`apps/web/src/services/api-client.ts`)](#61-synchronized-api-client-appswebsrcservicesapi-clientts)
   - 6.2 [Cross-Tab Coordinator (`apps/web/src/services/tab-sync.service.ts`)](#62-cross-tab-coordinator-appswebsrcservicestab-syncservicets)
   - 6.3 [Authentication Context & Hook (`apps/web/src/context/AuthContext.tsx`)](#63-authentication-context--hook-appswebsrccontextauthcontexttsx)
   - 6.4 [Refresh Outcome Uncertainty, Ambiguous Network States & Orphaned Server Sessions](#64-refresh-outcome-uncertainty-ambiguous-network-states--orphaned-server-sessions)
   - 6.5 [Ordinary Single-Session Logout Architecture, Failure State Machine & Concurrency Model](#65-ordinary-single-session-logout-architecture-failure-state-machine--concurrency-model)
   - 6.6 [Hardened Specification of Backend Prerequisites (B-1, B-2, B-3, B-4)](#66-hardened-specification-of-backend-prerequisites-b-1-b-2-b-3-b-4)
   - 6.7 [Formal Authentication State Machine & Lifecycle Transitions](#67-formal-authentication-state-machine--lifecycle-transitions)
7. [Section 7: Role-Based Routing, Protected Guards & Portal Specifications](#section-7-role-based-routing-protected-guards--portal-specifications)
   - 7.1 [Route Matrix](#71-route-matrix)
   - 7.2 [Protected Route Guard (`apps/web/src/components/auth/ProtectedRoute.tsx`)](#72-protected-route-guard-appswebsrccomponentsauthprotectedroutetx)
8. [Section 8: Authentication UI Components, URL Token Security & App Shell](#section-8-authentication-ui-components-url-token-security--app-shell)
   - 8.1 [Author Registration (`/register`)](#81-author-registration-register)
   - 8.2 [Universal Login (`/login`)](#82-universal-login-login)
   - 8.3 [Multi-Layer URL Token Security: Verification, Reset & Invitations](#83-multi-layer-url-token-security-verification-reset--invitations)
   - 8.4 [Evaluator Invitation Acceptance (`/accept-invitation`)](#84-evaluator-invitation-acceptance-accept-invitation)
   - 8.5 [Password Recovery & Reset (`/forgot-password` & `/reset-password`)](#85-password-recovery--reset-forgot-password--reset-password)
   - 8.6 [Layout, Navbar & Universal Logout Modal (`Navbar.tsx` & `AppShell.tsx`)](#86-layout-navbar--universal-logout-modal-navbartsx--appshelltsx)
9. [Section 9: Testing Strategy & Rigorous Concurrency Verification Matrix](#section-9-testing-strategy--rigorous-concurrency-verification-matrix)
   - 9.1 [Five-Tier Evidence Classification Framework](#91-five-tier-evidence-classification-framework)
   - 9.2 [Rigorous Concurrency & Race Condition Verification Matrix (TC-01 through TC-28)](#92-rigorous-concurrency--race-condition-verification-matrix-tc-01-through-tc-28)
10. [Section 10: Implementation Scope, File Manifest & Acceptance Criteria](#section-10-implementation-scope-file-manifest--acceptance-criteria)
   - 10.1 [Complete File Manifest (Tier 2B Implementation)](#101-complete-file-manifest-tier-2b-implementation)
   - 10.2 [Non-Negotiable Engineering Rules](#102-non-negotiable-engineering-rules)
   - 10.3 [Tier 2 Completion Gate](#103-tier-2-completion-gate)
   - 10.4 [Milestone Closure Baseline & Readiness Declaration](#104-milestone-closure-baseline--readiness-declaration)

---

## Section 1: Executive Summary, Security Philosophy & Revision History

Phase 3F establishes the complete frontend authentication layer, multi-tab session lifecycle coordination, race-safe logout mechanics, defense-in-depth URL token handling, and role-based portal routing for the Journal Submission, Peer Review & Publication Management System.

Operating strictly within `apps/web` (React 18, TypeScript strict mode, Vite, Tailwind CSS), this subsystem integrates directly with the Phase 3E backend without mock APIs, simulated data, or security shortcuts.

### Foundational Security Principles & Realistic Threat Modeling:

1. **Realistic HttpOnly Threat Model (Ambient Authority Defense & Cookie Clearance Semantics):**
   - `HttpOnly` cookies strictly prevent client-side JavaScript from reading, writing, or exfiltrating the plaintext `journal_refresh_token` string via `document.cookie`.
   - **Crucial Browser Semantic Rule:** An `HttpOnly` cookie **cannot** be cleared by client JavaScript via `document.cookie = '...; Max-Age=0'`. Browsers strictly reject script attempts to mutate HttpOnly cookies. An HttpOnly cookie can **only** be modified or cleared when the browser processes an incoming HTTP response containing a valid `Set-Cookie` header with `Max-Age=0` matching the exact path and security domain.
   - **Ambient Authority Clarification:** `HttpOnly` **does not** prevent an active Cross-Site Scripting (XSS) payload from issuing authenticated HTTP requests via `fetch()` or `XMLHttpRequest` with `credentials: 'include'` (ambient authority).
   - Therefore, `HttpOnly` is treated as a component of defense-in-depth, strictly paired with Content Security Policy (CSP), strict output encoding, zero third-party scripts, and custom anti-CSRF headers (`X-Requested-With`).
2. **Native Web Locks Multi-Tab Coordination (Intra-Browser Only) & Rejection of Fallback Leases:**
   - Eliminates refresh race conditions across multiple open browser tabs using the native **Web Locks API** (`navigator.locks`). Only one coordinator tab executes `POST /api/v1/auth/refresh`.
   - **Explicit Scope Limitation:** Client-side Web Locks coordinate **only cooperating same-origin browser contexts within a single browser profile**. They do not serialize requests originating from different devices, separate browsers, or independent HTTP clients.
   - **Rejection of Fallback Leases:** `localStorage` lacks atomic compare-and-swap (CAS) primitives. Timeouts, heartbeats, UUIDs, or user gestures do not provide atomic concurrency locks. The system strictly rejects `localStorage` leases for session rotation concurrency.
3. **Deterministic Re-Authentication for Unsupported Browsers:**
   - Browsers lacking the native Web Locks API (< 5% legacy clients) **strictly disable automatic background cross-tab refresh**.
   - In unsupported browsers, access token expiration deterministically transitions to an explicit re-authentication prompt (`SESSION_EXPIRED`), eliminating any possibility of concurrent multi-tab token replay breaches. Zero competing refresh requests are transmitted.
4. **Zero Persistent Token Storage:**
   - Refresh tokens reside exclusively in `HttpOnly`, `SameSite=Strict`, `Secure` cookies. Access tokens (15-minute TTL) are kept exclusively in JavaScript React memory (`AuthContext`), never touching `localStorage` or `sessionStorage`.
5. **Lineage-Aware Refresh Recovery & Explicit Cookie Reconciliation:**
   - When network interruption obscures refresh outcomes, the client invokes `POST /api/v1/auth/refresh-recovery` presenting preimage $R$.
   - **Cookie-Free Recovery Response:** Recovery endpoints return credentials strictly in the JSON body (`{ accessToken, reconciliationToken, user }`) with **`Set-Cookie: NO`**, eliminating browser cookie jar regressions by design.
   - **Explicit Cookie Reconciliation Endpoint:** The client updates its cookie via `POST /api/v1/auth/reconcile-cookie` under an active Web Lock. The backend verifies that the intended successor is **STILL the active lineage head** before issuing `Set-Cookie: journal_refresh_token=TokenB`. If the lineage has already advanced ($B \to C$), the backend returns `409 Conflict` (`LINEAGE_ALREADY_ADVANCED`) with **zero `Set-Cookie`**, preventing stale cookie overwrites.
6. **Dedicated Cookie-Authenticated Ordinary Logout:**
   - `POST /api/v1/auth/logout` authenticates authority to terminate the session family directly from possession of the `HttpOnly` refresh cookie, bypassing `authenticate.ts`.
   - Presenting a rotated predecessor token revokes all active sessions in the family and clears the cookie without triggering false `TOKEN_REPLAY_DETECTED` security alerts.
7. **Uniform Parent User-Row Locking Across All Session Mutations:**
   - Operations that mutate session lifecycle states (`/refresh`, `/logout`, `/logout-all`, `/reset-password`) acquire the parent `User` row lock first (`SELECT id FROM "User" WHERE id = $1 FOR UPDATE`) inside a `prisma.$transaction`.
   - Total-order parent locking mathematically eliminates deadlocks and race conditions between overlapping operations.
8. **Authoritative Server-Side Revocation (Recognizing Physical Network Limits):**
   - Database row locks serialize server-side transaction commits, but cannot order network packet delivery or browser native C++ `Set-Cookie` processing.
   - If a late refresh response carrying `Set-Cookie: TokenB` arrives after a cookie-clearing logout response, the browser applies `TokenB`. However, server-side family revocation is authoritative. `TokenB` is permanently revoked in PostgreSQL. Subsequent presentation of `TokenB` receives `401 Unauthorized` and `Set-Cookie: Max-Age=0`, instantly evicting the dead cookie.
9. **Defense-in-Depth URL Token Sanitization:**
   - Single-use tokens for verification, password reset, and evaluator invitations are protected across three distinct boundaries:
     - *Server-Log Protection:* URL fragment delivery (`#token=...`) where supported, paired with reverse-proxy query redaction.
     - *Referrer Protection:* Enforced `Referrer-Policy: no-referrer` on all token endpoints.
     - *Browser History Protection:* Synchronous pre-render URL scrubbing via inline `<script>` in `<head>` before application scripts or external resources execute.
10. **Unified Same-Origin Production Deployment:**
   - Eliminates CORS preflight latency and guarantees reliable `SameSite=Strict` cookie transmission by adopting a **Unified Same-Origin Reverse Proxy** topology.
11. **Double-Blind Integrity & Authoritative Backend RBAC:**
   - Frontend routes strictly segregate `AUTHOR`, `EVALUATOR`, and `ADMIN` portals. Frontend guards improve UX; backend middleware authoritatively verifies every request.

---

### Document Revision History

| Revision | Date | Scope & Key Modifications | Authoritative Status |
| :---: | :---: | :--- | :---: |
| **1.0** | Nov 11, 2026 | Initial frontend authentication architecture plan; basic context and Promise queue. | Superseded |
| **1.1** | Nov 11, 2026 | Added cross-tab synchronization with BroadcastChannel and Web Locks API. | Superseded |
| **1.2** | Nov 12, 2026 | Added URL token security, HttpOnly threat model corrections, and fallback lease limitations. | Superseded |
| **1.3** | Nov 12, 2026 | Comprehensive failure state machine, logout race analysis, and component specifications. | Superseded |
| **1.4** | Nov 12, 2026 | Strict rejection of localStorage fallback leases; Reauthentication Mandate for unsupported browsers; backend row-locking analysis. | Superseded |
| **1.5** | Nov 13, 2026 | Refresh outcome uncertainty and tab crash-safety audit; identified line-level behavior in `session.service.ts` and `authenticate.ts`; specified Prerequisites B-1 through B-4. | Superseded |
| **1.6** | Nov 13, 2026 | Complete request path trace of `/logout-all`; demonstrated predecessor token rejection in `authenticate.ts`; corrected logout fallback and established product approval mandate; classified all tests using 5 standardized tiers. | Superseded |
| **1.7** | Nov 13, 2026 | Corrected HttpOnly cookie semantics in TC-08; verified 5-layer backend error path for `TOKEN_REPLAY_DETECTED` in TC-06; clarified orphaned sessions in TC-05 and Section 6.4; verified multi-device session family isolation via `SessionService.createInitialSession` (line 47). | Superseded |
| **1.8** | Nov 13, 2026 | Deep security clarification of Proposed Backend Prerequisite B-3: answered all 10 security questions; conceded tab-crash limitation; strengthened Proposed Backend Prerequisite B-4 with strict CSRF/Origin guards. | Superseded |
| **1.9** | Nov 13, 2026 | Corrected B-3 recovery-envelope lifecycle to retain ciphertext across the entire 15-second window; defined idempotent redemption; defined 4-way classification; specified envelope crash-safety and server restart resilience; reconciled UserSession / Prisma schema naming. | Superseded |
| **2.0** | Nov 13, 2026 | Lineage-aware recovery & stale credential overwrite prevention; defined 4 distinct successor states; established invariant that obsolete tokens are never returned after rotation; defined 409 LINEAGE_ALREADY_ADVANCED (zero Set-Cookie); bounded envelope lifetime; added TC-11 to TC-15. | Superseded |
| **2.1** | Nov 13, 2026 | Set-Cookie response-ordering race between recovery ($A + R \to B$) and refresh ($B \to C$); proved PostgreSQL row locks do not order network packets or browser cookie application; specified Cookie-Free Recovery Architecture and TC-01 to TC-21. | Superseded |
| **2.2** | Nov 13, 2026 | Ordinary single-session logout & refresh race requirements. Verified existing backend behavior (`auth.routes.ts` line 48, `authenticate.ts` lines 28–71, `session.service.ts` lines 189–212, `auth.repository.ts` lines 166–171). Specified dedicated cookie-authenticated ordinary logout architecture. Analyzed database concurrency for Case A and Case B under uniform User-row locking protocol. Documented HTTP response-ordering limitation where late refresh Set-Cookie arrives after logout cookie clearing. Expanded Section 9.2 test matrix to TC-01 through TC-28. | Superseded |
| **3.0** | Nov 13, 2026 | **FINAL ARCHITECTURE BASELINE:** Consolidated all previous revisions into one authoritative, implementable architecture plan. Formalized cross-tab Web Locks coordination, rejection of fallback leases, and unsupported-browser fail-closed re-authentication. Codified B-3 Cookie-Free Recovery and Explicit Cookie Reconciliation (`/reconcile-cookie`) resolving Set-Cookie response-ordering races. Codified B-4 Dedicated Cookie-Authenticated Ordinary Logout (`/logout`) bypassing access-token requirements and preventing false replay detection on rotated predecessors. Codified uniform parent User-row locking across refresh, logout, logout-all, and password reset. Formalized 9-state authentication state machine with loop prevention and generation tracking. All backend prerequisites (B-1 to B-4) marked UNIMPLEMENTED. Phase 3F Tier 2A ready for owner approval. | **Active & Authoritative** |

---

## Section 2: Existing Infrastructure & Backend Ground Truth Verification

### 2.1. Technology Stack Configuration

The `apps/web` workspace is configured with production-grade dependencies:

| Tier | Package / Tool | Version | Role in Authentication Architecture |
| :--- | :--- | :--- | :--- |
| **Framework** | React | `^18.3.1` | Context API, custom hooks, concurrent rendering. |
| **Type System** | TypeScript | `^5.6.3` | Strict type checking (`noImplicitAny`, strict nulls). |
| **Bundler & Dev** | Vite | `^4.3.3` | Fast HMR, configured `/api/v1` reverse proxy to port 5001. |
| **Router** | React Router DOM | `^6.27.0` | Declarative routing, `ProtectedRoute`, location state. |
| **Server State** | TanStack Query | `^5.59.16` | Caching, background query invalidation. |
| **Icons** | Lucide React | `^0.454.0` | Accessible iconography for academic UI. |
| **Styling** | Tailwind CSS | `^3.4.14` | High-contrast academic layout, responsive design. |
| **Test Runner** | Vitest + RTL | `^2.1.4` | Component and unit testing under `jsdom`. |

---

### 2.2. Backend API Contract & Error Code Reconciliation Matrix

Every frontend service method is verified directly against backend routes (`apps/api/src/modules/auth/auth.routes.ts`), controllers (`auth.controller.ts`), Zod schemas (`auth.validation.ts`), services (`session.service.ts`), middleware (`authenticate.ts`, `csrf.middleware.ts`, `rate-limit.middleware.ts`, `authorize-role.ts`, `require-verified-email.ts`), and HTTP constants (`http.constants.ts`):

| Endpoint Path | Method | Auth Required | Request Body Schema | Success Status & Payload | Exact Backend Error Codes Handled |
| :--- | :---: | :---: | :--- | :--- | :--- |
| `/api/v1/auth/register` | `POST` | Public | `{ email, password, salutation?, firstName, lastName, affiliation, department?, country, orcid?, role?: 'AUTHOR' }` | `201 Created`<br>`{ data: { user: SanitizedUser } }` | `VALIDATION_ERROR` (400)<br>`EMAIL_CONFLICT` (409)<br>`TOO_MANY_REQUESTS` (429) |
| `/api/v1/auth/login` | `POST` | Public | `{ email, password }` | `200 OK`<br>`Set-Cookie: journal_refresh_token`<br>`{ data: { accessToken, user: SanitizedUser } }` | `VALIDATION_ERROR` (400)<br>`INVALID_CREDENTIALS` (401)<br>`TOO_MANY_REQUESTS` (429) |
| `/api/v1/auth/refresh` | `POST` | Cookie (`journal_refresh_token`) + CSRF Header | Empty body | `200 OK`<br>`Set-Cookie: journal_refresh_token` (Rotated)<br>`{ data: { accessToken, user: SanitizedUser } }` | `UNAUTHORIZED` (401)<br>`TOKEN_REPLAY_DETECTED` (401)<br>`SESSION_EXPIRED` (401)<br>`CSRF_VIOLATION` (403)<br>`ACCOUNT_DISABLED` (403)<br>`TOO_MANY_REQUESTS` (429)<br>`INTERNAL_SERVER_ERROR` (500) |
| `/api/v1/auth/refresh-recovery`<br>*(Prerequisite B-3: Unimplemented)* | `POST` | Cookie (`journal_refresh_token`) + Header (`X-Recovery-Proof`) | Empty body | `200 OK`<br>**Set-Cookie: NO**<br>`{ data: { accessToken, reconciliationToken, user: SanitizedUser } }` | `LINEAGE_ALREADY_ADVANCED` (409)<br>`UNAUTHORIZED` (401)<br>`TOKEN_REPLAY_DETECTED` (401)<br>`SESSION_EXPIRED` (401)<br>`CSRF_VIOLATION` (403)<br>`TOO_MANY_REQUESTS` (429) |
| `/api/v1/auth/reconcile-cookie`<br>*(Prerequisite B-3: Unimplemented)* | `POST` | CSRF Header + JSON Body | `{ reconciliationToken: string }` | `200 OK`<br>**Set-Cookie: YES** (`journal_refresh_token=TokenB`)<br>`{ success: true, message: 'Cookie reconciled successfully.' }` | `LINEAGE_ALREADY_ADVANCED` (409)<br>`INVALID_OR_EXPIRED_TOKEN` (400)<br>`UNAUTHORIZED` (401)<br>`CSRF_VIOLATION` (403)<br>`TOO_MANY_REQUESTS` (429) |
| `/api/v1/auth/logout`<br>*(Current Backend Route)* | `POST` | Bearer Token (`authenticate.ts`) | Empty body | `200 OK`<br>`Clear-Cookie: journal_refresh_token`<br>`{ message: 'Logged out successfully.' }` | `UNAUTHORIZED` (401)<br>`TOKEN_EXPIRED` (401)<br>`INVALID_SESSION` (401) |
| `/api/v1/auth/logout`<br>*(Prerequisite B-4: Dedicated Cookie-Auth, Unimplemented)* | `POST` | Cookie (`journal_refresh_token`) + CSRF Header | Empty body | `200 OK`<br>`Clear-Cookie: journal_refresh_token`<br>`{ message: 'Logged out successfully.' }` | `CSRF_VIOLATION` (403)<br>`TOO_MANY_REQUESTS` (429)<br>*(Returns 200 OK defensively on missing/invalid cookie)* |
| `/api/v1/auth/logout-all` | `POST` | Bearer Token (`authenticate.ts`) + CSRF Header | Empty body | `200 OK`<br>`Clear-Cookie: journal_refresh_token`<br>`{ message: 'All active sessions have been successfully revoked.' }` | `UNAUTHORIZED` (401)<br>`TOKEN_EXPIRED` (401)<br>`INVALID_SESSION` (401)<br>`CSRF_VIOLATION` (403)<br>`TOO_MANY_REQUESTS` (429) |
| `/api/v1/auth/verify-email` | `POST` | Public | `{ token: string (64 hex) }` | `200 OK`<br>`{ data: { isEmailVerified: true, emailVerifiedAt: string } }` | `VALIDATION_ERROR` (400)<br>`INVALID_OR_EXPIRED_TOKEN` (400)<br>`ACCOUNT_DISABLED` (403)<br>`TOO_MANY_REQUESTS` (429) |
| `/api/v1/auth/resend-verification` | `POST` | Public | `{ email: string }` | `200 OK`<br>`{ message: 'If an unverified account exists...' }` | `VALIDATION_ERROR` (400)<br>`TOO_MANY_REQUESTS` (429) |
| `/api/v1/auth/forgot-password` | `POST` | Public | `{ email: string }` | `200 OK`<br>`{ message: 'If an account exists...' }` | `VALIDATION_ERROR` (400)<br>`TOO_MANY_REQUESTS` (429) |
| `/api/v1/auth/reset-password` | `POST` | Public | `{ token: string (64 hex), password: string (12+ chars) }` | `200 OK`<br>`{ message: 'Password has been successfully reset. All active sessions have been terminated.' }` | `VALIDATION_ERROR` (400)<br>`INVALID_OR_EXPIRED_TOKEN` (400)<br>`ACCOUNT_DISABLED` (403)<br>`TOO_MANY_REQUESTS` (429) |
| `/api/v1/auth/evaluators/accept` | `POST` | Public | `{ token, password, salutation?, firstName, lastName, affiliation, department?, country, discipline?, specializations? }` | `201 Created`<br>`{ data: { user: SanitizedUser } }` | `VALIDATION_ERROR` (400)<br>`INVALID_OR_EXPIRED_INVITATION` (400)<br>`ACCOUNT_ALREADY_EXISTS` (409)<br>`TOO_MANY_REQUESTS` (429) |
| `/api/v1/auth/me` | `GET` | Bearer Token (`authenticate.ts`) | None | `200 OK`<br>`{ data: { user: SanitizedUser } }` | `UNAUTHORIZED` (401)<br>`TOKEN_EXPIRED` (401)<br>`INVALID_SESSION` (401)<br>`USER_NOT_FOUND` (404) |

#### Exact Reconciliation of Backend Error Codes & Replay Cookie Semantics:
- `TOKEN_EXPIRED` (401): Emitted by `authenticate.ts` when JWT access token expires. **Recoverable:** Enqueues request and triggers automatic session refresh.
- `INVALID_SESSION` (401): Emitted by `authenticate.ts` when JWT is signature-valid but its database session was revoked or rotated. **Recoverable:** Triggers session refresh attempt via `/refresh`.
- `UNAUTHORIZED` (401): Emitted by endpoints when `Authorization` header or refresh cookie is completely missing. **Terminal:** Triggers redirect to `/login`.
- `SESSION_EXPIRED` (401): Emitted by `session.service.ts` during refresh when the refresh token cookie has exceeded its 7-day TTL. **Terminal:** Purges local state and redirects to `/login`.
- `TOKEN_REPLAY_DETECTED` (401): Emitted by `session.service.ts` during refresh when an already-rotated refresh token is presented. **Verified Cookie Clearing Path:**
  1. `SessionService.rotateSession()` throws error with `code: 'TOKEN_REPLAY_DETECTED', statusCode: 401`.
  2. `AuthController.refresh` catches the error at line 124 and explicitly executes `clearRefreshTokenCookie(res)` at line 125, setting `Set-Cookie: journal_refresh_token=; Path=/api/v1/auth; Max-Age=0; HttpOnly; SameSite=Strict`.
  3. `error.middleware.ts` preserves response headers when calling `res.status(401).json(errorResponse)`.
  4. The client browser authoritatively receives the cookie-clearing header and removes the refresh cookie from disk.
  5. The backend revokes the associated `familyId`; frontend broadcasts `USER_LOGOUT_ALL` and navigates to `/login` with a security notice.
- `LINEAGE_ALREADY_ADVANCED` (409 Conflict): **[Proposed Backend Prerequisite B-3]** Emitted by `/api/v1/auth/refresh-recovery` or `/api/v1/auth/reconcile-cookie` when client attempts recovery or reconciliation on an envelope whose successor session has already been rotated ($B \to C$). The server returns 409 Conflict with **zero Set-Cookie**, preventing stale cookie overwrite. The client drops the recovery attempt and accepts the newer active lineage head.
- `ACCOUNT_DISABLED` (403): Emitted when user's account has `isActive: false`. **Terminal:** Terminates session and redirects to `/login`.
- `FORBIDDEN` (403): Emitted by `authorizeRole.ts` when role is unauthorized. **Non-terminal:** User remains logged in; renders 403 Access Denied.
- `EMAIL_NOT_VERIFIED` (403): Emitted by `require-verified-email.ts`. **Non-terminal:** User remains logged in; renders verification warning banner.
- `CSRF_VIOLATION` (403): Emitted by `csrf.middleware.ts` if `X-Requested-With` header is missing or Origin/Referer check fails. Client ensures header is attached.
- `VALIDATION_ERROR` (400): Emitted by Zod error middleware with field-level details array.
- `INVALID_TOKEN` (401): Emitted by JWT middleware when token format or signature is invalid. **Terminal:** Purges access token and redirects to `/login`.
- `INVALID_OR_EXPIRED_TOKEN` (400): Emitted by `/verify-email` or `/reset-password` when token is expired, consumed, or malformed. **Non-terminal:** Renders form error message.
- `INVALID_OR_EXPIRED_INVITATION` (400): Emitted by `/evaluators/accept` when token is expired (past 7-day TTL), consumed, or revoked. **Non-terminal:** Renders invitation invalid banner.
- **Conservative Handling of Unknown Error Codes:** If the backend returns an unrecognized error code string:
  - If HTTP status is `401`: Conservatively treat as unauthenticated session failure. Purge in-memory token, redirect to `/login`.
  - If HTTP status is `403`: Conservatively treat as permission denied. Do NOT logout; render generic access denied message.
  - If HTTP status is `429`: Treat as rate-limited. Display cooldown message.
  - If HTTP status is `5xx`: Treat as server failure. Do NOT logout; render retry banner.

---

### 2.3. Frontend and Backend Guarantee Boundaries

| Security & Concurrency Guarantee | Enforced by Web Locks | Enforced by Backend | Status with Current Implementation | Required Backend Changes for Complete Guarantee |
| :--- | :---: | :---: | :---: | :--- |
| **Intra-Browser Tab Refresh Serialization** | **Yes** | **Yes** | **Guaranteed** | None. Web Locks enforce atomic FIFO coordinator queue across live tabs within the same origin. |
| **Multi-Device Session Isolation** | No | **Yes (Independent `familyId` Chains)** | **Guaranteed by Architecture** | None. Each device login receives an independent `familyId = crypto.randomUUID()`. Devices never share cookies, never collide on refresh, and replay on Device A does not invalidate Device B. |
| **Recovery from Lost Network Response during Refresh** | No | No | **Currently Unresolved (Vulnerable)** | **Required:** If `/refresh` commits in PostgreSQL but the response drops, client retry presents predecessor token and triggers `TOKEN_REPLAY_DETECTED`. Requires backend Idempotent Rotation Recovery (Prerequisite B-3). |
| **Crash Safety: Tab Dies Mid-Refresh on Server** | No | No | **Currently Unresolved (Vulnerable)** | **Required:** Browser releases Web Lock immediately on tab crash, but Express continues executing. A second tab acquiring the lock dispatches the old cookie, colliding with the committing predecessor. Requires backend Idempotent Rotation Recovery (Prerequisite B-3). |
| **Ordinary Single-Session Logout (`/logout`) Row Serialization** | **Yes (Client-Side Lock)** | No | **Client-Guaranteed Only** | **Required:** Update `SessionService.revokeCurrentSession` to acquire `SELECT id FROM "User" WHERE id = $userId FOR UPDATE` and revoke `replacedBySessionId` (Prerequisite B-1 & B-2). |
| **Universal Logout (`/logout-all`) Row Serialization** | **Yes** | **Yes (`FOR UPDATE`)** | **Guaranteed** | None. Fully serialized by PostgreSQL row-level mutex. |
| **Logout with Predecessor Access Token** | No | No | **Currently Unresolved (Fails)** | **Required:** Both `/logout` and `/logout-all` enforce `authenticate.ts`, which rejects predecessor tokens with `401 INVALID_SESSION` before the controller runs. Requires backend Cookie-Authenticated Logout Fallback (Prerequisite B-4). |

---

### 2.4. Comprehensive Request Path Trace: /logout-all Execution Path & Predecessor Token Interception

To establish architectural ground truth regarding universal session revocation, the entire request execution path of `POST /api/v1/auth/logout-all` is traced step-by-step from network ingress through database commit:

```mermaid
sequenceDiagram
    autonumber
    actor Client as Browser Tab
    participant Route as Express Router (/logout-all)
    participant AuthMW as authenticate.ts Middleware
    participant CsrfMW as validateCsrf Middleware
    participant RateMW as logoutAllRateLimiter
    participant Ctrl as AuthController.logoutAll
    participant Svc as SessionService.revokeAllSessions
    participant Repo as AuthRepository (Prisma $transaction)
    participant DB as PostgreSQL ("User" & "UserSession")

    Client->>Route: POST /api/v1/auth/logout-all (Bearer Token, X-Requested-With)
    Route->>AuthMW: authenticate(req, res, next)
    Note over AuthMW: Verify JWT signature & expiration
    AuthMW->>Svc: validateActiveSession(payload.sid, payload.sub)
    Svc->>DB: findSessionById(sessionId)
    alt Session is Valid (Active & Unrevoked)
        DB-->>Svc: session record (isRevoked = false)
        Svc-->>AuthMW: true
        AuthMW->>CsrfMW: next() -> validateCsrf()
        CsrfMW->>RateMW: next() -> logoutAllRateLimiter()
        RateMW->>Ctrl: next() -> logoutAll()
        Ctrl->>Svc: AuthService.logoutAll(userId, role, meta)
        Svc->>Repo: revokeAllUserSessions(userId, tx)
        Repo->>DB: SELECT id FROM "User" WHERE id = $1 FOR UPDATE (Row Lock)
        Repo->>DB: UPDATE "UserSession" SET isRevoked = true WHERE userId = $1
        Ctrl->>Client: 200 OK + Clear-Cookie: journal_refresh_token
    else Predecessor Session (Already Rotated or Revoked)
        DB-->>Svc: session record (isRevoked = true, replacedBySessionId != null)
        Svc-->>AuthMW: false
        AuthMW-->>Client: 401 Unauthorized { error: { code: 'INVALID_SESSION' } }
        Note over AuthMW,Ctrl: Execution Terminated at Step 2.<br>CsrfMW, RateMW, Controller, Cookie Clear & DB Revocation NEVER REACHED!
    end
```

#### Detailed Step-by-Step Path Trace:
1. **Route Registration (`apps/api/src/modules/auth/auth.routes.ts`, lines 49–55):**
   ```typescript
   authRouter.post(
     '/logout-all',
     authenticate,
     validateCsrf,
     logoutAllRateLimiter,
     AuthController.logoutAll
   );
   ```
   The endpoint is explicitly mounted with a linear Express middleware pipeline: `authenticate` -> `validateCsrf` -> `logoutAllRateLimiter` -> `AuthController.logoutAll`.
2. **Authentication Middleware (`apps/api/src/middlewares/authenticate.ts`, lines 25–94):**
   - Extracts the Bearer access token from `req.headers.authorization`.
   - Validates the cryptographic JWT signature and expiration timestamp.
   - At lines 61–71, performs authoritative database cross-validation:
     ```typescript
     const isSessionValid = await SessionService.validateActiveSession(payload.sid, payload.sub);
     if (!isSessionValid) {
       return res.status(HTTP_STATUS.UNAUTHORIZED).json({
         error: {
           code: 'INVALID_SESSION',
           message: 'Session has been revoked, rotated, or expired.',
         },
       });
     }
     ```
   - In `apps/api/src/modules/auth/session.service.ts` (lines 35–42):
     ```typescript
     public static async validateActiveSession(sessionId: string, userId: string): Promise<boolean> {
       const session = await AuthRepository.findSessionById(sessionId);
       if (!session || session.isRevoked || session.userId !== userId) {
         return false;
       }
       return true;
     }
     ```
   - **Crucial Architectural Interception:** If the access token presented belongs to a predecessor session that was already rotated during a background refresh (where `isRevoked: true` and `replacedBySessionId !== null`), `validateActiveSession` evaluates to `false`.
   - `authenticate.ts` returns `401 INVALID_SESSION` and immediately halts request processing.
   - `next()` is **never** invoked.
3. **CSRF Middleware (`apps/api/src/middlewares/csrf.middleware.ts`, lines 8–45):**
   - `validateCsrf` verifies that `req.headers['x-requested-with'] === 'XMLHttpRequest'` or origin matches.
   - *Status when called with predecessor token:* **Never reached.**
4. **Rate-Limiting Middleware (`apps/api/src/middlewares/rate-limit.middleware.ts`):**
   - `logoutAllRateLimiter` prevents denial-of-service / brute-force session invalidation.
   - *Status when called with predecessor token:* **Never reached.**
5. **Controller (`apps/api/src/modules/auth/auth.controller.ts`, lines 449–468):**
   - Calls `clearRefreshTokenCookie(res)` to set `journal_refresh_token=; Max-Age=0; Path=/api/v1/auth; HttpOnly`.
   - Invokes `AuthService.logoutAll(req.user!.id, req.user!.role, ...)`.
   - *Status when called with predecessor token:* **Never reached.** Consequently, the server **never issues the `Clear-Cookie` header**!
6. **Session Service (`apps/api/src/modules/auth/session.service.ts`, lines 217–233):**
   - `SessionService.revokeAllSessions(userId, initiatedByUserId, tx)` calls `AuthRepository.revokeAllUserSessions(userId, tx)`.
   - *Status when called with predecessor token:* **Never reached.**
7. **Repository Transaction & Row Lock (`apps/api/src/modules/auth/auth.repository.ts`, lines 190–208):**
   - Runs inside `prisma.$transaction`:
     ```typescript
     await tx.$executeRawUnsafe(`SELECT id FROM "User" WHERE id = $1 FOR UPDATE`, userId);
     await tx.userSession.updateMany({
       where: { userId, isRevoked: false },
       data: { isRevoked: true, revokedAt: now },
     });
     ```
   - *Status when called with predecessor token:* **Never reached.**

#### Architectural Conclusions:
- **Predecessor Token Interception:** `/logout-all` **cannot execute** when the access token belongs to a predecessor session. It is rejected at Step 2 by `authenticate()` with `401 INVALID_SESSION`.
- **No Inferred Accessibility:** Endpoint accessibility cannot be inferred from `AuthRepository` or `SessionService` alone; the middleware pipeline authoritatively rejects the request before controller invocation.
- **Cookie & DB Invalidation Failure:** Under the current backend, presenting a predecessor token to `/logout-all` results in zero database session revocations and leaves the browser's refresh cookie completely active and unrevoked.

---

### 2.5. Verified Multi-Device Session Family Architecture (Independent familyId Chains)

A critical architectural verification of the backend implementation resolves the relationship between multi-device logins and session family revocation:

#### Backend Inspection of Initial Session Creation:
In `apps/api/src/modules/auth/session.service.ts` (lines 41–66):
```typescript
public static async createInitialSession(
  userId: string,
  metadata: SessionMetadata,
): Promise<InitialSessionResult> {
  const rawRefreshToken = this.generateSecureToken();
  const tokenHash = this.hashToken(rawRefreshToken);
  const familyId = crypto.randomUUID(); // <-- BRAND NEW UUID GENERATED PER LOGIN!
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

  const session = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SELECT id FROM "User" WHERE id = $1 FOR UPDATE`, userId);
    return tx.userSession.create({
      data: {
        userId,
        refreshTokenHash: tokenHash,
        familyId,
        ipAddress: metadata.ipAddress || null,
        userAgent: metadata.userAgent || null,
        expiresAt,
        isRevoked: false,
      },
    });
  });
  ...
}
```

#### Architectural Truths Derived from Code Inspection:
1. **Independent Session Families Across Devices:**  
   Every login invocation (`POST /api/v1/auth/login`) executes `createInitialSession`, which generates a brand-new random UUID for `familyId` (`crypto.randomUUID()`).
   - If an author logs in on a MacBook (Device A), their session receives `familyId_A`.
   - If the same author logs in on an iPhone (Device B), their session receives `familyId_B`.
   - Device A and Device B belong to **entirely separate session families**.
2. **Replay Revocation Scope is Confined to `familyId`:**  
   When `TOKEN_REPLAY_DETECTED` occurs (line 94 of `session.service.ts`), the backend executes:
   ```typescript
   await AuthRepository.revokeSessionFamily(session.familyId);
   ```
   In `auth.repository.ts` (lines 176–185), this updates sessions `WHERE familyId = $familyId`.
   - If a race or replay occurs on Device A, `familyId_A` is revoked.
   - **Device B (`familyId_B`) is completely unaffected and remains logged in.**
   - Replay protection does **not** invalidate all sessions for the user across all devices.
3. **Multi-Tab vs. Multi-Device Boundary:**
   - **Multi-Tab (Same Browser Profile):** Shares the exact same `journal_refresh_token` cookie and therefore the exact same `familyId`. Unsynchronized concurrent refreshes between tabs on the same browser profile WILL collide and trigger replay revocation for that browser profile.
   - **Multi-Device (Separate Physical Devices or Browser Profiles):** Each device holds its own refresh cookie tied to its own distinct `familyId`. Separate devices **never** race on the same refresh token, never share cookies, and cannot trigger replay collisions against each other.
4. **Universal Invalidation Scope:**
   Only explicit Administrative actions, `/api/v1/auth/logout-all`, and `/api/v1/auth/reset-password` invalidate sessions across all devices, because those endpoints explicitly execute `UPDATE "UserSession" SET isRevoked = true WHERE userId = $userId`.

---

### 2.6. Comprehensive Request Path Trace & Backend Ground Truth: Ordinary /logout Execution Path & Flaw Analysis

An exhaustive source-level inspection of the existing backend implementation traces the complete execution path for ordinary single-session logout (`POST /api/v1/auth/logout`):

#### 1. Route Registration & Middleware Pipeline (`apps/api/src/modules/auth/auth.routes.ts`, line 48):
```typescript
authRouter.post('/logout', authenticate, AuthController.logout);
```
- **Middleware Mounted:** Mounts `authenticate` as its **sole middleware** prior to `AuthController.logout`.
- **Missing Middleware Defenses:** 
  - **Zero CSRF Middleware:** Does **not** mount `validateCsrf` (unlike `/logout-all` at line 52).
  - **Zero Rate Limiting:** Does **not** mount a rate limiter (unlike `/logout-all` at line 53).
- **Transport Requirement:** Requires an `Authorization: Bearer <accessToken>` header; client cannot invoke this route with cookies alone.

#### 2. Authentication Middleware Validation (`apps/api/src/middlewares/authenticate.ts`, lines 27–71):
- **Step 1 (Header Check):** Extracts `req.headers.authorization`. If missing or not prefixed with `Bearer `, immediately terminates with `401 UNAUTHORIZED`.
- **Step 2 (JWT Signature & TTL Check):** Verifies JWT signature and expiry via `TokenService.verifyAccessToken(token)`.
- **Step 3 (Authoritative DB Validation, line 61):** Invokes `SessionService.validateActiveSession(payload.sid, payload.sub)`.
  - In `apps/api/src/modules/auth/session.service.ts` (lines 250–257):
    ```typescript
    public static async validateActiveSession(sessionId: string, userId: string): Promise<boolean> {
      const session = await AuthRepository.findSessionById(sessionId);
      if (!session) return false;
      if (session.userId !== userId) return false;
      if (session.isRevoked) return false;
      if (new Date() > session.expiresAt) return false;
      return true;
    }
    ```
- **The Predecessor Token Rejection:**
  - When a background refresh rotates $A \to B$, `SessionService.rotateSession` executes `tx.userSession.update({ where: { id: session.id }, data: { isRevoked: true, replacedBySessionId: successor.id } })`.
  - Consequently, `Session A.isRevoked` is **`true`**.
  - If a tab presenting an access token issued for `Session A` calls `POST /api/v1/auth/logout`:
    - `validateActiveSession` evaluates to `false`.
    - `authenticate.ts` returns `401 Unauthorized` with `code: 'INVALID_SESSION'`, `message: 'Session has been revoked, rotated, or expired.'`.
    - **`AuthController.logout` is NEVER reached!**
    - **`clearRefreshTokenCookie(res)` is NEVER executed!**
    - **`SessionService.revokeCurrentSession` is NEVER executed!**
    - The browser's `journal_refresh_token` cookie remains active, and successor session `Session B` remains active in PostgreSQL!

#### 3. Controller Execution (`apps/api/src/modules/auth/auth.controller.ts`, lines 140–160):
- If reached with a valid, unrotated access token:
  ```typescript
  public static async logout(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (req.user) {
        await AuthService.logout(req.user.sessionId, req.user.id, {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        });
      }
      clearRefreshTokenCookie(res);
      res.status(HttpStatus.OK).json({ success: true, message: 'Logged out successfully.' });
    } catch (error: any) {
      clearRefreshTokenCookie(res);
      next(error);
    }
  }
  ```

#### 4. Service Layer Execution (`apps/api/src/modules/auth/auth.service.ts`, lines 278–284 & `session.service.ts`, lines 189–212):
- `AuthService.logout` delegates to `SessionService.revokeCurrentSession(sessionId, userId, metadata)`.
- In `SessionService.revokeCurrentSession`:
  ```typescript
  public static async revokeCurrentSession(sessionId: string, userId: string, metadata: SessionMetadata): Promise<void> {
    const session = await AuthRepository.findSessionById(sessionId);
    if (!session || session.userId !== userId) return;
    if (!session.isRevoked) {
      await AuthRepository.revokeSession(sessionId);
      await AuthRepository.createAuditLog({ ... action: 'USER_LOGOUT' ... });
    }
  }
  ```

#### 5. Repository Execution & Locking Comparison (`apps/api/src/modules/auth/auth.repository.ts`, lines 166–171 vs 190–217):
- `AuthRepository.revokeSession(id)` executes:
  ```typescript
  public static async revokeSession(id: string): Promise<void> {
    await prisma.userSession.update({
      where: { id },
      data: { isRevoked: true },
    });
  }
  ```
- **Comparison with `revokeAllUserSessions`:**
  | Metric / Behavior | Ordinary Logout (`revokeSession`) | Universal Logout (`revokeAllUserSessions`) |
  | :--- | :--- | :--- |
  | **Prisma Transaction** | **NO** (naked `prisma.userSession.update`) | **YES** (`prisma.$transaction(async (tx) => ...)`) |
  | **Shared User-Row Lock** | **NO** (zero `SELECT ... FOR UPDATE`) | **YES** (`SELECT id FROM "User" WHERE id = $1 FOR UPDATE`) |
  | **Successor Revocation** | **NO** (only mutates single `sessionId`) | **YES** (`where: { userId, isRevoked: false }`) |
  | **Session Family Scope** | **NO** (ignores `familyId`) | **Account-Wide** (`userId`) |

#### 6. Architectural Conclusions Derived from Source Code:
1. **Ordinary Logout Does Not Participate in Row Locking:** Ordinary logout in the current backend does **not** acquire the shared User-row lock (`SELECT ... FOR UPDATE`). It does not serialize against concurrent `/refresh` transactions on the database layer.
2. **Successor Sessions Are Left Active:** Because `revokeCurrentSession` only updates `where: { id: sessionId }`, if a concurrent refresh creates successor `Session B`, ordinary logout revokes only `Session A`, leaving successor `Session B` completely active and unrevoked in PostgreSQL.
3. **Predecessor Access Tokens Cause Total Logout Failure:** A client holding a predecessor token cannot execute ordinary logout. `authenticate.ts` rejects the request before the controller is reached, resulting in zero database revocations and zero cookie clearing.

---

## Section 3: Cross-Tab Session Synchronization, Web Locks & Crash-Safety Boundaries

### 3.1. Deep Analysis of Backend Lineage Tracking & The Multi-Tab Race Threat

In `apps/api/src/modules/auth/session.service.ts` (`rotateSession`), the backend enforces strict session lineage tracking and replay breach detection:

```typescript
// apps/api/src/modules/auth/session.service.ts (lines 91-118)
const presentedHash = this.hashToken(rawRefreshToken);
const session = await AuthRepository.findSessionByTokenHash(presentedHash);

if (session.isRevoked || session.replacedBySessionId !== null) {
  // Invalidate the entire session family immediately
  await AuthRepository.revokeSessionFamily(session.familyId);
  await AuthRepository.createAuditLog({ ... action: 'SECURITY_ALERT' ... });
  throw new AppError(
    'Session compromise or token reuse detected. All sessions in this family have been revoked.',
    401,
    'TOKEN_REPLAY_DETECTED',
  );
}
```

#### The Multi-Tab Race Condition:
When an author has multiple tabs open (e.g., Tab A reviewing feedback, Tab B drafting a revision) and the 15-minute access token expires:
1. If both tabs detect expiration simultaneously, both dispatch `POST /api/v1/auth/refresh` using the **same** `journal_refresh_token` cookie.
2. Tab A's request reaches the backend first: it rotates the session, marks the old token as revoked (`replacedBySessionId = successorId`), and issues a new refresh cookie.
3. Tab B's request arrives milliseconds later carrying the **predecessor** token.
4. The backend identifies that `replacedBySessionId !== null`. It flags this as a **Token Replay Attack** and triggers `revokeSessionFamily(session.familyId)`!
5. **Impact:** The entire session family (`session.familyId`) associated with this browser profile is revoked. The user is logged out across Tab A, Tab B, and all tabs sharing that cookie jar. (Separate devices possessing distinct `familyId` chains minted during their own logins remain unaffected).

---

### 3.2. Architecture: Unified Session Mutation Web Lock (`auth_session_mutation_lock`)

To prevent multiple tabs in the same browser profile from executing concurrent session mutations, the frontend coordinates all refresh and logout actions through a single, exclusive, browser-native lock:

```typescript
// Core concept: Single-flight session mutation coordinator
navigator.locks.request('auth_session_mutation_lock', { mode: 'exclusive' }, async (lock) => {
  // Only ONE tab in this browser profile can execute this block at any given millisecond!
});
```

#### Why Web Locks API (`navigator.locks`)?
1. **Kernel-Level Atomicity:** Handled directly by the browser process; impossible for two tabs to acquire simultaneously.
2. **Deterministic FIFO Queueing:** Requests queue in exact order of invocation.
3. **Automatic Crash Cleanup:** If a tab process crashes, is force-closed, or is terminated by the OS, the browser kernel **instantly and automatically releases the lock**, preventing deadlock across surviving tabs.
4. **Zero Polling & Zero Disk I/O:** Purely event-driven within the browser engine; zero overhead compared to `localStorage` polling.

---

### 3.3. Specification of the 7 Multi-Tab Coordination Behaviors

```mermaid
sequenceDiagram
    autonumber
    actor User as User Action
    participant TabA as Tab A (Foreground)
    participant TabB as Tab B (Background)
    participant Lock as Web Lock (auth_session_mutation_lock)
    participant BC as BroadcastChannel (journal_auth_sync)
    participant API as Backend (/api/v1/auth)

    Note over TabA,TabB: Access token expires simultaneously in both tabs
    TabA->>Lock: request('auth_session_mutation_lock')
    TabB->>Lock: request('auth_session_mutation_lock')
    Lock-->>TabA: Lock Granted (Coordinator)
    Note over TabB: Queued behind Tab A in Lock
    TabA->>API: POST /refresh (Cookie)
    API-->>TabA: 200 OK (New Token + Rotated Cookie)
    TabA->>BC: postMessage({ type: 'REFRESH_SUCCESS', generationId })
    TabA->>Lock: Release Lock
    Lock-->>TabB: Lock Granted
    Note over TabB: Double-checks auth state: token is fresh!
    Note over TabB: Discards duplicate refresh request; replays query
    TabB->>Lock: Release Lock
```

1. **How Multi-Tab Refresh Requests Are Serialized:**
   - When a tab detects an expired access token, it requests the exclusive lock `auth_session_mutation_lock`.
   - The first tab to acquire the lock becomes the **Coordinator Tab**.
   - Subsequent tabs entering refresh are enqueued by the browser kernel in FIFO order.
2. **How Peer Tabs Await Coordinator Completion:**
   - Waiting tabs block asynchronously on `navigator.locks.request`.
   - While waiting, tabs monitor the `BroadcastChannel('journal_auth_sync')` for a `REFRESH_SUCCESS` event.
3. **How Successor Access Tokens Propagate Across Tabs:**
   - Due to strict defense-in-depth principles, the coordinator tab **does NOT broadcast the raw JWT access token** across `BroadcastChannel` (avoiding potential eavesdropping by compromised same-origin scripts).
   - Instead, the coordinator broadcasts `{ type: 'REFRESH_SUCCESS', generationId, timestamp }`.
   - The browser cookie jar automatically updates with the rotated `journal_refresh_token` set by the backend response.
   - When peer tabs acquire the lock, they perform a **double-check validation**: they inspect their current session generation. Since the session was refreshed, peer tabs do not dispatch a duplicate `/refresh` HTTP call; they issue an authenticated query with their local state or request a fresh access token using the updated ambient cookie.
4. **How Refresh Failures Propagate Across Tabs:**
   - If the coordinator receives a terminal 401 error (`TOKEN_REPLAY_DETECTED` or `SESSION_EXPIRED`), it broadcasts `{ type: 'REFRESH_FAILURE', reason }`.
   - All open tabs immediately purge their in-memory access tokens, transition to `UNAUTHENTICATED`, and navigate to `/login` with an informative toast.
5. **How Logout and Logout-All Propagate Across Tabs:**
   - When a user clicks "Sign Out" in Tab A, Tab A acquires `auth_session_mutation_lock` and dispatches the proposed cookie-authenticated `POST /api/v1/auth/logout`.
   - Upon completion, Tab A broadcasts `{ type: 'USER_LOGOUT' }`.
   - All listening tabs immediately purge their in-memory tokens and redirect to `/login`.
   - For `/logout-all`, Tab A dispatches `POST /api/v1/auth/logout-all` under the lock and broadcasts `{ type: 'USER_LOGOUT_ALL' }`.
   - *(Backend Ground Truth Note: As verified in Section 2.6, under the current backend implementation, ordinary logout requires an active access token, fails if presenting a predecessor token, and lacks the shared user-row lock. Reliable cross-tab single-family termination requires Proposed Prerequisite B-4).*
6. **How Refresh Requests Queue Behind Active Logout Requests:**
   - Because logout and refresh both request `auth_session_mutation_lock` exclusively, they are serialized among cooperating tabs in the same browser profile *while the browser remains alive*.
   - If a user clicks "Sign Out" while a peer tab has queued a refresh, the logout request will be serviced in FIFO order.
   - If logout precedes refresh, the refresh execution finds `isTerminated === true` and aborts immediately without sending an HTTP request.
   - *(Critical Concurrency Boundary: If a refresh request was already dispatched across the network BEFORE logout acquired the client lock, the in-flight refresh HTTP response cannot be recalled by the subsequent logout request; see Section 3.4.5).*
7. **How Storage Events Provide Cross-Tab Redundancy:**
   - In addition to `BroadcastChannel`, the frontend updates a lightweight `localStorage.setItem('journal_auth_event', JSON.stringify({ type, timestamp }))` tombstone.
   - This provides redundancy for browser environments where `BroadcastChannel` may be throttled in background tabs.

---

### 3.4. Crash-Safety Analysis: Tab Termination, Client Abort, Response Delivery Uncertainty & Concession of Limits

#### 1. Detailed Breakdown of Tab Crash Failure Mode:
1. Tab A acquires `auth_session_mutation_lock` and sends `POST /api/v1/auth/refresh` carrying `CookieA`.
2. The request reaches Express; PostgreSQL begins `SessionService.rotateSession()` inside `prisma.$transaction`.
3. **Tab A Crashes:** The operating system terminates Tab A (e.g., out-of-memory killer, browser crash, user kills tab process).
4. **Immediate Browser Action:** The browser kernel detects tab termination and **instantly releases `auth_session_mutation_lock`**.
5. **Server Continuation:** The Node.js/Express server **does not stop**. PostgreSQL commits the transaction: `Session A` is revoked (`replacedBySessionId = Session B.id`), and `Session B` is created.
6. **Tab B Lock Acquisition:** Tab B was waiting in queue for the lock. The browser grants the lock to Tab B.
7. **The Crash Collision:**
   - Tab B has not received any broadcast from Tab A (since Tab A died before receiving the response).
   - Tab B's cookie jar **still holds `CookieA`** (because the HTTP response for Tab A never reached the browser cookie jar).
   - Tab B dispatches `POST /api/v1/auth/refresh` sending `CookieA`.
   - The backend checks `session.replacedBySessionId !== null`.
   - **The backend flags a Token Replay Breach and revokes that session family (`familyId`)!**

#### 2. Client Request Abort (`AbortController` Timeout) vs. Server Commit Desync:
1. **The Abort Mechanism:** The frontend API client attaches an `AbortController` signal with a defensive timeout (e.g., 10 seconds) to prevent infinite UI stalls on unresponsive cellular or proxy sockets.
2. **The Desync Race:**
   - Client sends `POST /api/v1/auth/refresh` at $t=0$.
   - Network latency or proxy queue delays the round-trip past the 10-second threshold.
   - At $t=10\text{s}$, the client-side timer fires, aborting the local `fetch()` Promise. The client drops out of its waiting state and releases `auth_session_mutation_lock`.
   - Meanwhile, on the backend, the Node.js server received the request at $t=9.8\text{s}$, entered PostgreSQL, acquired the row lock, committed $A \to B$ at $t=10.2\text{s}$, and dispatched the HTTP 200 response with `Set-Cookie: TokenB`.
3. **The Network Engine Ambiguity:**
   - Although the JavaScript `fetch()` Promise was rejected client-side with an `AbortError`, the underlying TCP socket was already in flight.
   - If the HTTP response headers arrive at the browser process, modern browser networking engines (Chromium Network Service, WebKit NetworkProcess) often process and commit `Set-Cookie` headers from incoming responses **even if the client script called `abort()` on the high-level fetch API**.
   - If Tab B subsequently acquires the Web Lock and attempts a refresh, whether it presents `TokenA` or `TokenB` depends on the exact sub-millisecond arrival of packets at the browser's native network layer.
   - If Tab B presents `TokenA`, the backend revokes the family as replay. If Tab B presents `TokenB`, it succeeds.
   - **Critical Vulnerability:** Client-side abort creates profound distributed state desynchronization between the database lineage and the client session state.

#### 3. Browser Tab Closure After Server Commits but Before Response Arrival:
1. Tab A sends `POST /api/v1/auth/refresh`.
2. PostgreSQL commits $A \to B$. Node.js writes HTTP 200 with `Set-Cookie: TokenB` to the TCP socket buffer.
3. User closes Tab A (or closes the entire browser window) while packets are in flight.
4. **Result:** The response packets arrive at a terminated OS socket and are discarded with a TCP RST. The browser cookie jar **never receives `TokenB`** and remains stuck holding predecessor `TokenA`.
5. Upon the user reopening the site in a new tab:
   - The browser sends `Cookie: TokenA`.
   - The backend detects that `Session A` has `replacedBySessionId = SessionB.id`.
   - Line 94 of `session.service.ts` detects a replay breach, calls `AuthRepository.revokeSessionFamily(session.familyId)`, clears the cookie, and forces re-authentication.

#### 4. The Response-Ordering Race: Why Database Row Locks Cannot Order Network Delivery:
1. **Database Commit vs. Socket Emission vs. Packet Arrival:**
   - PostgreSQL row locks (`SELECT id FROM "User" WHERE id = $1 FOR UPDATE`) enforce serializability **strictly within the database engine**.
   - The database lock is acquired at `BEGIN` and **released at `COMMIT`**.
   - The HTTP response headers and `Set-Cookie` are constructed and written to the OS TCP socket buffer **after the database transaction has committed and the row lock has been released**.
   - Once released, a subsequent transaction (such as a normal refresh $B \to C$ or another API call) can acquire the database lock, commit, and write its own HTTP response to the network stack.
2. **Network Transit is Non-Deterministic:**
   - Two HTTP responses travel across independent TCP sockets (or multiplexed HTTP/2 streams) through variable-latency networks, cellular base stations, and reverse proxies.
   - Even if Transaction 1 commits before Transaction 2 in PostgreSQL ($t_{\text{commit}, 1} < t_{\text{commit}, 2}$), network transit times ($\Delta t_{\text{net}}$) can easily invert the arrival order at the browser:
     $$t_{\text{commit}, 1} + \Delta t_{\text{net}, 1} > t_{\text{commit}, 2} + \Delta t_{\text{net}, 2}$$
3. **Browser Native Networking Processes `Set-Cookie` Before JavaScript Runs:**
   - In modern browsers, `Set-Cookie` processing occurs **in the native browser networking engine (e.g. Chromium's Network Service / CookieMonster) immediately upon parsing HTTP response headers**.
   - This occurs **synchronously in the browser process before the response body is streamed and before the JavaScript event loop executes the microtask resolving `fetch()`**.
   - JavaScript code inside React **has no capability to intercept, block, filter, or revert an incoming `Set-Cookie` header**.
   - If an older response carrying `Set-Cookie: TokenB` arrives on the wire *after* a newer response carrying `Set-Cookie: TokenC`, the browser network engine unconditionally applies `TokenB`, overwriting the newer `TokenC` cookie!
   - Because `journal_refresh_token` is `HttpOnly`, client-side JavaScript **cannot modify or repair the cookie jar via `document.cookie`**.

#### 5. Critical HTTP Response-Ordering Limitation: Ordinary Logout Racing with Refresh
Even with perfect database-level locking and Web Lock serialization among cooperating tabs, the physical nature of HTTP and browser networking creates a critical response-ordering limitation when ordinary logout races with refresh:

##### The Race Sequence:
1. **Refresh Commits on Backend:** At $t=0$, Tab A sends `/refresh`. The backend acquires the User-row lock, commits $A \to B$ in PostgreSQL, constructs HTTP 200 with `Set-Cookie: journal_refresh_token=TokenB`, and emits packets to the network socket.
2. **Logout Revokes on Backend:** At $t=1$, Tab B (or the user in Tab A) initiates ordinary logout. The backend acquires the User-row lock, revokes the entire session family (revoking both $A$ and successor $B$), constructs HTTP 200 with `Set-Cookie: journal_refresh_token=; Max-Age=0`, and emits packets.
3. **Logout Arrives First at Browser ($t_{\text{net1}}$):** The browser native networking stack processes the logout response headers and commits `Set-Cookie: Max-Age=0` to the cookie jar. The cookie jar is now **empty**.
4. **Delayed Refresh Response Arrives Second ($t_{\text{net2}} > t_{\text{net1}}$):** The delayed HTTP 200 response from Step 1 finally trickles in over a slow or stalled TCP socket.
5. **The Ambient Cookie Poisoning:**
   - The browser native networking engine receives the delayed refresh response and **unconditionally applies `Set-Cookie: journal_refresh_token=TokenB`**.
   - **The browser cookie jar now holds `TokenB`, even though logout previously cleared the cookie!**

##### Six Inherent Physical Constraints:
1. **Web Locks Protect Only Same-Profile Cooperating Tabs:** While the browser remains alive, holding `auth_session_mutation_lock` across the complete fetch round-trip serializes dispatch within that browser profile. However, Web Locks cannot prevent races across distinct devices, different browser profiles, or sockets already in flight prior to lock acquisition.
2. **React Generation Counters Cannot Block C++ Network Processing:** The browser's native C++ network process parses HTTP response headers and commits `Set-Cookie` directives directly to disk/memory *before* the JavaScript event loop receives the response or resolves `fetch()`. A client-side generation counter can drop the JSON payload in memory, but **cannot prevent the browser network engine from applying the incoming `Set-Cookie` header**.
3. **Client Abort Does Not Abort Backend Commits:** Calling `abort()` on an `AbortController` client-side cancels the local Promise, but Node.js/Express and PostgreSQL may continue processing the socket, commit the database transaction, and emit the response.
4. **Tab Crashes Release Client Locks:** If a tab process crashes or is terminated by the OS, the browser kernel automatically releases the Web Lock while the server transaction continues running, allowing subsequent client actions to race with the surviving server response.
5. **In-Flight HTTP Responses Cannot Be Recalled:** Once an HTTP response is serialized into server socket buffers and traverses intermediate network routers, a subsequent logout request has zero physical capability to cancel, recall, or intercept those in-flight packets.
6. **A Late Cookie May Linger in the Browser:** Consequently, a late refresh cookie (`TokenB`) may remain in the browser cookie jar even after its server-side session family has been authoritatively revoked in PostgreSQL.

##### Safest Achievable Behavior & Security Invariants (Cross-Tab Coordination):
1. **Authoritative Server-Side Revocation:** Database session-family state is the sole source of truth. Because logout revoked the entire family in PostgreSQL (`where: { familyId }`), `TokenB` is permanently revoked on the server.
2. **Late Cookies Never Restore Revoked Sessions:** When the browser subsequently makes a request presenting late `TokenB` (e.g. on page reload or background bootstrap), the backend authoritatively rejects it:
   - For protected resource requests (`GET /me`): `authenticate.ts` rejects with `401 UNAUTHORIZED`.
   - For refresh requests (`POST /refresh`): `SessionService.rotateSession` detects `session.isRevoked === true`.
3. **Automatic Cookie Eviction on Rejection:** Any presentation of a revoked-family cookie triggers an immediate server response containing `Set-Cookie: journal_refresh_token=; Max-Age=0`, permanently clearing the lingering cookie from the browser jar.
4. **No Premature Confirmation on Uncertain Outcomes:** If an ordinary logout request drops, times out, or fails client-side, the client **must not claim that logout was server-confirmed**. The client immediately purges local credentials, marks the state unauthenticated, writes a local tombstone (`sessionStorage.setItem('journal_explicit_logout', 'true')`), and informs the user:
   *"Local session terminated. Server confirmation timed out; to ensure all remote sessions are terminated, please sign in and select 'Sign Out All Devices'."*
5. **Authoritative Concession:** **An absolute guarantee that the browser cookie jar remains empty across arbitrary network response arrival ordering is physically impossible under standard HTTP cookie mechanics.** Security is maintained not by hoping packets never misorder, but by ensuring that server-side revocation is authoritative and that late cookies are completely inert and self-evicting.

#### 6. Authoritative Architectural Concession: Physical Limits of Frontend-Only Coordination
- **What Frontend Web Locks Guarantee:** Web Locks guarantee mutual exclusion among cooperating tabs in the **same browser profile**, ensuring that only one tab at a time dispatches session mutations.
- **What Frontend Coordination CANNOT Guarantee:**
  1. Frontend code cannot guarantee network packet delivery order.
  2. Frontend code cannot stop the browser C++ network stack from applying an incoming `Set-Cookie` header.
  3. Frontend code cannot preserve cryptographic preimages across process crashes without violating the zero-persistent-token security constitution.
  4. Frontend code cannot prevent server commits when a client socket aborts or closes.
- **The Sole Provably Secure Fallback:** When response delivery is uncertain, the system authoritatively **fails closed**:
  - The client transitions to `SESSION_UNCERTAIN` and enforces **re-authentication**.
  - Re-authentication is **not an engineering failure**; it is the **only mathematically sound, secure fallback** in distributed systems when network delivery and process lifetime cannot be guaranteed.

---

### 3.5. Unsupported Browser Behavior: Reauthentication Mandate & Rejection of Fallback Leases

The owner's review correctly established that:
1. `localStorage` has no atomic compare-and-swap (CAS) primitive.
2. A timeout, heartbeat, UUID, or user gesture does **not** provide an atomic concurrency lock.
3. Two tabs can simultaneously read an expired `localStorage` lease and both attempt to claim ownership, transmitting simultaneous `/refresh` requests and triggering family revocation.

#### Authoritative Architecture Decision for Unsupported Browsers:
For browsers lacking native `navigator.locks` (< 5% legacy clients):
1. **The Reauthentication Mandate:**
   - The client **strictly disables automatic background cross-tab refresh**.
   - No fallback mutex or lease via `localStorage` is authorized for refresh token rotation.
2. **Deterministic Expiration Behavior:**
   - When an access token expires in an unsupported browser, the client does not attempt an automatic background refresh.
   - The client transitions directly to `SESSION_EXPIRED` state and displays an explicit modal:
     *"Your session has expired. In this browser version, please re-authenticate to continue."*
3. **Zero Security Compromise:**
   - Eliminating automatic background refresh in legacy browsers guarantees that **zero concurrent refresh requests are ever sent**, completely protecting the user against accidental replay breaches.

---

## Section 4: Cookie, CORS, CSP & Production Deployment Architecture

### 4.1. The HttpOnly Cookie Security Model & Clear Semantics

The refresh token is stored exclusively in an `HttpOnly` cookie named `journal_refresh_token`, configured authoritatively in `apps/api/src/utils/cookie.util.ts`:

```typescript
export function getRefreshTokenCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/api/v1/auth',
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  };
}
```

#### Detailed Attribute & Cookie Clearance Semantics:
1. **`httpOnly: true`:**
   - Precludes JavaScript access (`document.cookie` returns empty string for this token).
   - **Crucial Browser Semantic Rule on Cookie Clearance:** Because the cookie is marked `HttpOnly`, client-side JavaScript **cannot delete, overwrite, or clear it** via `document.cookie = 'journal_refresh_token=; Max-Age=0'`. Standard browser security engines strictly reject any client script execution attempting to mutate or delete HttpOnly cookies.
   - **Sole Mechanism of HttpOnly Cookie Clearance:** An HttpOnly cookie can **only** be modified or cleared by the browser processing an incoming HTTP response from the server containing a matching `Set-Cookie` header with `Max-Age=0` (or `Expires` in the past) and identical `Path` and domain attributes.
   - If a network drop, timeout, or server crash occurs during a logout request such that no HTTP response is received by the browser, the HttpOnly cookie **remains completely intact** in the browser cookie jar.
2. **`secure: true` (Production):**
   - Strictly transmitted over TLS/HTTPS connections. In local development (`NODE_ENV === 'development'`), disabled to permit testing on `http://localhost`. Production requires `app.set('trust proxy', 1)` so `req.secure` correctly reflects client HTTPS.
3. **`path: '/api/v1/auth'`:**
   - The cookie is delivered strictly to endpoints prefixed with `/api/v1/auth` (`/refresh`, `/logout`, `/logout-all`). Routine manuscript submissions, reviews, or editorial queries to `/api/v1/papers` do not send the cookie, minimizing ambient exposure.
4. **`sameSite: 'strict'`:**
   - Ensures the cookie is never attached to cross-site requests, providing robust protection against CSRF.

---

### 4.2. Production Deployment Topology: Unified Same-Origin Reverse Proxy

```mermaid
graph TD
    Client[Browser Client] -->|HTTPS Requests| Proxy[Reverse Proxy: Nginx / Cloudflare / Caddy]
    Proxy -->|Path: /api/*| Backend[Express API :5001]
    Proxy -->|Path: /*| Frontend[Static SPA Files :Nginx Root]
```

#### Why This is the Production Gold Standard:
1. **Zero CORS Preflights:** Both frontend and backend share the exact origin (e.g., `https://journal.university.edu`). Browsers never issue `OPTIONS` preflight checks for routine requests.
2. **Perfect `SameSite=Strict` Compatibility:** Because requests are same-origin, `SameSite=Strict` cookies are delivered reliably without browser compatibility edge cases.
3. **Unified TLS Termination & Logging:** The reverse proxy centralizes SSL certificates, rate-limiting, and header sanitization.

#### Alternative Topology: Dedicated API Subdomain (`api.journal.org`)
If production mandates an isolated API subdomain (`https://journal.org` vs `https://api.journal.org`):
- `sameSite` must be relaxed from `'strict'` to `'lax'`.
- Cookie `domain` must be set explicitly to `'.journal.org'`.
- Backend CORS must whitelist `origin: 'https://journal.org'` with `credentials: true`.
- *Recommendation:* Maintain the Unified Same-Origin Proxy to preserve `SameSite=Strict` guarantees.

---

### 4.3. Development Environment Configuration (Vite Proxy Parity)

In `apps/web/vite.config.ts`, the development server proxies API calls to emulate production same-origin topology:

```typescript
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api/v1': {
        target: 'http://localhost:5001',
        changeOrigin: true,
        secure: false,
      },
    },
  },
});
```

---

### 4.4. Application Hardening: Content Security Policy & Safe Rendering

Academic publishing systems manage highly confidential, double-blind peer review evaluations, author identities, and unpublished intellectual property. Client-side browser execution must enforce defense-in-depth against Cross-Site Scripting (XSS), script injection, credential exfiltration, and ambient authority abuse.

```http
Content-Security-Policy: default-src 'self'; script-src 'self' 'nonce-ED25519_RANDOM'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self';
```

#### Detailed Browser Security Model & Architectural Defenses:

1. **XSS Threat Model & Ambient Authority Acknowledgment:**
   - **The Threat:** Stored or reflected XSS allows an attacker to inject arbitrary JavaScript into the victim's browser context.
   - **HttpOnly Cookie Limitations:** While `HttpOnly` cookies strictly prevent an attacker script from reading `document.cookie`, they do **not** prevent an attacker script from issuing authorized HTTP requests (e.g. `fetch('/api/v1/papers/submit', { credentials: 'include' })`) because the browser automatically attaches the cookie (ambient authority). Furthermore, in-memory access tokens can be intercepted if arbitrary script execution is permitted.
   - **Architectural Defense:** The system does not treat `HttpOnly` as an isolated silver bullet. It deploys multiple interlocking boundaries: strict Content Security Policy (CSP), pure JSX rendering, custom anti-CSRF request headers (`X-Requested-With`), strict Origin verification on all state-mutating endpoints, and zero third-party script execution.
2. **Strict Content Security Policy (CSP) & Header Delivery:**
   - Delivered authoritatively by the Nginx reverse proxy on all HTML responses:
     `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self';`
   - **Disallowed Sources:** No external scripts, unverified CDNs, inline script eval, or frames are permitted.
   - **Clickjacking Protection:** `frame-ancestors 'none'` and `X-Frame-Options: DENY` prevent framing inside malicious iframe portals.
3. **Safe React Rendering & Absolute Prohibition of Unsafe HTML Injection:**
   - All user inputs, author names, manuscript titles, abstracts, reviewer rubrics, and editorial justifications are rendered strictly using standard React JSX syntax (`<span>{abstract}</span>`).
   - React's virtual DOM automatically escapes all text nodes, converting `<script>`, `<img>`, and event handlers into inert text strings before DOM insertion.
   - **Strict Engineering Prohibition:** The use of `dangerouslySetInnerHTML` is **strictly forbidden across the entire codebase**. Any pull request containing `dangerouslySetInnerHTML` or direct `element.innerHTML` mutations will fail CI automated linting and security review.
4. **Zero Third-Party Scripts, Trackers, and CDNs:**
   - The frontend loads zero third-party analytics (Google Analytics, Mixpanel), zero external tracking pixels, zero social media widgets, and zero externally hosted fonts or scripts.
   - All assets (JavaScript, CSS, fonts, Lucide SVGs) are bundled and served locally from the same origin (`apps/web/dist`).
   - Eliminates third-party script supply-chain attacks (e.g. Polyfill.io / British Airways Magecart compromises) by design.
5. **Sanitized Client-Side Logging & Zero Secrets in Console:**
   - Developers and logging interceptors are strictly prohibited from emitting sensitive authentication artifacts to `console.log`, `console.warn`, or `console.error`.
   - Artifacts forbidden from console logs include:
     - Plaintext passwords or password reset inputs.
     - Raw JWT access tokens or refresh tokens.
     - Preimage recovery secrets ($R$, $H(R)$).
     - Single-use email verification or evaluator invitation tokens.
     - Database connection strings or internal IDs.
   - The production Vite build automatically strips all `console.debug` and `console.log` statements via Terser / Esbuild tree-shaking plugins.
6. **Automated Token and Error Object Scrubbing:**
   - Any API error response caught by `apiClient` interceptors is parsed to strip internal stack traces, database table schemas, and raw request payloads before displaying feedback to the UI.
   - If a backend validation error returns, only sanitized, user-friendly field-level error messages are displayed.
7. **Supply Chain & Dependency Security Discipline:**
   - All dependencies in `package.json` are strictly pinned with exact versions or locked via `package-lock.json`.
   - Continuous automated auditing via `npm audit --audit-level=high` is integrated into CI pipelines.
   - New dependencies require Lead Architect justification and security vetting.

---

## Section 5: Shared Contracts & Type Definitions (`packages/shared-types`)

`packages/shared-types/src/auth.ts` establishes end-to-end type safety between backend and frontend.

```typescript
export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  isEmailVerified: boolean;
  emailVerifiedAt?: string | Date | null;
  isActive: boolean;
  createdAt: string | Date;
  profile?: {
    id: string;
    salutation?: string | null;
    firstName: string;
    lastName: string;
    affiliation: string;
    department?: string | null;
    country: string;
    orcid?: string | null;
  } | null;
  expertise?: {
    id: string;
    discipline: string;
    specializations: string[];
    isAvailable: boolean;
  } | null;
}

export interface AuthSessionState {
  user: AuthUser | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface LoginResponseData {
  accessToken: string;
  user: AuthUser;
}

export interface RegisterRequest {
  email: string;
  password: string;
  salutation?: string;
  firstName: string;
  lastName: string;
  affiliation: string;
  department?: string;
  country: string;
  orcid?: string;
  role?: 'AUTHOR';
}

export interface VerifyEmailRequest {
  token: string;
}

export interface ResendVerificationRequest {
  email: string;
}

export interface ForgotPasswordRequest {
  email: string;
}

export interface ResetPasswordRequest {
  token: string;
  password: string;
}

export interface AcceptInvitationRequest {
  token: string;
  password: string;
  salutation?: string;
  firstName: string;
  lastName: string;
  affiliation: string;
  department?: string;
  country: string;
  discipline?: string;
  specializations?: string[];
}
```

---

## Section 6: Core Frontend Subsystems, State Machine & Failure Uncertainty

### 6.1. Synchronized API Client (`apps/web/src/services/api-client.ts`)
- Manages in-memory token state via `getAccessToken()` and `setAccessToken()`.
- Automatically attaches `credentials: 'include'` and `'X-Requested-With': 'XMLHttpRequest'`.
- Attaches `Authorization: Bearer <accessToken>` when available.
- Intercepts 401s on protected resource endpoints (`TOKEN_EXPIRED`, `INVALID_SESSION`) and delegates to `tab-sync.service.ts` for safe refresh.
- Enforces an internal retry counter: `MAX_RETRIES = 1` to prevent infinite refresh loops on repeated 401s.

### 6.2. Cross-Tab Coordinator (`apps/web/src/services/tab-sync.service.ts`)
- Coordinates session mutations using the unified exclusive lock: `navigator.locks.request('auth_session_mutation_lock', ...)`.
- Manages `BroadcastChannel('journal_auth_sync')`.
- In browsers without Web Locks, enforces the Reauthentication Mandate (disables background cross-tab auto-refresh).

### 6.3. Authentication Context & Hook (`apps/web/src/context/AuthContext.tsx`)
- Provides `useAuth()` hook exposing:
  - `user`, `accessToken`, `isAuthenticated`, `isLoading`
  - `login()`, `register()`, `logout()`, `logoutAll()`, `refreshSession()`
- Silent bootstrap on mount: attempts refresh to restore session for returning users without storing tokens in browser storage.
- Subscribes to cross-tab broadcast events (`USER_LOGOUT`, `USER_LOGOUT_ALL`, `REFRESH_SUCCESS`, `REFRESH_FAILURE`).

---

### 6.4. Refresh Outcome Uncertainty, Ambiguous Network States & Orphaned Server Sessions

An essential distributed systems failure mode is **Refresh Outcome Uncertainty**.

#### The Failure Scenario:
1. Client dispatches `POST /api/v1/auth/refresh`.
2. Backend receives `rawRefreshTokenA`, verifies it, creates `Session B`, revokes `Session A` (`replacedBySessionId = Session B.id`), and commits the PostgreSQL transaction.
3. The server generates the HTTP response with `Set-Cookie: journal_refresh_token=TokenB` and body `{ accessToken: jwtB }`.
4. **Network Interrupt / Socket Drop:** Before the browser receives or processes the HTTP response, the TCP connection drops, the cellular tower switches, or the proxy resets.
5. **Client Ambiguity:** The client `fetch()` rejects with `TypeError: Failed to fetch`.
   - The client does not know whether the backend committed or aborted!
   - The browser cookie jar still holds the predecessor `TokenA`.
   - The client has no access token.
6. **The Hazard of Blind Retry:**
   - If the client retries `POST /api/v1/auth/refresh`, the browser attaches the old cookie `TokenA`.
   - The backend checks `session.replacedBySessionId !== null`.
   - **The backend flags this as a Token Replay Breach and revokes that session family (`familyId`)!**

#### Architectural Handling in Frontend Architecture:
- **Zero Blind Automatic Retry:** The client **strictly prohibits automatic retry** of `/refresh` upon an ambiguous network error (`TypeError: Failed to fetch` or gateway timeout).
- **Graceful Transition to Re-Authentication:** The client transitions to `SESSION_UNCERTAIN` and displays:
  *"Network connection interrupted during session verification. Please sign in again to resume your session."*

#### Deep Analysis of Orphaned Server Sessions:
When an ambiguous refresh occurs and the client transitions to re-authentication:
1. **The Orphaned Session in PostgreSQL:**
   - `Session A` is marked `isRevoked: true` with `replacedBySessionId: SessionB.id`.
   - `Session B` was successfully committed with `isRevoked: false` and `expiresAt: now + 7 days`.
   - Because the HTTP response was lost on the wire, the client browser never received `TokenB`.
   - `Session B` sits in the database as an **orphaned session**.
2. **Does Re-Authentication Revoke Session B?**
   - **No.** Inspection of `SessionService.createInitialSession()` (`apps/api/src/modules/auth/session.service.ts`, lines 41–66) reveals that `POST /api/v1/auth/login` only inserts a new session row with a newly minted `familyId`. It does **not** scan, invalidate, or revoke existing active sessions for that user.
   - Therefore, re-authenticating does **not** automatically revoke orphaned `Session B`.
3. **Lifecycle & Revocation Conditions of Orphaned Session B:**
   - *A. Natural Time-To-Live (TTL) Expiration:* If never touched, `Session B` reaches its 7-day TTL (`expiresAt`). Any subsequent presentation of it will be rejected at line 121 as `401 SESSION_EXPIRED` and marked `isRevoked: true`.
   - *B. Universal Logout (`/logout-all`):* If the user executes "Sign Out All Devices", `AuthRepository.revokeAllUserSessions(userId)` executes `UPDATE "UserSession" SET isRevoked = true WHERE userId = $userId`, revoking all active sessions in PostgreSQL including orphaned `Session B`.
   - *C. Password Reset (`/reset-password`):* Password reset executes `SessionService.revokeAllSessions(userId)`, revoking all sessions including `Session B`.
   - *D. Predecessor Token Presentation:* If an ambient request or old tab sends `TokenA`, line 94 invokes `AuthRepository.revokeSessionFamily(session.familyId)`, which revokes all sessions sharing `session.familyId`, including `Session B`.
   - *E. Security Impact:* Because `Session B`'s plaintext token was never delivered to the client and dropped in transit, `Session B` cannot be used by an attacker unless the transport itself was compromised. It remains an inert, inaccessible orphaned record in PostgreSQL until TTL expiration or database cleanup.

---

### 6.5. Ordinary Single-Session Logout Architecture, Failure State Machine & Concurrency Model

#### 1. Ground Truth Flaw in Existing Backend Ordinary Logout
As verified by inspecting the backend source code in Section 2.6:
1. `POST /api/v1/auth/logout` passes through `authenticate.ts` as its sole guard (`auth.routes.ts`, line 48).
2. If an access token belongs to a predecessor session ($A$ rotated to $B$), `authenticate.ts` rejects the token with `401 INVALID_SESSION` at line 63.
3. The controller `AuthController.logout` is never reached, the cookie is not cleared, and the server session is not revoked.
4. Furthermore, `SessionService.revokeCurrentSession` (lines 189–212) delegates to `AuthRepository.revokeSession` (lines 166–171), which only revokes a single `sessionId` outside a database transaction and **without the shared User-row lock (`SELECT ... FOR UPDATE`)**, leaving successor $B$ active in PostgreSQL.
5. In contrast, `POST /api/v1/auth/logout-all` (`SessionService.revokeAllSessions`, lines 218–254) correctly acquires the parent User-row lock inside a transaction.

#### 2. The Required Dedicated Cookie-Authenticated Logout Architecture (Addressing the 10 Criteria)
To achieve complete, race-safe single-session termination, the proposed architecture establishes a dedicated **Cookie-Authenticated Ordinary Logout Protocol** fulfilling ten non-negotiable requirements:

1. **Family Identification from HttpOnly Cookie:**
   - The endpoint extracts `req.cookies.journal_refresh_token`.
   - Computes `tokenHash = hashToken(rawRefreshToken)`.
   - Queries `AuthRepository.findSessionByTokenHash(tokenHash)`.
   - Reads `session.familyId` and `session.userId`. This identifies the exact session family even if the presented cookie is an already-rotated predecessor token ($A$).
2. **Authentication via Refresh Credential Possession (No Access Token Required):**
   - The route does **not** mount `authenticate.ts`.
   - Possession of the unguessable 256-bit cryptographically secure secret inside the `HttpOnly` cookie authoritatively authenticates the client's authority to terminate that specific session family.
   - Eliminates the predecessor token trap entirely: an expired or rotated access token cannot block logout.
3. **Verification of Possession of Recognized Session Credential:**
   - The endpoint strictly verifies that the presented cookie corresponds to a known session row in `UserSession`.
   - If the cookie is unrecognized or invalid, it does not target or revoke any session family (see missing/invalid token behavior below).
4. **Non-Replay Handling of Predecessor Tokens:**
   - Replay breach detection (`TOKEN_REPLAY_DETECTED`) is confined strictly to session rotation endpoints (`POST /refresh`).
   - Logout is a destructive termination operation. Presenting a rotated predecessor token to logout demonstrates an intent to terminate the session family, NOT to forge credentials.
   - The backend marks the family revoked without raising a security alert, without revoking other device families, and without locking the user account.
5. **Family-Wide Revocation of All Active Sessions (Including In-Flight Successors):**
   - Executes inside `prisma.$transaction`:
     ```typescript
     await tx.$executeRawUnsafe(`SELECT id FROM "User" WHERE id = $1 FOR UPDATE`, session.userId);
     await tx.userSession.updateMany({
       where: { familyId: session.familyId, isRevoked: false },
       data: { isRevoked: true, revokedAt: now },
     });
     ```
   - This atomically revokes predecessor $A$, active head $B$, and any concurrent successor $C$.
6. **Device-Family Isolation (Ordinary Logout vs. Logout-All):**
   - Ordinary logout scopes strictly to `where: { familyId }`.
   - It revokes **only** the session family belonging to the specific device / browser profile making the request.
   - Other device families (e.g., an author's mobile phone or secondary laptop) possess independent `familyId` chains (as proven in Section 2.5) and remain completely active and undisturbed.
   - Universal logout (`POST /api/v1/auth/logout-all`) remains distinct and scopes across all families: `where: { userId }`.
7. **Authoritative Refresh Cookie Clearance:**
   - The server response always emits:
     `Set-Cookie: journal_refresh_token=; Max-Age=0; Path=/api/v1/auth; HttpOnly; SameSite=Strict; Secure`.
8. **Sanitized Audit Event Logging:**
   - Records an immutable audit log entry inside the transaction:
     `action: 'USER_LOGOUT'`, `entityType: 'UserSession'`, `entityId: session.familyId`, `details: { reason: 'User initiated session logout', familyId: session.familyId }`.
   - Raw refresh tokens, token hashes, preimages, and access tokens are strictly excluded from audit payloads.
9. **Strict Idempotency:**
   - Repeating a valid logout request (or invoking logout when the cookie is already revoked, expired, or absent) never restores or reactivates a session.
   - The backend issues `Set-Cookie: Max-Age=0` and returns `200 OK { success: true, message: 'Logged out successfully.' }`.
10. **Zero Reactivation of Revoked Sessions:**
    - The database update sets `isRevoked: true` on active rows. No subsequent operation or recovery request can restore `isRevoked: false` on an existing session record.

#### 2.1. CSRF and Request Security for Cookie-Authenticated Logout
Because the proposed logout endpoint relies on an ambient `HttpOnly` cookie for authentication rather than an `Authorization: Bearer` header, it enforces rigorous multi-layered CSRF defenses:

1. **`SameSite=Strict` Cookie Policy:**
   - Browsers strictly refuse to attach `journal_refresh_token` to cross-site requests initiated from external origins.
2. **Strict Origin Validation with URL-Parsed Referer Fallback:**
   - The middleware verifies:
     ```typescript
     const origin = req.headers.origin;
     if (origin) {
       if (origin !== env.CLIENT_URL) {
         throw new AppError(403, 'CSRF_VIOLATION', 'Cross-origin request rejected.');
       }
     } else {
       // Documented fallback for privacy-preserving browsers omitting Origin:
       const referer = req.headers.referer;
       if (!referer) {
         throw new AppError(403, 'CSRF_VIOLATION', 'Missing Origin and Referer headers.');
       }
       try {
         const refererOrigin = new URL(referer).origin;
         if (refererOrigin !== env.CLIENT_URL) {
           throw new AppError(403, 'CSRF_VIOLATION', 'Invalid Referer origin.');
         }
       } catch {
         throw new AppError(403, 'CSRF_VIOLATION', 'Malformed Referer header.');
       }
     }
     ```
   - **Mandatory Security Rule:** **Never use substring or permissive prefix matching (`referer.startsWith(...)`) for security-sensitive Origin or Referer validation.** Malicious origins such as `https://journal.org.attacker.com` or `https://attacker.com/https://journal.org` bypass prefix and substring checks; strict parsing with `new URL(referer).origin === env.CLIENT_URL` is mandatory.
3. **Required Custom Request Header:**
   - Requires `req.headers['x-requested-with'] === 'XMLHttpRequest'`.
   - Standard cross-origin HTML `<form method="POST">` submissions cannot set custom headers without triggering a CORS preflight that is authoritatively rejected by the server.
4. **Exact Credentialed CORS Configuration:**
   - Server sets `Access-Control-Allow-Credentials: true`.
   - Server sets `Access-Control-Allow-Origin: env.CLIENT_URL` (exact origin match; wildcard `*` is strictly prohibited).
5. **Dedicated Rate Limiting:**
   - Protected by a dedicated `logoutRateLimiter` (e.g. max 10 logout requests per minute per IP) to prevent denial-of-service abuse or audit log flooding.
6. **Generic Handling of Missing or Invalid Credentials:**
   - Does not leak whether a token was recognized or which user it belonged to; returns standard generic 200 OK payloads.

#### 2.2. Missing-Cookie and Invalid-Token Behavior (Four Distinct Cases)
The dedicated logout endpoint authoritatively handles four distinct client credential states:

- **Case A: No Cookie Present (`req.cookies.journal_refresh_token === undefined`):**
  - The client may have already cleared the cookie, or cookies were blocked.
  - *Action:* The server returns `200 OK { success: true, message: 'Logged out successfully.' }`.
  - *Cookie Behavior:* Emits defensive `Set-Cookie: Max-Age=0` to ensure any stale client cookie is evicted.
  - *Database Mutation:* **Zero database mutations.** It does **not** revoke an unidentified family, protecting arbitrary users from malicious unauthenticated logout calls.
- **Case B: Recognized Rotated Predecessor Cookie (Token $A$ presented, but already rotated to $B$):**
  - The client experienced network delay or a race where rotation occurred on the server but the client cookie was not yet updated.
  - *Action:* Hashes token $A$, finds `Session A` in `UserSession`.
  - *Resolution:* Extracts `Session A.familyId` and `Session A.userId`.
  - *Database Mutation:* Begins transaction, acquires User-row lock, and revokes **all active sessions in that family** (`where: { familyId, isRevoked: false }`), which revokes successor `Session B`.
  - *Cookie Behavior:* Emits `Set-Cookie: Max-Age=0`.
  - *Audit:* Logs `USER_LOGOUT` with `familyId`.
- **Case C: Recognized Already-Revoked Session:**
  - The client dispatches a second logout request or retries after timeout.
  - *Action:* Hashes token, finds session in `UserSession` with `isRevoked === true`.
  - *Database Mutation:* Idempotent no-op. Does not alter timestamps, does not re-revoke, and **never reactivates anything**.
  - *Cookie Behavior:* Emits `Set-Cookie: Max-Age=0`.
  - *Response:* Returns `200 OK { success: true, message: 'Logged out successfully.' }`.
- **Case D: Invalid or Unknown Token (Unguessable hash not found in database):**
  - An attacker or malformed client presents an invalid cookie string.
  - *Security Invariant:* **Never use untrusted identifiers to target or revoke another user's session family.**
  - *Action:* Returns `200 OK { success: true, message: 'Logged out successfully.' }`.
  - *Cookie Behavior:* Emits defensive `Set-Cookie: Max-Age=0` to wipe the invalid cookie from the client jar.
  - *Database Mutation:* Zero mutations. Zero user records touched.

---

#### 3. Database Concurrency & Transaction Requirements (Case A & Case B)

##### Uniform Locking Protocol Across Overlapping Operations:
To prevent deadlocks and race conditions, all endpoints that mutate session lifecycle states adhere to an identical, uniform lock acquisition protocol:
1. **Scope:** Applies uniformly across:
   - `POST /api/v1/auth/refresh` (`SessionService.rotateSession`)
   - `POST /api/v1/auth/logout` (`SessionService.revokeSessionFamily` via dedicated cookie logout)
   - `POST /api/v1/auth/logout-all` (`SessionService.revokeAllSessions`)
   - `POST /api/v1/auth/reset-password` (`AuthService.resetPassword`)
2. **The 7-Step Transaction Ordering:**
   1. **Begin Transaction:** Initialize `prisma.$transaction(async (tx) => { ... })`.
   2. **Acquire Parent User-Row Lock:**
      ```typescript
      await tx.$executeRawUnsafe(`SELECT id FROM "User" WHERE id = $1 FOR UPDATE`, userId);
      ```
   3. **Re-Read Session Records Inside Transaction:** Query `UserSession` within the locked transaction boundary to obtain authoritative state. Never rely on session state read prior to acquiring the lock!
   4. **Revalidate Ownership & State:** Verify ownership (`session.userId === userId`), family identity, expiration (`expiresAt > now`), revocation status (`isRevoked === false`), and successor replacement (`replacedBySessionId === null`).
   5. **Perform Authorized Mutation:** Execute atomic updates/inserts on `UserSession`.
   6. **Write Forensic Audit Log:** Append immutable entry to `AuditLog` within the same transaction.
   7. **Commit:** Commit transaction atomically, releasing the row lock.
3. **Deadlock Considerations & Total Order Proof:**
   - Because all session mutation operations acquire the parent `User` row lock first (`WHERE id = userId`) before touching any `UserSession` rows, all concurrent transactions for a given user serialize on that single row lock in a strict total order.
   - Cross-transaction interleaving deadlocks between multiple session rows belonging to the same user are **mathematically impossible**.
   - For operations involving different users, transactions touch disjoint sets of rows, preventing interleaving blocks.

##### Case A: Logout Wins the Database Lock
1. **Timing:** Client dispatches logout and refresh concurrently. Logout acquires the User-row lock first.
2. **Execution:** Logout locks the parent `User` row, identifies `familyId`, and executes:
   ```typescript
   await tx.userSession.updateMany({
     where: { familyId: session.familyId, isRevoked: false },
     data: { isRevoked: true, revokedAt: now },
   });
   ```
3. **Commit:** Logout commits and releases the lock. Server dispatches HTTP 200 with `Set-Cookie: Max-Age=0`.
4. **Subsequent Refresh Attempt:**
   - Refresh acquires the User-row lock second.
   - Re-reads `UserSession` inside the transaction and evaluates `session.isRevoked === true`.
   - Refresh detects that the session is revoked and no active unrotated session exists in the family.
   - Refresh immediately fails (`401 SESSION_EXPIRED` or `401 UNAUTHORIZED`).
   - **Refresh MUST fail without creating a successor session and with zero new refresh cookie!**

##### Case B: Refresh Wins the Database Lock
1. **Timing:** Refresh acquires the User-row lock first.
2. **Execution:** Refresh rotates $A \to B$:
   - Marks $A$ revoked (`replacedBySessionId = SessionB.id`).
   - Inserts $B$ (`familyId = SessionA.familyId`, `isRevoked: false`).
3. **Commit:** Refresh commits and releases the lock. Server prepares HTTP 200 with `Set-Cookie: TokenB`.
4. **Subsequent Logout Execution (Presenting Predecessor Cookie A):**
   - Logout acquires the User-row lock second.
   - Re-reads `Session A` inside the transaction, extracts `familyId = SessionA.familyId`.
   - **Critical Architecture Requirement:** Logout **must not stop at A merely because A is already marked revoked!**
   - It executes:
     ```typescript
     await tx.userSession.updateMany({
       where: { familyId: session.familyId, isRevoked: false },
       data: { isRevoked: true, revokedAt: now },
     });
     ```
   - This query finds and authoritatively revokes successor `Session B`!
   - Logout commits and releases the lock. Server dispatches HTTP 200 with `Set-Cookie: Max-Age=0`.
   - **The session family ends with ZERO active sessions in PostgreSQL!**

---

#### 4. Critical HTTP Response-Ordering Limitation & Safest Achievable Behavior
As established in Section 3.4.5, database locks serialize server-side transaction commits, but cannot guarantee network packet delivery order or native browser cookie application order.
- If a delayed refresh response carrying `Set-Cookie: TokenB` arrives at the browser *after* a cookie-clearing logout response, the browser network stack applies `TokenB`.

##### Safest Achievable Behavior & Security Invariants (Ordinary Logout Concurrency):
1. **Authoritative Server-Side Revocation:** Database session-family state is the sole source of truth. Because logout revoked the entire family in PostgreSQL (`where: { familyId }`), `TokenB` is permanently dead on the server.
2. **Late Cookies Never Restore Revoked Sessions:** When the browser subsequently makes any request presenting late `TokenB` (e.g. on page reload or background bootstrap):
   - For protected resource requests (`GET /me`): `authenticate.ts` rejects with `401 UNAUTHORIZED` / `401 INVALID_SESSION`.
   - For refresh requests (`POST /refresh`): `SessionService.rotateSession` detects `session.isRevoked === true`.
3. **Automatic Cookie Eviction on Rejection:** Any presentation of a revoked-family cookie triggers an immediate server response containing `Set-Cookie: journal_refresh_token=; Max-Age=0`, permanently evicting the dead cookie from the browser jar.
4. **No Premature Confirmation on Uncertain Outcomes:** If an ordinary logout request drops, times out, or fails client-side:
   - Local React authentication state is purged immediately.
   - Remote server revocation remains unconfirmed.
   - The UI **must not falsely claim server-confirmed logout**. It displays:
     *"Local session terminated. Server confirmation timed out; to ensure all remote sessions are terminated, please sign in and select 'Sign Out All Devices'."*
5. **Physical Limits Concession:** An absolute guarantee that the browser cookie jar remains empty across arbitrary network response arrival ordering is physically impossible under standard HTTP cookie mechanics. Security is maintained because server-side revocation is authoritative and late cookies are inert and self-evicting.

---

### 6.6. Hardened Specification of Backend Prerequisites (B-1, B-2, B-3, B-4)

The frontend architecture plan establishes that robust, race-safe session management requires four foundational backend capabilities. Because Tier 2A is strictly an architecture-planning phase, all four prerequisites are formally classified as **PROPOSED (UNIMPLEMENTED)**.

#### Proposed Backend Prerequisite B-1 & B-2: Row-Locked Session Family Revocation for Ordinary Logout (Unimplemented)
- **Status:** `PROPOSED (UNIMPLEMENTED)`
- **Scope:** Enhance `SessionService.revokeSessionFamily` to execute inside `prisma.$transaction`, acquire the parent `User` row lock (`SELECT id FROM "User" WHERE id = $1 FOR UPDATE`), and revoke all sessions matching `where: { familyId }`.
- **Purpose:** Eliminates race conditions where concurrent refresh creates a successor session while ordinary logout is executing.

---

#### Proposed Backend Prerequisite B-3: Lineage-Aware Idempotent Refresh Recovery Protocol & Set-Cookie Response-Ordering Resolution (Unimplemented)
- **Status:** `PROPOSED (UNIMPLEMENTED)`
- **Scope:** Implement the Cookie-Free Idempotent Recovery Protocol and Explicit Cookie Reconciliation Endpoint (`/api/v1/auth/refresh-recovery` and `/api/v1/auth/reconcile-cookie`).

##### 1. The Critical Flaw: The Set-Cookie Response-Ordering Race Across Network Boundaries
In distributed architectures, database row locks serialize server-side transaction commits, but cannot guarantee network packet delivery order or native browser cookie application order. If a delayed recovery or refresh response carrying `Set-Cookie` arrives after a subsequent rotation ($B \to C$), the browser network stack applies the older cookie, regressing the session lineage and causing false replay breaches.

##### 2. The Ten Mandatory Security Invariants of B-3:
1. **Zero Persistent Storage:** No refresh token is ever stored in `localStorage`, `sessionStorage`, or IndexedDB.
2. **Sanitized Cross-Tab Messaging:** No raw refresh credential, access token, or recovery secret ($R$) is ever broadcast across `BroadcastChannel` or `window.postMessage`.
3. **In-Memory Access Tokens:** Access tokens reside exclusively in JavaScript React execution memory (`AuthContext`).
4. **HttpOnly Cookie Integrity:** Refresh tokens reside strictly in `HttpOnly`, `SameSite=Strict`, `Secure` cookies.
5. **No Stale Cookie Issuance:** Recovery responses must not issue stale or obsolete refresh cookies.
6. **No Predecessor Succession:** A rotated or revoked predecessor cannot create a new active successor session.
7. **No Lineage Regression:** A delayed recovery operation must never move the session lineage backward.
8. **No Split-Brain Session Chains:** A failed or ambiguous recovery must not silently create a second active session chain.
9. **Protected Credentials:** A recovery response must not expose a reusable refresh credential to JavaScript without explicit, reviewed security bounds.
10. **Fail-Closed Fallback:** When safe recovery cannot be mathematically guaranteed, the client authoritatively requires re-authentication.

##### 3. The Complete Nine-Step Cookie Reconciliation Lifecycle:
```mermaid
sequenceDiagram
    autonumber
    participant Client as React Client (Tab A)
    participant Lock as Web Lock (auth_session_mutation_lock)
    participant API as Backend (/api/v1/auth)
    participant DB as PostgreSQL (UserSession)

    Note over Client,API: 1. Initial Refresh & Network Drop
    Client->>Lock: Acquire Web Lock
    Client->>API: POST /refresh (Cookie: TokenA, H(R))
    API->>DB: Commit rotation A -> B, store recoveryEnvelope
    API-->>Client: Network Drops! HTTP 200 lost on wire.
    Note over Client: fetch() throws TypeError: Failed to fetch

    Note over Client,API: 2. Recovery Request
    Client->>API: POST /refresh-recovery (Cookie: TokenA, X-Recovery-Proof: R)
    Note over API: 3. Validate proof R against stored H(R)
    Note over API: 4. Cookie-Free Recovery Response
    API-->>Client: 200 OK (accessToken, reconciliationToken, Set-Cookie: NO)

    Note over Client,API: 5. Reconciliation Authorization
    Note over Client: Client verifies holding active Web Lock
    Client->>API: POST /reconcile-cookie (reconciliationToken)
    Note over API: 6. Current-Lineage Validation
    API->>DB: Verify Session B is STILL current active head
    alt Lineage is Active Head
        Note over API: 7. Cookie Update
        API-->>Client: 200 OK (Set-Cookie: TokenB)
        Note over Client: 8. Cookie Jar Updated to TokenB
    else Lineage Already Advanced (B -> C)
        API-->>Client: 409 Conflict (LINEAGE_ALREADY_ADVANCED, Set-Cookie: NO)
        Note over Client: 8. Discard reconciliation; keep TokenC
    end
    Note over Client: 9. Session State Transition (AUTHENTICATED)
    Client->>Lock: Release Web Lock
```

- **Step 1: Initial Refresh:** Client acquires Web Lock and dispatches `POST /refresh` with cookie `TokenA` and recovery proof hash $H(R)$ in headers.
- **Step 2: Recovery Request:** If the response drops on the network, client dispatches `POST /refresh-recovery` carrying `TokenA` and preimage proof $R$ in the `X-Recovery-Proof` header.
- **Step 3: Recovery Proof Validation:** Backend verifies $H(R) = 	ext{SHA-256}(R)$ and decrypts the encrypted successor envelope from `UserSession.recoveryEnvelope`.
- **Step 4: Cookie-Free Recovery Response:** Backend returns credentials strictly in JSON body (`{ accessToken, reconciliationToken, user }`) with **`Set-Cookie: NO`**. Native browser cookie jar is untouched.
- **Step 5: Reconciliation Authorization:** Client holds active Web Lock and receives single-flight `reconciliationToken`.
- **Step 6: Reconciliation Endpoint:** Client dispatches `POST /api/v1/auth/reconcile-cookie` with `reconciliationToken`.
- **Step 7: Current-Lineage Validation:** Backend enters transaction with parent User-row lock and verifies whether `Session B` is **STILL the active lineage head**.
- **Step 8: Cookie Update:** If `Session B` is active head, backend issues `Set-Cookie: journal_refresh_token=TokenB`. If lineage already advanced ($B \to C$), backend returns `409 Conflict` (`LINEAGE_ALREADY_ADVANCED`) with **zero `Set-Cookie`**.
- **Step 9: Session-Family State Transition:** Client transitions to `AUTHENTICATED` and updates its generation counter.

##### 4. Detailed Behavior Across Complex Failure Modes:
- **Delayed Reconciliation Responses:** If a reconciliation response is delayed across network hops, the server's lineage-head check prevents stale cookies from ever being emitted after rotation ($B \to C$).
- **Concurrent Refresh Requests:** Serialized under the parent User-row lock. Only one successor rotation is committed.
- **Browser Tab Closure / Crashes:** If the coordinator tab dies mid-flight, preimage $R$ in volatile RAM is permanently destroyed. Surviving tabs fail closed to re-authentication without creating split-brain sessions.
- **Client Request Aborts (`AbortController`):** Client timeout releases the lock and marks state `SESSION_UNCERTAIN`. Subsequent operations verify ambient cookie state or enforce re-authentication.
- **Response Loss:** The backend retains the recovery envelope for the bounded 15-second window, allowing safe idempotent retries.

##### 5. Rigorous Answers to the Ten Security & Protocol Questions (Revision 3.0 Baseline):
1. **Where is Preimage $R$ Generated?**  
   Generated client-side inside the coordinator tab's execution memory using `window.crypto.getRandomValues(new Uint8Array(32))`, producing a 256-bit cryptographically secure random secret. $H(R) = 	ext{SHA-256}(R)$ is transmitted in the `X-Refresh-Recovery-Proof-Hash` header during the initial rotation request.
2. **Is $R$ Held Only in Memory, or Can It Survive a Browser Tab Crash?**  
   $R$ is held **strictly in volatile JavaScript closure memory**. It is never written to disk or storage (`localStorage`, `sessionStorage`, IndexedDB, cookies). Consequently, **$R$ cannot survive a browser tab crash**.
3. **If Tab A Crashes, How Does Tab B Obtain the Exact Recovery Proof?**  
   **It CANNOT.** Tab B has no access to Tab A's dead memory. Persisting $R$ across tabs would create severe storage and XSS vulnerabilities. When Tab A crashes mid-rotation, Tab B has no proof of continuity; the backend fails closed by revoking the session family and enforcing **re-authentication**.
4. **Can an Attacker Possessing Only the Predecessor Refresh Token Retrieve Successor Credentials?**  
   **NO.** An attacker possesses `TokenA` only. They do not possess $R$. Presenting `TokenA` without valid $R$ is immediately flagged as a replay attack, triggering `revokeSessionFamily(session.familyId)` and `401 TOKEN_REPLAY_DETECTED`.
5. **How is the Encrypted Successor Envelope Generated, Stored, Encrypted, and Decrypted?**  
   Derived via HKDF: $K_{\text{envelope}} = \text{HKDF-SHA256}(H(R), S_{\text{server}}, \text{"journal-refresh-recovery-envelope"}, 32)$. Encrypted via AES-256-GCM ($\text{AAD} = \text{SessionA.id} \parallel \text{SessionB.id}$). Stored in `UserSession.recoveryEnvelope` column. Decrypted during legitimate retries within the unrotated recovery window.
6. **Recovery-Envelope Retention Across Repeated Requests:**  
   The backend **does not delete** the envelope upon response dispatch. It retains the ciphertext in PostgreSQL for the full bounded window ($T \le 15\text{s}$), allowing repeated retries to redeem the envelope idempotently if initial responses drop on the wire.
7. **Differentiation of Request Categories & Concurrent Successor Activity:**  
   - *Category 1 (Legitimate Retry, Lost Response):* $R$ valid, $T \le 15\text{s}$, `Session B` not rotated (`replacedBySessionId = null`). Returns credentials in JSON body with **zero `Set-Cookie`**; retains envelope.
   - *Category 2 (Concurrent Legitimate Retries):* Multiple requests with valid $R$. Serialized by `SELECT ... FOR UPDATE`; all receive identical JSON credentials without new sessions and with zero `Set-Cookie`.
   - *Category 3 (Retry After Successor Advancement $A \to B \to C$):* $R$ valid, $T \le 15\text{s}$, but `SessionB.replacedBySessionId !== null`. Returns `409 LINEAGE_ALREADY_ADVANCED` with **zero `Set-Cookie`**. Does NOT revoke family!
   - *Category 4 (Genuine Stolen-Token Replay):* `TokenA` presented without valid $R$ (or after $T > 15\text{s}$). Invokes `AuthRepository.revokeSessionFamily(session.familyId)` and raises `401 TOKEN_REPLAY_DETECTED`.
8. **Envelope Expiry, Cleanup, Server Restart & Transaction Failure Behavior:**  
   - *Transaction Failure:* Rollback aborts; `Session A` remains active; no envelope written.
   - *Server Restart:* Persistent PostgreSQL storage + environment pepper $S_{\text{server}}$ allows restarted instances to decrypt.
   - *Expiry & Cleanup:* Indexed `recoveryExpiresAt`. Lazy pruning on rotation or periodic scheduled database sweep: `UPDATE "UserSession" SET recoveryEnvelope = NULL WHERE recoveryExpiresAt < now() AND recoveryEnvelope IS NOT NULL;`.
9. **Reconciling State Machine with 15-Second Window (Strict Concession):**  
   Recovery is strictly conditional on client holding $R$ and successor remaining unrotated. If $R$ is lost or lineage advances, recovery is impossible and re-authentication is enforced.
10. **Security Protections Against XSS & Cross-Origin Attacks:**  
    Enforced `SameSite=Strict`, Origin/Referer verification, and `X-Requested-With` header protect against CSRF; volatile closure memory, CSP, and strict output sanitization mitigate script injection. Zero `Set-Cookie` on recovery completely eliminates ambient cookie regression hazards.

---

#### Proposed Backend Prerequisite B-4: Dedicated Cookie-Authenticated Ordinary Logout Endpoint (Unimplemented)
- **Status:** `PROPOSED (UNIMPLEMENTED)`
- **Scope:** Introduce dedicated `POST /api/v1/auth/logout` endpoint that authenticates authority to terminate the session family directly from the HttpOnly refresh cookie, bypassing `authenticate.ts` and removing access token dependencies.
- **Architectural Specification & Strict Security Boundaries:**
  1. Identifies `familyId` from `req.cookies.journal_refresh_token` (active or rotated predecessor).
  2. Executes inside `prisma.$transaction` under parent User-row lock (`SELECT ... FOR UPDATE`).
  3. Revokes all active sessions in `familyId` (`where: { familyId, isRevoked: false }`).
  4. Preserves independent device families (`where: { familyId }`).
  5. Emits `Set-Cookie: journal_refresh_token=; Max-Age=0; Path=/api/v1/auth; HttpOnly; SameSite=Strict; Secure`.
  6. Enforces strict Origin / URL-parsed Referer checking and custom `X-Requested-With` header.
  7. Protects with dedicated rate limiting (`logoutRateLimiter`).
  8. Sanitizes audit logs (`USER_LOGOUT`).
  9. Handles missing, rotated, already-revoked, and invalid cookies defensively and idempotently.

---

### 6.7. Formal Authentication State Machine & Lifecycle Transitions

To guarantee deterministic, predictable UI and session management under all operating conditions, the frontend authentication architecture is codified as a formal 9-state finite state machine.

```mermaid
stateDiagram-v2
    [*] --> INITIALIZING: App Shell Mount
    INITIALIZING --> AUTHENTICATED: Bootstrap Refresh 200 OK
    INITIALIZING --> UNAUTHENTICATED: No Cookie / 401 Unauthorized

    AUTHENTICATED --> REFRESHING: Access Token Expiry (401)
    REFRESHING --> AUTHENTICATED: Refresh Success (200 OK)
    REFRESHING --> SESSION_EXPIRED: 401 Session Expired / Legacy Browser
    REFRESHING --> UNAUTHENTICATED: 401 Token Replay Detected (Family Revoked)
    REFRESHING --> SESSION_UNCERTAIN: Network Drop / Abort Timeout

    AUTHENTICATED --> LOGOUT_PENDING: User Clicks Sign Out
    LOGOUT_PENDING --> UNAUTHENTICATED: Logout Success (200 OK)
    LOGOUT_PENDING --> LOGOUT_UNCONFIRMED: Logout Network Timeout / Drop
    LOGOUT_UNCONFIRMED --> UNAUTHENTICATED: Local State Purged

    SESSION_UNCERTAIN --> AUTHENTICATED: Recovery Success (200 OK)
    SESSION_UNCERTAIN --> SESSION_EXPIRED: Recovery Proof Lost / Lineage Advanced (409)

    AUTHENTICATED --> ACCOUNT_DISABLED: 403 Account Disabled
    REFRESHING --> ACCOUNT_DISABLED: 403 Account Disabled
    SESSION_EXPIRED --> UNAUTHENTICATED: User Navigates to /login
    ACCOUNT_DISABLED --> [*]: Terminal Lockout
```

#### 1. Specification of the Nine Formal States:

| State Identifier | Semantic Definition | In-Memory Access Token | Cookie State | React UI Behavior | Allowed Next States |
| :--- | :--- | :---: | :---: | :--- | :--- |
| **`INITIALIZING`** | App shell is mounting; silent bootstrap refresh in flight. | `null` | Ambient cookie in jar | Accessible loading skeleton rendered; route evaluation suspended. | `AUTHENTICATED`, `UNAUTHENTICATED` |
| **`AUTHENTICATED`** | Valid access token in memory; user actively authenticated. | Valid JWT | Active unrotated cookie | Full portal access granted; role guards evaluated. | `REFRESHING`, `LOGOUT_PENDING`, `ACCOUNT_DISABLED` |
| **`UNAUTHENTICATED`** | No active session credentials exist. | `null` | Cleared (`Max-Age=0`) | Public routes accessible; protected routes redirect to `/login`. | `INITIALIZING`, `AUTHENTICATED` (via login) |
| **`SESSION_EXPIRED`** | Token expired and automatic refresh is disallowed or failed with terminal error. | `null` | Expired / Cleared | Re-authentication modal displayed; user retains current route context. | `AUTHENTICATED` (via re-auth), `UNAUTHENTICATED` |
| **`SESSION_UNCERTAIN`** | Network dropped during rotation; outcome unknown. | `null` | Retains predecessor cookie | Non-blocking retry banner displayed; blind retries forbidden. | `AUTHENTICATED` (via recovery), `SESSION_EXPIRED` |
| **`REFRESHING`** | Exclusive coordinator tab is performing session rotation under Web Lock. | Queued / Stale | Rotation in progress | Background requests queued; UI remains interactive without flashing. | `AUTHENTICATED`, `SESSION_EXPIRED`, `UNAUTHENTICATED`, `SESSION_UNCERTAIN` |
| **`LOGOUT_PENDING`** | User triggered sign out; request in flight under Web Lock. | Read-only | Clearance in progress | Sign-out spinner rendered; navigation disabled. | `UNAUTHENTICATED`, `LOGOUT_UNCONFIRMED` |
| **`LOGOUT_UNCONFIRMED`** | Logout network request dropped or timed out. | Purged (`null`) | Ambiguous | Local memory purged immediately; warning toast displayed. | `UNAUTHENTICATED` |
| **`ACCOUNT_DISABLED`** | User account has been deactivated by administrator (`isActive: false`). | Purged (`null`) | Cleared | Terminal lockout screen rendered; re-login blocked. | `[*]` (Terminal) |

---

#### 2. Reconciled Backend Error Code Handling Matrix:

| Error Code | HTTP Status | Originating Middleware / Service | Category | Client Action | State Transition | Retry / Refresh Allowed? |
| :--- | :---: | :--- | :--- | :--- | :--- | :---: |
| **`TOKEN_EXPIRED`** | 401 | `authenticate.ts` (line 42) | Recoverable | Enqueues request; acquires Web Lock; dispatches `/refresh`. | `AUTHENTICATED` $\to$ `REFRESHING` | Yes (1 retry max via refreshed token) |
| **`INVALID_SESSION`** | 401 | `authenticate.ts` (line 63) | Recoverable | Token signature valid but session rotated; triggers `/refresh`. | `AUTHENTICATED` $\to$ `REFRESHING` | Yes (1 retry max via refreshed token) |
| **`UNAUTHORIZED`** | 401 | `authenticate.ts` / `session.service.ts` | Terminal | Authorization header or cookie completely absent. | `AUTHENTICATED` $\to$ `UNAUTHENTICATED` | **No** (Redirect to `/login`) |
| **`SESSION_EXPIRED`** | 401 | `session.service.ts` (line 120) | Terminal | Refresh token exceeded 7-day TTL. | `REFRESHING` $\to$ `SESSION_EXPIRED` | **No** (Prompt re-authentication) |
| **`TOKEN_REPLAY_DETECTED`** | 401 | `session.service.ts` (line 145) | Security Breach | Backend cleared cookie; family revoked. Purges memory. | `REFRESHING` $\to$ `UNAUTHENTICATED` | **No** (Broadcast `USER_LOGOUT_ALL`, redirect to `/login`) |
| **`LINEAGE_ALREADY_ADVANCED`**<br>*(Prerequisite B-3: Unimplemented)* | 409 | Proposed `/refresh-recovery` & `/reconcile-cookie` | Benign Race | Newer session already active ($B \to C$). Discards recovery. | `SESSION_UNCERTAIN` $\to$ `AUTHENTICATED` | **No** (Retains newer active head) |
| **`ACCOUNT_DISABLED`** | 403 | `authenticate.ts` / `session.service.ts` | Terminal | User deactivated by administrator. | Any $\to$ `ACCOUNT_DISABLED` | **No** (Terminal lockout) |
| **`FORBIDDEN`** | 403 | `authorizeRole.ts` (lines 14–22) | Non-terminal | User role not authorized for requested resource. | Preserves `AUTHENTICATED` | **No** (Renders 403 page) |
| **`EMAIL_NOT_VERIFIED`** | 403 | `require-verified-email.ts` (lines 14–22) | Non-terminal | Email verification required for action. | Preserves `AUTHENTICATED` | **No** (Renders verification banner) |
| **`CSRF_VIOLATION`** | 403 | `csrf.middleware.ts` (lines 16–22) | Non-terminal | Custom header or Origin missing/mismatched. | Current state | **No** (Attaches header and logs error) |
| **`TOO_MANY_REQUESTS`** | 429 | `rate-limit.middleware.ts` | Throttling | Rate limit exceeded. | Current state | **No** (Displays cooldown toast) |
| **`VALIDATION_ERROR`** | 400 | `validate.middleware.ts` | Form Error | Invalid schema inputs. | Current state | **No** (Renders field errors) |
| **`INVALID_TOKEN`** | 401 | `authenticate.ts` (line 35) | Terminal | Malformed JWT format or signature. | Any $\to$ `UNAUTHENTICATED` | **No** (Purges token, redirect to `/login`) |
| **`INVALID_OR_EXPIRED_TOKEN`** | 400 | `/verify-email`, `/reset-password` | Form Error | Consumed or expired URL token. | Current state | **No** (Renders form invalid error) |
| **`INVALID_OR_EXPIRED_INVITATION`** | 400 | `/evaluators/accept` | Onboarding | Expired or revoked evaluator invite. | Current state | **No** (Renders invitation expired banner) |
| **Network Error / Timeout / Abort** | N/A | Fetch API / `AbortController` | Ambiguous | Socket disconnected; outcome uncertain. | `REFRESHING` $\to$ `SESSION_UNCERTAIN` | **No** (Enforces fail-closed re-authentication) |

---

#### 3. Loop Prevention & Concurrency Governance:
1. **Strict Single-Retry Ceiling (`MAX_RETRIES = 1`):**  
   Every outgoing API request tracks an internal `retryCount`. If a request receives a `401 TOKEN_EXPIRED`, it refreshes the access token and retries the request exactly once. If the retried request fails again with `401`, the client **immediately aborts** and transitions to `SESSION_EXPIRED`. Infinite refresh-retry loops are **strictly impossible**.
2. **Stale Response Dropping via Monotonic Generation Counters (`generationId`):**  
   Every session state mutation increments a local monotonic `generationId` integer in `AuthContext`. When an asynchronous request or recovery response returns, its captured dispatch `generationId` is verified against the current active `generationId`. If the active generation has advanced (e.g. newer refresh or user logout occurred while response was in flight), the incoming response payload is **silently dropped without updating state**.
3. **Logout Cancellation Precedence:**  
   If a user triggers logout while a refresh request is queued in the Web Lock queue, the queued refresh detects `isTerminated === true` upon acquiring the lock and **aborts immediately without dispatching network calls**. In-flight refresh requests that have already crossed the network cannot be cancelled on the wire, but server-side family revocation renders any late credentials permanently inert.

---

## Section 7: Role-Based Routing, Protected Guards & Portal Specifications

### 7.1. Route Matrix

The system enforces clear access levels and role segregations across all application routes:

| Route Path | Access Level | Allowed Roles | Description & Portal Scope |
| :--- | :--- | :--- | :--- |
| `/` | Public | All | Scholarly homepage, journal scope, editorial guidelines, publication archive. |
| `/login` | Public (Guest) | Unauthenticated | Universal login with role-aware redirection to appropriate portal. |
| `/register` | Public (Guest) | Unauthenticated | Public Author self-registration with institutional metadata capture. |
| `/verify-email` | Public | All | Email verification token consumption and resend interface. |
| `/forgot-password` | Public | All | Anti-enumeration password recovery request form. |
| `/reset-password` | Public | All | Token-authenticated password reset form with strength validation. |
| `/accept-invitation` | Public | All | Single-use Evaluator onboarding and profile completion. |
| `/unauthorized` | Authenticated | All | 403 Access Denied feedback page with role clarification and navigation links. |
| **`/author/dashboard`** | Protected | `AUTHOR` | Author Portal: manuscript submissions, multi-author metadata, revision tracking. |
| **`/evaluator/dashboard`** | Protected | `EVALUATOR` | Evaluator Portal: invitation acceptance, review queue, 6-rubric scoring studio. |
| **`/admin/dashboard`** | Protected | `ADMIN` | Editorial Portal: desk screening, evaluator orchestration, decisions, production. |
| `*` | Public | All | Accessible 404 Not Found page. |

---

### 7.2. Protected Route Guard Architecture (`apps/web/src/components/auth/ProtectedRoute.tsx`)

Client-side route guards provide responsive, secure navigation and layout structure:

1. **Accessible Loading Skeleton:**
   - While `isLoading: true` (during initial silent bootstrap refresh or in-flight session verification), `ProtectedRoute` renders an accessible, high-contrast loading skeleton matching the target layout.
   - Suspends route rendering to prevent jarring UI shifts or premature redirects.
2. **Unauthenticated Redirection:**
   - If `isAuthenticated === false` after initialization completes, the guard redirects the user to `/login`, preserving their intended destination in router state:
     `navigate('/login', { state: { from: location }, replace: true })`.
   - Upon successful login, the user is seamlessly returned to their attempted destination.
3. **Role Validation & Portal Isolation:**
   - Compares the authenticated `user.role` against the route's `allowedRoles` array.
   - If role is mismatched (e.g. an `AUTHOR` attempts to navigate to `/admin/dashboard`), the guard immediately redirects to `/unauthorized` or back to the user's primary portal dashboard.
4. **Authoritative Server-Side RBAC Enforcement:**
   - **Constitutional Security Invariant:** Frontend route guards are strictly for UI/UX ergonomics and navigation assistance.
   - **Frontend checks are NEVER security boundaries.** Every sensitive resource, manuscript download, review submission, and editorial decision is authoritatively verified on the backend by `authenticate.ts`, `authorizeRole.ts`, and ownership guards.
5. **Unverified Author Restrictions:**
   - Authors with `isEmailVerified: false` can access the Author Portal landing view and edit their profile metadata.
   - However, manuscript submission workflows and paper modification endpoints are strictly blocked on the backend by `requireVerifiedEmail.ts`.
   - The frontend renders an unmistakable amber warning banner with a one-click resend link across all author views until verification is completed.
6. **Session Bootstrap Behavior:**
   - On application mount, `AuthContext` executes a silent background refresh call (`POST /api/v1/auth/refresh`).
   - If a valid ambient cookie exists, user credentials and role are restored seamlessly into React memory without requiring re-login.

---

## Section 8: Authentication UI Components, URL Token Security & App Shell

### 8.1. Author Registration (`/register`)
- **Public Self-Service Registration:** Authors can publicly self-register via `/register`. Evaluator and Admin registration is strictly prohibited on this route.
- **Institutional Metadata Capture:** Captures comprehensive academic identity: Salutation (`Prof.`, `Dr.`, `Mr.`, `Ms.`), First Name, Last Name, Affiliation, Department, Country, and optional ORCID iD.
- **Role Elevation Prevention:** The registration payload hardcodes `role: 'AUTHOR'`. Even if an attacker manipulates the client request body to specify `role: 'ADMIN'` or `role: 'EVALUATOR'`, backend Zod validation in `auth.validation.ts` authoritatively defaults or restricts registration to `AUTHOR`.
- **Password Strength Parity:** Interactive real-time password checklist enforcing strict parity with backend validation:
  - Minimum 12 characters (maximum 128).
  - At least one uppercase letter (`[A-Z]`).
  - At least one lowercase letter (`[a-z]`).
  - At least one numeric digit (`[0-9]`).
  - At least one special symbol (`[!@#$%^&*()_+\-=\[\]{};':"\|,.<>\/?]`).
- **Email Verification Dispatch:** On successful registration (`201 Created`), the backend creates an unverified user account, generates an `AuthToken` record, and dispatches a verification email.

---

### 8.2. Universal Login (`/login`)
- **Minimalist Academic Design:** Clean, distraction-free interface with email and password inputs, accessible ARIA labels, and explicit error feedback.
- **Unverified Account Alert:** If login succeeds for an account with `isEmailVerified: false`, a persistent verification banner is rendered with a direct CTA to `/verify-email`.
- **Role-Aware Redirection:** Upon successful authentication, the login controller inspects router state:
  - If `location.state.from` exists and matches the user's authorized role, navigates to the requested route.
  - Otherwise, navigates directly to the authoritative portal: `AUTHOR` $\to$ `/author/dashboard`, `EVALUATOR` $\to$ `/evaluator/dashboard`, `ADMIN` $\to$ `/admin/dashboard`.

---

### 8.3. Multi-Layer URL Token Security: Verification, Reset & Invitations

To protect single-use cryptographic tokens (email verification, password reset, evaluator invitations) delivered via email links against all leakage vectors, the system enforces a **Three-Boundary Defense Model**:

```mermaid
flowchart TD
    subgraph Boundary 1: Server-Log Protection
        EmailLink[User clicks link in Email] --> URLType{Token in Fragment or Query?}
        URLType -- Fragment #token=... --> FragReq[Browser sends GET /verify-email without fragment]
        FragReq --> ZeroServerLog[Token NEVER sent to Server -> 0 Log Leakage]
        URLType -- Query ?token=... --> QueryReq[Browser sends GET /verify-email?token=...]
        QueryReq --> ReverseProxy[Reverse Proxy Nginx / Cloudflare]
        ReverseProxy --> RedactLog[Log Redaction Regex: token=[REDACTED]]
    end

    subgraph Boundary 2: Synchronous Client Sanitization
        FragReq --> HTMLHead[HTML <head> executes inline synchronous <script>]
        RedactLog --> HTMLHead
        HTMLHead --> ReadToken[Read token from window.location.hash or searchParams]
        ReadToken --> SyncReplace[Synchronous window.history.replaceState pathname]
        SyncReplace --> StoreGlobal[Store in window.__JOURNAL_AUTH_TOKEN__ in RAM]
        StoreGlobal --> CleanURL[Address Bar & History are CLEAN before React boots]
    end

    subgraph Boundary 3: Referrer & Transport Protection
        CleanURL --> ReactMount[React Component Mounts]
        ReactMount --> ReadRAM[Read window.__JOURNAL_AUTH_TOKEN__ into Component State]
        ReactMount --> ReferrerHeader[Referrer-Policy: no-referrer active]
        ReactMount --> SubmitPOST[Submit token strictly via JSON POST body]
    end
```

#### Detailed Safeguards by Boundary:

1. **Boundary 1: Server-Log Protection (URL Fragments & Proxy Redaction):**
   - **Preferred Delivery:** Email dispatch templates format links using **URL Fragments** (`https://journal.org/verify-email#token=...`, `/reset-password#token=...`, `/accept-invitation#token=...`). Per RFC 3986, URL fragments are processed purely within the client user-agent and are **never transmitted across the network in HTTP request lines**. They cannot appear in reverse-proxy, CDN, WAF, or server access logs.
   - **Query Parameter Redaction:** For email clients or browser contexts where query parameters (`?token=...`) are received, reverse proxies (Nginx / Cloudflare / AWS CloudFront) enforce mandatory access-log redaction masking `token=[^&]+` to `token=[REDACTED]`.
2. **Boundary 2: Browser History Protection (Synchronous Pre-Render Sanitization):**
   - To guarantee tokens are removed *before* application scripts, analytics, or external resources execute, `apps/web/index.html` embeds an inline synchronous script in `<head>`:
     ```html
     <script>
       (function() {
         var h = window.location.hash;
         var s = window.location.search;
         var t = null;
         if (h && h.indexOf('token=') !== -1) {
           var m = h.match(/token=([a-f0-9]{64})/i);
           if (m) t = m[1];
         } else if (s && s.indexOf('token=') !== -1) {
           var q = new URLSearchParams(s);
           t = q.get('token');
         }
         if (t) {
           window.__JOURNAL_AUTH_TOKEN__ = t;
           window.history.replaceState(null, document.title, window.location.pathname);
         }
       })();
     </script>
     ```
   - **Result:** The token is scrubbed from the browser address bar, browsing history, and bookmark stack synchronously before React parses or renders.
3. **Boundary 3: Referrer & Transport Protection:**
   - The application enforces `Referrer-Policy: no-referrer` on all HTML responses.
   - Third-party scripts, tracking pixels, and external CDNs are completely prohibited.
   - The token is submitted to the backend **strictly via the JSON body of a POST request** (`POST /api/v1/auth/verify-email`, `POST /api/v1/auth/reset-password`, `POST /api/v1/auth/evaluators/accept`). Tokens are **never consumed via GET endpoints**.
4. **Resend Limits and Generic Anti-Enumeration Responses:**
   - `POST /api/v1/auth/resend-verification` accepts `{ email }` and always returns `200 OK { message: "If an unverified account exists, a new verification link has been dispatched." }`.
   - Prevents attacker enumeration of registered user email addresses.
   - Rate-limited to max 3 resend attempts per hour per IP.

---

### 8.4. Evaluator Invitation Acceptance (`/accept-invitation`)
- **Strict Invite-Only Evaluator Onboarding:** Evaluators can never register publicly. An Admin must generate a single-use invitation record with a 64-character hex token in `InvitationToken`.
- **Role Elevation Protection:**
  - The invitation record authoritatively designates `role: EVALUATOR`.
  - The client onboarding interface has **zero ability to specify or request a role**.
  - The backend acceptance controller (`POST /api/v1/auth/evaluators/accept`) locks the created account strictly to `EVALUATOR`.
- **Invitation Expiry & Revocation:**
  - Invitation tokens have a strict 7-day TTL (`expiresAt`).
  - System administrators can revoke pending invitations at any time prior to acceptance.
  - Expired or revoked invitations return `400 INVALID_OR_EXPIRED_INVITATION` and render an informative expired banner.
- **Atomic Acceptance & Profile Setup:**
  - Reads scrubbed token from `window.__JOURNAL_AUTH_TOKEN__`.
  - Captures academic affiliation, discipline, specialized domains, and initial password (12+ characters).
  - Consumes the token atomically inside a database transaction, marks the invitation accepted, activates the account, and appends an immutable `EVALUATOR_INVITATION_ACCEPTED` audit log entry.

---

### 8.5. Password Recovery & Reset (`/forgot-password` & `/reset-password`)
- **Generic Anti-Enumeration Request (`/forgot-password`):**
  - Form accepts email address.
  - Backend always returns `200 OK { message: "If an account exists with this email, a password reset link has been dispatched." }`.
  - Zero information leakage regarding whether an email address is registered.
- **Secure Token Hashing & Expiry:**
  - Reset tokens are 64-character hex strings hashed with SHA-256 before storage in `AuthToken`.
  - Strict 1-hour expiration window.
- **Password Policy Parity:**
  - Password reset form enforces identical 12+ character complexity rules as registration.
- **Atomic Token Consumption & Universal Session Revocation:**
  - Executed inside `prisma.$transaction`:
    ```typescript
    await tx.authToken.update({ where: { id: tokenRecord.id }, data: { isUsed: true, usedAt: now } });
    await tx.user.update({ where: { id: user.id }, data: { passwordHash: newHash } });
    // Universal session revocation:
    await tx.userSession.updateMany({ where: { userId: user.id, isRevoked: false }, data: { isRevoked: true, revokedAt: now } });
    ```
  - Resetting password terminates all active sessions across all devices for that user.
- **Sanitized Forensic Audit Logging:**
  - Records an immutable `PASSWORD_RESET_SUCCESS` audit log entry.
- **No Automatic Email Verification:**
  - **Crucial Security Rule:** Resetting a password must **NOT** automatically set `isEmailVerified: true` for an unverified account. Email verification remains an independent lifecycle gate.

---

### 8.6. Layout, Navbar & Universal Logout Modal (`Navbar.tsx` & `AppShell.tsx`)
- **Scholarly Layout & Role Badges:**
  - Renders high-contrast Journal branding and distinct visual role badges (`AUTHOR` = indigo, `EVALUATOR` = emerald, `ADMIN` = amber).
- **Dual Logout Options:**
  - **"Sign Out":** Dispatches ordinary dedicated single-session logout (`POST /api/v1/auth/logout`), revoking the session family belonging to the current device/browser while preserving sessions on other devices.
  - **"Sign Out All Devices":** Opens an accessible confirmation modal. Upon user confirmation, dispatches universal logout (`POST /api/v1/auth/logout-all`), acquiring the parent User-row lock and revoking all active sessions across all devices for that account.

---

## Section 9: Testing Strategy & Rigorous Concurrency Verification Matrix

### 9.1. Five-Tier Evidence Classification Framework

To uphold absolute engineering rigor, every test case and concurrency scenario is evaluated against five standardized evidence classifications:

1. **`BACKEND VERIFIED`**: The backend implementation has been directly inspected at the source code level and verified through existing automated tests in Tier 1.
2. **`DESIGN PASS`**: The client-side architecture, state machine, or protocol specification is mathematically and architecturally verified to fulfill the requirement. Implementation and automated verification will occur during Tier 2B and Tier 2C.
3. **`TEST EXECUTED`**: An automated unit, integration, or E2E test has actually been executed in the test harness and its passing output recorded. (Strict Standard: No frontend tests are classified as `TEST EXECUTED` at this stage, as Tier 2B/2C implementation is strictly paused awaiting owner approval).
4. **`REQUIRES BACKEND CHANGE`**: The scenario exposes a verified backend limitation that cannot be solved client-side alone and requires an unimplemented backend prerequisite (B-1 through B-4).
5. **`BLOCKED`**: The scenario is halted due to an unapproved prerequisite or missing dependency.

---

### 9.2. Rigorous Concurrency & Race Condition Verification Matrix (TC-01 through TC-28)

| ID | Category & Scenario | Setup & Timing | Executed Action (Request Order) | Server HTTP Status & Headers (Set-Cookie: YES/NO, Error Code) | Browser Cookie State (Step-by-Step & Final) | Backend Session Lineage (UserSession Table) | React Client Authentication State | Evidence Classification |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **TC-01** | **Unsupported Browser Ownership**<br>*(Unit)* | `navigator.locks = undefined`. Tab A and Tab B have expired access tokens. | Both tabs detect token expiry simultaneously. | **No HTTP request sent.** | Cookie unchanged (`journal_refresh_token`). | DB session active and unrotated in `UserSession`. | Both tabs enter `SESSION_EXPIRED`; render re-authentication prompt; **0 concurrent refresh calls sent**. | **DESIGN PASS** |
| **TC-02** | **Simultaneous Multi-Tab Refresh**<br>*(Integration)* | Web Locks supported. Tab A and Tab B both detect expired token at $t=0$. | Tab A and Tab B call `apiRequest` concurrently. Tab A acquires lock; Tab B queues. | Tab A: `200 OK`<br>**Set-Cookie: YES** (`journal_refresh_token=TokenB; Max-Age=7d`).<br>Tab B: Sends 0 requests. | Step 1: Initial `TokenA`.<br>Step 2: Rotated to `TokenB`.<br>Final: `TokenB`. | Predecessor session `Session A` revoked (`replacedBySessionId = SessionB.id`); exactly 1 successor session `Session B` active in `UserSession`. | Tab A refreshes; Tab B receives broadcast, double-checks, replays query with new token. Both authenticated. | **DESIGN PASS** |
| **TC-03** | **Logout Starts While Refresh Pending; Web Lock Serializes Tabs**<br>*(Integration / Concurrency)* | Tab A sends `/refresh` at $t=0$ under `auth_session_mutation_lock`. In flight on network. | User clicks "Sign Out" in Tab B at $t=10\text{ms}$. Logout queues behind Web Lock. | `/refresh`: `200 OK`<br>**Set-Cookie: YES** (`TokenB`).<br>Then `/logout`: `200 OK`<br>**Set-Cookie: YES** (`Max-Age=0`). | Step 1: `TokenA`.<br>Step 2: Rotated to `TokenB` on refresh.<br>Step 3: Cleared via `Max-Age=0` on logout.<br>Final: **Cleared**. | `Session A` revoked; successor `Session B` created by refresh is atomically revoked by subsequent logout in `UserSession`. Family active count: 0. | Tab B executes logout, broadcasts `USER_LOGOUT`; Tab A receives broadcast, marks `isTerminated = true`, purges state, navigates to `/login`. | **DESIGN PASS** |
| **TC-04** | **Refresh Commits First; Logout Presents Predecessor Cookie and Revokes Successor**<br>*(Integration / Row Locking)* | Refresh rotates $A \to B$ on backend. Tab dispatches cookie logout presenting predecessor cookie $A$. | Request Order: 1. Refresh commits $A \to B$. 2. Logout acquires User-row lock second with cookie $A$. | `/refresh`: `200 OK`<br>**Set-Cookie: YES** (`TokenB`).<br>`/logout`: `200 OK`<br>**Set-Cookie: YES** (`Max-Age=0`). | Step 1: `TokenB`.<br>Step 2: Cleared via `Max-Age=0`.<br>Final: **Cleared**. | Logout identifies `Session A`'s `familyId`; executes `UPDATE UserSession SET isRevoked = true WHERE familyId = $familyId`; revokes successor `Session B`. Family active count: 0. | React marks state `UNAUTHENTICATED`; redirects to `/login`. | **REQUIRES BACKEND CHANGE** (Prerequisite B-1, B-4) |
| **TC-05** | **Refresh Response Lost (Uncertain Outcome)**<br>*(Integration)* | Client sends `/refresh`. Backend commits in DB. Response drops on network. | Client `fetch()` rejects with network error. | HTTP response lost; client receives no headers or body. | Final: Remains unrotated `TokenA` in browser cookie jar. | `Session A` revoked; `Session B` active in `UserSession` as orphaned session until 7-day TTL. Re-authentication does NOT revoke it. | Client refuses blind retry; enters `SESSION_UNCERTAIN` and prompts for re-authentication. | **REQUIRES BACKEND CHANGE** (Prerequisite B-3) |
| **TC-06** | **Tab Dies Mid-Refresh on Server**<br>*(Browser / E2E)* | Tab A dispatches `/refresh`. Tab A process killed while server commits. Tab B acquires lock. | Tab B dispatches `/refresh` with old cookie. | Tab B receives `401 Unauthorized`<br>`code: TOKEN_REPLAY_DETECTED`<br>**Set-Cookie: YES** (`Max-Age=0` confirmed via `AuthController.refresh` line 125). | Step 1: `TokenA`.<br>Step 2: Cleared by error handler.<br>Final: **Cleared**. | Entire session family (`familyId`) revoked by backend replay detection in `UserSession`. (Separate device families unaffected). | Tab B receives 401; purges state; redirects to `/login` with security notice. | **REQUIRES BACKEND CHANGE** (Prerequisite B-3) |
| **TC-07** | **Logout Request Uses Rotated Predecessor Cookie**<br>*(Integration / State Machine)* | Session rotated $A \to B$. Client holds predecessor cookie $A$. Calls cookie-authenticated `/logout`. | Request Order: Client sends `POST /api/v1/auth/logout` carrying `Cookie: TokenA`. | `200 OK`<br>`message: 'Logged out successfully.'`<br>**Set-Cookie: YES** (`journal_refresh_token=; Max-Age=0`). Does NOT raise `TOKEN_REPLAY_DETECTED`! | Step 1: `TokenA`.<br>Step 2: Cleared via `Max-Age=0`.<br>Final: **Cleared**. | Backend identifies `familyId` from `Session A`; revokes all active sessions in `familyId` (including `Session B`); zero active sessions remain in family. | React purges in-memory tokens; transitions to `UNAUTHENTICATED`; redirects to `/login`. | **REQUIRES BACKEND CHANGE** (Prerequisite B-4) |
| **TC-08** | **Repeated Logout Requests Are Idempotent**<br>*(Integration / Idempotency)* | User clicks "Sign Out" twice rapidly, or two tabs dispatch logout concurrently. | Request Order: Request 1 commits and clears cookie; Request 2 arrives with already-revoked cookie or no cookie. | Request 1: `200 OK` (**Set-Cookie: YES** `Max-Age=0`).<br>Request 2: `200 OK` (**Set-Cookie: YES** `Max-Age=0`). | Step 1: Cleared on Request 1.<br>Step 2: Remains cleared on Request 2.<br>Final: **Cleared**. | Sessions remain `isRevoked: true` in `UserSession`. Idempotent no-op; zero reactivation or corruption. | Both tabs transition cleanly to `UNAUTHENTICATED`. | **REQUIRES BACKEND CHANGE** (Prerequisite B-4) |
| **TC-09** | **Pre-Render URL Token Scrubbing**<br>*(Browser / E2E)* | User opens `/verify-email#token=12345...64hex` or `?token=...`. | HTML `<head>` synchronous script executes before React render. | `window.__JOURNAL_AUTH_TOKEN__` populated; `history.replaceState` scrubs address bar. | Cookie unchanged. | Token unconsumed until form POST. | Address bar and history are completely clean before React mounts. | **DESIGN PASS** |
| **TC-10** | **Logout-All Races With Refresh**<br>*(Integration)* | Tab A calls `/refresh`. Tab B calls `/logout-all`. | Both requests hit backend concurrently. | Both processed by backend row-lock mutex.<br>/logout-all: `200 OK`<br>**Set-Cookie: YES** (`Max-Age=0`). | Final: **Cleared across all tabs**. | PostgreSQL `SELECT FOR UPDATE` serializes both; all user sessions across all families revoked in `UserSession`. | Tab B broadcasts `USER_LOGOUT_ALL`. Tab A purges state and redirects to `/login`. | **BACKEND VERIFIED** (`logout-all.test.ts`) |
| **TC-11** | **Scenario 1: Response Ordering Inversion (Browser Receives C Before Delayed B)**<br>*(Integration / Network)* | Rotation $A \to B$ recovery prepared at $t_1$. Normal refresh $B \to C$ prepared at $t_2$. Response $C$ arrives at $t_{\text{net1}}$. Delayed response $B$ arrives at $t_{\text{net2}} > t_{\text{net1}}$. | Browser native network stack parses headers for Response $C$, then delayed Response $B$. | Response $C$: `200 OK`<br>**Set-Cookie: YES** (`journal_refresh_token=TokenC`).<br>Delayed Response $B$: `200 OK` (JSON body)<br>**Set-Cookie: NO** (Cookie-Free Recovery Protocol eliminates Set-Cookie header!). | Step 1: Initial `TokenA`.<br>Step 2: Updated to `TokenC` upon receiving Response $C$.<br>Step 3: Stale Response $B$ arrives with **NO Set-Cookie header**.<br>Final: **Remains `TokenC`** (Zero cookie regression!). | `Session A` revoked (`replacedBySessionId = SessionB.id`); `Session B` revoked (`replacedBySessionId = SessionC.id`); `Session C` active head (`isRevoked: false`). Session family intact. | Client detects current generation ($C$) is higher than incoming recovery generation ($B$); ignores stale body payload; remains `AUTHENTICATED` on `Session C`. | **REQUIRES BACKEND CHANGE** (Prerequisite B-3) |
| **TC-12** | **Scenario 2: Browser Tab Closes While Refresh in Flight & Server Continues**<br>*(Browser / Lifecycle)* | Tab A sends `/refresh-recovery` ($A + R$). Server commits $A \to B$ in PostgreSQL at $t=50\text{ms}$. User kills Tab A process at $t=60\text{ms}$. Response arrives at $t=70\text{ms}$. | Packets arrive at closed OS socket; discarded with TCP RST. User reopens site in Tab B. | Tab A response: Dropped by OS.<br>Tab B refresh attempt: `401 Unauthorized`<br>`code: TOKEN_REPLAY_DETECTED`<br>**Set-Cookie: YES** (`Max-Age=0`). | Step 1: Tab A closes; cookie remains `TokenA` (never received `TokenB`).<br>Step 2: Tab B presents `TokenA`; backend clears cookie.<br>Final: **Cleared**. | `Session A` revoked; `Session B` revoked upon replay detection; entire session family (`familyId`) revoked in `UserSession`. | Tab B receives 401; transitions to `UNAUTHENTICATED`; displays security modal requiring explicit re-authentication. Concession: dead memory secrets cannot survive process termination. | **REQUIRES BACKEND CHANGE** (Prerequisite B-3) |
| **TC-13** | **Scenario 3: Recovery Request Processed Before $B \to C$, But Response Arrives After $B \to C$**<br>*(Integration / Timing)* | Recovery request $A + R$ processed on DB at $t=100\text{ms}$ while $B$ is current. Normal refresh $B \to C$ processed on DB at $t=150\text{ms}$ and arrives at browser at $t=200\text{ms}$. Recovery response arrives at $t=300\text{ms}$. | Client processes Response $C$, updates session generation. Delayed recovery response arrives later over slow socket. | Recovery response: `200 OK`<br>**Set-Cookie: NO** (JSON credentials only).<br>Normal refresh response: `200 OK`<br>**Set-Cookie: YES** (`journal_refresh_token=TokenC`). | Step 1: Initial `TokenA`.<br>Step 2: Receives Response $C$ $\to$ cookie updated to `TokenC`.<br>Step 3: Receives delayed recovery response (no Set-Cookie emitted) $\to$ cookie jar untouched.<br>Final: **`TokenC`**. | `Session A` revoked; `Session B` revoked (`replacedBySessionId = SessionC.id`); `Session C` active head (`isRevoked: false`) in `UserSession`. | Client compares generation counter: current active generation ($C$) exceeds recovery generation ($B$); silently drops stale JSON body; remains `AUTHENTICATED`. | **REQUIRES BACKEND CHANGE** (Prerequisite B-3) |
| **TC-14** | **Scenario 4: Client Aborts Recovery Request While Server Continues Processing**<br>*(Integration / Concurrency)* | Client dispatches recovery request $A + R$ at $t=0$ with 10s `AbortController`. Slow network causes client timer to fire at $t=10\text{s}$. Server commits at $t=10.2\text{s}$. | Client Promise rejects with `AbortError`; releases Web Lock. Server completes processing and sends response. | Server response: `200 OK`<br>**Set-Cookie: NO** (Cookie-Free Protocol protects cookie jar from background socket writes). | Step 1: Initial `TokenA`.<br>Step 2: Client aborts $\to$ cookie remains `TokenA`.<br>Step 3: Background response arrives with zero Set-Cookie $\to$ cookie remains `TokenA`.<br>Final: **`TokenA`**. | `Session A` revoked (`replacedBySessionId = SessionB.id`); `Session B` active as orphaned session in `UserSession`. | Client catches `AbortError`; refuses uncoordinated retry; sets `sessionStorage.setItem('journal_recovery_aborted', 'true')`; transitions to `SESSION_UNCERTAIN` and prompts for re-authentication. | **REQUIRES BACKEND CHANGE** (Prerequisite B-3) |
| **TC-15** | **Scenario 5: Multiple Tabs Perform Recovery and Normal Refresh Concurrently**<br>*(Integration / Multi-Tab)* | Tab A sends recovery ($A + R$). Tab B sends normal refresh ($B$). Both hit backend concurrently. | PostgreSQL `SELECT FOR UPDATE` row lock serializes execution order in database. | Branch 1 (Recovery first): Recovery gets `200 OK` (**Set-Cookie: NO**); then Refresh gets `200 OK` (**Set-Cookie: YES** `TokenC`).<br>Branch 2 (Refresh first): Refresh gets `200 OK` (**Set-Cookie: YES** `TokenC`); then Recovery gets `409 Conflict` (`LINEAGE_ALREADY_ADVANCED`, **Set-Cookie: NO**). | Step 1: Initial `TokenA`.<br>Step 2: Branch 1 applies `TokenC` on second response; Branch 2 applies `TokenC` on first response and leaves cookie untouched on 409.<br>Final: **`TokenC` across both branches**. | Exactly one active session (`Session C`); `Session A` and `Session B` revoked; session family intact in `UserSession`. | Both tabs adopt `Session C` generation and remain `AUTHENTICATED`. | **REQUIRES BACKEND CHANGE** (Prerequisite B-3) |
| **TC-16** | **Scenario 6: Exhaustive Permutation Analysis (Final Cookie Checked Across All Order Permutations)**<br>*(Integration / Matrix)* | Permutation 1: $B$ arrives before $C$.<br>Permutation 2: $C$ arrives before $B$.<br>Permutation 3: $B$ dropped, $C$ arrives.<br>Permutation 4: $C$ dropped, $B$ arrives. | Network simulation injects delays/drops on each socket stream. Browser final cookie jar verified. | Perm 1: $B$ (`200 OK`, **Set-Cookie: NO**), then $C$ (`200 OK`, **Set-Cookie: YES** `TokenC`).<br>Perm 2: $C$ (`200 OK`, **Set-Cookie: YES** `TokenC`), then $B$ (`200 OK`, **Set-Cookie: NO**).<br>Perm 3: $B$ (dropped), $C$ (`200 OK`, **Set-Cookie: YES** `TokenC`).<br>Perm 4: $C$ (dropped), $B$ (`200 OK`, **Set-Cookie: NO**). | Perm 1 Final: **`TokenC`**.<br>Perm 2 Final: **`TokenC`** (No regression!).<br>Perm 3 Final: **`TokenC`**.<br>Perm 4 Final: `TokenA` (Client enforces re-auth on timeout; zero stale cookie write).<br>**100% of permutations prevent cookie regression.** | Perm 1, 2, 3: `Session C` active; family intact.<br>Perm 4: `Session B` orphaned; user re-authenticates with new family. | Perm 1–3: `AUTHENTICATED` with `Session C`.<br>Perm 4: `SESSION_UNCERTAIN` $\to$ clean re-authentication. | **REQUIRES BACKEND CHANGE** (Prerequisite B-3) |
| **TC-17** | **Cookie-Free Recovery Architecture (Absence of Set-Cookie Header)**<br>*(Unit / Integration)* | Client issues recovery request carrying $A + R$ within 15-second window. | Backend verifies $R$, decrypts envelope, returns credentials. | `200 OK`<br>`Content-Type: application/json`<br>**Set-Cookie: NO** (Explicit verification that zero Set-Cookie headers are emitted by recovery endpoint). | Cookie jar is **completely untouched** by the response. | `Session A` revoked; `Session B` active; envelope retained in `UserSession`. | React client receives `accessToken` directly into memory; transitions to `AUTHENTICATED`. | **REQUIRES BACKEND CHANGE** (Prerequisite B-3) |
| **TC-18** | **Delayed Recovery After Successor Advancement ($A \to B \to C$)**<br>*(Integration)* | Rotation $A \to B$ committed at $t=0$; $B \to C$ committed at $t=5\text{s}$. Stale recovery request $A + R$ arrives at $t=7\text{s}$. | Backend verifies proof $R$; detects `SessionB.replacedBySessionId !== null`. | `409 Conflict`<br>`code: LINEAGE_ALREADY_ADVANCED`<br>**Set-Cookie: NO** (Zero Set-Cookie header emitted). | Final: **Remains `TokenC`** (untouched). | `Session C` remains active; `Session B` and `Session A` remain revoked; **zero session family revocation**. | Client sees lineage advanced; verifies local generation; leaves active `TokenC` intact. | **REQUIRES BACKEND CHANGE** (Prerequisite B-3) |
| **TC-19** | **Genuine Stolen-Token Replay Attack (Absence of Preimage $R$)**<br>*(Integration)* | Attacker presents predecessor `TokenA` without header `X-Refresh-Recovery-Preimage`. | Backend evaluates `replacedBySessionId !== null` and no proof $R$. | `401 Unauthorized`<br>`code: TOKEN_REPLAY_DETECTED`<br>**Set-Cookie: YES** (`journal_refresh_token=; Max-Age=0; Path=/api/v1/auth; HttpOnly`). | Final: **Cleared** (`Max-Age=0`). | Entire session family (`familyId`) revoked in `UserSession`. | Transitions to `UNAUTHENTICATED`; forces re-login. | **BACKEND VERIFIED** (`token-replay.test.ts`) |
| **TC-20** | **Client Generation Tracking and Stale Response Drop in JavaScript**<br>*(Unit)* | Client dispatches refresh at generation 1. Delayed response arrives after client has already moved to generation 2. | React `fetch()` Promise resolves. | `200 OK` (stale payload from generation 1). | Cookie already set to generation 2. | Generation 2 active in `UserSession`. | React compares response generation (1) with current generation (2); drops stale payload; preserves generation 2 state without regression. | **DESIGN PASS** |
| **TC-21** | **Fail-Closed Re-Authentication Fallback on Ambiguous Recovery**<br>*(Integration / State Machine)* | Network drops during recovery request. Client timeout fires. | Client detects unresolvable network ambiguity. | No response received / connection dropped. | Final: Cookie unchanged. | Session remains in DB until TTL. | Client refuses uncoordinated retry; transitions to `SESSION_UNCERTAIN`; displays: *"Session verification interrupted. Please sign in to resume."* | **DESIGN PASS** |
| **TC-22** | **Logout Commits First; Refresh Must Not Create Successor**<br>*(Integration / Row Locking)* | Logout and refresh hit backend concurrently. Logout acquires User-row lock first. | Request Order: 1. Logout commits family revocation. 2. Refresh acquires User-row lock second. | `/logout`: `200 OK` (**Set-Cookie: YES** `Max-Age=0`).<br>`/refresh`: `401 Unauthorized`<br>`code: SESSION_EXPIRED` (or `UNAUTHORIZED`).<br>**Set-Cookie: NO** (or `Max-Age=0`). | Step 1: Cleared by logout.<br>Step 2: Refresh emits no new cookie.<br>Final: **Cleared**. | Logout revokes all active sessions in `familyId`. Refresh evaluates `session.isRevoked === true`; rejects rotation; **zero successor session created in `UserSession`**. | Client state transitions to `UNAUTHENTICATED`. | **REQUIRES BACKEND CHANGE** (Prerequisite B-1) |
| **TC-23** | **Delayed Refresh Set-Cookie Arrives After Logout Cookie Clearing**<br>*(Browser / Integration)* | Refresh commits on server with `Set-Cookie: TokenB`. Logout commits on server with `Set-Cookie: Max-Age=0`. Browser receives logout response first at $t_1$, then late refresh response at $t_2 > t_1$. | Request Order: Network misordering: Response logout arrives first, late Response refresh arrives second. | Both return `200 OK`.<br>/logout: **Set-Cookie: YES** (`Max-Age=0`).<br>/refresh: **Set-Cookie: YES** (`TokenB`). | Step 1: Cleared on logout response.<br>Step 2: Native browser network stack applies late `Set-Cookie: TokenB`.<br>Final: **Holds `TokenB`** (Demonstrates HTTP response-ordering limitation). | Session family is authoritatively revoked in PostgreSQL (`UserSession`). `TokenB` is dead on the server. | React marks `isTerminated = true`; purges memory; redirects to `/login`. React ignores stale refresh payload. | **REQUIRES BACKEND CHANGE** (Prerequisite B-1, B-4) |
| **TC-24** | **Client Aborts Logout While Backend Continues Processing**<br>*(Integration / Concurrency)* | Client sends `/logout` with 5s timeout. Stalled proxy socket causes client `AbortController` timer to fire. Server commits at $t=5.2\text{s}$. | Request Order: Client Promise rejects with `AbortError`. Server completes execution in background. | Server response: `200 OK`<br>**Set-Cookie: YES** (`Max-Age=0`). | If packets reach browser, cookie is cleared; if dropped, holds old cookie. | Session family authoritatively revoked in `UserSession`. | Client catches `AbortError`; marks local state `UNAUTHENTICATED`; writes `sessionStorage.setItem('journal_explicit_logout', 'true')`; informs user server confirmation timed out. | **DESIGN PASS** |
| **TC-25** | **Two Device Families Exist; Ordinary Logout Revokes Only Selected Family**<br>*(Integration / Multi-Device)* | User logged in on Laptop (`familyId_A`) and Phone (`familyId_B`). Laptop sends ordinary logout. | Request Order: Laptop sends `POST /api/v1/auth/logout`. | `200 OK`<br>`message: 'Logged out successfully.'`<br>**Set-Cookie: YES** (`Max-Age=0`). | Laptop cookie cleared; Phone cookie completely untouched. | `familyId_A` sessions revoked in `UserSession`; `familyId_B` sessions remain `isRevoked: false`. Phone session family remains valid! | Laptop: `UNAUTHENTICATED`. Phone: remains `AUTHENTICATED`. | **REQUIRES BACKEND CHANGE** (Prerequisite B-4) |
| **TC-26** | **Logout Request Fails Due to Network Timeout**<br>*(Integration / Network)* | User clicks "Sign Out". Network connection severed before request reaches server or response returned. | Request Order: Client `fetch()` rejects with network error / timeout. | No response received / connection dropped. | Final: Unchanged (`journal_refresh_token` remains in browser jar). | Session family unrevoked in `UserSession` until TTL. | Client purges memory locally; transitions to `UNAUTHENTICATED`; sets `sessionStorage` tombstone; displays notice: *"Logged out locally; server confirmation timed out."* Documents local-logout/server-session uncertainty. | **DESIGN PASS** |
| **TC-27** | **Logout Request Rejected by CSRF or Origin Validation**<br>*(Integration / Security)* | Malicious third-party origin dispatches cross-site `POST /api/v1/auth/logout`, or request lacks `X-Requested-With` header. | Request Order: Request intercepted by `validateCsrf` middleware. | `403 Forbidden`<br>`code: CSRF_VIOLATION`.<br>**Set-Cookie: NO**. | Final: Cookie remains untouched. | Session family remains active and unrevoked in `UserSession`. | Local state unaffected. | **REQUIRES BACKEND CHANGE** (Prerequisite B-4) |
| **TC-28** | **Late Revoked-Family Cookie Presented on Next Request and Cleared**<br>*(Integration / Eviction)* | Browser cookie jar holds late `TokenB` from TC-23. User visits site; client attempts bootstrap `GET /api/v1/auth/me` or `POST /api/v1/auth/refresh`. | Request Order: Client sends request carrying ambient `Cookie: TokenB`. | Server detects `session.isRevoked === true`. Returns `401 Unauthorized`<br>`code: SESSION_EXPIRED` (or `INVALID_SESSION`).<br>**Set-Cookie: YES** (`journal_refresh_token=; Max-Age=0`). | Step 1: Initial `TokenB`.<br>Step 2: Cleared via `Max-Age=0`.<br>Final: **Cleared**. | Remains revoked in `UserSession`. | Transitions to `UNAUTHENTICATED`; renders login view; lingering dead cookie permanently purged. | **REQUIRES BACKEND CHANGE** (Prerequisite B-4) |

---

## Section 10: Implementation Scope, File Manifest & Acceptance Criteria

### 10.1. Complete File Manifest (Tier 2B Implementation)

```
packages/shared-types/
└── src/
    ├── auth.ts                 [NEW] DTOs, AuthUser, session types
    └── index.ts                [EDIT] Export all auth types

apps/web/index.html             [EDIT] Add synchronous pre-render URL token sanitization script in <head>

apps/web/src/
├── services/
│   ├── api-client.ts           [EDIT] Attach tokens, CSRF header, generation counters, 401 refresh delegation
│   ├── auth.service.ts         [NEW] Frontend service wrapping /auth endpoints
│   └── tab-sync.service.ts     [NEW] Unified Web Lock ('auth_session_mutation_lock') coordinator & reauth fallback
├── context/
│   └── AuthContext.tsx         [NEW] React Context, useAuth hook, generation tracking, cross-tab sync listeners
├── components/
│   ├── auth/
│   │   ├── ProtectedRoute.tsx  [NEW] Role-aware route guard
│   │   └── PasswordStrength.tsx [NEW] Real-time 12-char password criteria checklist
│   └── layout/
│       ├── AppShell.tsx        [EDIT] Updated shell embedding role-aware Navbar
│       └── Navbar.tsx          [NEW] Role badges, portal links, universal logout modal
├── pages/
│   ├── auth/
│   │   ├── LoginPage.tsx              [NEW] Universal login with role redirect
│   │   ├── RegisterPage.tsx           [NEW] Author registration with strength rules
│   │   ├── VerifyEmailPage.tsx        [NEW] Verification token consumption & resend
│   │   ├── ForgotPasswordPage.tsx     [NEW] Anti-enumeration reset request
│   │   ├── ResetPasswordPage.tsx      [NEW] New password input with token validation
│   │   └── AcceptInvitationPage.tsx   [NEW] Evaluator onboarding & password setup
│   ├── portals/
│   │   ├── AuthorDashboardPage.tsx    [NEW] Author portal landing view
│   │   ├── EvaluatorDashboardPage.tsx [NEW] Evaluator portal landing view
│   │   └── AdminDashboardPage.tsx     [NEW] Editorial portal landing view
│   ├── UnauthorizedPage.tsx           [NEW] 403 Access Denied feedback page
│   └── HomePage.tsx                   [EDIT] Add direct CTAs to portal / login
└── App.tsx                            [EDIT] Complete React Router v6 route tree
```

### 10.2. Non-Negotiable Engineering Rules
1. Preserve the modular monolith architecture.
2. Zero database migrations or schema alterations.
3. Zero mock APIs, simulated responses, or hardcoded users.
4. Refresh tokens reside strictly in HttpOnly cookies; access tokens reside strictly in React memory.
5. All backend RBAC checks remain authoritative; frontend checks are for UX only.
6. Monorepo builds (`npm run build`), typechecks (`npm run typecheck`), and tests (`npm test`) must pass with zero errors.

### 10.3. Tier 2 Completion Gate
Tier 2 will be certified complete only when:
- Author registration, email verification, and login work end-to-end against the real backend.
- Evaluator invitation acceptance and evaluator login work.
- Admin login and admin portal work.
- Forgot-password and reset-password work.
- Multi-tab session synchronization and single-flight refresh pass verification.
- Logout and universal logout-all terminate sessions across all open tabs.
- All 103 backend integration tests and all new frontend tests pass cleanly.

---

### 10.4. Milestone Closure Baseline & Readiness Declaration

1. **Formal Architectural Baseline Declaration:**
   - With the completion of this consolidated document, **Phase 3F Tier 2A is officially finalized as Revision 3.0 — FINAL ARCHITECTURE BASELINE**.
   - All 14 architectural objectives outlined in the project instructions are resolved cohesively, eliminating all known contradictions and establishing a mathematically sound, implementable design.
2. **Status of Backend Prerequisites:**
   - The four proposed backend capabilities:
     - **B-1 & B-2:** Row-Locked Session Family Revocation for Ordinary Logout (`PROPOSED (UNIMPLEMENTED)`)
     - **B-3:** Cookie-Free Refresh Recovery & Explicit Cookie Reconciliation (`PROPOSED (UNIMPLEMENTED)`)
     - **B-4:** Dedicated Cookie-Authenticated Ordinary Logout Endpoint (`PROPOSED (UNIMPLEMENTED)`)
   - Are explicitly recognized as prerequisites for achieving complete race safety under adversarial network conditions. They are thoroughly specified and documented, but remain **strictly unimplemented** in code during this planning phase.
3. **Explicitly Accepted Concessions & Physical Limitations:**
   - **Network Packet Ordering:** It is conceded that client-side locks and server database locks cannot guarantee the delivery order of IP packets over intermediate networks. Server-side revocation in PostgreSQL is the sole authoritative invariant; late credentials are dead on arrival and self-evicting.
   - **Process Crashes:** It is conceded that volatile RAM secrets ($R$) cannot survive operating system process terminations. Surviving tabs fail closed to re-authentication without creating split-brain sessions.
   - **Legacy Browsers:** It is conceded that browsers lacking `navigator.locks` cannot safely perform automatic background refresh without risking replay breaches. Automatic background refresh is disabled; re-authentication is enforced.
4. **Strict Pause Mandate (`AGENTS.md` Rule 11):**
   - Tier 2B (frontend implementation) and Tier 2C (testing and verification) remain **strictly paused**.
   - Zero application source code, database schemas, migrations, dependencies, or Git commits have been created or modified.
   - The project is at an authoritative milestone gate, awaiting explicit owner approval before proceeding to implementation.

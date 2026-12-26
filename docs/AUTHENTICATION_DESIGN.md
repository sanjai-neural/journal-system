# Authentication Architecture & Security Specification
# Professional Journal Submission, Peer Review & Publication Management System

> **Document Version:** 1.1.0  
> **Status:** Implemented & Verified (Phase 3C-B Core Backend Authentication Active)  
> **Classification:** Security Architecture & Authentication Specification  
> **Scope:** Full-Stack Authentication, Authorization (RBAC), Session Lifecycle, Cryptographic Protocols, and Threat Model

---

## 1. Executive Summary & Design Principles

The Journal Submission, Peer Review & Publication Management System requires a bulletproof, enterprise-grade authentication and authorization subsystem designed for academic rigor, confidential peer review, and zero-trust backend enforcement.

### Core Architectural Principles:
1. **Three Distinct Account Modalities:**
   - **Author:** Public registration (`POST /api/v1/auth/register`), mandatory single-use email verification before paper submission (Phase 3D), personal profile management, password recovery.
   - **Evaluator (Reviewer):** Strictly **invitation-only** via cryptographically random single-use invitation tokens issued by an Admin (Phase 3E). Zero public registration. Pre-assigned email cannot be modified during invite acceptance. Double-blind manuscript access.
   - **Admin (Editorial Board):** Strictly **out-of-band pre-provisioned** via dedicated CLI scripts (`npm run admin:bootstrap`, `npm run admin:rotate-credentials`). Zero public registration.
2. **Stateless Access with Statefully Tracked Refresh Sessions:**
   - Short-lived Access Tokens (JWT, 15 minutes TTL) passed via `Authorization: Bearer <token>`. Signed with HS256, verified against `JWT_ACCESS_SECRET`, `JWT_ISSUER`, and `JWT_AUDIENCE`.
   - Long-lived Refresh Tokens (Cryptographic 256-bit entropy, 7 days TTL) stored in `httpOnly`, `Secure` (in production), `SameSite=Strict` cookies restricted to path `/api/v1/auth`.
   - Stored in the database strictly as SHA-256 hashes inside `UserSession`.
3. **Refresh Token Rotation (RTR) & Automatic Reuse Detection:**
   - Every refresh request atomically rotates the refresh token using conditional SQL updates.
   - If an already-rotated or revoked token is presented, the system detects a token replay attack, immediately revokes all active sessions for that user family (`familyId`), clears client cookies, and appends a `SECURITY_ALERT` forensic event to `AuditLog`.
4. **Backend-Authoritative RBAC & Resource Ownership:**
   - Frontend route guards are UX ergonomics only.
   - Middleware chain enforces authentication (`authenticate`), account status (`requireActiveAccount`), email verification (`requireVerifiedEmail`), role permission (`authorizeRole`), and future resource ownership.
5. **Separation of Token Concerns (No Unsafe Token Overloading):**
   - Evaluator Invitations: Handled by `InvitationToken` (linked to evaluator email and optional `ReviewAssignment`).
   - Email Verification & Password Reset: Handled by a dedicated additive model (`AuthToken`) associated directly with existing `User` accounts, preventing hazardous table coupling.

---

## 2. Authentication Infrastructure Implementation Status (Phase 3C-B)

An exhaustive inspection of the Phase 3C-B implementation confirms the following active components:

| Component | Verified Implementation in Repository | Status |
| :--- | :--- | :--- |
| **Password Hashing** | `argon2` v0.45.2; encapsulated in `apps/api/src/modules/auth/password.service.ts` with 64MB RAM, 3 iterations, 4 parallelism, and constant-time dummy verification for unknown emails. | ✅ Implemented & Tested |
| **JWT Library** | `jsonwebtoken` v9.0.2; encapsulated in `apps/api/src/modules/auth/token.service.ts` with HS256, 15m TTL, claims (`sub`, `email`, `role`, `sid`, `isEmailVerified`, `iss`, `aud`). | ✅ Implemented & Tested |
| **Cookie Management** | `cookie-parser` mounted; `apps/api/src/utils/cookie.util.ts` enforces `httpOnly`, `Secure` (prod), `SameSite=Strict`, `path: /api/v1/auth`. | ✅ Implemented & Tested |
| **Session Lineage & Rotation** | `apps/api/src/modules/auth/session.service.ts` implements atomic conditional rotation, 256-bit entropy, SHA-256 hashes, and family replay breach invalidation. | ✅ Implemented & Tested |
| **Rate Limiting** | `express-rate-limit` in `apps/api/src/middlewares/rate-limit.middleware.ts` guards failed logins (5 in test, 10 in prod), registration, and refresh. | ✅ Implemented & Tested |
| **CSRF Defense** | `apps/api/src/middlewares/csrf.middleware.ts` validates custom header (`X-Requested-With`) and strict Origin matching for cookie mutations. | ✅ Implemented & Tested |
| **Core REST APIs** | `apps/api/src/modules/auth/auth.controller.ts` & `auth.routes.ts` mounted under `/api/v1/auth` (`/register`, `/login`, `/refresh`, `/logout`, `/me`). | ✅ Implemented & Tested |
| **Middleware Suite** | `authenticate.ts`, `authorize-role.ts`, `require-active-account.ts`, `require-verified-email.ts` fully functional and verified. | ✅ Implemented & Tested |
| **Integration Tests** | `apps/api/tests/auth.test.ts` executing 24 comprehensive end-to-end tests against `journal_test_db`. | ✅ 24 / 24 Tests Passing |
| **Email Verification Subsystem** | Pluggable `EmailProvider` (`console`, `memory`, `smtp` via Nodemailer), 24h `AuthToken` lifecycle, atomic single-use conditional consumption, anti-enumeration bounded timing, rate limiting, and 18 integration tests in `apps/api/tests/email-verification.test.ts`. | ✅ Implemented & Tested (Phase 3D-B) |
| **Upcoming Work** | Phase 3E (Evaluator Invites, Password Reset, Logout-All), Phase 3F (Frontend Portals & AuthContext). | ⏳ Scheduled |

---

## 3. Role-Based Account Workflows & Lifecycles

### 3.1. Author Lifecycle Workflow

```mermaid
sequenceDiagram
    autonumber
    actor A as Author
    participant Web as React Web Client
    participant API as Express API (/api/v1/auth)
    participant DB as PostgreSQL
    participant Mail as Email Service

    Note over A,Mail: 1. Registration
    A->>Web: Fill Registration Form (Name, Email, Password, Institution)
    Web->>API: POST /register { email, password, firstName, lastName, affiliation, country }
    API->>DB: Check email uniqueness
    API->>API: Hash password (Argon2id)
    API->>DB: Create User (role=AUTHOR, isEmailVerified=false) & AuthorProfile
    API->>API: Generate 256-bit crypto verification token
    API->>DB: Store hashed token in AuthToken (type=EMAIL_VERIFICATION, TTL=24h)
    API->>Mail: Send verification email with token link
    API-->>Web: 201 Created { message: "Account created. Please verify your email." }

    Note over A,Mail: 2. Email Verification
    A->>Web: Click email link: /verify-email?token=xyz
    Web->>API: POST /verify-email { token: "xyz" }
    API->>API: Compute SHA-256 hash(token)
    API->>DB: Query AuthToken (tokenHash, type=EMAIL_VERIFICATION, usedAt=null, expiresAt>now)
    API->>DB: Update User (isEmailVerified=true, emailVerifiedAt=now)
    API->>DB: Update AuthToken (usedAt=now)
    API-->>Web: 200 OK { message: "Email verified successfully." }

    Note over A,Mail: 3. Login & Session
    A->>Web: Enter Email & Password
    Web->>API: POST /login { email, password }
    API->>DB: Fetch user by email
    API->>API: Verify password with Argon2id
    API->>API: Generate Access Token (JWT, 15m) & Refresh Token (Crypto, 7d)
    API->>DB: Insert UserSession (refreshTokenHash, familyId)
    API-->>Web: 200 OK + Set-Cookie: refreshToken (HttpOnly, Secure, SameSite=Strict)
    Web-->>A: Author Dashboard (Allowed to submit papers)
```

#### Author Business Rules:
1. Public registration creates strictly `AUTHOR` accounts. Any attempt to supply `role: 'ADMIN'` or `role: 'EVALUATOR'` is discarded or rejected by Zod validation.
2. Email verification is mandatory prior to formal paper submission. Unverified authors can log in and view instructions, but submission creation (`POST /api/v1/papers`) will be blocked by `requireVerifiedEmail` middleware.
3. Duplicate email registration returns `409 Conflict` (`EMAIL_ALREADY_EXISTS`) with no leakage of account credentials.
4. Deactivated accounts (`isActive = false`) cannot log in; attempt returns `403 Forbidden` (`ACCOUNT_DEACTIVATED`).

---

### 3.2. Evaluator Lifecycle Workflow (Invite-Only)

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Editor / Admin
    actor E as Evaluator
    participant Web as React Web Client
    participant API as Express API
    participant DB as PostgreSQL
    participant Mail as Email Service

    Note over Admin,Mail: 1. Admin Issues Evaluator Invitation
    Admin->>API: POST /api/v1/admin/evaluators/invite { email, firstName, lastName, discipline }
    API->>DB: Verify email is not already registered or active
    API->>API: Generate 256-bit crypto invitation token
    API->>DB: Insert InvitationToken (email, tokenHash, purpose=EVALUATOR_REGISTRATION, TTL=7d)
    API->>Mail: Send invitation email: /accept-invitation?token=abc
    API-->>Admin: 201 Created { message: "Invitation dispatched successfully." }

    Note over E,Mail: 2. Evaluator Accepts Invitation
    E->>Web: Open Invitation Link (/accept-invitation?token=abc)
    Web->>API: POST /api/v1/auth/accept-evaluator-invitation { token, password, affiliation, country, discipline, specializations }
    API->>API: Compute SHA-256 hash(token)
    API->>DB: Query InvitationToken (tokenHash, purpose=EVALUATOR_REGISTRATION, usedAt=null, expiresAt>now)
    alt Invalid / Expired / Reused Token
        API-->>Web: 400 Bad Request { error: "INVITATION_TOKEN_INVALID_OR_EXPIRED" }
    else Valid Token
        API->>API: Hash password with Argon2id
        API->>DB: Transaction:
        Note over API,DB: a. Create User (email=invitation.email, role=EVALUATOR, isEmailVerified=true, isActive=true)<br/>b. Create EvaluatorExpertise<br/>c. Mark InvitationToken.usedAt = now()<br/>d. Log AuditLog (EVALUATOR_REGISTERED)
        API-->>Web: 201 Created { message: "Evaluator account activated successfully." }
        Web-->>E: Redirect to Login
    end
```

#### Evaluator Business Rules:
1. **Zero Public Registration:** No endpoint exists to register as an Evaluator without a cryptographically valid, unused `InvitationToken`.
2. **Email Identity Immutability:** The evaluator's email address is locked to `InvitationToken.email`. The client request body cannot supply or alter the registered email address.
3. **Auto-Verified Email:** Because the invitation was delivered directly to the evaluator's academic email box, `isEmailVerified` is automatically set to `true`.
4. **Single-Use Enforcement:** The token is invalidated atomically within the registration transaction (`usedAt = now()`).
5. **Invitation Revocation:** An Admin may cancel a pending invitation before acceptance (`DELETE /api/v1/admin/evaluators/invitations/:id`), which marks the token expired or deletes the pending invitation record.
6. **Double-Blind Boundary:** Evaluators never see author identities or other evaluators' reviews until permitted by journal workflow policies.

---

### 3.3. Admin Lifecycle & Privileged Provisioning

```mermaid
graph TD
    CLI1["Bootstrap Script<br/>(npm run admin:bootstrap)"] -->|Reads process.env| DB1[("PostgreSQL")]
    CLI2["Credential Rotation CLI<br/>(npm run admin:rotate-credentials)"] -->|Interactive Masked Input| DB1
    
    subgraph Security Boundary
        DB1 --> AuthAPI["Express Auth API (/api/v1/auth/login)"]
        AuthAPI --> AdminSession["Admin Authenticated Session (Role=ADMIN)"]
    end
    
    AdminSession --> EditorialOps["Editorial Screening & Reviewer Orchestration"]
    AdminSession --> DecisionOps["Editorial Decisions & Overrides"]
    AdminSession --> AuditOps["System Forensic Audit Inspection"]
```

#### Admin Business Rules:
1. **Zero Public Registration:** There is no web endpoint or API payload that can create an `ADMIN` account.
2. **First Administrator Provisioning:** Seeded exclusively through the approved `npm run admin:bootstrap` CLI script, which aborts if an admin already exists.
3. **Interactive Credential Rotation:** Uses `npm run admin:rotate-credentials` with masked password input, transaction wrapping, complete session revocation, and audit logging.
4. **Auditing:** All administrative operations append forensic events to `AuditLog`.

---

## 4. Cryptographic Standards, Password Security & Token Architecture

### 4.1. Password Hashing (Argon2id)
All user passwords must be hashed using `argon2` with OWASP-recommended high-cost parameters:
- **Algorithm:** Argon2id (hybrid data-dependent / data-independent memory-hard function)
- **Memory Cost ($m$):** $65536\text{ KB}$ ($64\text{ MB}$)
- **Time Cost / Iterations ($t$):** $3$ iterations
- **Parallelism ($p$):** $4$ parallel threads
- **Output Length:** 32 bytes (256 bits)
- **Policy:** Minimum 12 characters, at least 1 uppercase, 1 lowercase, 1 numeric, and 1 symbol.
- **Verification:** Always executed using `argon2.verify(hash, password)` which provides constant-time protection against timing attacks.

### 4.2. Short-Lived Access Token (JWT)
- **Format:** JSON Web Token (RFC 7519) signed using HMAC-SHA256 (`HS256`).
- **Secret:** `JWT_ACCESS_SECRET` (minimum 256 bits entropy from environment).
- **Expiration:** 15 minutes (`15m`).
- **Payload Structure:**
  ```json
  {
    "sub": "4e049782-de16-41f7-be1f-6bf8b2763b7d",
    "email": "author@university.edu",
    "role": "AUTHOR",
    "sessionId": "b8a9131a-e9b4-4e4b-a798-29367d2643a1",
    "isEmailVerified": true,
    "iat": 1793700000,
    "exp": 1793700900
  }
  ```

### 4.3. Long-Lived Refresh Token & Token Hashing
- **Format:** High-entropy cryptographically random string generated via `crypto.randomBytes(32).toString('hex')` (64 characters hex = 256 bits of cryptographic entropy).
- **Database Storage:** Plaintext refresh tokens are **never** stored in the database. Only their SHA-256 digest is stored:
  $$\text{refreshTokenHash} = \text{SHA256}(\text{rawRefreshToken})$$
- **Expiration:** 7 days (`7d`).
- **Transport:** Delivered strictly via `httpOnly`, `Secure`, `SameSite=Strict` cookie (`journal_refresh_token`).

### 4.4. Single-Use Security Tokens (Email Verification, Password Reset, Invitations)
- **Format:** `crypto.randomBytes(32).toString('hex')` (256-bit entropy).
- **Storage:** Only the SHA-256 hash is persisted in the database.
- **TTL Policies:**
  - **Email Verification:** 24 hours.
  - **Password Reset:** 1 hour.
  - **Evaluator Invitation:** 7 days.
- **Consumption:** Atomic execution updating `usedAt = now()`. Any token with `usedAt IS NOT NULL` or `expiresAt < now()` is strictly rejected.

---

## 5. Session Architecture, Token Rotation & Replay/Reuse Detection Engine

### 5.1. Refresh Token Rotation (RTR) Protocol
Whenever a client requests a new access token via `POST /api/v1/auth/refresh`:
1. Client browser automatically includes the `journal_refresh_token` cookie.
2. Server computes `incomingHash = crypto.createHash('sha256').update(cookieToken).digest('hex')`.
3. Server queries `UserSession` by `refreshTokenHash = incomingHash`.

### 5.2. Token Reuse & Replay Detection Logic

```mermaid
flowchart TD
    Start(["Incoming POST /api/v1/auth/refresh"]) --> HashToken["Compute SHA-256(incomingToken)"]
    HashToken --> QueryDB["Query UserSession where refreshTokenHash = hash"]
    
    QueryDB --> Exists{Record exists?}
    Exists -- No --> Invalid["401 Unauthorized: Invalid Session"]
    
    Exists -- Yes --> CheckRevoked{isRevoked == TRUE?}
    
    CheckRevoked -- Yes --> Breach["⚠️ BREACH DETECTED: Token Reuse!<br/>An already-rotated token was replayed."]
    Breach --> RevokeAll["Atomically Revoke ALL sessions for user<br/>(isRevoked = true where userId = session.userId)"]
    RevokeAll --> LogAudit["Append SECURITY_ALERT to AuditLog"]
    LogAudit --> ClearCookie["Clear Refresh Cookie"]
    ClearCookie --> Err401["401 Unauthorized: Session Compromised"]
    
    CheckRevoked -- No --> CheckExpiry{expiresAt < NOW?}
    CheckExpiry -- Yes --> Expired["401 Unauthorized: Session Expired"]
    
    CheckExpiry -- No --> ActiveUser{User.isActive == TRUE?}
    ActiveUser -- No --> Deactivated["403 Forbidden: Account Deactivated"]
    
    ActiveUser -- Yes --> Rotate["Rotate Session:"]
    Rotate --> MarkRevoked["1. Mark current session isRevoked = true"]
    Rotate --> GenNewTokens["2. Generate new Refresh Token & Access Token"]
    Rotate --> InsertNewSession["3. Insert new UserSession (familyId = session.familyId)"]
    Rotate --> SetCookie["4. Set new journal_refresh_token cookie"]
    Rotate --> RetSuccess["5. Return 200 OK { accessToken, user }"]
```

#### Replay Protection Guarantee:
If an attacker steals a valid refresh token `RT_1` and either the user or the attacker uses it first:
- When the legitimate party refreshes `RT_1`, `RT_1` is marked `isRevoked = true`, and `RT_2` is returned.
- When the attacker subsequently attempts to use `RT_1`, the database finds `isRevoked = true`.
- The engine immediately identifies token replay, invalidates the entire session family (`familyId`), destroys `RT_2`, revokes all active sessions for that user, logs an audit alert, and forces all parties to re-authenticate with credentials.

#### One Retry for a Lost Answer (owner-approved 2026-12-26):
Leaving or reloading a page during a refresh aborts the answer after the server has rotated `RT_1` to `RT_2`, so the browser still holds `RT_1`. `RT_1` is therefore accepted once more, by rotating the undelivered `RT_2` to `RT_3`, only when all of these hold; any other reuse is the replay above:
- `RT_2` was issued at most 10 seconds ago and is still live (not rotated, not revoked by a logout);
- the request has the same IP address and User-Agent that were recorded for `RT_2`;
- the `User` row has not changed since `RT_2` was issued (a password change keeps the caller's own session).

The retry writes `SESSION_REFRESH_RETRIED` to `AuditLog` and does not carry over an administrator's recent step-up.

### 5.3. Concurrency Protection & Transactional Rotation Protocol
A unique constraint on `replacedBySessionId` alone is not sufficient to prevent race conditions during concurrent rotation attempts. The authentication service executes rotation strictly within a single atomic database transaction utilizing conditional updates:

Within one database transaction (`prisma.$transaction`):
1. **Validate Predecessor Session:** Fetch the existing session by `refreshTokenHash`. If not found or `isRevoked = true`, trigger the token replay detection routine (except the single retry in 5.2).
2. **Create Successor Session:** Insert the new `UserSession` with `isRevoked = false` and `familyId = predecessor.familyId`.
3. **Atomically Revoke Predecessor with Conditional Update:** Execute a conditional update targeting `id = predecessor.id`, `isRevoked = false`, and `replacedBySessionId = null`, setting `isRevoked = true` and `replacedBySessionId = successor.id`.
4. **Link Successor Pointer:** Sets `replacedBySessionId` to the newly generated successor session.
5. **Enforce Row Count:** Require that exactly one row (`count === 1`) was updated by the conditional query.
6. **Atomic Rollback on Race Condition:** If `count !== 1` (indicating another concurrent request already revoked or rotated the predecessor), throw an error to immediately abort and roll back the entire transaction.

*Verified via automated concurrency test (`db.test.ts` Test 28): Two simultaneous rotation requests against the same session result in exactly one successful rotation and one rollback, ensuring zero duplicate or orphaned active successors.*

---

## 6. Cookie, CSRF & CORS Security Architecture

### 6.1. Cookie Configuration

| Parameter | Development (`NODE_ENV=development`) | Production (`NODE_ENV=production`) | Architectural Justification |
| :--- | :--- | :--- | :--- |
| **Cookie Name** | `journal_refresh_token` | `__Host-journal_refresh_token` | `__Host-` prefix in production prevents subdomain overwrites and requires `Secure` and `Path=/`. |
| **HttpOnly** | `true` | `true` | Prevents access from JavaScript, neutralizing XSS credential extraction. |
| **Secure** | `false` (allows `http://localhost`) | `true` | Restricts transmission strictly over encrypted TLS connections. |
| **SameSite** | `'strict'` | `'strict'` | Eliminates cross-site cookie transmission, defending against CSRF attacks. |
| **Path** | `'/api/v1/auth'` | `'/api/v1/auth'` | Confines cookie transmission strictly to auth routes (`/refresh`, `/logout`). Not sent on paper, review, or public requests. |
| **MaxAge** | `7 * 24 * 60 * 60 * 1000` (7 days) | `7 * 24 * 60 * 60 * 1000` (7 days) | Bound to refresh session TTL. |

### 6.2. Cross-Site Request Forgery (CSRF) Defense
The system employs **defense-in-depth against CSRF**:
1. **`SameSite=Strict` Cookies:** The browser will never attach the refresh cookie on cross-site navigation, third-party embeds, or cross-origin form submissions.
2. **Restricted CORS Policy:** Cross-origin requests from unapproved origins are blocked at the HTTP preflight stage.
3. **Custom Header Requirement (`X-Requested-With` or `X-CSRF-Protection`):** All state-changing auth endpoints (`/refresh`, `/logout`, `/logout-all`) require a custom header that cannot be emitted by standard HTML form posts.

### 6.3. Cross-Origin Resource Sharing (CORS) Policy
- **Origin Whitelist:** Strictly restricted to `env.CORS_ORIGIN` (e.g. `http://localhost:5173` in local development, `https://journal.domain.com` in production).
- **Credentials:** `credentials: true`.
- **Allowed Headers:** `['Content-Type', 'Authorization', 'X-Requested-With', 'X-CSRF-Protection']`.
- **Wildcard Ban:** `origin: '*'` is strictly prohibited in combination with credentialed requests.

---

## 7. Email Verification & Password Recovery System

### 7.1. Email Verification Architecture
1. **Trigger:** Dispatched automatically upon `POST /api/v1/auth/register`.
2. **Token Generation:** 32-byte cryptographic random hex string.
3. **Storage:** Stored in the database as SHA-256 hash inside `AuthToken` table with `type = 'EMAIL_VERIFICATION'` and 24-hour expiration.
4. **Link Format:** `https://<domain>/verify-email?token=<rawToken>`.
5. **Consumption (`POST /api/v1/auth/verify-email`):**
   - Atomically updates `User.isEmailVerified = true` and `User.emailVerifiedAt = now()`.
   - Sets `AuthToken.usedAt = now()`.
6. **Resend Endpoint (`POST /api/v1/auth/resend-verification`):**
   - Rate-limited to max 3 attempts per 15 minutes per IP/email.
   - **Account Enumeration Defense:** If the email does not exist or is already verified, the endpoint still returns `200 OK` with a generic message: *"If an unverified account exists for this email address, a verification link has been dispatched."*

### 7.2. Password Reset Architecture
1. **Trigger (`POST /api/v1/auth/forgot-password`):**
   - User inputs their email address.
   - Rate-limited to max 5 requests per 15 minutes per IP.
   - **Account Enumeration Defense:** Always responds `200 OK` with: *"If an account is associated with that email, a password reset link has been dispatched."*
   - If an active user exists, an `AuthToken` with `type = 'PASSWORD_RESET'` and 1-hour expiration is created.
2. **Link Format:** `https://<domain>/reset-password?token=<rawToken>`.
3. **Reset Execution (`POST /api/v1/auth/reset-password`):**
   - Request supplies `{ token, newPassword }`.
   - Validates password meets the 12-character strong password policy.
   - Finds matching unused, unexpired `AuthToken`.
   - Hashes new password with Argon2id.
   - Executes database transaction:
     - Updates `User.passwordHash`.
     - Marks `AuthToken.usedAt = now()`.
     - Revokes **all** active sessions in `UserSession` for that user (`isRevoked = true`).
     - Appends forensic `PASSWORD_RESET` entry to `AuditLog`.

### 7.3. Email Service Abstraction
To ensure testability and offline resilience, the email dispatcher utilizes a clean interface:
```typescript
export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailService {
  send(message: EmailMessage): Promise<void>;
}
```
- **Development/Test Adapter (`ConsoleEmailAdapter`):** Logs email body, destination, and token links to the development terminal and a local scratch file (`.scratch/emails.jsonl`).
- **Production Adapter (`SmtpEmailAdapter` / `SendGridAdapter`):** Securely dispatches emails via authenticated TLS SMTP or transactional email API using environment credentials.

---

## 8. Role-Based Access Control (RBAC) & Middleware Architecture

### 8.1. Middleware Chain Execution Order

```mermaid
graph LR
    Req[Incoming HTTP Request] --> M1["authenticate<br/>(Extracts Bearer JWT, sets req.user)"]
    M1 --> M2["requireActiveAccount<br/>(Verifies user.isActive == true)"]
    M2 --> M3["requireRole(AUTHOR, EVALUATOR, ADMIN)<br/>(Verifies user.role in allowed roles)"]
    M3 --> M4["requireVerifiedEmail<br/>(Verifies user.isEmailVerified == true)"]
    M4 --> M5["authorizeOwnership / authorizeAssignment<br/>(Verifies record-level permissions)"]
    M5 --> Handler[Route Controller Handler]
```

### 8.2. Middleware Specifications

#### 1. `authenticate`
- Inspects header `Authorization: Bearer <token>`.
- Rejects missing, malformed, or expired tokens with `401 Unauthorized` (`INVALID_OR_EXPIRED_TOKEN`).
- Verifies HMAC-SHA256 signature using `JWT_ACCESS_SECRET`.
- Attaches authenticated user context to Express request:
  ```typescript
  req.user = {
    id: decoded.sub,
    email: decoded.email,
    role: decoded.role,
    sessionId: decoded.sessionId,
    isEmailVerified: decoded.isEmailVerified
  };
  ```

#### 2. `requireActiveAccount`
- Confirms `req.user` is active. If the account has been suspended or deactivated in the database, immediately returns `403 Forbidden` (`ACCOUNT_DEACTIVATED`).

#### 3. `authorizeRole(...roles: UserRole[])`
- Checks whether `roles.includes(req.user.role)`.
- If unauthorized, returns `403 Forbidden` (`INSUFFICIENT_PERMISSIONS`).

#### 4. `requireVerifiedEmail`
- Verifies `req.user.isEmailVerified === true`.
- If false, returns `403 Forbidden` (`EMAIL_VERIFICATION_REQUIRED`).

#### 5. `authorizeResourceOwnership(finderFn)`
- Ensures an `AUTHOR` can only read or mutate their own submissions:
  $$\text{record.submittingUserId} === \text{req.user.id}$$
- Attempts to access other authors' manuscripts return `403 Forbidden` (`ACCESS_DENIED`).

#### 6. `authorizeEvaluatorAssignment(finderFn)`
- Ensures an `EVALUATOR` can only access manuscripts where they have an active assignment:
  $$\text{assignment.evaluatorId} === \text{req.user.id}$$
- Sanitizes payload to remove author names, affiliations, and co-author records, enforcing double-blind confidentiality.
- Blocks access to reviews written by other evaluators.

---

### 8.3. Complete RBAC Permission Matrix

| Capability / API Route Domain | Public | AUTHOR | EVALUATOR | ADMIN | Enforcement Mechanism |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **Browse Published Papers** | ✅ | ✅ | ✅ | ✅ | `status = 'PUBLISHED'` DB filter |
| **Register Account** | ✅ (Author only) | ❌ | ❌ (Invite only) | ❌ (CLI only) | Zod schema & Invite token validation |
| **Email Verification** | ✅ | ✅ | ✅ (Pre-verified) | ✅ | Single-use token hash check |
| **Login / Refresh / Logout** | ✅ | ✅ | ✅ | ✅ | Cookie + JWT validation |
| **Manage Own Profile** | ❌ | ✅ | ✅ | ✅ | `authenticate` + `req.user.id` |
| **Create Paper Submission** | ❌ | ✅ (Verified only) | ❌ | ❌ | `requireRole('AUTHOR')` + `requireVerifiedEmail` |
| **View Own Submissions** | ❌ | ✅ (Own papers) | ❌ | ❌ | `authorizeResourceOwnership` |
| **Upload Manuscript Files** | ❌ | ✅ (Own papers) | ❌ | ❌ | Ownership check + draft state check |
| **Submit Revision ($v_{n+1}$)** | ❌ | ✅ (If requested) | ❌ | ❌ | Ownership check + status check |
| **View Review Invitations** | ❌ | ❌ | ✅ (Assigned only) | ❌ | `authorizeEvaluatorAssignment` |
| **Accept / Decline Review** | ❌ | ❌ | ✅ (Assigned only) | ❌ | Assignment ID + Evaluator ID match |
| **Download Blinded Manuscript**| ❌ | ❌ | ✅ (Assigned only) | ✅ | Streaming route + token guard |
| **Submit Evaluation & Scores** | ❌ | ❌ | ✅ (Assigned only) | ❌ | Assignment check + completeness trigger |
| **View Other Reviewer Reviews**| ❌ | ❌ | ❌ (Strictly Blind) | ✅ | Evaluator identity check |
| **Desk Triage (Reject/Review)**| ❌ | ❌ | ❌ | ✅ | `requireRole('ADMIN')` |
| **Assign / Reassign Evaluator**| ❌ | ❌ | ❌ | ✅ | `requireRole('ADMIN')` |
| **Issue Editorial Decision** | ❌ | ❌ | ❌ | ✅ | `requireRole('ADMIN')` |
| **Override Decision** | ❌ | ❌ | ❌ | ✅ | `requireRole('ADMIN')` + reason $\ge 20$ chars |
| **Publish Accepted Paper** | ❌ | ❌ | ❌ | ✅ | `requireRole('ADMIN')` + `status = 'ACCEPTED'` |
| **Unpublish / Retract Paper** | ❌ | ❌ | ❌ | ✅ | `requireRole('ADMIN')` + unpublish reason |
| **View Forensic Audit Logs** | ❌ | ❌ | ❌ | ✅ | `requireRole('ADMIN')` |

---

## 9. Complete Authentication API Specifications

All authentication endpoints are mounted under `/api/v1/auth`.

### 9.1. Endpoints Overview

| Method | Endpoint | Access Role | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/register` | Public | Self-service Author registration |
| `POST` | `/api/v1/auth/login` | Public | Authenticates credentials, returns JWT, sets refresh cookie |
| `POST` | `/api/v1/auth/refresh` | Public (Cookie) | Rotates refresh token, returns new JWT |
| `POST` | `/api/v1/auth/logout` | Authenticated | Revokes current session, clears cookie |
| `POST` | `/api/v1/auth/logout-all` | Authenticated | Revokes all active sessions for current user |
| `GET` | `/api/v1/auth/me` | Authenticated | Returns current authenticated user profile & permissions |
| `POST` | `/api/v1/auth/verify-email` | Public | Validates email verification token |
| `POST` | `/api/v1/auth/resend-verification` | Public | Requests new email verification link (rate-limited) |
| `POST` | `/api/v1/auth/forgot-password` | Public | Requests password reset token via email (rate-limited) |
| `POST` | `/api/v1/auth/reset-password` | Public | Resets password using reset token |
| `POST` | `/api/v1/auth/accept-evaluator-invitation` | Public (Token) | Activates invited evaluator account & sets credentials |
| `POST` | `/api/v1/admin/evaluators/invite` | `ADMIN` | Invites a new evaluator by email |
| `GET` | `/api/v1/admin/evaluators/invitations` | `ADMIN` | Lists pending evaluator invitations |
| `DELETE`| `/api/v1/admin/evaluators/invitations/:id` | `ADMIN` | Cancels a pending evaluator invitation |

---

### 9.2. Detailed Endpoint Contracts

#### 1. `POST /api/v1/auth/register`
- **Role:** Public
- **Rate Limit:** 10 requests / 15 minutes per IP
- **Request Body (Zod):**
  ```json
  {
    "email": "author@university.edu",
    "password": "SecurePassword123!",
    "firstName": "Ada",
    "lastName": "Lovelace",
    "affiliation": "University of Science",
    "department": "Computer Science",
    "country": "United Kingdom",
    "orcid": "0000-0002-1825-0097"
  }
  ```
- **Validation Rules:**
  - `email`: valid email string, max 255 chars, converted to lowercase.
  - `password`: min 12 chars, at least 1 uppercase, 1 lowercase, 1 digit, 1 special character.
  - `firstName`, `lastName`, `affiliation`, `country`: min 2 chars.
  - `orcid`: optional, regex `^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$`.
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "message": "Registration successful. Please verify your email address to submit papers.",
    "data": {
      "userId": "4e049782-de16-41f7-be1f-6bf8b2763b7d",
      "email": "author@university.edu",
      "role": "AUTHOR",
      "isEmailVerified": false
    }
  }
  ```
- **Errors:** `409 Conflict` (`EMAIL_ALREADY_EXISTS`), `400 Bad Request` (`VALIDATION_ERROR`).

---

#### 2. `POST /api/v1/auth/login`
- **Role:** Public
- **Rate Limit:** 5 failed attempts / 15 minutes per IP/email
- **Request Body (Zod):**
  ```json
  {
    "email": "author@university.edu",
    "password": "SecurePassword123!"
  }
  ```
- **Response `200 OK`:**
  *Headers: `Set-Cookie: journal_refresh_token=<token>; HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth; Max-Age=604800`*
  ```json
  {
    "success": true,
    "message": "Login successful.",
    "data": {
      "accessToken": "eyJhbGciOi...",
      "user": {
        "id": "4e049782-de16-41f7-be1f-6bf8b2763b7d",
        "email": "author@university.edu",
        "role": "AUTHOR",
        "isEmailVerified": true,
        "profile": {
          "firstName": "Ada",
          "lastName": "Lovelace",
          "affiliation": "University of Science"
        }
      }
    }
  }
  ```
- **Errors:** `401 Unauthorized` (`INVALID_CREDENTIALS`), `403 Forbidden` (`ACCOUNT_DEACTIVATED`).

---

#### 3. `POST /api/v1/auth/refresh`
- **Role:** Public (Authenticated via `journal_refresh_token` cookie)
- **Headers:** `X-Requested-With: XMLHttpRequest` (Anti-CSRF requirement)
- **Response `200 OK`:**
  *Headers: Rotated `Set-Cookie: journal_refresh_token=<new_token>; HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth; Max-Age=604800`*
  ```json
  {
    "success": true,
    "message": "Session refreshed.",
    "data": {
      "accessToken": "eyJhbGciOi...",
      "user": {
        "id": "4e049782-de16-41f7-be1f-6bf8b2763b7d",
        "email": "author@university.edu",
        "role": "AUTHOR",
        "isEmailVerified": true
      }
    }
  }
  ```
- **Errors:** `401 Unauthorized` (`NO_REFRESH_TOKEN`, `INVALID_OR_REVOKED_REFRESH_TOKEN`, `TOKEN_REUSE_DETECTED`).

---

#### 4. `POST /api/v1/auth/logout`
- **Role:** Authenticated (Any role)
- **Headers:** `Authorization: Bearer <accessToken>`
- **Response `200 OK`:**
  *Headers: `Set-Cookie: journal_refresh_token=; HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth; Max-Age=0`*
  ```json
  {
    "success": true,
    "message": "Logged out successfully."
  }
  ```

---

#### 5. `POST /api/v1/auth/logout-all`
- **Role:** Authenticated (Any role)
- **Behavior:** Revokes all rows in `UserSession` matching `userId = req.user.id`, clears client refresh cookie.
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "message": "All active sessions have been revoked."
  }
  ```

---

#### 6. `GET /api/v1/auth/me`
- **Role:** Authenticated (Any role)
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": {
      "id": "4e049782-de16-41f7-be1f-6bf8b2763b7d",
      "email": "author@university.edu",
      "role": "AUTHOR",
      "isEmailVerified": true,
      "isActive": true,
      "profile": {
        "firstName": "Ada",
        "lastName": "Lovelace",
        "affiliation": "University of Science",
        "department": "Computer Science",
        "country": "United Kingdom",
        "orcid": "0000-0002-1825-0097"
      }
    }
  }
  ```

---

#### 7. `POST /api/v1/auth/verify-email`
- **Role:** Public
- **Request Body (Zod):**
  ```json
  {
    "token": "d748f3e1b7a24c5..."
  }
  ```
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "message": "Email address verified successfully. You may now submit manuscripts."
  }
  ```
- **Errors:** `400 Bad Request` (`INVALID_OR_EXPIRED_TOKEN`).

---

#### 8. `POST /api/v1/auth/resend-verification`
- **Role:** Public
- **Rate Limit:** 3 requests / 15 minutes per IP
- **Request Body (Zod):**
  ```json
  {
    "email": "author@university.edu"
  }
  ```
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "message": "If an unverified account exists for this email address, a verification link has been dispatched."
  }
  ```

---

#### 9. `POST /api/v1/auth/forgot-password`
- **Role:** Public
- **Rate Limit:** 5 requests / 15 minutes per IP
- **Request Body (Zod):**
  ```json
  {
    "email": "user@university.edu"
  }
  ```
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "message": "If an account exists with that email address, a password reset link has been dispatched."
  }
  ```

---

#### 10. `POST /api/v1/auth/reset-password`
- **Role:** Public
- **Request Body (Zod):**
  ```json
  {
    "token": "a1f9e2...",
    "newPassword": "NewStrongPassword2026!"
  }
  ```
- **Validation Rules:**
  - `token`: non-empty string.
  - `newPassword`: min 12 chars, uppercase, lowercase, digit, symbol.
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "message": "Password reset successfully. Please log in with your new password."
  }
  ```
- **Errors:** `400 Bad Request` (`INVALID_OR_EXPIRED_TOKEN`, `PASSWORD_TOO_WEAK`).

---

#### 11. `POST /api/v1/auth/accept-evaluator-invitation`
- **Role:** Public with Valid Invitation Token
- **Request Body (Zod):**
  ```json
  {
    "token": "f48c3b129a...",
    "password": "EvaluatorSecurePass2026!",
    "firstName": "Alan",
    "lastName": "Turing",
    "affiliation": "Institute of Mathematics",
    "country": "United Kingdom",
    "discipline": "Computer Science",
    "specializations": ["Cryptography", "Machine Learning", "Algorithms"]
  }
  ```
- **Validation Rules:**
  - `token`: matches active `InvitationToken` where `purpose = 'EVALUATOR_REGISTRATION'`, `usedAt IS NULL`, `expiresAt > now()`.
  - Registered email is locked to `InvitationToken.email`.
  - Creates `User` with `role = EVALUATOR`, `isEmailVerified = true`.
  - Creates `EvaluatorExpertise` record.
  - Consumes token atomically (`usedAt = now()`).
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "message": "Evaluator account activated successfully. You may now log in.",
    "data": {
      "userId": "uuid",
      "email": "evaluator@institute.ac.uk",
      "role": "EVALUATOR"
    }
  }
  ```
- **Errors:** `400 Bad Request` (`INVITATION_INVALID_OR_EXPIRED`), `409 Conflict` (`ACCOUNT_ALREADY_EXISTS`).

---

#### 12. `POST /api/v1/admin/evaluators/invite`
- **Role:** `ADMIN`
- **Request Body (Zod):**
  ```json
  {
    "email": "evaluator@institute.ac.uk",
    "discipline": "Computer Science",
    "message": "Optional invitation note from Editor-in-Chief"
  }
  ```
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "message": "Evaluator invitation dispatched successfully.",
    "data": {
      "invitationId": "uuid",
      "email": "evaluator@institute.ac.uk",
      "expiresAt": "2026-11-10T10:00:00.000Z"
    }
  }
  ```
- **Errors:** `409 Conflict` (`USER_ALREADY_REGISTERED`, `INVITATION_ALREADY_PENDING`).

---

## 10. Frontend Authentication Architecture & State Management

### 10.1. Technology & State Design
The frontend uses **React 18 + TypeScript + TanStack Query v5 + React Context**:
- **Token Security:** The short-lived `accessToken` is stored **strictly in memory** within the React `AuthContext` state. It is **never** saved to `localStorage`, `sessionStorage`, or unmanaged cookies, eliminating token exfiltration via XSS.
- **Session Persistence:** Handled exclusively by the browser via the `httpOnly` secure `journal_refresh_token` cookie.
- **Silent Refresh on Boot:** When the React app boots, an initialization effect dispatches a silent `POST /api/v1/auth/refresh`. If a valid session cookie exists, the user state is restored seamlessly without prompting for credentials.

### 10.2. Context Interface (`AuthContext`)
```typescript
export interface AuthState {
  user: AuthenticatedUser | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
}

export interface AuthContextType extends AuthState {
  login: (credentials: LoginInput) => Promise<void>;
  logout: () => Promise<void>;
  registerAuthor: (data: RegisterAuthorInput) => Promise<void>;
  refreshSession: () => Promise<boolean>;
}
```

### 10.3. Fetch / API Client Interceptor Architecture
The frontend API client (`apps/web/src/services/api-client.ts`) is configured with an automatic 401 retry interceptor:
```typescript
// Pseudocode interceptor logic
async function fetchWithAuth(url: string, options: RequestInit = {}) {
  // 1. Attach memory access token if present
  let token = authState.accessToken;
  if (token) {
    options.headers = { ...options.headers, Authorization: `Bearer ${token}` };
  }
  options.credentials = 'include'; // Ensure cookies are sent

  let response = await fetch(url, options);

  // 2. If 401 Unauthorized and not already refreshing
  if (response.status === 401 && !url.includes('/auth/login') && !url.includes('/auth/refresh')) {
    const refreshed = await authContext.refreshSession();
    if (refreshed) {
      // Retry original request with new token
      options.headers = { ...options.headers, Authorization: `Bearer ${authContext.accessToken}` };
      response = await fetch(url, options);
    } else {
      // Session dead: force logout
      authContext.logout();
    }
  }

  return response;
}
```

### 10.4. Route Protection Hierarchy (`ProtectedRoute`)
```typescript
interface ProtectedRouteProps {
  allowedRoles?: UserRole[];
  requireVerifiedEmail?: boolean;
}
```
1. **Loading State:** If `isLoading` is true, render a clean academic loading skeleton.
2. **Unauthenticated:** If `!isAuthenticated`, redirect to `/login` preserving `location.pathname` in `state.from`.
3. **Role Mismatch:** If `user.role` is not in `allowedRoles`, redirect to `/unauthorized` (displaying an explanatory 403 Forbidden alert).
4. **Email Verification Guard:** If `requireVerifiedEmail` is true and `!user.isEmailVerified`, display a prominent warning banner with a "Resend Verification Email" action button, disabling paper submission actions.

---

## 11. Security Threat Model

| # | Threat Scenario | Impact | Prevention Strategy | Server-Side Enforcement | Verification Test |
| :- | :--- | :--- | :--- | :--- | :--- |
| **1** | **Brute-Force Credential Stuffing** | Account compromise | Exponential backoff rate limiting on `/login` (max 5 failed attempts/15m). | Express rate limiter backed by IP & email key. | Simulate 6 failed logins; verify 6th returns 429 Too Many Requests. |
| **2** | **Account Enumeration** | Privacy leak of registered researchers | Generic responses on `/forgot-password` and `/resend-verification`. | Controllers return identical 200 OK regardless of user existence. | Query `/forgot-password` with real vs fake email; assert identical JSON response. |
| **3** | **Privilege Escalation** | Attacker registers as ADMIN or EVALUATOR | Enforce strict role assignment in registration controllers; ignore client-provided roles. | Zod schema omits `role`; database write hardcodes `role: 'AUTHOR'`. | Attempt sending `role: 'ADMIN'` in `/register`; verify created account has `AUTHOR`. |
| **4** | **Insecure Password Storage** | Credential breach from DB dump | OWASP Argon2id (64MB memory, 3 iterations, 4 parallelism). | `argon2.hash()` with high-cost parameters; zero plaintext fields. | Verify DB record contains `$argon2id$v=19$m=65536,t=3,p=4$...`. |
| **5** | **Refresh Token Theft** | Persistent session hijacking | Deliver refresh token strictly in `httpOnly`, `Secure`, `SameSite=Strict` cookie. | Browser JavaScript cannot read cookie; path restricted to `/api/v1/auth`. | Inspect cookie headers in HTTP response; verify `HttpOnly; Secure; SameSite=Strict`. |
| **6** | **Refresh Token Replay / Reuse** | Attacker uses an old, rotated refresh token | Immediate detection via `isRevoked = true` check; revokes all sessions in family. | Refresh controller flags reused token, revokes all sessions, writes `AuditLog`. | Present rotated token; assert 401 and all user sessions revoked. |
| **7** | **Session Fixation** | Attacker forces session ID on victim | New session ID and token pair generated upon every login and rotation. | Destroy existing session prior to issuing new credentials. | Verify session ID changes before and after login. |
| **8** | **Cross-Site Request Forgery (CSRF)** | Unauthorized session refresh/logout | `SameSite=Strict` cookies + custom anti-CSRF header requirement. | Reject state-changing cookie requests missing `X-Requested-With` or custom header. | Submit cross-site form post; verify cookie not sent / header rejected. |
| **9** | **XSS Token Theft** | Access token exfiltration | Access token stored only in JavaScript memory; never in `localStorage` or `sessionStorage`. | Frontend architectural discipline; short access token TTL (15m). | Audit React codebase ensuring zero `localStorage.setItem('token')`. |
| **10**| **Evaluator Invitation Abuse** | Attacker alters invited email to self-register | Lock email to `InvitationToken.email`; ignore body email. | Database transaction binds `User.email` strictly to token record. | Send mismatched email in `/accept-evaluator-invitation`; assert rejection or token email used. |
| **11**| **Expired or Reused Tokens** | Replay of verification or reset links | Atomic update of `usedAt = now()`; verify `expiresAt > now()` and `usedAt IS NULL`. | Single-row update inside `prisma.$transaction`. | Re-submit consumed reset token; verify 400 Bad Request. |
| **12**| **Unauthorized Resource Access** | Author accesses other authors' manuscripts | `authorizeResourceOwnership` middleware checks `submittingUserId == req.user.id`. | Database query joins verify ownership before returning record. | Author A requests Paper belonging to Author B; verify 403 Forbidden. |
| **13**| **Disabled Account Access** | Suspended user continues making requests | `requireActiveAccount` middleware checks `User.isActive` on sensitive requests. | Real-time DB lookup or token revocation check. | Deactivate user (`isActive=false`); verify subsequent requests return 403. |
| **14**| **Insecure Logout** | Attacker reuses token after user logs out | Database session marked `isRevoked = true`; cookie cleared with `Max-Age=0`. | Database session revoked; subsequent `/refresh` rejected. | Logout; then call `/refresh` with old cookie; verify 401 Unauthorized. |
| **15**| **Email Verification Bypass** | Author submits paper without verification | `requireVerifiedEmail` guard on `POST /api/v1/papers`. | Service verifies `submittingUser.isEmailVerified === true`. | Unverified author creates submission; verify 403 Forbidden. |

---

## 12. Required Testing Architecture & Test Matrix

An automated test suite (`apps/api/tests/auth.test.ts`) will be implemented using Vitest, Supertest, and a dedicated PostgreSQL database container (`journal_test_db`).

### Test Matrix (24 Required Test Scenarios):

1. **Author Registration:** Successfully registers author, stores Argon2id hash, creates `AuthorProfile`, creates `AuthToken` (email verification).
2. **Duplicate Email Registration:** Rejects duplicate email registration with `409 Conflict`.
3. **Registration Role Tampering:** Rejects or strips client-supplied `role: 'ADMIN'` during registration.
4. **Email Verification Success:** Validates token, sets `isEmailVerified = true`, marks token `usedAt = now()`.
5. **Expired Email Verification Token:** Rejects verification with expired token (`expiresAt < now()`).
6. **Reused Email Verification Token:** Rejects verification with already-used token (`usedAt IS NOT NULL`).
7. **Author Login Success:** Validates credentials, returns short-lived JWT, sets `httpOnly` secure refresh cookie.
8. **Invalid Credentials Login:** Rejects incorrect password with `401 Unauthorized`.
9. **Disabled Account Login:** Rejects login for deactivated account (`isActive = false`) with `403 Forbidden`.
10. **Evaluator Invitation Dispatch:** Admin generates single-use token, inserts `InvitationToken`.
11. **Evaluator Invitation Acceptance:** Validates token, creates `EVALUATOR` account with locked email, consumes token.
12. **Expired Evaluator Invitation:** Rejects acceptance when invitation token is expired.
13. **Reused Evaluator Invitation:** Rejects acceptance when invitation token has already been consumed.
14. **Unauthorized Evaluator Registration:** Rejects any evaluator registration attempt without valid token.
15. **Unauthorized Admin Registration:** Confirms zero public endpoint exists for Admin registration.
16. **Admin Login:** Admin authenticates, receives JWT with `role: 'ADMIN'`.
17. **Role Boundary Enforcement:** Rejects Author accessing Admin endpoints with `403 Forbidden`.
18. **Resource Ownership Enforcement:** Rejects Author accessing another author's draft manuscript.
19. **Session Creation & Refresh:** Validates refresh cookie, issues new JWT and rotated refresh cookie.
20. **Refresh Token Reuse Detection:** Replaying a previously rotated refresh token invalidates all user sessions and triggers audit alert.
21. **Single Logout:** Revokes current session, clears cookie, prevents subsequent refresh.
22. **Logout-All:** Revokes all sessions for user across all devices.
23. **Forgot & Reset Password Workflow:** Dispatches reset token, validates token, updates password with Argon2id, revokes existing sessions.
24. **Login Rate Limiting:** Enforces IP/email backoff after 5 consecutive failed attempts.

---

## 13. Database Gap Analysis & Proposed Phase 3B Additive Schema

### 13.1. Identified Schema Gaps:
1. **User Model:**
   - Missing `emailVerifiedAt: DateTime? @db.Timestamptz` to record exact verification timestamp.
2. **UserSession Model:**
   - Existing schema has `id`, `userId`, `refreshTokenHash`, `ipAddress`, `userAgent`, `isRevoked`, `expiresAt`, `createdAt`.
   - **Gap:** To provide bulletproof session family tracking and token chain linkage during rotation, add `familyId: String @db.VarChar(36)` and `replacedBySessionId: String? @db.VarChar(36)`.
3. **Email Verification & Password Reset Tokens:**
   - Existing schema contains `InvitationToken` (strictly for Evaluators).
   - Attempting to overload `InvitationToken` for user email verification or password reset violates domain boundaries and risks severe relational leakage.
   - **Resolution:** Add a dedicated, normalized `AuthToken` entity.

### 13.2. Proposed Additive Schema for Phase 3B:

```prisma
enum AuthTokenType {
  EMAIL_VERIFICATION
  PASSWORD_RESET
}

model AuthToken {
  id        String        @id @default(uuid()) @db.VarChar(36)
  userId    String        @db.VarChar(36)
  user      User          @relation(fields: [userId], references: [id], onDelete: Cascade)
  type      AuthTokenType
  tokenHash String        @unique @db.VarChar(255)
  expiresAt DateTime      @db.Timestamptz
  usedAt    DateTime?     @db.Timestamptz
  createdAt DateTime      @default(now()) @db.Timestamptz

  @@index([userId, type])
}
```

*This addition is completely non-destructive, strictly additive, and maintains full backward compatibility with Phase 1 and Phase 2 migrations.*

---

## 14. Phase 3 Step-by-Step Implementation Breakdown

| Stage | Focus & Deliverables | Dependencies | Acceptance Criteria |
| :--- | :--- | :--- | :--- |
| **Phase 3B** | **Database Additions for Auth**<br/>• Prisma schema addition: `AuthToken` model, `emailVerifiedAt` on `User`, `familyId` & `replacedBySessionId` on `UserSession`<br/>• Migration `20261105095500_auth_database_additions` deployed cleanly to `journal_db` and `journal_test_db`<br/>• 29 passing database tests | Phase 2B.1 | ✅ **COMPLETED & VERIFIED.** All schema additions, check constraints, backfill safety, and 29 database tests passing. |
| **Phase 3C** | **Backend Core Auth Services & APIs**<br/>• Install `jsonwebtoken`, `cookie-parser`<br/>• Implement `password.service.ts` & `token.service.ts`<br/>• Implement `/register`, `/login`, `/refresh`, `/logout`, `/me`<br/>• Implement `authenticate` & `authorizeRole` middlewares | Phase 3B | ✅ **COMPLETED & VERIFIED.** 24/24 integration tests passing in `tests/auth.test.ts`. |
| **Phase 3D** | **Email Verification & Token Consumption**<br/>• Strategy Pattern `EmailService` (`console`, `memory`, `smtp`)<br/>• Responsive HTML and plain-text templates<br/>• Implement `/verify-email` & `/resend-verification` endpoints<br/>• 256-bit single-use `AuthToken` lifecycle & atomic SQL consumption<br/>• Anti-enumeration bounded timing & rate limiting | Phase 3C | ✅ **COMPLETED & VERIFIED.** 18/18 integration tests passing in `tests/email-verification.test.ts`. |
| **Phase 3E** | **Evaluator Invitations & Password Recovery**<br/>• Evaluator invitation tokens & `/admin/evaluators/invite`<br/>• `/invitations/accept` evaluator account activation<br/>• `/forgot-password`, `/reset-password`<br/>• `/logout-all` universal session invalidation<br/>• Implementation plans designed in `docs/EVALUATOR_INVITATION_IMPLEMENTATION_PLAN.md`, `docs/PASSWORD_RECOVERY_IMPLEMENTATION_PLAN.md`, and `docs/LOGOUT_ALL_IMPLEMENTATION_PLAN.md` | Phase 3D | ⏳ **Phase 3E-A Planning Completed.** Awaiting owner approval for Phase 3E-B implementation. |
| **Phase 3F** | **Frontend Auth Interfaces & Protected Routes**<br/>• `AuthContext` with memory token storage & silent refresh<br/>• Login, Register, Verify Email, Forgot/Reset Password, Accept Invite views<br/>• `ProtectedRoute` with role and email verification guards | Phase 3E | Frontend seamlessly restores session, handles 401 retry, redirects unauthorized roles. |
| **Phase 3G** | **Security Verification & Automated Testing**<br/>• Implement all 24 automated tests in `apps/api/tests/auth.test.ts`<br/>• Rate limiting and threat model verification | Phase 3F | All 24 tests pass; lint, typecheck, format, and build verify clean. |

---

## 15. Unresolved Decisions & Risk Matrix

| Decision / Risk | Options Considered | Recommended Decision | Rationale |
| :--- | :--- | :--- | :--- |
| **Refresh Token Delivery** | A. Response JSON body<br/>B. `httpOnly` secure cookie | **Option B: `httpOnly` Cookie** | Protects refresh tokens from malicious JavaScript and XSS exfiltration. |
| **Token Reuse Detection Mechanism** | A. Single session row in-place overwrite<br/>B. Session chain with `familyId` & revoked rows | **Option B: Session Chain with `familyId`** | Overwriting destroys history, making it impossible to distinguish a reused token from an invalid one. |
| **Token Table Architecture** | A. Overload `InvitationToken` for all tokens<br/>B. Create dedicated `AuthToken` entity | **Option B: Dedicated `AuthToken` Entity** | Prevents architectural corruption and mixing external email invitations with internal user account tokens. |
| **Duplicate Email Response** | A. Return generic message (anti-enumeration)<br/>B. Return 409 Conflict | **Option B for Register / Option A for Reset** | Authors registering need immediate feedback that their email is registered; password reset must protect anonymity. |


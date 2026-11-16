# Phase 3C-A — Backend Core Authentication Implementation Plan
# Professional Journal Submission, Peer Review & Publication Management System

> **Document Version:** 1.1.0  
> **Status:** Implemented & Verified (Phase 3C-B Complete - 24 / 24 Tests Passing)  
> **Classification:** Security Architecture & Technical Implementation Plan  
> **Dependencies:** Phase 3B Completed (`AuthToken`, `familyId`, `replacedBySessionId`, `emailVerifiedAt` deployed)

---

## 1. Executive Summary & Objective

The objective of **Phase 3C** is to construct the authoritative, production-grade core backend authentication and authorization subsystem. Phase 3C implements:
1. Reusable **Argon2id** password hashing and constant-time verification service.
2. Cryptographic **JWT Access Token Service** (HS256, 15m TTL, strictly validated claims: `sub`, `email`, `role`, `sid`, `isEmailVerified`, `iss`, `aud`).
3. Database-backed **Session Service** with high-entropy 256-bit refresh tokens, SHA-256 hash storage, session family lineage tracking, and atomic conditional rotation with replay detection.
4. Core authentication REST endpoints under `/api/v1/auth`:
   - `POST /register` (Public Author self-registration with transactional AuthorProfile)
   - `POST /login` (Universal login with HttpOnly secure cookie issuance)
   - `POST /refresh` (Atomic conditional token rotation and replay breach detection)
   - `POST /logout` (Current session revocation and cookie clearing)
   - `GET /me` (Sanitized profile retrieval backed by active session verification)
5. Authoritative backend Express middleware chain:
   - `authenticate`
   - `authorizeRole`
   - `requireActiveAccount`
   - `requireVerifiedEmail`

---

## 2. Existing Infrastructure Findings & Verification

A live inspection of the development database (`journal_db`), integration test database (`journal_test_db`), and application codebase confirms that all Phase 3B database structures are active:

| Subsystem / Model | Verified State in Codebase & Database | Readiness for Phase 3C |
| :--- | :--- | :--- |
| **`journal_db` Status** | 3 migrations applied (`20261103042624_init`, `20261103051000_harden`, `20261105095500_auth`). Schema up to date. | ✅ Ready |
| **`journal_test_db` Status** | 3 migrations applied. 32 automated tests passing. Schema up to date. | ✅ Ready |
| **`User` Entity** | Includes `emailVerifiedAt: DateTime?` and check constraint `chk_user_email_verified_consistency`. Administrator record (`admin@journal.org`) preserved with legacy `NULL` timestamp. | ✅ Ready |
| **`UserSession` Entity** | Includes `familyId: VARCHAR(36) NOT NULL`, unique `replacedBySessionId`, unique `refreshTokenHash`, and check constraint `chk_session_not_self_replacing`. | ✅ Ready |
| **`AuthToken` Entity** | Dedicated table for single-use cryptographic token hashes (`EMAIL_VERIFICATION`, `PASSWORD_RESET`). | ✅ Ready |
| **Password Hashing** | `argon2` v0.45.2 installed; used in CLI scripts with 64MB RAM, 3 iterations, 4 parallelism. | ⚠️ Needs extraction into reusable service |
| **JWT Library** | Not yet installed in `apps/api/package.json`. | ⚠️ Requires `jsonwebtoken` & `@types/jsonwebtoken` in Phase 3C-B |
| **Cookie Parsing** | Not yet installed in `apps/api/package.json`. | ⚠️ Requires `cookie-parser` & `@types/cookie-parser` in Phase 3C-B |
| **Rate Limiting** | Not yet installed in `apps/api/package.json`. | ⚠️ Requires `express-rate-limit` in Phase 3C-B |
| **CORS Policy** | `apps/api/src/app.ts` locks to `origin: env.CORS_ORIGIN`, `credentials: true`. | ✅ Ready |

---

## 3. Required Package Dependencies (Phase 3C-B Installation Plan)

To implement Phase 3C without bloated dependencies:

```json
{
  "dependencies": {
    "cookie-parser": "^1.4.7",
    "express-rate-limit": "^7.4.1",
    "jsonwebtoken": "^9.0.2"
  },
  "devDependencies": {
    "@types/cookie-parser": "^1.4.7",
    "@types/jsonwebtoken": "^9.0.7"
  }
}
```

---

## 4. Environment Configuration Updates

In Phase 3C-B, `apps/api/src/config/env.ts` will be updated to validate authentication secrets:

```typescript
const envSchema = z.object({
  PORT: z.coerce.number().default(5001),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().default('postgresql://sanjais@localhost:5432/journal_db?schema=public'),
  STORAGE_DIR: z.string().default(path.resolve(process.cwd(), '../../storage')),

  // Phase 3C Authentication Secrets & Configurations
  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'JWT_ACCESS_SECRET must contain at least 32 characters of high-entropy secret')
    .default('dev_jwt_access_secret_super_secure_32_characters_minimum!#'),
  JWT_ISSUER: z.string().default('journal-management-system'),
  JWT_AUDIENCE: z.string().default('journal-web-client'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(7),
  ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().default(15),
});
```

---

## 5. Core Authentication Services Architecture

The authentication architecture is decoupled into focused, single-responsibility services:

```mermaid
graph TD
    subgraph ControllerLayer [Express Routing & Controllers]
        AuthController["auth.controller.ts"]
    end

    subgraph ServiceLayer [Domain Authentication Services]
        AuthService["auth.service.ts (Coordinator)"]
        PasswordService["password.service.ts"]
        TokenService["token.service.ts"]
        SessionService["session.service.ts"]
    end

    subgraph DataLayer [Repository & Database]
        AuthRepository["auth.repository.ts"]
        PrismaClient[("PostgreSQL / Prisma Client")]
    end

    AuthController --> AuthService
    AuthService --> PasswordService
    AuthService --> TokenService
    AuthService --> SessionService
    AuthService --> AuthRepository
    SessionService --> AuthRepository
    AuthRepository --> PrismaClient
```

### 5.1. Password Service (`password.service.ts`)
- **Hashing Function:**
  ```typescript
  async hashPassword(plaintext: string): Promise<string> {
    return await argon2.hash(plaintext, {
      type: argon2.argon2id,
      memoryCost: 65536, // 64 MB
      timeCost: 3,       // 3 iterations
      parallelism: 4,    // 4 lanes
    });
  }
  ```
- **Verification Function:**
  ```typescript
  async verifyPassword(hash: string, candidate: string): Promise<boolean> {
    return await argon2.verify(hash, candidate); // Constant-time verification
  }
  ```
- **Policy Validation:**
  - Length $\ge 12$ characters.
  - Upper (`/[A-Z]/`), lower (`/[a-z]/`), digit (`/[0-9]/`), special symbol (`/[^A-Za-z0-9]/`).
  - Zero password logging in logs, errors, or audit details.

### 5.2. JWT Token Service (`token.service.ts`)
- **Algorithm:** HMAC-SHA256 (`HS256`).
- **Access Token TTL:** 15 minutes (`15m`).
- **Payload Claims Structure:**
  ```typescript
  export interface AccessTokenClaims {
    sub: string;             // User ID (UUIDv4)
    email: string;           // Normalized lowercase email
    role: UserRole;          // AUTHOR | EVALUATOR | ADMIN
    sid: string;             // UserSession ID (UUIDv4)
    isEmailVerified: boolean;
    iss: string;             // Issuer: 'journal-management-system'
    aud: string;             // Audience: 'journal-web-client'
    iat: number;             // Issued at (epoch seconds)
    exp: number;             // Expiry (epoch seconds)
  }
  ```
- **Verification Guarantee:** Throws typed `AppError` (`401 UNAUTHORIZED`, `TOKEN_EXPIRED` or `INVALID_TOKEN`) upon signature mismatch, expiration, or invalid issuer/audience.

### 5.3. Session Service (`session.service.ts`)
- **Refresh Token Generation:**
  $$\text{rawToken} = \text{crypto.randomBytes}(32).\text{toString}('hex') \quad (256\text{ bits entropy})$$
  $$\text{tokenHash} = \text{crypto.createHash}('sha256').\text{update}(\text{rawToken}).\text{digest}('hex')$$
- **Session Family Initialization:** On initial login, generates a new `familyId = crypto.randomUUID()`.
- **Atomic Conditional Rotation Protocol:**
  ```typescript
  async rotateSession(oldSessionId: string, clientIp?: string, userAgent?: string): Promise<{ newRawToken: string; newSession: UserSession }> {
    return await prisma.$transaction(async (tx) => {
      // 1. Fetch predecessor session
      const predecessor = await tx.userSession.findUnique({ where: { id: oldSessionId } });
      if (!predecessor || predecessor.isRevoked || predecessor.expiresAt < new Date()) {
        throw new AppError('Invalid session for rotation', HttpStatus.UNAUTHORIZED, 'INVALID_SESSION');
      }

      // 2. Generate successor credentials
      const newRawToken = crypto.randomBytes(32).toString('hex');
      const newHash = crypto.createHash('sha256').update(newRawToken).digest('hex');

      // 3. Create successor session in the same family
      const successor = await tx.userSession.create({
        data: {
          userId: predecessor.userId,
          refreshTokenHash: newHash,
          familyId: predecessor.familyId,
          ipAddress: clientIp,
          userAgent: userAgent,
          expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86400000),
          isRevoked: false,
        },
      });

      // 4. Atomically conditionally revoke predecessor
      const updateResult = await tx.userSession.updateMany({
        where: {
          id: oldSessionId,
          isRevoked: false,
          replacedBySessionId: null, // Ensure not previously rotated
        },
        data: {
          isRevoked: true,
          replacedBySessionId: successor.id,
        },
      });

      // 5. Enforce exactly one row affected
      if (updateResult.count !== 1) {
        throw new AppError('Concurrent rotation conflict detected', HttpStatus.UNAUTHORIZED, 'CONCURRENT_ROTATION_CONFLICT');
      }

      return { newRawToken, newSession: successor };
    });
  }
  ```
- **Token Reuse Detection & Full Family Invalidation:**
  - If a presented refresh token hash matches a session where `isRevoked = true`:
    ```typescript
    await prisma.$transaction([
      prisma.userSession.updateMany({
        where: { familyId: compromisedSession.familyId },
        data: { isRevoked: true },
      }),
      prisma.auditLog.create({
        data: {
          userId: compromisedSession.userId,
          userRole: 'SYSTEM',
          action: 'SECURITY_ALERT_TOKEN_REUSE',
          entityType: 'UserSession',
          entityId: compromisedSession.id,
          details: { familyId: compromisedSession.familyId, detectedAt: new Date() },
        },
      }),
    ]);
    ```
  - Clears refresh cookie and immediately rejects request with `401 TOKEN_REUSE_DETECTED`.

---

## 6. Authentication API Endpoint Contracts (`/api/v1/auth`)

### 6.1. `POST /api/v1/auth/register`
- **Role:** Public (No authentication required)
- **Rate Limit:** Max 10 requests / 15 minutes per IP
- **Request Body (Zod):**
  ```json
  {
    "email": "author@university.edu",
    "password": "SecureAuthorPass2026!#",
    "firstName": "Ada",
    "lastName": "Lovelace",
    "affiliation": "University of Science",
    "department": "Computer Science",
    "country": "United Kingdom",
    "orcid": "0000-0002-1825-0097"
  }
  ```
- **Validation Rules:**
  - `email`: Normalized lowercase, valid email, trimmed.
  - `password`: Validates 12-char strong password policy.
  - `firstName`, `lastName`, `affiliation`, `country`: Min 2 chars.
  - `role`: Ignored/omitted. Hardcoded to `AUTHOR`.
- **Database Transaction:**
  - Creates `User` with `role: 'AUTHOR'`, `isEmailVerified: false`, `emailVerifiedAt: null`.
  - Creates linked `AuthorProfile`.
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "message": "Registration successful. Please verify your email address to submit manuscripts.",
    "data": {
      "id": "uuid-user-id",
      "email": "author@university.edu",
      "role": "AUTHOR",
      "isEmailVerified": false
    }
  }
  ```
- **Error Codes:** `409 Conflict` (`EMAIL_ALREADY_EXISTS`), `422 Unprocessable Entity` (`VALIDATION_ERROR`).

---

### 6.2. `POST /api/v1/auth/login`
- **Role:** Public
- **Rate Limit:** Max 5 failed attempts / 15 minutes per IP/email
- **Request Body (Zod):**
  ```json
  {
    "email": "author@university.edu",
    "password": "SecureAuthorPass2026!#"
  }
  ```
- **Execution:**
  1. Locates user by normalized lowercase email.
  2. If user does not exist or password fails: return `401 Unauthorized` (`INVALID_CREDENTIALS`, "Invalid email or password"). Generic message prevents account enumeration.
  3. If `user.isActive === false`: return `403 Forbidden` (`ACCOUNT_DEACTIVATED`, "Account deactivated.").
  4. Generates refresh token and inserts initial `UserSession` (`familyId = uuid`).
  5. Generates 15-minute JWT access token.
  6. Sets `journal_refresh_token` cookie.
- **Response Headers:**
  `Set-Cookie: journal_refresh_token=<token>; HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth; Max-Age=604800`
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "message": "Login successful.",
    "data": {
      "accessToken": "eyJhbGciOi...",
      "user": {
        "id": "uuid-user-id",
        "email": "author@university.edu",
        "role": "AUTHOR",
        "isEmailVerified": false,
        "name": "Ada Lovelace"
      }
    }
  }
  ```

---

### 6.3. `POST /api/v1/auth/refresh`
- **Role:** Public (Authenticated via `journal_refresh_token` cookie)
- **Security Check:** Verifies header `X-Requested-With: XMLHttpRequest` and exact `Origin === env.CORS_ORIGIN`.
- **Execution:**
  1. Extracts cookie `journal_refresh_token`.
  2. Computes SHA-256 hash and executes `sessionService.rotateSession(...)`.
  3. If reuse detected: revokes family, clears cookie, returns `401 TOKEN_REUSE_DETECTED`.
  4. Queries user from database to ensure `isActive === true` and fetch latest `role` and `isEmailVerified`.
  5. Generates new access token with `sid = newSession.id`.
  6. Sets new rotated refresh cookie.
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "message": "Session refreshed.",
    "data": {
      "accessToken": "eyJhbGciOi...",
      "user": {
        "id": "uuid-user-id",
        "email": "author@university.edu",
        "role": "AUTHOR",
        "isEmailVerified": false
      }
    }
  }
  ```
- **Error Codes:** `401 Unauthorized` (`NO_REFRESH_TOKEN`, `INVALID_SESSION`, `TOKEN_REUSE_DETECTED`, `SESSION_EXPIRED`), `403 Forbidden` (`ACCOUNT_DEACTIVATED`).

---

### 6.4. `POST /api/v1/auth/logout`
- **Role:** Authenticated (Any role) or Cookie Present
- **Execution:**
  1. Revokes the session matching incoming refresh token or authenticated JWT `sid`.
  2. Clears `journal_refresh_token` cookie (`maxAge: 0`, `expires: new Date(0)`).
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "message": "Logged out successfully."
  }
  ```

---

### 6.5. `GET /api/v1/auth/me`
- **Role:** Authenticated via `authenticate` middleware
- **Execution:**
  1. Extracts authenticated user context from `req.user`.
  2. Queries user and active profile (`authorProfile` or `evaluatorExpertise`) from database.
  3. Confirms user is active and session has not been revoked.
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": {
      "id": "uuid-user-id",
      "email": "author@university.edu",
      "role": "AUTHOR",
      "isEmailVerified": false,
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

## 7. Authentication Middleware Architecture

```mermaid
graph LR
    Req[Incoming HTTP Request] --> M1["authenticate<br/>1. Verifies Bearer JWT signature<br/>2. Verifies UserSession is active in DB<br/>3. Verifies User.isActive in DB<br/>4. Attaches req.user"]
    M1 --> M2["authorizeRole('ADMIN' | 'EVALUATOR' | 'AUTHOR')<br/>Authoritative DB role check"]
    M2 --> M3["requireActiveAccount<br/>Guards against runtime deactivation"]
    M3 --> M4["requireVerifiedEmail<br/>Guards manuscript submissions"]
    M4 --> Controller[Route Controller Handler]
```

### 7.1. Strongly Typed Express Request Context
```typescript
declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        email: string;
        role: UserRole;
        sessionId: string;
        isEmailVerified: boolean;
      };
    }
  }
}
```

### 7.2. Middleware Specifications
1. **`authenticate` (`apps/api/src/middlewares/authenticate.ts`):**
   - Extracts `Bearer <token>` from `Authorization` header.
   - Decodes and verifies JWT signature, issuer, audience, and expiration via `tokenService.verifyAccessToken(token)`.
   - **Database-Backed Session Check:** Queries `UserSession` by `id: claims.sid`. Rejects if session does not exist, `isRevoked === true`, or `expiresAt < now()`.
   - **Database-Backed User Check:** Queries `User` by `id: claims.sub`. Rejects if user does not exist or `isActive === false`.
   - Attaches `req.user = { id: user.id, email: user.email, role: user.role, sessionId: session.id, isEmailVerified: user.isEmailVerified }`.
2. **`authorizeRole(...allowedRoles: UserRole[])` (`apps/api/src/middlewares/authorize-role.ts`):**
   - Verifies `allowedRoles.includes(req.user.role)`.
   - Throws `AppError('Insufficient permissions for this resource', HttpStatus.FORBIDDEN, ErrorCode.FORBIDDEN)` if role mismatch.
3. **`requireActiveAccount` (`apps/api/src/middlewares/require-active-account.ts`):**
   - Confirms `req.user` account status is active.
4. **`requireVerifiedEmail` (`apps/api/src/middlewares/require-verified-email.ts`):**
   - Verifies `req.user.isEmailVerified === true`.
   - If false, throws `AppError('Email verification required before performing this action', HttpStatus.FORBIDDEN, 'EMAIL_VERIFICATION_REQUIRED')`.

---

## 8. Security Architecture & Threat Mitigations

| Threat Vector | Mitigation Strategy & Implementation in Phase 3C |
| :--- | :--- |
| **XSS Token Exfiltration** | Access token is stored **strictly in JavaScript memory**; Refresh token is stored in an `httpOnly`, `Secure`, `SameSite=Strict` cookie inaccessible to browser scripts. |
| **CSRF on State-Changing Cookie Endpoints** | State-changing routes (`/refresh`, `/logout`) require custom header `X-Requested-With: XMLHttpRequest` and validate that request `Origin === env.CORS_ORIGIN`. |
| **Refresh Token Replay / Theft** | Refresh Token Rotation (RTR). An already-rotated token replay immediately triggers revocation of all sessions in `familyId` and logs a forensic `AuditLog` security alert. |
| **Brute-Force Credential Stuffing** | `express-rate-limit` rate limiters on `/login` (5 failed attempts / 15m) and `/register` (10 / 15m). |
| **Account Enumeration** | `/login` returns generic `"Invalid email or password"` for nonexistent emails and incorrect passwords alike. |
| **Privilege Escalation** | Registration hardcodes `role: 'AUTHOR'`. Client-supplied role parameters are discarded. |
| **Insecure Password Storage** | Argon2id with OWASP-recommended cost ($64\text{MB}$ memory, 3 iterations, 4 parallelism). Passwords and hashes are never logged. |
| **Distributed Multi-Instance Rate Limiting** | **Documented Limitation:** In-memory rate limiting operates per Node.js process (adequate for single-node development, testing, and staging). For clustered/multi-instance production deployments, the rate limiter must be backed by a distributed Redis store (`rate-limit-redis`) to prevent counter bifurcation across pods. |

---

## 9. Implementation File Structure for Phase 3C-B

```
apps/api/src/
├── config/
│   └── env.ts                      # Updated with JWT secrets & session config
├── constants/
│   └── http.constants.ts           # Updated with auth-specific error codes
├── middlewares/
│   ├── authenticate.ts             # JWT extraction & DB session verification
│   ├── authorize-role.ts           # RBAC role boundary enforcement
│   ├── require-active-account.ts   # Account suspension guard
│   └── require-verified-email.ts   # Verification guard for submission actions
├── modules/
│   └── auth/
│       ├── auth.controller.ts      # HTTP handlers for register, login, refresh, logout, me
│       ├── auth.repository.ts      # Direct Prisma queries for User, Session, Profile
│       ├── auth.routes.ts          # Express router mounting auth endpoints
│       ├── auth.service.ts         # Authentication business logic & orchestration
│       ├── auth.validation.ts      # Zod request validation schemas
│       ├── password.service.ts     # Reusable Argon2id hashing & policy validation
│       ├── session.service.ts      # Refresh token rotation, replay detection, families
│       └── token.service.ts        # JWT generation, claim parsing, signature verification
├── utils/
│   └── cookie.util.ts              # Cookie generation and clearing helper
├── routes/
│   └── index.ts                    # Mounts apiRouter.use('/auth', authRoutes)
└── app.ts                          # Attaches cookie-parser and rate limiter
```

---

## 10. Comprehensive Backend Testing Plan (19 Scenarios)

File: `apps/api/tests/auth.test.ts` (using Vitest, Supertest, and isolated `journal_test_db`):

| # | Test Assertion | Scenario & Expected Behavior |
| :- | :--- | :--- |
| **1** | **Author Registration Success** | `POST /register` with valid input creates User (AUTHOR) and AuthorProfile. Returns 201 with sanitized user. |
| **2** | **Duplicate Registration Rejection** | `POST /register` with existing email returns `409 Conflict` (`EMAIL_ALREADY_EXISTS`). |
| **3** | **Role Tampering Rejection** | `POST /register` with body containing `role: 'ADMIN'` creates user with `AUTHOR`. |
| **4** | **Author Login Success** | `POST /login` with valid author credentials returns 200, JWT access token, and sets `journal_refresh_token` cookie. |
| **5** | **Invalid Password Rejection** | `POST /login` with wrong password returns `401 Unauthorized` (`INVALID_CREDENTIALS`). |
| **6** | **Nonexistent Email Rejection** | `POST /login` with non-registered email returns identical `401 Unauthorized` (`INVALID_CREDENTIALS`). |
| **7** | **Disabled Account Rejection** | `POST /login` for account with `isActive = false` returns `403 Forbidden` (`ACCOUNT_DEACTIVATED`). |
| **8** | **Session Refresh & Token Rotation** | `POST /refresh` with valid cookie issues new access token, marks old session revoked, and issues rotated cookie. |
| **9** | **Token Reuse Detection & Family Invalidation** | Replaying an already-rotated refresh token revokes all sessions in `familyId`, logs audit alert, and returns 401. |
| **10**| **Refresh Missing Cookie Rejection** | `POST /refresh` without cookie returns `401 Unauthorized` (`NO_REFRESH_TOKEN`). |
| **11**| **Refresh Expired Session Rejection** | `POST /refresh` with expired session cookie clears cookie and returns `401 Unauthorized` (`SESSION_EXPIRED`). |
| **12**| **Single Logout** | `POST /logout` revokes current session and clears `journal_refresh_token` cookie. |
| **13**| **Logout Follow-Up Refresh Rejection** | Calling `POST /refresh` after logout is rejected with 401. |
| **14**| **`GET /me` Profile Retrieval** | `GET /me` with valid Bearer token returns 200 and sanitized user profile. |
| **15**| **`GET /me` Expired Token Rejection** | `GET /me` with expired JWT returns `401 Unauthorized` (`TOKEN_EXPIRED`). |
| **16**| **`GET /me` Invalid Signature Rejection** | `GET /me` with forged/tampered JWT returns `401 Unauthorized` (`INVALID_TOKEN`). |
| **17**| **`GET /me` Wrong Issuer/Audience** | `GET /me` with JWT issued for different aud/iss returns `401 Unauthorized`. |
| **18**| **Role Authorization Boundary** | Route guarded with `authorizeRole('ADMIN')` rejects an authenticated `AUTHOR` with `403 Forbidden`. |
| **19**| **Login Rate Limiter Enforcement** | 6th consecutive failed login attempt within 15 minutes returns `429 Too Many Requests`. |

---

## 11. Acceptance Criteria for Phase 3C

1. Public registration creates strictly `AUTHOR` accounts with unverified status (`isEmailVerified = false`).
2. Login authenticates valid accounts, sets an `httpOnly`, `Secure`, `SameSite=Strict` cookie, and returns a 15-minute JWT access token.
3. Refreshing rotates the refresh token atomically using conditional database updates; presenting an already-rotated token invalidates all sessions in that family.
4. Logout revokes the active session and clears the cookie.
5. `GET /me` returns sanitized user information only when both JWT and database session are active.
6. Middleware chain authoritatively enforces database account status and roles.
7. All 19 integration tests pass with zero failures.
8. Full monorepo validation passes (`lint`, `typecheck`, `test`, `build`).

---

## 12. Protocol Stop & Confirmation

The Phase 3C-A implementation plan is complete. In strict adherence to Step 11 of the Antigravity Agent Execution Protocol, no application code has been written and development is halted.

**Awaiting project-owner approval to begin Phase 3C-B (Backend Core Authentication Implementation).**


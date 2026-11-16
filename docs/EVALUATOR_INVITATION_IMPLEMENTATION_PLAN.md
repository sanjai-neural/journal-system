# Phase 3E — Evaluator Invitation & Acceptance Implementation Plan
# Professional Journal Submission, Peer Review & Publication Management System

> **Document Version:** 1.1.0  
> **Status:** Architectural Blueprint & Specification (Revised Phase 3E-A Planning)  
> **Classification:** Security Architecture & Technical Implementation Plan  
> **Dependencies:** Phase 3D-B Completed & Verified (74 / 74 Tests Passing Across Monorepo)  
> **Scope:** Evaluator Onboarding Workflow, Token Lifecycle, Double-Blind Integrity, Role Protection, and Audit Logging

---

## 1. Executive Summary & Architectural North Star

In scholarly publishing, academic peer-review integrity requires that evaluator (reviewer) credentials cannot be registered via open public self-service. The system constitution (**AGENTS.md**, Rule 2) strictly mandates:

> **Invite-Only Evaluators:** Evaluator accounts cannot be registered publicly. Evaluators can only be invited by an Admin through a secure, single-use invite token. Initial accounts and assignments must be tied to the invited academic identity.

The primary objective of **Phase 3E — Evaluator Invitation Architecture** is to establish an end-to-end, cryptographically verified evaluator onboarding and invitation acceptance workflow that:
1. **Prevents Public Registration:** Rejects any unauthorized attempts to create accounts with `role: EVALUATOR`.
2. **Restricts Invitation Authority:** Confines invitation issuance strictly to system administrators (`ADMIN`).
3. **Guarantees Identity Immutability:** Binds the invitation strictly to the recipient's academic email address; the accepting client cannot substitute or alter the email.
4. **Enforces Single-Use Cryptographic Tokens:** Utilizes 256 bits of cryptographic entropy, persists tokens exclusively as SHA-256 hashes with a 7-day TTL, and atomically consumes tokens to eliminate race conditions and replay vulnerabilities.
5. **Maintains Double-Blind Peer Review Confidentiality:** Ensures evaluator profile creation is decoupled from any author disclosures.
6. **Produces an Immutable Audit Trail:** Appends forensic audit logs for every invitation, acceptance, decline, and administrative revocation.

---

## 2. Existing Infrastructure Inspection & Source of Truth

An inspection of the existing Phase 3D-B codebase reveals the exact state of models, services, and middlewares:

| Component / File | Verified Codebase State | Phase 3E Applicability |
| :--- | :--- | :--- |
| **`User` Model** | `role: UserRole @default(AUTHOR)`, `email: String @unique`, `isEmailVerified: Boolean`, `isActive: Boolean`. Single scalar enum value. | Target entity for evaluator account activation. |
| **`InvitationToken` Model** | `id`, `email`, `tokenHash` (unique), `purpose`, `assignmentId` (nullable), `expiresAt`, `usedAt`, `createdAt`. Indexes on `email` and `assignmentId`. | **Primary Entity** for evaluator invitations. Already migrated and active in PostgreSQL. |
| **`AuthToken` Model** | `id`, `userId` (NOT NULL, FK to User), `type: AuthTokenType` (`EMAIL_VERIFICATION`, `PASSWORD_RESET`), `tokenHash`, `expiresAt`, `usedAt`. | Unsuitable for uninvited evaluators due to mandatory `userId` foreign key. Reserved for password recovery and email verification. |
| **`EvaluatorExpertise` Model** | `id`, `userId` (unique FK to User), `discipline`, `specializations: String[]`, `maxActiveReviews` (default 3), `isAvailable` (default true). | Created atomically upon evaluator invitation acceptance. |
| **`AuthorProfile` Model** | `id`, `userId` (unique FK to User), `salutation`, `firstName`, `lastName`, `affiliation`, `department`, `country`, `orcid`. | Stores the evaluator's scholarly personal identity upon acceptance. |
| **`EmailService` Singleton** | Pluggable Strategy Pattern (`console`, `memory`, `smtp`) in `apps/api/src/services/email/`. | Reused to dispatch invitation emails using `MemoryEmailAdapter` in test mode and `SmtpEmailAdapter` in production. |
| **`authenticate` Middleware** | Validates JWT signature, claims, and cross-checks active database session state (`UserSession.isRevoked = false`). | Guards Admin invitation dispatch endpoints. |
| **`authorizeRole` Middleware** | Verifies `req.user.role` matches allowed roles (`authorizeRole(['ADMIN'])`). | Restricts invitation issuance and revocation strictly to administrators. |

---

## 3. Database Model Analysis: `InvitationToken` vs `AuthToken`

A critical architectural decision is whether evaluator invitations should reuse the existing `AuthToken` model or utilize the `InvitationToken` model.

### 3.1. Comparison & Trade-Off Analysis

| Dimension | `AuthToken` Model | `InvitationToken` Model |
| :--- | :--- | :--- |
| **Schema Definition** | `userId String @db.VarChar(36)` (NOT NULL foreign key to `User`). | `email String @db.VarChar(255)` (No mandatory `userId` link; optional `assignmentId`). |
| **Pre-Registration Handling** | **Fails:** External scholars invited to the journal do NOT have a `User` record prior to invitation. Forcing `AuthToken` would require creating "stub" users with empty passwords, violating database integrity. | **Succeeds:** Stores target `email` natively without requiring prior user record creation. |
| **Enum / Purpose Alignment** | `AuthTokenType` enum strictly contains `EMAIL_VERIFICATION` and `PASSWORD_RESET`. | `purpose String @db.VarChar(50)` supports `'EVALUATOR_REGISTRATION'` and future `'REVIEW_INVITATION'` without schema migrations. |
| **Database Migration Impact** | Reusing `AuthToken` would require altering `userId` to nullable and modifying the `AuthTokenType` PostgreSQL enum, requiring database migration. | **Zero Migration Required:** The `InvitationToken` table was already created in migration `20261104183000_init_database_architecture` and is active in `journal_db` and `journal_test_db`. |
| **Architectural Separation** | Mixes internal authenticated account tokens with external third-party invitations. | Clean boundary: `AuthToken` governs internal user credentials; `InvitationToken` governs external lifecycle onboarding. |

### 3.2. Architectural Decision
**Verdict: Use the existing `InvitationToken` model for evaluator invitations.**  
This satisfies the architectural principle of domain separation, preserves database immutability, requires **zero database migrations**, and seamlessly supports both generic evaluator onboarding (`assignmentId: null`) and future paper-linked review invitations (`assignmentId: uuid`).

---

## 4. Role Model Analysis: The Existing `AUTHOR` Account Dilemma & Resolution

### 4.1. The Role-Elevation Problem
In `apps/api/prisma/schema.prisma`, user identity is governed by:
```prisma
enum UserRole {
  ADMIN
  AUTHOR
  EVALUATOR
}

model User {
  ...
  role UserRole @default(AUTHOR)
  ...
}
```
Notice that `User.role` is a **single scalar enum column**. A user record possesses exactly one role at any given moment.

In the route authorization layer ([`apps/api/src/middlewares/authorize-role.ts`](file:///Users/sanjais/PROJECT%20WHERHOUS/Journal/apps/api/src/middlewares/authorize-role.ts)):
- Author-facing endpoints ([`docs/API_CONTRACT.md`](file:///Users/sanjais/PROJECT%20WHERHOUS/Journal/docs/API_CONTRACT.md), Sections 3 & 9: `POST /api/v1/papers`, `GET /api/v1/papers`, `POST /api/v1/papers/:paperId/revisions`) enforce `authorizeRole(['AUTHOR'])`.
- Evaluator-facing endpoints ([`docs/API_CONTRACT.md`](file:///Users/sanjais/PROJECT%20WHERHOUS/Journal/docs/API_CONTRACT.md), Section 7: `GET /api/v1/evaluator/assignments`, `POST /api/v1/evaluator/assignments/:id/review`) enforce `authorizeRole(['EVALUATOR'])`.

**What happens if an existing `AUTHOR` account is converted to `EVALUATOR`?**
If an author who has previously submitted papers is converted to `role = EVALUATOR`:
1. **Immediate Loss of Author Capabilities:** The user's role is now `EVALUATOR`. Every subsequent attempt to access the Author Portal (`GET /api/v1/papers`), submit a manuscript (`POST /api/v1/papers`), or respond to revision requests (`POST /api/v1/papers/:id/revisions`) is **blocked with `403 Forbidden` (`FORBIDDEN`)** because `req.user.role !== 'AUTHOR'`.
2. **Orphaned Manuscript Governance:** The user's existing submitted manuscripts (`Paper.submittingUserId = user.id`) become unmanageable by the author, stranding active papers in peer review or production.
3. **Double-Blind Integrity Violation:** Blurring author and evaluator identities within a single portal context creates severe risks of deanonymizing double-blind manuscripts and review comments.

### 4.2. Safe Solution: Strict Role Separation by Account Email
To guarantee zero loss of author capabilities and maintain strict compliance with academic peer-review isolation (**AGENTS.md**, Section 3), the system enforces:

> **Strict Account Role Segregation:** An email address already registered as an `AUTHOR` **cannot** be invited to become an `EVALUATOR` under that same account.

- When an Admin attempts to invite an email that belongs to an existing `AUTHOR`, the API rejects the request with **`409 Conflict` (`EMAIL_ALREADY_REGISTERED_AS_AUTHOR`)**:
  ```json
  {
    "success": false,
    "error": {
      "code": "EMAIL_ALREADY_REGISTERED_AS_AUTHOR",
      "message": "This email address is already registered as an Author account. To maintain peer-review confidentiality and protect existing manuscript submissions, evaluators must be invited using a distinct institutional or reviewer email address."
    }
  }
  ```
- **Architectural Benefits:**
  1. **Zero Data Corruption:** Authors never lose access to their submitted manuscripts, revision deadlines, or author dashboards.
  2. **Zero Schema Alteration:** Requires no risky schema modifications (e.g. converting `role` into a multi-role array or introducing secondary role tables).
  3. **Strict Double-Blind Confidentiality:** Evaluator credentials and author credentials remain completely decoupled, eliminating accidental deanonymization.

---

## 5. Evaluator Invitation & Acceptance Lifecycle

### 5.1. Workflow Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    actor Admin as System Administrator / Editor
    actor Evaluator as Invited Scholar
    participant Web as React Web Client
    participant API as Express API (/api/v1)
    participant DB as PostgreSQL Database
    participant Mail as Email Service (Strategy)

    Note over Admin,Mail: 1. Admin Issues Evaluator Invitation
    Admin->>API: POST /api/v1/admin/evaluators/invite { email, discipline, message? }
    Note right of API: authenticate + authorizeRole(['ADMIN'])
    API->>DB: Check if email exists in User table
    alt Email registered as EVALUATOR
        API-->>Admin: 409 Conflict (USER_ALREADY_EVALUATOR)
    else Email registered as AUTHOR
        API-->>Admin: 409 Conflict (EMAIL_ALREADY_REGISTERED_AS_AUTHOR)
    else Email registered as ADMIN
        API-->>Admin: 409 Conflict (CANNOT_INVITE_ADMIN)
    else Email is Unregistered
        API->>DB: Invalidate any prior unconsumed InvitationToken for email
        API->>API: Generate 256-bit rawToken + SHA-256 tokenHash
        API->>DB: INSERT into InvitationToken (email, tokenHash, purpose='EVALUATOR_REGISTRATION', expiresAt=now+7d)
        API->>Mail: sendEvaluatorInvitationEmail(email, discipline, rawToken, message)
        alt Email Provider Rejects / Fails (SMTP Error)
            API->>DB: DELETE / Revoke created InvitationToken
            API->>DB: INSERT into AuditLog (EVALUATOR_INVITATION_DELIVERY_FAILED)
            API-->>Admin: 502 Bad Gateway (EMAIL_DELIVERY_FAILED)
        else Email Dispatched Successfully
            API->>DB: INSERT into AuditLog (EVALUATOR_INVITED)
            API-->>Admin: 201 Created { success: true, message: "Invitation dispatched" }
        end
    end

    Note over Evaluator,Mail: 2. Scholar Accepts Invitation & Activates Account
    Evaluator->>Web: Opens link: /accept-invitation?token=:rawToken
    Evaluator->>Web: Enters Password, Name, Affiliation, Country, Specializations
    Web->>API: POST /api/v1/auth/invitations/accept { token, password, firstName, lastName, affiliation, country, specializations }
    API->>API: Compute SHA-256 hash(token)
    API->>DB: Query InvitationToken WHERE tokenHash = $hash
    alt Token Invalid, Expired, or Already Used
        API-->>Web: 400 Bad Request (INVALID_OR_EXPIRED_INVITATION)
    else Valid Token
        API->>API: Hash password with Argon2id (64MB RAM, 3 iterations)
        API->>DB: BEGIN TRANSACTION (Atomic Conditional Update)
        Note over API,DB: a. UPDATE InvitationToken SET usedAt = now() WHERE id = $id AND usedAt IS NULL AND expiresAt > now()<br/>b. If rowCount != 1 -> ROLLBACK (Concurrency race lost)<br/>c. INSERT User (email=token.email, role=EVALUATOR, isEmailVerified=true, emailVerifiedAt=now())<br/>d. INSERT AuthorProfile (firstName, lastName, affiliation, country)<br/>e. INSERT EvaluatorExpertise (discipline, specializations, maxActiveReviews=3)<br/>f. INSERT AuditLog (EVALUATOR_REGISTERED)
        API->>DB: COMMIT TRANSACTION
        API-->>Web: 201 Created { success: true, message: "Evaluator account activated successfully." }
        Web-->>Evaluator: Redirect to Login Portal
    end
```

### 5.2. Detailed State Handling & Edge Cases

| Scenario | System Behavior | HTTP Status & Error Code | Audit Trail Event |
| :--- | :--- | :--- | :--- |
| **New Scholar (Unregistered)** | Normal onboarding: issues invitation token; upon acceptance creates `User` (`role: EVALUATOR`), `AuthorProfile`, and `EvaluatorExpertise`. | `201 Created` | `EVALUATOR_INVITED`, `EVALUATOR_REGISTERED` |
| **Existing `EVALUATOR` Account** | Detected via `User.findUnique({ email })`. Rejects attempt to re-invite an active evaluator. | `409 Conflict` (`USER_ALREADY_EVALUATOR`) | None |
| **Existing `AUTHOR` Account** | System protects author's existing manuscripts and portal access; strictly requires dedicated reviewer email. | `409 Conflict` (`EMAIL_ALREADY_REGISTERED_AS_AUTHOR`) | None |
| **Existing `ADMIN` Account** | System prevents role confusion between editorial administrators and reviewers. | `409 Conflict` (`CANNOT_INVITE_ADMIN`) | `SECURITY_ALERT` |
| **Duplicate Active Invitation** | An unconsumed invitation already exists for that email. The service atomically marks the prior token expired (`expiresAt = now()`) and generates a fresh 7-day token. | `201 Created` (resend / refresh) | `EVALUATOR_INVITATION_REISSUED` |
| **SMTP Delivery Failure** | Email transport rejects message. Token creation is rolled back or deleted; Admin receives explicit 502 error; system never claims success when email failed. | `502 Bad Gateway` (`EMAIL_DELIVERY_FAILED`) | `EVALUATOR_INVITATION_DELIVERY_FAILED` |
| **Expired Invitation** | Evaluator clicks link after 7 days (`expiresAt < now()`). Acceptance is strictly rejected. | `400 Bad Request` (`INVALID_OR_EXPIRED_INVITATION`) | None |
| **Revoked Invitation** | Admin revokes invitation via `DELETE /api/v1/admin/evaluators/invitations/:id`. The invitation is immediately expired (`expiresAt = now()`). | `200 OK` | `EVALUATOR_INVITATION_REVOKED` |
| **Token Replay / Double Acceptance** | Evaluator submits acceptance form twice. Conditional SQL update (`usedAt IS NULL`) ensures second request modifies 0 rows and fails. | `400 Bad Request` (`INVALID_OR_EXPIRED_INVITATION`) | None |
| **Concurrent Acceptance Race** | Two simultaneous HTTP requests present the same token. PostgreSQL row lock in transaction ensures exactly one commit succeeds; second request rolls back. | Exactly one `201 Created`, one `400 Bad Request` | Single `EVALUATOR_REGISTERED` entry |

---

## 6. Transaction & Audit Logging Boundaries

### 6.1. Invitation Issuance Transaction
```typescript
// Transactional issuance with post-commit dispatch and failure rollback
const invitation = await prisma.$transaction(async (tx) => {
  // Invalidate any prior unconsumed tokens for this email
  await tx.invitationToken.updateMany({
    where: { email: normalizedEmail, usedAt: null, expiresAt: { gt: new Date() } },
    data: { expiresAt: new Date() },
  });

  // Create new 7-day invitation token
  return tx.invitationToken.create({
    data: {
      email: normalizedEmail,
      tokenHash,
      purpose: 'EVALUATOR_REGISTRATION',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });
});

// Post-transaction email dispatch
const emailResult = await emailService.sendEvaluatorInvitationEmail(...);

if (!emailResult.success) {
  // Safe failure compensation: Revoke token and log failure
  await prisma.invitationToken.update({
    where: { id: invitation.id },
    data: { expiresAt: new Date() },
  });

  await prisma.auditLog.create({
    data: {
      userId: req.user.id,
      userRole: req.user.role,
      action: 'EVALUATOR_INVITATION_DELIVERY_FAILED',
      entityType: 'InvitationToken',
      entityId: invitation.id,
      details: { email: normalizedEmail, reason: emailResult.error },
    },
  });

  throw new AppError(
    `Failed to deliver invitation email: ${emailResult.error}`,
    HttpStatus.BAD_GATEWAY,
    'EMAIL_DELIVERY_FAILED',
  );
}

// Log successful dispatch audit entry
await prisma.auditLog.create({
  data: {
    userId: req.user.id,
    userRole: req.user.role,
    action: 'EVALUATOR_INVITED',
    entityType: 'InvitationToken',
    entityId: invitation.id,
    details: { email: normalizedEmail, discipline },
  },
});
```

### 6.2. Invitation Acceptance Transaction
```typescript
await prisma.$transaction(async (tx) => {
  // 1. Atomic conditional update on InvitationToken
  const updateCount = await tx.$executeRawUnsafe(
    `UPDATE "InvitationToken"
     SET "usedAt" = $1
     WHERE id = $2 AND "usedAt" IS NULL AND "expiresAt" > $1`,
    now,
    invitation.id,
  );

  if (updateCount !== 1) {
    throw new Error('INVITATION_ALREADY_USED_OR_EXPIRED');
  }

  // 2. Create User account
  const newUser = await tx.user.create({
    data: {
      email: invitation.email,
      passwordHash,
      role: 'EVALUATOR',
      isEmailVerified: true,
      emailVerifiedAt: now,
      isActive: true,
    },
  });

  // 3. Create AuthorProfile (Personal Identity)
  await tx.authorProfile.create({
    data: {
      userId: newUser.id,
      salutation: input.salutation || null,
      firstName: input.firstName.trim(),
      lastName: input.lastName.trim(),
      affiliation: input.affiliation.trim(),
      department: input.department?.trim() || null,
      country: input.country.trim(),
    },
  });

  // 4. Create EvaluatorExpertise (Reviewer Settings)
  await tx.evaluatorExpertise.create({
    data: {
      userId: newUser.id,
      discipline: input.discipline.trim(),
      specializations: input.specializations,
      maxActiveReviews: 3,
      isAvailable: true,
    },
  });

  // 5. Append immutable audit trail event
  await tx.auditLog.create({
    data: {
      userId: newUser.id,
      userRole: 'EVALUATOR',
      action: 'EVALUATOR_REGISTERED',
      entityType: 'User',
      entityId: newUser.id,
      details: { email: newUser.email, discipline: input.discipline },
    },
  });
});
```

### 6.3. Invitation Revocation Transaction
```typescript
await prisma.$transaction(async (tx) => {
  const updateCount = await tx.$executeRawUnsafe(
    `UPDATE "InvitationToken"
     SET "expiresAt" = $1
     WHERE id = $2 AND "usedAt" IS NULL AND "expiresAt" > $1`,
    now,
    invitationId,
  );

  if (updateCount !== 1) {
    throw new Error('INVITATION_NOT_FOUND_OR_ALREADY_USED');
  }

  await tx.auditLog.create({
    data: {
      userId: req.user.id,
      userRole: req.user.role,
      action: 'EVALUATOR_INVITATION_REVOKED',
      entityType: 'InvitationToken',
      entityId: invitationId,
      details: { revokedAt: now.toISOString() },
    },
  });
});
```

---

## 7. API Contracts & Endpoint Specifications

### 7.1. Admin Evaluator Invitation (`POST /api/v1/admin/evaluators/invite`)
- **Authorization:** `authenticate` + `authorizeRole(['ADMIN'])`
- **Rate Limit:** 30 requests / 15 minutes
- **Request Body (Zod):**
  ```typescript
  export const inviteEvaluatorSchema = z.object({
    email: z.string().email('Valid academic email address is required.').max(255).toLowerCase().trim(),
    discipline: z.string().min(2, 'Discipline must be at least 2 characters.').max(100).trim(),
    message: z.string().max(1000, 'Custom message cannot exceed 1000 characters.').optional(),
  });
  ```
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "message": "Evaluator invitation dispatched successfully.",
    "data": {
      "invitationId": "c3d6e5a1-7b89-4e12-8901-abcdef123456",
      "email": "scholar@oxford.ac.uk",
      "discipline": "Computer Science",
      "expiresAt": "2026-11-12T15:00:00.000Z"
    }
  }
  ```
- **Error Responses:**
  - `401 Unauthorized`: Missing or invalid Admin JWT.
  - `403 Forbidden`: Authenticated user is not an `ADMIN`.
  - `409 Conflict`: `USER_ALREADY_EVALUATOR`, `EMAIL_ALREADY_REGISTERED_AS_AUTHOR`, or `CANNOT_INVITE_ADMIN`.
  - `502 Bad Gateway`: `EMAIL_DELIVERY_FAILED` (email transport rejected message; token was not left active).

### 7.2. Admin List Invitations (`GET /api/v1/admin/evaluators/invitations`)
- **Authorization:** `authenticate` + `authorizeRole(['ADMIN'])`
- **Query Params:** `status=pending|accepted|expired|all`, `page=1`, `limit=20`
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": {
      "invitations": [
        {
          "id": "c3d6e5a1-7b89-4e12-8901-abcdef123456",
          "email": "scholar@oxford.ac.uk",
          "purpose": "EVALUATOR_REGISTRATION",
          "isAccepted": false,
          "isExpired": false,
          "expiresAt": "2026-11-12T15:00:00.000Z",
          "createdAt": "2026-11-05T15:00:00.000Z"
        }
      ],
      "pagination": { "page": 1, "limit": 20, "total": 1 }
    }
  }
  ```

### 7.3. Admin Revoke Invitation (`DELETE /api/v1/admin/evaluators/invitations/:id`)
- **Authorization:** `authenticate` + `authorizeRole(['ADMIN'])`
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "message": "Evaluator invitation successfully revoked."
  }
  ```
- **Error Responses:** `404 Not Found` (`INVITATION_NOT_FOUND`), `400 Bad Request` (`INVITATION_ALREADY_USED`).

### 7.4. Accept Evaluator Invitation (`POST /api/v1/auth/invitations/accept`)
*(Mounted on `authRouter` under `/api/v1/auth/invitations/accept` with alias `/api/v1/auth/accept-evaluator-invitation`)*
- **Authorization:** Public (Valid invitation token required)
- **Rate Limit:** 10 requests / 15 minutes per IP
- **Request Body (Zod):**
  ```typescript
  export const acceptEvaluatorInvitationSchema = z.object({
    token: z.string().length(64, 'Invitation token must be a 64-character hexadecimal string.').regex(/^[a-f0-9]+$/i),
    password: z
      .string({ required_error: 'Password is required' })
      .min(12, 'Password must be at least 12 characters long')
      .max(128, 'Password cannot exceed 128 characters')
      .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
      .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
      .regex(/[0-9]/, 'Password must contain at least one number')
      .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character'),
    salutation: z.string().max(20).optional(),
    firstName: z.string().min(1, 'First name is required.').max(100).trim(),
    lastName: z.string().min(1, 'Last name is required.').max(100).trim(),
    affiliation: z.string().min(2, 'Affiliation is required.').max(255).trim(),
    department: z.string().max(255).trim().optional(),
    country: z.string().min(2, 'Country is required.').max(100).trim(),
    discipline: z.string().min(2, 'Discipline is required.').max(100).trim(),
    specializations: z.array(z.string().min(2).max(100)).min(1, 'At least one specialization keyword is required.'),
  });
  ```
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "message": "Evaluator account successfully activated. You may now log in to the Evaluator Portal.",
    "data": {
      "user": {
        "id": "e4f5a6b7-8c9d-4e0f-1234-567890abcdef",
        "email": "scholar@oxford.ac.uk",
        "role": "EVALUATOR",
        "isEmailVerified": true,
        "emailVerifiedAt": "2026-11-05T15:30:00.000Z"
      }
    }
  }
  ```
- **Error Responses:**
  - `400 Bad Request`: `INVALID_OR_EXPIRED_INVITATION` or `VALIDATION_ERROR`.
  - `409 Conflict`: `ACCOUNT_ALREADY_EXISTS`.

---

## 8. Integration Testing Plan (`evaluator-invitation.test.ts`)

A dedicated integration test suite `apps/api/tests/evaluator-invitation.test.ts` will validate 14 comprehensive scenarios against `journal_test_db`:

1. **Admin Issuance Success:** Admin dispatches invitation; `InvitationToken` created with SHA-256 hash, correct email, 7-day expiry; email captured by memory adapter.
2. **Zero Plaintext Token Storage:** Database holds SHA-256 digest; raw token exists only in dispatched email.
3. **Non-Admin Rejection:** Author or Evaluator presenting JWT to `/admin/evaluators/invite` receives `403 Forbidden`.
4. **Unauthenticated Rejection:** Missing JWT on `/admin/evaluators/invite` receives `401 Unauthorized`.
5. **Existing Evaluator Conflict:** Inviting an email already having `role: EVALUATOR` returns `409 Conflict` (`USER_ALREADY_EVALUATOR`).
6. **Existing Admin Conflict:** Inviting an administrator email returns `409 Conflict` (`CANNOT_INVITE_ADMIN`).
7. **Existing Author Conflict Protection:** Inviting an email registered as an Author returns `409 Conflict` (`EMAIL_ALREADY_REGISTERED_AS_AUTHOR`), preserving author account and manuscripts.
8. **SMTP Dispatch Failure Handling:** When email provider fails, API returns `502 Bad Gateway` (`EMAIL_DELIVERY_FAILED`), created token is revoked, and failure audit log is recorded.
9. **Re-Invitation Prior Token Invalidation:** Inviting same email again invalidates prior token; only newest token can be accepted.
10. **Successful Acceptance:** Valid token, password, and expertise input activates evaluator account (`role: EVALUATOR`, `isEmailVerified: true`, `emailVerifiedAt: now()`).
11. **Single-Use Consumption:** Second acceptance request with same token returns `400 Bad Request` (`INVALID_OR_EXPIRED_INVITATION`).
12. **Expired Token Rejection:** Token backdated past 7 days returns `400 Bad Request`.
13. **Concurrent Acceptance Race Condition:** Simultaneous requests with same token produce exactly one `201 Created` and one `400 Bad Request`.
14. **Admin Invitation Revocation & Audit:** Admin calls `DELETE /admin/evaluators/invitations/:id`; subsequent acceptance attempt fails with 400; audit logs confirm `EVALUATOR_INVITED`, `EVALUATOR_INVITATION_REVOKED`, and `EVALUATOR_REGISTERED`.

---

## 9. Implementation Scope & Files (Phase 3E-B)

### Files to Create in Phase 3E-B:
- `apps/api/src/modules/evaluators/evaluator.repository.ts`: Database access for `InvitationToken` and evaluator models.
- `apps/api/src/modules/evaluators/evaluator.service.ts`: Business logic for invitation issuance, acceptance, and revocation.
- `apps/api/src/modules/evaluators/evaluator.controller.ts`: HTTP request handlers for admin and public endpoints.
- `apps/api/src/modules/evaluators/evaluator.routes.ts`: Router mounting admin and invitation routes.
- `apps/api/src/modules/evaluators/evaluator.validation.ts`: Zod request schemas.
- `apps/api/src/services/email/templates/evaluator-invitation.template.ts`: Responsive email template.
- `apps/api/tests/evaluator-invitation.test.ts`: 14 automated integration tests.

### Files to Modify in Phase 3E-B:
- `apps/api/src/routes/index.ts`: Mount `/admin/evaluators` routes.
- `apps/api/src/modules/auth/auth.routes.ts`: Mount `/invitations/accept` endpoint.
- `apps/api/src/services/email/email.service.ts`: Add `sendEvaluatorInvitationEmail` method.

---

## 10. Acceptance Criteria

Phase 3E Evaluator Invitation is complete when:
1. All 14 integration tests pass in `evaluator-invitation.test.ts`.
2. Public registration of `EVALUATOR` role remains impossible.
3. Existing authors cannot have their roles corrupted or author permissions lost.
4. Email dispatch failures return `502 Bad Gateway` and leave no active orphaned tokens.
5. Zero schema migrations introduced (`InvitationToken` reused as designed).

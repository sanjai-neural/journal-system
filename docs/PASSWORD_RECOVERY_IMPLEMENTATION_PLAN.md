# Phase 3E — Password Recovery Implementation Plan
# Professional Journal Submission, Peer Review & Publication Management System

> **Document Version:** 1.1.0  
> **Status:** Architectural Blueprint & Specification (Revised Phase 3E-A Planning)  
> **Classification:** Security Architecture & Technical Implementation Plan  
> **Dependencies:** Phase 3D-B Completed & Verified (74 / 74 Tests Passing Across Monorepo)  
> **Scope:** Self-Service Password Recovery, Cryptographic Token Lifecycle, Bounded-Timing Anti-Enumeration, Universal Session Invalidation, and Audit Logging

---

## 1. Executive Summary & Security Philosophy

Password recovery is one of the highest-risk workflows in web applications. Vulnerabilities in password reset flows frequently lead to account takeovers, user enumeration, timing side-channel leaks, and post-compromise persistence.

The **Phase 3E — Password Recovery Architecture** adheres to the following non-negotiable security mandates:

1. **Zero Account Enumeration via Generic Responses:** `POST /api/v1/auth/forgot-password` unconditionally returns identical HTTP status codes (`200 OK`) and identical response payloads regardless of whether an email exists, is unverified, is deactivated, or does not exist.
2. **Bounded-Timing Attack Mitigation:** When an unregistered or deactivated email is presented, the system executes an artificial Argon2id dummy key derivation delay (`PasswordService.dummyVerify`). This serves as a **bounded timing-attack mitigation** that substantially reduces timing differentials, though it is explicitly recognized as heuristic defense-in-depth rather than a mathematically guaranteed constant-time execution.
3. **SMTP Failure Leaking Defense:** If an email delivery failure occurs (e.g. SMTP connection timeout, transport rejection) for a valid account, the server logs the failure internally and returns the identical generic `200 OK` response to the caller. The API **never** leaks account existence by returning an SMTP-specific error to public callers.
4. **High-Entropy Single-Use Tokens:** Password reset tokens possess 256 bits of cryptographic entropy, are stored exclusively as SHA-256 hashes inside `AuthToken`, and feature a strict **1-hour expiration window**.
5. **Strict Token Purpose Segregation (No Auto-Verification):** Resetting a password does **not** automatically verify an unverified author account. Email verification and password recovery remain strictly decoupled to preserve the integrity of the 24-hour verification lifecycle and dedicated audit trails.
6. **Universal Session Revocation:** Upon a successful password reset, all active user sessions across all devices are immediately and atomically revoked (`UserSession.isRevoked = true`), terminating any active attacker sessions.
7. **Atomic Multi-Entity Transaction:** Token consumption, password hashing update, session revocation, prior token invalidation, and audit logging execute within a single atomic PostgreSQL transaction.
8. **Consistent Password Policy:** Password validation rules match the registration password complexity policy exactly.

---

## 2. Existing Infrastructure Inspection & Model Analysis

### 2.1. Reusing the Existing `AuthToken` Model
In Phase 3B, the `AuthToken` model was designed specifically for user-bound authentication tokens. The current Prisma schema confirms:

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

- **Prerequisites Met:** `AuthTokenType.PASSWORD_RESET` already exists in PostgreSQL and Prisma schema.
- **Foreign Key Alignment:** Password recovery strictly targets existing users (`userId NOT NULL`).
- **Index Support:** The composite index `@@index([userId, type])` accelerates lookup and invalidation.
- **Migration Impact:** **Zero database migrations required.** The schema is 100% prepared.

---

## 3. Workflow Architecture & State Transitions

### 3.1. Password Recovery Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    actor User as Registered User (Author / Evaluator / Admin)
    participant Web as React Web Client
    participant API as Express API (/api/v1)
    participant DB as PostgreSQL Database
    participant Mail as Email Service (Strategy)

    Note over User,Mail: 1. User Requests Password Reset
    User->>Web: Enters Email Address
    Web->>API: POST /api/v1/auth/forgot-password { email }
    Note right of API: Rate limit: 5 req / 15m per IP & email
    API->>DB: Query User WHERE email = $email
    alt User Does Not Exist OR isActive = false
        API->>API: Execute dummy Argon2id hash verify (Bounded-timing mitigation)
        API-->>Web: 200 OK (Generic anti-enumeration message)
    else User Exists & Active
        API->>DB: Invalidate prior unconsumed PASSWORD_RESET tokens for user
        API->>API: Generate 256-bit rawToken + SHA-256 tokenHash
        API->>DB: INSERT into AuthToken (userId, type='PASSWORD_RESET', expiresAt=now+1h)
        API->>Mail: sendPasswordResetEmail(email, recipientName, rawToken)
        alt SMTP Delivery Fails
            API->>DB: Log PASSWORD_RESET_DELIVERY_FAILED in AuditLog
            API->>DB: Revoke/delete newly created AuthToken
            API-->>Web: 200 OK (Generic anti-enumeration message, no leak)
        else SMTP Delivery Succeeds
            API->>DB: Log PASSWORD_RESET_REQUESTED in AuditLog
            API-->>Web: 200 OK (Generic anti-enumeration message)
        end
    end

    Note over User,Mail: 2. User Resets Password
    User->>Web: Opens link: /reset-password?token=:rawToken
    User->>Web: Enters New Password (Policy Compliant)
    Web->>API: POST /api/v1/auth/reset-password { token, newPassword }
    Note right of API: Rate limit: 10 req / 15m per IP
    API->>API: Compute SHA-256 hash(token)
    API->>DB: Query AuthToken WHERE tokenHash = $hash AND type = 'PASSWORD_RESET'
    alt Token Invalid, Expired, or Already Used
        API-->>Web: 400 Bad Request (INVALID_OR_EXPIRED_TOKEN)
    else Valid Token
        API->>API: Hash newPassword with Argon2id (64MB RAM, 3 iterations)
        API->>DB: BEGIN TRANSACTION (Atomic Multi-Entity Execution)
        Note over API,DB: a. SELECT id FROM User WHERE id = $userId FOR UPDATE (Serialization lock)<br/>b. UPDATE AuthToken SET usedAt = now() WHERE id = $id AND usedAt IS NULL AND expiresAt > now()<br/>c. If rowCount != 1 -> ROLLBACK (Race conflict)<br/>d. UPDATE User SET passwordHash = $newHash (isEmailVerified remains unchanged)<br/>e. UPDATE UserSession SET isRevoked = true WHERE userId = $userId AND isRevoked = false<br/>f. Invalidate remaining PASSWORD_RESET tokens for user<br/>g. INSERT AuditLog (PASSWORD_RESET_COMPLETED)
        API->>DB: COMMIT TRANSACTION
        API-->>Web: 200 OK { success: true, message: "Password reset successfully. Please log in." }
        Web-->>User: Redirect to Login View
    end
```

### 3.2. Account State Matrix & Edge Cases

| Account Status | `POST /forgot-password` Response | Email Dispatched? | Security Action |
| :--- | :--- | :---: | :--- |
| **Active & Verified Account** | `200 OK` (Generic message) | Yes | Issues 1-hour `AuthToken`; invalidates prior reset tokens; logs `PASSWORD_RESET_REQUESTED`. |
| **Active & Unverified Account** | `200 OK` (Generic message) | Yes | Reset email dispatched. Upon reset completion, password is changed and sessions revoked, but **`isEmailVerified` remains `false`** to preserve verification workflow integrity. |
| **Non-Existent Email** | `200 OK` (Generic message) | **No** | Executes bounded-timing dummy delay. Zero database mutations. |
| **Deactivated Account (`isActive: false`)** | `200 OK` (Generic message) | **No** | Executes bounded-timing delay; logs `DEACTIVATED_ACCOUNT_RESET_ATTEMPT` audit entry. |
| **SMTP Delivery Failure** | `200 OK` (Generic message) | Failed | Logs `PASSWORD_RESET_DELIVERY_FAILED` internally; revokes token; public response remains generic `200 OK` to prevent enumeration. |

---

## 4. Rationale: Why Password Reset Does NOT Auto-Verify Emails

In the initial draft, auto-verifying unverified accounts upon password reset was considered under the assumption that clicking a reset email proves inbox access. Upon rigorous architectural review, **this has been rejected** for four fundamental reasons:

1. **Principle of Token Purpose Segregation:** `PASSWORD_RESET` tokens have a 1-hour TTL and exist strictly to alter authentication credentials. `EMAIL_VERIFICATION` tokens have a 24-hour TTL and exist to establish academic identity confirmation and agreement with journal terms. Conflating token purposes creates privilege confusion.
2. **Audit Trail Integrity:** Account verification must produce an explicit `EMAIL_VERIFIED` audit event linked to an `EMAIL_VERIFICATION` token. Allowing a `PASSWORD_RESET_COMPLETED` event to silently flip `isEmailVerified = true` corrupts forensic auditability.
3. **Database Consistency Constraint:** The PostgreSQL check constraint `chk_user_email_verified_consistency` enforces `(isEmailVerified = false AND emailVerifiedAt IS NULL) OR (isEmailVerified = true)`. Fulfilling this constraint through an out-of-band workflow bypasses the dedicated Phase 3D verification engine.
4. **Author Portal Gate:** Unverified authors must deliberately complete their verification to unlock submission privileges (`requireVerifiedEmail`). If an unverified user resets their password, they must still complete their email verification to submit papers.

---

## 5. API Contracts & Endpoint Specifications

### 5.1. Request Password Reset (`POST /api/v1/auth/forgot-password`)
- **Authorization:** Public
- **Rate Limit:** 5 requests / 15 minutes per IP and email combination (express-rate-limit key generator).
- **Request Body (Zod):**
  ```typescript
  export const forgotPasswordSchema = z.object({
    email: z.string().email('Valid email address is required.').max(255).toLowerCase().trim(),
  });
  ```
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "message": "If an account is associated with that email address, a password reset link has been dispatched."
  }
  ```
- **Error Responses:**
  - `400 Bad Request`: `VALIDATION_ERROR` (malformed JSON or invalid email syntax).
  - `429 Too Many Requests`: `TOO_MANY_REQUESTS` (exceeded 5 requests in 15 minutes).

### 5.2. Execute Password Reset (`POST /api/v1/auth/reset-password`)
- **Authorization:** Public
- **Rate Limit:** 10 requests / 15 minutes per IP
- **Request Body (Zod):**
  ```typescript
  export const resetPasswordSchema = z.object({
    token: z
      .string()
      .length(64, 'Reset token must be a 64-character hexadecimal string.')
      .regex(/^[a-f0-9]+$/i, 'Reset token must contain valid hexadecimal characters only.'),
    newPassword: z
      .string({ required_error: 'Password is required' })
      .min(12, 'Password must be at least 12 characters long')
      .max(128, 'Password cannot exceed 128 characters')
      .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
      .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
      .regex(/[0-9]/, 'Password must contain at least one number')
      .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character'),
  });
  ```
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "message": "Password reset successfully. Please log in with your new password."
  }
  ```
- **Error Responses:**
  - `400 Bad Request`: `INVALID_OR_EXPIRED_TOKEN` (token not found, wrong purpose, already used, or expired).
  - `400 Bad Request`: `VALIDATION_ERROR` (weak password failing complexity policy).
  - `403 Forbidden`: `ACCOUNT_DISABLED` (user account has been disabled).
  - `429 Too Many Requests`: `TOO_MANY_REQUESTS`.

---

## 6. Atomic Transaction Implementation Details

```typescript
export async function executePasswordResetTransaction(
  tokenId: string,
  userId: string,
  newPasswordHash: string,
  metadata: { ipAddress?: string; userAgent?: string },
): Promise<void> {
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    // 1. Acquire row-level lock on User to serialize concurrent operations
    await tx.$executeRawUnsafe(
      `SELECT id FROM "User" WHERE id = $1 FOR UPDATE`,
      userId,
    );

    // 2. Atomic conditional consumption of the reset token
    const updatedCount = await tx.$executeRawUnsafe(
      `UPDATE "AuthToken"
       SET "usedAt" = $1
       WHERE id = $2 AND "usedAt" IS NULL AND "expiresAt" > $1`,
      now,
      tokenId,
    );

    if (updatedCount !== 1) {
      throw new Error('TOKEN_CONSUMPTION_FAILED');
    }

    // 3. Update password hash on User
    await tx.user.update({
      where: { id: userId },
      data: { passwordHash: newPasswordHash },
    });

    // 4. Revoke all active sessions for this user across all devices
    await tx.userSession.updateMany({
      where: { userId, isRevoked: false },
      data: { isRevoked: true },
    });

    // 5. Invalidate all other unconsumed PASSWORD_RESET tokens for user
    await tx.authToken.updateMany({
      where: {
        userId,
        type: 'PASSWORD_RESET',
        usedAt: null,
        id: { not: tokenId },
      },
      data: { expiresAt: now },
    });

    // 6. Record immutable audit log entry
    await tx.auditLog.create({
      data: {
        userId,
        userRole: 'AUTHENTICATED_USER',
        action: 'PASSWORD_RESET_COMPLETED',
        entityType: 'User',
        entityId: userId,
        details: { reason: 'Password reset via verified recovery token' },
        ipAddress: metadata.ipAddress || null,
        userAgent: metadata.userAgent || null,
      },
    });
  });
}
```

---

## 7. Email Template & Dispatch Architecture

### 7.1. Template Specification
- **File:** `apps/api/src/services/email/templates/password-reset.template.ts`
- **Subject:** `Password Reset Request — ${journalName}`
- **Sender:** `env.EMAIL_FROM_NAME <env.EMAIL_FROM_ADDRESS>`
- **Dynamic Parameters:**
  - `recipientName`: Author or Evaluator name.
  - `resetUrl`: `${env.FRONTEND_URL}/reset-password?token=${rawToken}`
  - `expiryMinutes`: `60` (1 hour)
  - `journalName`: `env.JOURNAL_NAME`
  - `supportEmail`: `env.SUPPORT_EMAIL`

### 7.2. Security Notice & Copy
```html
<p>Dear {{recipientName}},</p>
<p>We received a request to reset the password for your <strong>{{journalName}}</strong> account. To create a new password, click the button below:</p>
<div style="text-align: center;">
  <a href="{{resetUrl}}" class="btn">Reset Password</a>
</div>
<p>This password reset link is valid for <strong>1 hour</strong>. If you did not make this request, please disregard this email; your existing password remains unchanged.</p>
<p>For your security, resetting your password will terminate all other active login sessions across your devices.</p>
```

---

## 8. Integration Testing Plan (`password-recovery.test.ts`)

A dedicated integration test suite `apps/api/tests/password-recovery.test.ts` will execute 12 automated scenarios against `journal_test_db`:

1. **Token Generation on Request:** Active user requesting forgot-password creates `AuthToken` with `type: PASSWORD_RESET`, SHA-256 hash, and 1-hour expiry.
2. **Zero Plaintext Token Storage:** Database holds only the SHA-256 hash; raw token is delivered exclusively via email.
3. **Anti-Enumeration on Unknown Email:** Request for non-existent email returns generic 200 OK with zero emails dispatched.
4. **Anti-Enumeration on Deactivated Account:** Request for deactivated account returns generic 200 OK with zero emails dispatched.
5. **Anti-Enumeration on SMTP Failure:** When SMTP dispatch fails, response remains generic 200 OK, token is revoked, and failure is logged in audit trail.
6. **Successful Password Reset:** Presenting valid raw token and policy-compliant password updates `User.passwordHash` and marks token consumed.
7. **Authentication with New Password:** User successfully logs in with new password; old password fails with 401 Unauthorized.
8. **Single-Use Enforcement:** Replaying the consumed reset token returns `400 Bad Request` (`INVALID_OR_EXPIRED_TOKEN`).
9. **Expired Token Rejection:** Token backdated past 1 hour returns `400 Bad Request`.
10. **Universal Session Invalidation:** User with 3 active sessions across different devices has ALL sessions revoked upon password reset; subsequent refresh attempts return 401.
11. **Concurrent Reset Protection:** Simultaneous requests with same reset token produce exactly one 200 OK and one 400 Bad Request.
12. **Password Policy Enforcement & Unverified Isolation:** Submitting weak passwords (< 12 chars, no symbol) returns `400 Bad Request`; unverified account resetting password retains `isEmailVerified: false`.

---

## 9. Implementation Scope & Files (Phase 3E-B)

### Files to Modify in Phase 3E-B:
- `apps/api/src/modules/auth/token.repository.ts`: Add `consumePasswordResetToken` method.
- `apps/api/src/modules/auth/auth.service.ts`: Add `forgotPassword` and `resetPassword` methods.
- `apps/api/src/modules/auth/auth.controller.ts`: Add `forgotPassword` and `resetPassword` handlers.
- `apps/api/src/modules/auth/auth.routes.ts`: Attach `/forgot-password` and `/reset-password` routes.
- `apps/api/src/modules/auth/auth.validation.ts`: Add `forgotPasswordSchema` and `resetPasswordSchema`.
- `apps/api/src/services/email/email.service.ts`: Add `sendPasswordResetEmail` method.
- `apps/api/src/services/email/templates/password-reset.template.ts`: Create responsive email template.
- `apps/api/tests/password-recovery.test.ts`: Create 12 automated integration tests.

---

## 10. Acceptance Criteria

Phase 3E Password Recovery is complete when:
1. All 12 integration tests pass in `password-recovery.test.ts`.
2. Existing 74 tests continue passing with 100% success.
3. Password reset invalidates all active sessions for the user.
4. Anti-enumeration returns identical responses and bounded timing.
5. SMTP failures do not leak account existence.
6. Unverified accounts retain unverified status following reset.

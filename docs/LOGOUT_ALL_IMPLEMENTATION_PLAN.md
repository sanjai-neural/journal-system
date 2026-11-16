# Phase 3E — Universal Session Revocation (Logout-All) Implementation Plan
# Professional Journal Submission, Peer Review & Publication Management System

> **Document Version:** 1.1.0  
> **Status:** Architectural Blueprint & Specification (Revised Phase 3E-A Planning)  
> **Classification:** Security Architecture & Technical Implementation Plan  
> **Dependencies:** Phase 3D-B Completed & Verified (74 / 74 Tests Passing Across Monorepo)  
> **Scope:** Multi-Device Session Invalidation, User-Level Serialization Mutex, Race Condition Elimination, Live Token Revocation, and Forensic Auditing

---

## 1. Executive Summary & Objective

In modern multi-device academic workflows, scholars access journal management systems from office workstations, personal laptops, laboratory terminals, and mobile devices. If a laptop is stolen, a public terminal session is left open, or credentials are changed, the user must possess the immediate ability to terminate all active sessions across all devices simultaneously.

The **Phase 3E — Universal Session Revocation (`logout-all`) Architecture** provides an authoritative, database-enforced mechanism to:
1. **Revoke Every Active Session:** Atomically invalidate all active `UserSession` records belonging to the authenticated user.
2. **Prevent Phantom Session Survival:** Address the concurrency gap where a simultaneous new login or session rotation could create a valid session *after* an update query scans the table.
3. **Establish a User-Level Serialization Mutex:** Utilize PostgreSQL row-level locks on the parent `User` record (`SELECT id FROM "User" WHERE id = $userId FOR UPDATE`) across all session creation and rotation paths.
4. **Immediate Access Token Invalidation:** Because our authoritative `authenticate` middleware cross-validates active database session status on every HTTP request, access tokens are **instantly neutralized** without waiting for the 15-minute JWT expiration.
5. **Prevent Session Resurrection:** Ensure revoked refresh tokens cannot be exchanged for new access tokens.
6. **Preserve Replay Breach Guarantees:** Presenting any previously revoked refresh token triggers automated token replay detection and forensic security alerts.
7. **Purge Client Cookies:** Clear the `journal_refresh_token` cookie on the requesting browser.

---

## 2. Concurrency Analysis: The Phantom Session Threat

### 2.1. Why Simple Row-Level Updates Fail under Concurrent Login
Under PostgreSQL's default `READ COMMITTED` transaction isolation level, a naive implementation of `logout-all`:
```sql
UPDATE "UserSession"
SET "isRevoked" = true
WHERE "userId" = $userId AND "isRevoked" = false;
```
only locks and updates rows that **already exist** at the moment the `UPDATE` query evaluates the table.

**The Failure Scenario:**
1. At millisecond $t_0$, a user on Device A calls `POST /api/v1/auth/logout-all`.
2. Simultaneously at $t_0$, Device B (or an attacker with stolen credentials) executes `POST /api/v1/auth/login`.
3. If `login` passes Argon2id verification and executes `INSERT INTO "UserSession" ...` *after* the `logout-all` `UPDATE` statement completes its table scan, the newly created session $S_{new}$ is created with `isRevoked = false`.
4. The `logout-all` transaction commits, believing all sessions are revoked.
5. **The Breach:** Device B's session $S_{new}$ survives unrevoked! The user's explicit command to "terminate all active sessions" failed to terminate a session created concurrently.

---

## 3. The Synchronization Solution: User-Level Row Lock Mutex

To make session creation, rotation, and universal revocation strictly atomic and race-free, the system establishes a **User-Level Row Lock Mutex**.

### 3.1. Mechanism Definition
Because every `UserSession` belongs to a parent `User` record, every session lifecycle path must acquire an exclusive PostgreSQL row lock on the user's primary key inside an explicit database transaction:

```sql
SELECT id FROM "User" WHERE id = $userId FOR UPDATE;
```

PostgreSQL guarantees that only one transaction can hold a `FOR UPDATE` lock on a specific `User` row at any given moment. Any competing transaction targeting the same `userId` is queued until the locking transaction commits or rolls back.

### 3.2. Lifecycle Path Participation Matrix

Every session creation, rotation, and revocation path in the codebase participates in this mutex:

| Lifecycle Path | Triggering Endpoint | Transaction Steps under `SELECT ... FOR UPDATE` |
| :--- | :--- | :--- |
| **Universal Logout** | `POST /api/v1/auth/logout-all` | 1. Acquire `SELECT id FROM "User" WHERE id = $userId FOR UPDATE`<br/>2. `UPDATE "UserSession" SET "isRevoked" = true WHERE "userId" = $userId AND "isRevoked" = false`<br/>3. `INSERT INTO "AuditLog" (USER_LOGOUT_ALL)`<br/>4. Commit. |
| **Password Reset** | `POST /api/v1/auth/reset-password` | 1. Acquire `SELECT id FROM "User" WHERE id = $userId FOR UPDATE`<br/>2. Consume `AuthToken`<br/>3. Update `User.passwordHash`<br/>4. `UPDATE "UserSession" SET "isRevoked" = true WHERE "userId" = $userId AND "isRevoked" = false`<br/>5. Commit. |
| **New Login** | `POST /api/v1/auth/login` | 1. Verify password with Argon2id (outside transaction to avoid holding locks during key derivation).<br/>2. Open transaction: Acquire `SELECT id FROM "User" WHERE id = $userId FOR UPDATE`.<br/>3. Insert new `UserSession` (`isRevoked: false`).<br/>4. Commit. |
| **Session Rotation** | `POST /api/v1/auth/refresh` | 1. Look up session by token hash.<br/>2. Open transaction: Acquire `SELECT id FROM "User" WHERE id = $userId FOR UPDATE`.<br/>3. Re-verify predecessor `isRevoked === false`.<br/>4. Insert successor session, mark predecessor revoked with `replacedBySessionId`.<br/>5. Commit. |

### 3.3. Mathematical Proof of Zero Phantom Sessions
Suppose `POST /logout-all` and `POST /login` occur concurrently for user $U$:
- **Case 1 (`logout-all` acquires lock first):**
  `logout-all` holds the lock on $U$, revokes all existing sessions, and commits. `login` is blocked waiting for the lock. When `login` unblocks and acquires the lock, it creates a fresh session. *Integrity holds:* The fresh login represents an intentional authentication event that occurred chronologically after universal revocation completed.
- **Case 2 (`login` acquires lock first):**
  `login` creates session $S_{new}$ and commits. `logout-all` was blocked waiting for the lock. When `logout-all` unblocks and acquires the lock, $S_{new}$ is already committed in the table. The `UPDATE "UserSession" SET "isRevoked" = true WHERE "userId" = $userId` query scans and updates $S_{new}$ as well. *Integrity holds:* All sessions, including the racing login, are revoked.
- **Under no interleaving can a session remain active and bypass revocation.**

---

## 4. Live Access Token Invalidation Mechanics

### 4.1. Current Database Model (`UserSession`)
```prisma
model UserSession {
  id                  String       @id @default(uuid()) @db.VarChar(36)
  userId              String       @db.VarChar(36)
  user                User         @relation(fields: [userId], references: [id], onDelete: Cascade)
  refreshTokenHash    String       @unique @db.VarChar(255)
  familyId            String       @db.VarChar(36)
  replacedBySessionId String?      @unique @db.VarChar(36)
  replacedBy          UserSession? @relation("SessionRotationChain", fields: [replacedBySessionId], references: [id], onDelete: SetNull)
  predecessor         UserSession? @relation("SessionRotationChain")
  ipAddress           String?      @db.VarChar(45)
  userAgent           String?      @db.VarChar(500)
  isRevoked           Boolean      @default(false)
  expiresAt           DateTime     @db.Timestamptz
  createdAt           DateTime     @default(now()) @db.Timestamptz

  @@index([userId, isRevoked])
  @@index([familyId])
}
```

### 4.2. Immediate Access Token Invalidation Guarantee
In purely stateless JWT architectures, logging out cannot invalidate an existing access token until its expiration timestamp (`exp`). However, our application employs **statefully validated hybrid tokens**.

In [`apps/api/src/middlewares/authenticate.ts`](file:///Users/sanjais/PROJECT%20WHERHOUS/Journal/apps/api/src/middlewares/authenticate.ts#L60-L71):
```typescript
// Authoritative Database Cross-Validation: Check that session is unrevoked and active
const isSessionValid = await SessionService.validateActiveSession(payload.sid, payload.sub);
if (!isSessionValid) {
  res.status(401).json({
    success: false,
    error: {
      code: 'INVALID_SESSION',
      message: 'Session has been revoked, rotated, or expired.',
    },
  });
  return;
}
```

And in [`apps/api/src/modules/auth/session.service.ts`](file:///Users/sanjais/PROJECT%20WHERHOUS/Journal/apps/api/src/modules/auth/session.service.ts#L206-L213):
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

**Architectural Guarantee:**  
When `logout-all` updates `UserSession.isRevoked = true`, **every access token issued across all devices is immediately rejected on its subsequent request** with `401 Unauthorized` (`INVALID_SESSION`). The token does **not** linger for 15 minutes.

---

## 5. API Specification & Contract

### `POST /api/v1/auth/logout-all`
- **Method / URL:** `POST /api/v1/auth/logout-all`
- **Authorization:** `authenticate` (Valid access token required)
- **CSRF Protection:** `validateCsrf` (Requires `X-Requested-With: XMLHttpRequest` or matching trusted `Origin`)
- **Rate Limit:** 10 requests / 15 minutes per IP
- **Request Headers:**
  ```http
  Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
  X-Requested-With: XMLHttpRequest
  ```
- **Request Body:** None (`{}`)
- **Response Headers:**
  ```http
  Set-Cookie: journal_refresh_token=; Path=/api/v1/auth; Max-Age=0; HttpOnly; SameSite=Strict
  ```
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "message": "Successfully logged out of all active sessions across all devices."
  }
  ```
- **Error Responses:**
  - `401 Unauthorized`: `UNAUTHORIZED` (missing token), `TOKEN_EXPIRED`, or `INVALID_SESSION`.
  - `403 Forbidden`: `CSRF_ATTEMPT_DETECTED` (missing `X-Requested-With` header or origin mismatch).
  - `429 Too Many Requests`: `TOO_MANY_REQUESTS`.

---

## 6. Implementation Code Blueprint

### 6.1. Repository Revocation Method (`auth.repository.ts`)
```typescript
/**
 * Atomically revokes all active sessions for a user using User-Level Row Lock Mutex.
 */
public static async revokeAllUserSessions(
  userId: string,
  txClient?: Prisma.TransactionClient,
): Promise<number> {
  const execute = async (tx: Prisma.TransactionClient) => {
    // 1. Serialize concurrent session operations on the parent User row
    await tx.$executeRawUnsafe(
      `SELECT id FROM "User" WHERE id = $1 FOR UPDATE`,
      userId,
    );

    // 2. Revoke all active sessions
    const result = await tx.userSession.updateMany({
      where: {
        userId,
        isRevoked: false,
      },
      data: {
        isRevoked: true,
      },
    });

    return result.count;
  };

  if (txClient) {
    return execute(txClient);
  }

  return prisma.$transaction(async (tx) => execute(tx));
}
```

### 6.2. Service Revocation Method (`session.service.ts`)
```typescript
/**
 * Revokes all active sessions across all devices for an authenticated user.
 */
public static async revokeAllSessions(
  userId: string,
  userRole: string,
  metadata: SessionMetadata,
): Promise<{ revokedCount: number }> {
  return prisma.$transaction(async (tx) => {
    // 1. Serialize and revoke all sessions
    const revokedCount = await AuthRepository.revokeAllUserSessions(userId, tx);

    // 2. Append forensic audit log
    await tx.auditLog.create({
      data: {
        userId,
        userRole,
        action: 'USER_LOGOUT_ALL',
        entityType: 'UserSession',
        entityId: userId,
        details: {
          revokedSessionsCount: revokedCount,
          timestamp: new Date().toISOString(),
        },
        ipAddress: metadata.ipAddress || null,
        userAgent: metadata.userAgent || null,
      },
    });

    return { revokedCount };
  });
}
```

---

## 7. Integration Testing Plan (`logout-all.test.ts`)

A dedicated integration test suite `apps/api/tests/logout-all.test.ts` will validate 10 automated scenarios against `journal_test_db`:

1. **Successful Multi-Session Revocation:** User establishes 3 discrete sessions (simulating 3 devices); calls `/logout-all`; all 3 sessions in database transition to `isRevoked: true`.
2. **Immediate Access Token Neutralization:** Calling protected endpoint `GET /me` with previously valid access token from another device immediately fails with `401 Unauthorized` (`INVALID_SESSION`).
3. **Refresh Token Rejection Post-Logout:** Submitting refresh cookie from any of the revoked sessions to `/refresh` returns 401 Unauthorized.
4. **Client Cookie Clearance:** `Set-Cookie` header in response contains `journal_refresh_token=; Max-Age=0`.
5. **CSRF Header Enforcement:** Calling `/logout-all` without `X-Requested-With` header fails with `403 Forbidden` (`CSRF_ATTEMPT_DETECTED`).
6. **Concurrent Refresh/Logout Race Handling:** Executing simultaneous `/refresh` and `/logout-all` requests leaves zero active sessions in database.
7. **Concurrent Login/Logout Race Handling (Mutex Verification):** Sending simultaneous bombardment of 5 `POST /login` requests concurrently with `POST /logout-all` ensures serialization guarantees and leaves zero unauthorized lingering sessions.
8. **Cross-User Session Isolation:** Calling `/logout-all` for User A leaves active sessions of User B completely intact.
9. **Forensic Audit Log Entry:** Verifies `USER_LOGOUT_ALL` audit log contains correct `userId` and `revokedSessionsCount`.
10. **Replay Detection Preserved:** Attempting to rotate a session revoked by `logout-all` triggers `SECURITY_ALERT` and family revocation.

---

## 8. Implementation Scope & Files (Phase 3E-B)

### Files to Modify in Phase 3E-B:
- `apps/api/src/modules/auth/auth.repository.ts`: Add `revokeAllUserSessions` with `SELECT FOR UPDATE` mutex.
- `apps/api/src/modules/auth/session.service.ts`: Add `revokeAllSessions`; update `createInitialSession` and `rotateSession` to participate in user row mutex.
- `apps/api/src/modules/auth/auth.controller.ts`: Add `logoutAll` handler.
- `apps/api/src/modules/auth/auth.routes.ts`: Mount `POST /logout-all` with `authenticate` and `validateCsrf`.
- `apps/api/tests/logout-all.test.ts`: Create 10 automated integration tests.

---

## 9. Acceptance Criteria

Phase 3E Logout-All is complete when:
1. All 10 integration tests pass in `logout-all.test.ts`.
2. The user-level mutex eliminates phantom sessions under concurrent login races.
3. Access tokens are immediately rejected by `authenticate` following revocation.
4. Existing 74 tests continue passing with 100% success.
5. Client cookie is cleared and audit log is recorded.

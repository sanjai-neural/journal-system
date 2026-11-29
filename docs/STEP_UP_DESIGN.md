# Recent-2FA step-up for sensitive admin actions — design

Status: approved, implementing. No AGENTS.md rule needs to change — this is purely additive (a new, optional
check layered in front of routes that already require `authenticate` + `authorizeRole(ADMIN)`), so per the
brief this doc does not stop for a decision; it records Step 0's findings and the design, then proceeds.

## 0. Step 0 — read-only findings

### 0.1 Every admin route, and which are sensitive

All routes below are mounted under `/api/v1/admin`, already behind `authenticate` + `authorizeRole(ADMIN)`
(`src/routes/admin.routes.ts:62`). Routes NOT marked sensitive are either read-only, or a routine editorial
action (screening, assignment, decisions, revisions) that the existing 17 business rules already treat as
ordinary editorial work, not a one-way or destructive action.

| Route | Sensitive? | Why |
|---|---|---|
| `POST /papers/:paperId/direct-publish` | **Yes** | Named by the brief: bypasses peer review entirely. |
| `POST /publications/:publicationId/publish` | **Yes** | Moves a paper to the public archive. |
| `POST /publications/:publicationId/publish-online-first` | **Yes** | Same — public before the issue exists. |
| `POST /publications/:publicationId/unpublish` | **Yes** | Named by the brief: retracts a public article. |
| `PUT /archive/settings` | **Yes** | Named by the brief: journal-wide identity (ISSN, DOI prefix, name). |
| `POST /archive/issues/:issueId/release` | **Yes** | Named by the brief: makes an issue and its articles public, sends release e-mails. |
| `POST /archive/issues/:issueId/schedule` | **Yes** | Commits a future public release; shares the same risk as `release`. |
| `POST /conferences/:conferenceId/publish` | **Yes** | Named by the brief. |
| `POST /conferences/:conferenceId/archive` | **Yes** | Named by the brief. |
| `DELETE /conferences/:conferenceId` | **Yes** | Named by the brief ("conference ... delete"); only an empty `DRAFT` conference can be deleted, but still destructive. |
| `POST /users/:userId/deactivate` | **Yes** | Named by the brief ("user disable/delete"). There is no literal user *delete* anywhere in this system (confirmed by reading `admin-users.routes.ts` in full) — `deactivate` is the closest and only such action, and is the one protected. |
| `POST /users/:userId/2fa/reset` | **Yes** | Named by the brief. |
| Everything else (screening, assignments, decisions, overrides, revisions/withdrawal resolution, tracks, volumes/issues CRUD and contents, cover image, audit/analytics reads, the reminder sweep, evaluator invitations, user reactivate) | No | Routine, reversible-in-the-workflow editorial actions already covered by Rule 11 (override justification) and Rule 15 (audit trail) where relevant. Not named by the brief; adding step-up to all of them would be its own, unscoped project. |

`POST /users/:userId/reactivate` is deliberately **not** protected: it is the undo of `deactivate`, not itself
a one-way action, and over-scoping this to "every admin-users route" was not asked for.

### 0.2 How admin TOTP login, replay protection, attempt limiting, sessions and refresh rotation work today

- **TOTP verification** (`modules/auth/two-factor/two-factor.service.ts`): `TwoFactorService.consumeTotp()`
  checks a code against the stored (encrypted) secret via `verifyTotp()`, then does one atomic
  `updateMany` that only succeeds if the code's time-step is later than `lastUsedStep` — the **replay
  guard**. A step already used (even the correct code, replayed) is rejected and counted as a failure.
- **Attempt limiting / lockout**: `registerFailure()` increments `AdminTwoFactor.failedAttempts`; at
  `MAX_FAILED_CODES` (5) it locks the account for `LOCK_MINUTES` (15) via `lockedUntil`, audits
  `ADMIN_2FA_LOCKED` or `ADMIN_2FA_FAILED`, and always throws the same generic "That code is not valid."
  `assertNotLocked()` is checked before any code is even evaluated.
- **Mandatory 2FA**: every admin login (`AuthService.adminLogin` → `TwoFactorService.beginSignIn`) returns
  either `TWO_FACTOR_REQUIRED` or `ENROLLMENT_REQUIRED` — there is no path to a session without one of
  these two steps. `TwoFactorService.reset()` additionally revokes every existing session for the target
  admin, so there is no live window where an authenticated admin session exists with no 2FA row. The new
  `requireRecentStepUp` middleware's "admin without 2FA fails closed" case is therefore defensive (a future
  change, data repair, or bug could create this state) rather than reachable today — documented as such in
  the code rather than claimed as currently exploitable.
- **Sessions and refresh rotation** (`modules/auth/session.service.ts`): one `UserSession` row per issued
  refresh token; `familyId` is shared across every rotation of one continuous sign-in, `replacedBySessionId`
  links a session to the row that replaced it. Rotating (Step F, `session.service.ts:302`) creates a brand
  new row (new id, same `familyId`) and revokes the old one. Reusing an already-rotated or revoked refresh
  token is detected (`isRevoked || replacedBySessionId !== null`) and revokes the **entire family**
  (`AuthRepository.revokeSessionFamily`). The access token's JWT carries `sid` (the current session id),
  read by `authenticate` into `req.user.sessionId`.
- **Web 403 handling**: there is **no existing global 403 handler**. `api-client.ts`'s `authenticatedFetch`
  has exactly one global hook today, for `401`: a registered `refreshTokenHandler` (set from
  `AuthContext.tsx` via `setRefreshTokenHandler`) is called once, and the original request is retried once
  (`_isRetry`) if it returns a new token. Every other status, `403` included, just becomes a thrown
  `ApiClientError` that each caller's own `useApiMutation` error handler turns into a toast. The step-up
  flow needs the same shape of hook, newly built, not an existing one reused as-is.

## 1. Schema

```prisma
model UserSession {
  // ...existing columns unchanged...
  stepUpVerifiedAt DateTime? @db.Timestamptz
}
```

One nullable timestamp column. Set when a step-up code is verified; read by the middleware; copied forward
explicitly at Step F of refresh rotation (`session.service.ts`) so it survives rotation within the same
session family; never copied into a *replay* path, so a detected replay (which revokes the whole family)
also discards it, satisfying "cleared on ... family revocation" by construction — a revoked family can never
authenticate again, so there is nothing left to read `stepUpVerifiedAt` from. Sign-out revokes the single
current session (`isRevoked = true`); reading a revoked session never happens either, since `authenticate`
already requires an unrevoked session to populate `req.user` at all. Net effect: no separate "clear" step is
needed beyond the column simply not being copied onto a row that `authenticate` would ever accept again.

A brand new session issued at login starts with `stepUpVerifiedAt = null` (not carried over from a previous,
unrelated sign-in) — satisfies "not carried to a new login or another session."

## 2. `POST /auth/admin/step-up`

Mounted in `auth.routes.ts` next to the other 2FA routes, but — unlike login/enrolment, which run before a
session exists — this runs for an **already-authenticated** admin: `authenticate`, `authorizeRole(ADMIN)`,
`validateCsrf`, `adminTwoFactorRateLimiter` (the same limiter already used for `/admin/login/verify` and the
enrolment routes — reused, not duplicated).

Body: `{ code: string }` (TOTP only; recovery codes are a sign-in recovery path, not a step-up mechanism —
unscoped here). Service: a new `TwoFactorService.verifyStepUp(userId, sessionId, code, meta)` that reuses
`rowFor`, `assertNotLocked`, and the existing `consumeTotp` verbatim (same replay guard, same lockout, same
generic failure message and audit actions) — the only new behaviour is setting
`UserSession.stepUpVerifiedAt = now()` on success, and auditing `ADMIN_STEP_UP_VERIFIED` /
`ADMIN_STEP_UP_FAILED` (never the code itself, matching every existing 2FA audit entry).

A non-admin cannot call this route at all (same `authorizeRole(ADMIN)` every other admin route uses). An
admin with no 2FA row gets the existing, unmodified `TWO_FACTOR_NOT_ENROLLED` error from `rowFor`/`consumeTotp`
— no new error shape invented for a state that cannot occur today.

## 3. `requireRecentStepUp(maxAgeSeconds = 300)` middleware

Placed after `authenticate` (needs `req.user.sessionId`) and before `validateCsrf` on each sensitive route
(ordering matches the brief: "no side effects" — nothing is validated or executed before this check runs).
Reads the current session's `stepUpVerifiedAt`; `403 STEP_UP_REQUIRED` if null or older than `maxAgeSeconds`.
The clock is injected (`now: () => Date = () => new Date()`) so expiry is directly testable without real
sleeps. An admin with no `AdminTwoFactor` row at all (the defensive case from §0.2) also gets
`403 STEP_UP_REQUIRED` — the same response as "never verified," since from this middleware's point of view
they are identical, and the real distinguishing error (`TWO_FACTOR_NOT_ENROLLED`) surfaces when the client
tries to actually call `/auth/admin/step-up`, exactly as it does for ordinary sign-in today.

## 4. Web: global handler, modal, retry

Mirrors the existing 401/`refreshTokenHandler` mechanism exactly, because `authenticatedFetch` already has
the right shape for a "pause, resolve a precondition, retry once" hook:

- `api-client.ts` gains `setStepUpHandler(handler: (() => Promise<boolean>) | null)` and a branch in
  `authenticatedFetch`, structurally parallel to the 401 branch: on `403` with error code
  `STEP_UP_REQUIRED` (checked after parsing the body — once, not twice, and only on `403`), call the
  handler; if it resolves `true`, retry the original request once (`_isRetry`, same ceiling as the 401 path
  so the two can never compound into a loop).
- `AuthContext.tsx` registers the handler the same way it registers `performTokenRefresh`, except the
  handler here opens a modal and returns a promise that the modal resolves (code verified → `true`) or
  rejects (cancelled / `Escape` → the original request's error surfaces normally, exactly like a refresh
  that returns no new token today).
- The modal reuses the existing `Modal` component as-is (`components/ui/Modal.tsx` already has the focus
  trap, `role="dialog"`/`aria-modal`, Escape-to-close and backdrop-click-to-close the brief asks for — no new
  dialog primitive needed) with a `TextInput` for the code (mirroring `AdminLoginPage.tsx`'s existing TOTP
  field: `inputMode="numeric"`, `autoComplete="one-time-code"`), and an `aria-live="assertive"` region for
  the error message (the one genuinely new a11y piece, since `Modal` itself has no opinion on in-dialog
  errors).

## 5. Also in scope

- A test that fails if any migration folder's timestamp prefix sorts before the latest one already
  committed — protects against exactly the kind of mistake earlier migrations in this project were careful
  to avoid by checking `date -u` before naming a new folder.
- `npm run bootstrap` at the repo root: `npm ci`, build `@journal/shared-types`, `prisma generate` (scoped to
  `apps/api`, mirroring the existing `admin:bootstrap`/`admin:2fa-reset` workspace-delegation pattern) —
  documented in the README's "Getting started" section.

## 6. Risks / decisions made where the brief was silent

- **5 minutes** (`maxAgeSeconds = 300`) is the default step-up window — not specified by the brief; chosen to
  match the existing 2FA challenge token's own window (`CHALLENGE_MINUTES = 5` in `two-factor.service.ts`),
  so an admin is never asked to reason about two different "how long is this good for" numbers.
- Recovery codes are not accepted for step-up (TOTP only). A recovery code is meant for *regaining* access
  when the authenticator is unavailable, not for routine re-proof of an already-open session; accepting it
  here would let a leaked recovery code silently step up actions, a stronger guarantee than "prove you still
  have the authenticator" is meant to provide.
- Step-up state lives on `UserSession`, not a separate table, since it is inherently per-session (the brief's
  own wording — "survives refresh rotation within the same session family" — only makes sense as a property
  of the session, not of the user).

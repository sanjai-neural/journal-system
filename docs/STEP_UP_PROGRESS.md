# Recent-2FA step-up — progress checkpoint (Chunks 1–2 done, Chunk 3 next)

Chunk 1 (apply `stepUpAdmin()`/`stepUpWithToken()` to the existing suite) and Chunk 2 (the feature's own
tests, mutation checks, migration-order guard, bootstrap script, e2e migration) are both complete and
verified: `npm test` in `apps/api` passes in full — **66 files, 1709 tests, 0 failed, 0 skipped**. Chunk 3
(web unit test, Playwright, axe, full gates, docs) is not started yet. Do not treat that section as done
until it is re-verified.

## Done so far
- `docs/STEP_UP_DESIGN.md`: Step 0 findings (every admin route, which are sensitive, how TOTP/replay/lockout/
  sessions/refresh rotation/web 403-handling work today) and the full design. No AGENTS.md rule needed to
  change.
- Schema + migration `20261129150500_admin_step_up`: `UserSession.stepUpVerifiedAt`. Applied to `journal_db`
  and `journal_test_db` (not yet to `journal_e2e_test_db`).
- `TwoFactorService.verifyStepUp()` (reuses `rowFor`/`assertNotLocked`/`consumeTotp` verbatim — same replay
  guard, same lockout). `registerFailure`/`consumeTotp` gained an optional `failureActions` override so
  step-up failures audit as `ADMIN_STEP_UP_FAILED`/`ADMIN_STEP_UP_LOCKED`, distinct from login's
  `ADMIN_2FA_FAILED`/`ADMIN_2FA_LOCKED`, without changing any existing caller's behaviour.
- `requireRecentStepUp(maxAgeSeconds = 300, now = () => new Date())` middleware (injectable clock).
- `POST /auth/admin/step-up` (route + validation + controller), reusing `adminTwoFactorRateLimiter`.
- Applied `requireRecentStepUp()` to all 12 routes from the design's sensitive-route table (direct-publish;
  publish / publish-online-first / unpublish; archive settings PUT; issue release/schedule; conference
  publish/archive/delete; user deactivate; admin 2FA reset) — confirmed by `grep -rn "requireRecentStepUp()"`
  returning exactly 12 call sites.
- `session.service.ts` Step F (refresh rotation): copies `stepUpVerifiedAt` from predecessor to successor.
  The one other session-creating path (recovery refresh) reuses the existing successor row, so needed no
  change.
- Web: `api-client.ts` gained `setStepUpHandler` + a 403/`STEP_UP_REQUIRED` branch parallel to the existing
  401/refresh branch (peeks the body via `.clone()` so the original response is intact if not retrying).
  `AuthContext.tsx` registers the handler the same way it registers `performTokenRefresh`, renders
  `StepUpModal` (new, reuses the existing `Modal` + `TextInput` + `Button`; `TextInput`'s own `error` prop
  already renders `role="alert"`, so no extra live-region markup was needed). `AuthService.adminStepUp()`.
- `docs/API_CONTRACT.md`: new route documented, route count 191 → 192.
- `tests/helpers/route-policy.ts`: `POST /auth/admin/step-up` added to `AUTH_POLICY` as `ADMIN` (it is a
  hardcoded map per route, not dynamic introspection — missing entries silently default to PUBLIC, which is
  exactly what broke the contract test and would have broken the authorization matrix too).
- `tests/helpers/two-factor.ts`: `stepUpAdmin(admin, secret?)` — enrols a real TOTP secret if none given,
  then genuinely verifies a fresh code through the real `/auth/admin/step-up` endpoint. Plus
  `stepUpWithToken(token, secret)` — same real route, for a test that already holds a raw bearer token from
  its own sign-in flow (not a `TestUser.auth`). Both share one internal `stepUpWithAuthHeader` helper. The
  brief's "add a test helper, do not disable the guard" piece.
- Confirmed via `npx vitest run tests/api-contract.test.ts` and `tests/authorization-matrix.test.ts`: both
  pass after the route-policy fix (789 authorization-matrix tests passed, including the new route probed
  automatically for 401-anonymous/403-wrong-role).

## Chunk 1 — done
Applied `stepUpAdmin()`/`stepUpWithToken()` to every file the step-up middleware broke. `npm test` in
`apps/api` now passes in full: **64 files, 1692 tests, 0 failed, 0 skipped** (same total as the pre-feature
baseline — nothing was newly skipped to get there).

Files touched, one line per fix:
- `admin-two-factor.test.ts`: the "reset by another administrator" tests sign in fresh per-test (raw token,
  not `TestUser.auth`) and re-use the same TOTP time step as that sign-in — added `stepUpWithToken(token,
  secret)` after a `freshStep(colleague)` replay-guard reset, at all 3 call sites.
- `admin-users.test.ts`: `stepUpAdmin(admin)` **inside the `describe('deactivating', ...)` block's own
  `beforeAll`**, not the file's top-level one — the `listing` describe asserts `admin`'s own 2FA status is
  still `AWAITING_ENROLMENT`, so stepping up (which enrols a secret) earlier would have broken that
  assertion. Also stepped up the two throwaway admins in the "last active administrator" race test.
- `archive-admin.test.ts`, `archive-public.test.ts` (both `beforeAll`s — the second one also calls a
  protected route), `blinded-scrub-fail-closed.test.ts`, `conference-core.test.ts`,
  `direct-publication-analytics.test.ts`, `direct-publication-public.test.ts`, `evaluator-deactivation.test.ts`,
  `publications.test.ts`, `release-scheduler.test.ts`, `review-quality-rating.test.ts`: one
  `stepUpAdmin(ctx.admin)` (or equivalent) added right after that file's single admin actor is created.
- `direct-publication.test.ts`: top-level `ctx.admin` stepped up once; the local `admin()` factory (used by
  the editor-conflict-of-interest tests) now steps up each throwaway editor it creates; the concurrent
  "two editors publish one paper" race's `other` admin stepped up before the `Promise.all`.
- `helpers/conference-factory.ts`: `publishConference()` now calls `stepUpAdmin(admin)` itself before
  posting — fixes all 8 conference test files that go through this one shared helper
  (`conference-check-and-dashboard`, `conference-code-concurrency`, `conference-journal-numbers-unchanged`,
  `conference-public`, `conference-notifications`, `conference-guards`, `conference-submission`, plus
  `conference-core` for its direct, non-helper publish/delete calls — fixed separately there, see above).
- `file-sanitizer-pool.test.ts`, `authorization-matrix.test.ts`, `api-contract.test.ts`: were already fixed
  in the checkpoint commit before this chunk; re-verified, still pass.

Design note worth keeping in mind for Chunk 2: `requireRecentStepUp()` runs as the **first** middleware on
every protected route, before CSRF validation, body validation, and any controller-level business check
(self-action refusal, role conflict, etc.). Any existing test that expects a specific 400/403/409 business
error from a protected route must step up first, or it gets `403 STEP_UP_REQUIRED` instead — this was the
root cause of nearly every Chunk 1 failure, not a logic bug in the feature itself.

## Chunk 2 — done
- `tests/admin-step-up.test.ts` (new, 15 tests): a unit-level test of `requireRecentStepUp` itself with an
  injected clock (boundary at exactly `maxAgeSeconds`, one second past, missing session, missing `req.user`);
  every one of the 12 sensitive routes refuses without step-up and is admitted past the gate with it;
  `POST /auth/admin/step-up`'s own failure modes (wrong code, replayed code, lockout after
  `MAX_FAILED_CODES`, an admin with no 2FA enrolled, a non-admin, nobody at all, and a check that neither the
  submitted code nor the TOTP secret ever appears in an audit-log row or on the console); and the scope and
  lifetime of a step-up (does not leak to a concurrent session or a fresh login, survives a refresh-token
  rotation within the same family, and a signed-out session cannot be reused at all — a fresh sign-in after
  that starts unstepped).
- `tests/migration-order.test.ts` (new, 2 tests): the migration-folder-sort-order guard. Compares, for every
  migration folder, the commit that first added it (`git log --diff-filter=A`) against its name, and fails if
  a folder added later in git history sorts earlier by name than one added before it — the exact failure
  mode that breaks `prisma migrate deploy` on a fresh database. A second test proves the comparison logic
  itself catches a deliberately backdated synthetic case (and accepts a correctly-ordered one), since the
  real-repository test alone can't be mutation-checked without touching committed history.
- Mutation checks, both shown failing 3/3 then restored (git diff clean afterwards):
  1. Removed `requireRecentStepUp()` from the direct-publish route in `admin.routes.ts` → "refuses every one
     of them without a recent step-up" failed every time (got `400 VALIDATION_ERROR` instead of
     `403 STEP_UP_REQUIRED`). Restored, 15/15 pass again.
  2. Changed the middleware's freshness check to `verifiedAt !== null` (expiry disabled) → the boundary unit
     test failed every time (a session stepped up far in the past was still admitted). Restored, 15/15 pass
     again.
- `apps/api/package.json`: added `"generate": "prisma generate"`.
- Root `package.json`: added `"bootstrap": "npm ci && npm run build --workspace=@journal/shared-types && npm
  run generate --workspace=@journal/api"`. Ran it once end-to-end to confirm it actually works (579 packages,
  shared-types built, Prisma client generated).
- `README.md`: documented `npm run bootstrap` in both the getting-started walkthrough and the commands table.
- Applied migration `20261129150500_admin_step_up` to `journal_e2e_test_db` (`UserSession.stepUpVerifiedAt`
  confirmed present via `psql \d`).
- Full `apps/api` suite re-run after all of the above: **66 files, 1709 tests, 0 failed, 0 skipped**
  (1692 + the 17 new tests). `tsc --noEmit` and `npm run lint` both clean; Prettier applied to the new files.

Rate-limiter note for whoever edits `admin-step-up.test.ts` later: `POST /auth/admin/step-up` shares
`adminTwoFactorRateLimiter` (10 failed attempts per IP per 15 minutes, in-memory, resets only when vitest
starts a fresh module graph for the file) with every other TOTP endpoint. This file's failure-mode tests
(wrong code, replay, 5-attempt lockout + 1 more while locked, not-enrolled) total exactly **9** failed
`/auth/admin/step-up` calls — under the budget, but with only 1 to spare. A new failing-attempt test added to
this file should either reuse an existing fresh admin+wrong-code combination or move to a new file.

## Not done yet — exactly where to resume (Chunk 3)
- Web unit test for the retry-after-`STEP_UP_REQUIRED` logic in `api-client.ts`; no test exists yet for
  `StepUpModal` itself, or for the `AuthContext` wiring.
- Playwright: a spec driving the real prompt-and-retry flow (hit a protected action unstepped, see the
  modal, enter a code, see the original action complete), plus an axe-core scan of the open modal.
- `npm test` for `apps/web` has not been run since the step-up feature's web-side code was written (only
  `tsc --noEmit` on that workspace, back in the earlier checkpoint — needs re-confirming too).
- Full gate set has **not** all been run together in one pass: typecheck/lint/Prettier/API are each clean
  individually; web tests, the contract test (should still pass, re-verify), and Playwright on a fresh DB are
  still outstanding.
- `docs/API_CONTRACT.md` already has the new route (191 → 192) from the earlier checkpoint — re-check it
  against the final route list once Chunk 3's web changes (if any touch routes) land, and update
  `docs/COMPLETION_ROADMAP_AND_PROMPTS.md`'s open-items list to mark step-up done.

## Final report — not written yet
12 sensitive routes by name, exact test counts before/after, mutation evidence, decisions made where the
brief was silent, risks, and the exact commands to try the feature. Nothing has been pushed.

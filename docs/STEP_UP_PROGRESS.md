# Recent-2FA step-up — progress checkpoint (Chunk 1 done, Chunk 2 next)

Chunk 1 (apply `stepUpAdmin()`/`stepUpWithToken()` to the existing suite) is complete and verified: `npm test`
in `apps/api` passes in full — **64 files, 1692 tests, 0 failed, 0 skipped**. Chunks 2 and 3 (the feature's own
tests, mutation checks, migration-order guard, bootstrap script, e2e migration, web tests, Playwright, gates,
docs) are not started yet. Do not treat anything in those sections as done until it is re-verified.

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

## Not done yet — exactly where to resume
1. **Web**: typecheck/lint are clean but `npm test` (apps/web) has not been run since these changes, and no
   test exists yet for the retry-on-STEP_UP_REQUIRED flow, or for `StepUpModal` itself.
2. **Not started at all (Chunk 2):**
   - Migration to `journal_e2e_test_db` (run `prepare-env.ts`, or apply directly).
   - `npm run bootstrap` root script (`npm ci && build shared-types && prisma generate`) + README.
   - The migration-folder-sort-order test.
   - Every test the brief asks for on the feature itself: every sensitive route refuses without step-up and
     works with it; expiry via the injectable clock; wrong/replayed/locked-out codes; no leak across
     sessions or after re-login; survives rotation; cleared on sign-out; non-2FA admin denied; non-admin
     cannot call it; no secrets in logs.
   - Mutation checks (remove the middleware from one route; disable expiry) — not attempted.
3. **Not started at all (Chunk 3):**
   - Web unit test for the retry; Playwright for the prompt-and-retry flow; axe on the modal.
   - Full gates (typecheck/lint/Prettier/API/web/contract/Playwright-on-fresh-DB) have **not** all been run
     together — only typecheck (both apps) and the full API suite.
   - Update `docs/API_CONTRACT.md` (already has the new route from the checkpoint; re-check after Chunk 3) and
     the roadmap doc.
4. **Final report** (12 sensitive routes by name, counts before/after, mutation evidence, decisions, risks,
   try-it commands) — not written. Nothing has been pushed.

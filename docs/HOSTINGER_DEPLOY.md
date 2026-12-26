# Deploying to Hostinger

This app is a single Node.js process (Express API + the built React SPA served from the same
process, see [`web-static.middleware.ts`](../apps/api/src/web-static.middleware.ts)) backed by one
PostgreSQL database. It targets Hostinger's **Node.js hosting / hPanel "Website → Node.js"
application manager** (a VPS plan with Node.js app support, or a shared/cloud plan that offers the
Node.js application type). It does **not** run on plain PHP/static shared hosting — there is no
PHP or static-only path.

This doc covers: the exact hPanel configuration, every environment variable, the first-deploy
order, backups, rollback, and the TRUST_PROXY hop-count check. The final section lists what is
still **unverified** on Hostinger's actual infrastructure.

## 1. hPanel Node.js application settings

| Setting | Value |
|---|---|
| Node.js version | **22** (LTS) |
| Application root | repository root (the folder containing the top-level `package.json`), referred to below as **Root: `./`** |
| Application startup file | `apps/api/dist/server.js` |
| Package manager | `npm` |
| Install command (hPanel's own, if it exposes one separately from "Build") | `npm install` — **plain**, no `npm ci`. The repo's own `bootstrap` script (`npm ci && …`) is for CI and fresh local clones, not for this host. |
| Build command | `npm run build:host` |
| Startup command (if hPanel wants one, instead of just the entry file) | `npm start` (→ `node apps/api/dist/server.js`) |

`npm run build:host` runs, in order: build `@journal/shared-types` → `prisma generate` →
build `@journal/api` → build `@journal/web`. It assumes nothing has run yet except
`npm install` — unlike the existing `bootstrap`/`build` pair, which assumes `bootstrap` (which
calls `npm ci` then `prisma generate`) ran first. Do not use `bootstrap`/`build` here.

hPanel passes the environment variables to the build, so `NODE_ENV=production` makes npm skip
`devDependencies` during `npm install`, and `build:host` then fails with `tsc: command not found`
(`typescript`, `vite` and the `prisma` CLI are `devDependencies`). The root [`.npmrc`](../.npmrc)
sets `include=dev` to prevent that. Keep it; there is no need to move those packages into
`dependencies`.

## 2. Environment variables

Set these in hPanel's Node.js app "Environment variables" panel — never commit them. Values
below marked **required** make the API refuse to start in production if missing
(`apps/api/src/config/env.ts`'s `superRefine`); everything else has a safe default.

### Core

| Variable | Purpose |
|---|---|
| `NODE_ENV` | **Required.** Must be `production` — this is what turns on every guard below. |
| `PORT` | Port the Node process listens on (hPanel usually assigns this; default `5001`). |
| `DATABASE_URL` | **Required.** See §3 — must be the direct, non-pooled connection string. |
| `STORAGE_DIR` | **Required.** Absolute path to private manuscript storage, **outside** the application root (see §7, storage persistence). Never inside `dist/` or anything a redeploy overwrites. |
| `CORS_ORIGIN` | **Required.** Your public site origin, `https://yourdomain.tld` (no trailing slash). |
| `FRONTEND_URL` | **Required.** Same public `https://` origin — used in links sent by e-mail (verification, invitations, decision letters). |
| `WEB_DIST_DIR` | Not in the Zod schema — read directly from `process.env` by `web-static.middleware.ts`. Leave unset; it defaults to `apps/web/dist` relative to the built API, which is correct after `build:host`. Only set it if you relocate the built web assets. |

### Secrets (each `openssl rand -hex 48`, each **required**, each **must differ from the other two**)

| Variable | Purpose |
|---|---|
| `JWT_ACCESS_SECRET` | Signs access/refresh tokens. Must not equal the published dev secret. |
| `RECOVERY_ENVELOPE_SECRET` | Encrypts password-recovery tokens. Must differ from `JWT_ACCESS_SECRET`. |
| `TOTP_ENCRYPTION_SECRET` | Encrypts stored admin 2FA secrets. Must differ from the other two. |

### E-mail (SMTP is the only provider allowed in production)

| Variable | Purpose |
|---|---|
| `EMAIL_PROVIDER` | **Required**, must be `smtp`. |
| `SMTP_HOST` | **Required.** |
| `SMTP_PORT` | Default `587`. |
| `SMTP_SECURE` | `true`/`false` — `true` for port 465, `false` for STARTTLS on 587. |
| `SMTP_USER`, `SMTP_PASS` | SMTP auth credentials. |
| `EMAIL_FROM_NAME`, `EMAIL_FROM_ADDRESS` | From-header shown to recipients. |
| `SUPPORT_EMAIL` | Shown in outgoing mail footers. |
| `JOURNAL_NAME` | Default journal display name (only used where no `Journal` row's own name applies). |

### Reverse proxy / networking

| Variable | Purpose |
|---|---|
| `TRUST_PROXY` | **Required** to not equal `true`. Set to the exact hop count between the client and this process (typically `1` if Hostinger/hPanel fronts the app with its own proxy — see §6 to confirm). `false` (the default) is only correct if nothing sits in front of this process. |
| `JSON_BODY_LIMIT` | Default `1mb`. |
| `LOGIN_MAX_FAILED_ATTEMPTS` | Per-IP failed sign-in cap (author/evaluator portals); default `10`. |
| `REFRESH_RATE_LIMIT_MAX` | Per-IP `/auth/refresh` cap per 15 min; default `60`. Raise it if many users share one office NAT address. |
| `ADMIN_2FA_MAX_FAILED_PER_IP` | Default `10`. |
| `ADMIN_STEP_UP_MAX_FAILED_PER_USER` | Default `10`. |

### Schedulers (background sweeps)

| Variable | Purpose |
|---|---|
| `ENABLE_SCHEDULER` | Reminder sweep (invitation/review-deadline reminders). Default `false` — set `true` to enable. See §7, process recycling. |
| `REMINDER_SWEEP_INTERVAL_MINUTES` | Default `60`. |
| `REMINDER_LEAD_DAYS` | Default `3`. |
| `ENABLE_RELEASE_SCHEDULER` | Scheduled issue release. Defaults to `true` outside tests — leave as-is unless you have a reason to disable it. |
| `RELEASE_SWEEP_INTERVAL_SECONDS` | Default `60`. |

**Publication fees (Razorpay, optional)**

| Variable | Purpose |
| --- | --- |
| `PAYMENT_ENCRYPTION_SECRET` | At least 32 random characters, different from every other secret (for example from `openssl rand -hex 32`). It encrypts the Razorpay keys in the database. Changing it means entering those keys again. |

The Razorpay keys are **not** environment variables. An administrator enters them under Admin → Payments → Settings, which
checks them with Razorpay first. Then turn payment on there, and set the fee under Admin → Journals → (journal) →
Publication fee. Without `PAYMENT_ENCRYPTION_SECRET` online payment stays off and everything else works.

For each mode, also add a webhook in the Razorpay dashboard: the address shown on that screen
(`https://<your domain>/api/v1/webhooks/razorpay/test` or `/live`), the events `payment.captured` and `order.paid`, and a
new secret, which you then enter on the same screen. Live mode cannot be switched on without it.

The release sweep finds payments that neither the browser nor the webhook reported, and finishes interrupted publications
(`ENABLE_RELEASE_SCHEDULER`), so keep that sweep on. Refunds are made in the Razorpay dashboard. In its payment
capture settings, keep automatic capture on: a payment that is only authorised does not count, and Razorpay returns it.

### Other (safe defaults; only change if you know you need to)

`REVIEW_INVITATION_TTL_DAYS`, `DEFAULT_REVIEW_DEADLINE_DAYS`, `APPLICATION_RATE_LIMIT_MAX`,
`MAX_PENDING_APPLICATIONS`, `AUDIT_EXPORT_MAX_ROWS`, `BLIND_SCRUB_TIMEOUT_MS`,
`BLIND_SCRUB_WORKER_POOL_SIZE`, `BLIND_SCRUB_WORKER_MAX_OLD_GEN_MB`, `FILE_SCANNER` (`none` unless
a ClamAV daemon is reachable from this host — see §7), `JWT_ISSUER`, `JWT_AUDIENCE`,
`REFRESH_TOKEN_TTL_DAYS`, `ACCESS_TOKEN_TTL_MINUTES`.

Leave `ORCID_CLIENT_ID`/`ORCID_CLIENT_SECRET`/`ORCID_REDIRECT_URI` and `SIMILARITY_PROVIDER`
unset — no adapter is installed for either; setting them makes the server refuse to start
(by design, see `docs/INTEGRATIONS.md`). Never set `UPLOAD_BASE_DIR` in production — it exists
only to redirect storage for tests/E2E and silently overrides `STORAGE_DIR` if set.

## 3. DATABASE_URL: direct connection, not pooled

`DATABASE_URL` **must** be the **direct (non-pooled)** PostgreSQL connection string, with
`sslmode=require` if the database is reached over the network (Hostinger's own managed database,
or any external provider) rather than a `localhost` instance on the same machine. Two independent
reasons both apply:

1. **Prisma's own migration lock.** `prisma migrate deploy` takes a PostgreSQL advisory lock for
   the duration of the migration run. A transaction-pooled connection (e.g. a PgBouncer endpoint
   in transaction mode) can hand the underlying physical connection back to the pool between
   statements, which can break that lock's guarantee.
2. **The app's own advisory locks.** `JournalCodeService` and `ConferenceCodeService`
   (`apps/api/src/modules/journals/journal-code.service.ts`,
   `apps/api/src/modules/conferences/conference-code.service.ts`) each take a
   `pg_advisory_xact_lock` keyed by `journalId`/`conferenceId` to serialise paper-code
   generation with zero gaps and zero collisions. This is transaction-scoped (auto-released at
   `COMMIT`/`ROLLBACK`), so it tolerates a pooler correctly only if the pooler never splits one
   transaction across two physical connections — not guaranteed by every pooled endpoint. Use the
   direct URL to avoid depending on that guarantee at all.

If Hostinger only offers a pooled connection string for its managed database product, use the
direct/unpooled variant it also publishes (most managed Postgres products — including Hostinger's
— expose both); do not use the pooled one for this app.

## 4. First deploy — exact order

Run steps 1–3 **from your own machine**, against the production `DATABASE_URL`, never from the
Hostinger server itself (the server has no reason to hold production secrets beyond the ones in
its own env panel, and `admin:bootstrap` is a one-time interactive action, not part of the app's
runtime):

1. **Apply migrations**: from `apps/api`, with `DATABASE_URL` set to the production direct URL,
   run `npx prisma migrate deploy`.
2. **Bootstrap the first admin**: with the same `DATABASE_URL`, plus `BOOTSTRAP_ADMIN_EMAIL`,
   `BOOTSTRAP_ADMIN_PASSWORD` (≥12 chars, upper/lower/digit/symbol), `BOOTSTRAP_ADMIN_NAME`, and
   optionally `BOOTSTRAP_ADMIN_TOTP_SECRET`, run `npm run admin:bootstrap` from the repo root.
   This is the **only** way an admin account is ever created (Rule 3 — no public registration
   route exists for this role).
3. **Confirm** the default `Journal` row exists (every fresh database gets one from migration
   `20261201180700_journal_core_schema`) and that the bootstrap admin can sign in at
   `/admin/login` on a draft/staging URL if you have one, before pointing the real domain at it.
4. **Then**, on Hostinger: set every environment variable from §2, trigger the deploy (install →
   `build:host` → start), and confirm `GET /healthz` and `GET /readyz` (see §5) both return `200`.

On every **later** deploy, run `npx prisma migrate deploy` the same way (from your machine,
against production `DATABASE_URL`) **before** triggering the Hostinger build/restart, so the
schema is never behind the code that is about to start reading it.

## 5. Health checks

- `GET /healthz` — liveness only (no DB check): `{"status":"ok","clientIp":"…"}`. Always `200` if
  the process is up at all. Point any uptime/liveness monitor here.
- `GET /readyz` — readiness: probes the database, returns `200 {"status":"ok"}` or
  `503 {"status":"error"}`. No error detail, connection string or stack trace is ever echoed.

## 6. Verifying TRUST_PROXY from outside the process

A wrong hop count silently collapses every client's rate-limit bucket and audit-log IP to the
proxy's own address, or — worse, with `TRUST_PROXY=true` — lets any client spoof its own IP. Check
it after every deploy that changes this setting:

```
curl -s -H "X-Forwarded-For: 203.0.113.9" https://yourdomain.tld/healthz
```

- With the correct hop count (`TRUST_PROXY=1` and exactly one real proxy in front), the response's
  `clientIp` is **your real IP as seen by Hostinger's own proxy**, not `203.0.113.9` — proving the
  forged header you added was treated as an extra, untrusted hop and ignored.
- If `clientIp` comes back as `203.0.113.9`, `TRUST_PROXY` is set too high (or `true`): an
  attacker-supplied header is being trusted. Lower it.
- If `clientIp` is some internal/proxy address instead of your real one, `TRUST_PROXY` is set too
  low (likely `false` while a proxy really is in front): raise it.

The server also logs the resolved behaviour once at start-up (`"Client IP source configured"`,
`apps/api/src/trust-proxy.ts`) — check this log line matches what you expect before running the
curl check.

## 7. Backups and restore

Nothing here is automated by the codebase (Phase E item, not built) — until it is, do this by hand
or your own cron job:

- **Database**: `pg_dump --format=custom "$DATABASE_URL" > backup-$(date +%Y%m%d).dump`, run on a
  schedule from wherever you can safely hold the direct production `DATABASE_URL` (your own
  machine or a trusted job runner — not committed, not logged).
- **Storage**: archive `STORAGE_DIR` (manuscripts, blinded copies, decision-letter/certificate
  caches, SMTP outbox if `EMAIL_PROVIDER=file` is ever used) with the same cadence, e.g.
  `tar czf storage-$(date +%Y%m%d).tar.gz -C "$(dirname "$STORAGE_DIR")" "$(basename "$STORAGE_DIR")"`.
  Back up the database and storage **together** (same run) — a manuscript row and its file must
  restore to the same point in time.
- **Restore test** (do this at least once before relying on the backup): restore the dump into a
  **scratch** database (`pg_restore --dbname=journal_restore_test backup.dump`), restore the
  storage archive into a scratch directory, point a local checkout's `.env` at both, and confirm
  the app starts and a known paper's manuscript downloads correctly. Never restore-test against
  the production database or production `STORAGE_DIR`.

## 8. Rollback

1. **Code**: redeploy the previous Hostinger build (or `git checkout` the previous tag/commit
   locally and push/redeploy it through the same build pipeline). There is no blue/green slot
   built in — this is a brief-downtime rollback.
2. **Database**: this app's migrations are additive/backfilling, not destructive, by convention
   (see `AGENTS.md` §6.3, §12 — immutable versions, no hard deletes), so rolling back *code* to a
   migration *behind* the database's current state is usually safe (older code simply doesn't use
   newer columns/tables). If a rollback must also undo a migration, there is no `prisma migrate
   down` tooling wired up here — restore from the most recent backup (§7) instead of attempting a
   manual reverse migration.
3. **Verify**: `GET /healthz` and `/readyz` both `200`, then exercise one real login per role.

## 9. UNVERIFIED on Hostinger — read before relying on this in production

These are real operational risks that nothing in this codebase or this doc has been able to
verify against Hostinger's actual infrastructure, because that requires an actual deployed
instance to observe:

- **Process recycling vs. the in-process schedulers.** `ENABLE_SCHEDULER` and
  `ENABLE_RELEASE_SCHEDULER` run as plain `setInterval` timers inside the one Node process
  (`apps/api/src/jobs/scheduler.ts`, `release-scheduler.ts`). If Hostinger's Node.js hosting
  sleeps, restarts, or recycles idle processes (common on lower-tier / shared Node plans), these
  sweeps simply stop firing while the process is down and resume only once it's running again —
  there is no cron-style "catch up on what was missed" behaviour beyond each sweep's own
  idempotent re-check of current state. Confirm whether your specific Hostinger plan keeps a
  Node.js app running continuously, or find and schedule an external trigger (e.g. an hPanel cron
  job hitting an internal sweep endpoint) if it doesn't.
- **Memory limits.** `BLIND_SCRUB_WORKER_POOL_SIZE` (default 2) and
  `BLIND_SCRUB_WORKER_MAX_OLD_GEN_MB` (default 512 MB **per worker**) were sized for a
  development machine. Confirm your Hostinger plan's actual memory ceiling accommodates the main
  process plus up to `BLIND_SCRUB_WORKER_POOL_SIZE` worker threads at that cap simultaneously, and
  lower the pool size or per-worker cap if it does not.
- **Storage persistence across deploys.** `STORAGE_DIR` must point outside whatever directory
  Hostinger wipes or replaces on each deploy. This doc says "absolute path outside the application
  root" as a rule, but the actual deploy mechanics (does a new deploy replace the whole app
  directory? is there a persistent volume / "data" directory Hostinger documents separately?) have
  not been confirmed against a real Hostinger Node.js app. Verify this before the first real
  manuscript upload, with a throwaway file: upload something, redeploy, confirm it's still there.
- **argon2 / Prisma native binaries on Hostinger's build host.** `argon2` compiles a native
  addon and Prisma downloads a platform-specific query-engine binary during `npm install` /
  `prisma generate`. Both need to match Hostinger's actual build/runtime OS and CPU architecture
  (and need network access during install/build to fetch prebuilt binaries, or a working native
  toolchain to compile `argon2` from source if no prebuilt binary matches). Confirm this build
  completes without falling back to a source compile that then fails for lack of `python3`/`make`/
  a C++ toolchain on the build host.

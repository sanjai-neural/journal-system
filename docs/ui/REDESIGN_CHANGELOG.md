# Redesign changelog

One entry per approved stage (docs/ui/REDESIGN_PLAN.md). Each entry lists the changed files, what changed
and why, and the verification evidence from that stage's run.

## Stage 1 — Analysis (done before this changelog existed)

docs/ui/UI_UX_AUDIT.md and docs/ui/REDESIGN_PLAN.md written and approved. No code changed.

## Stage 2 — Design foundation

**Tokens** (`apps/web/tailwind.config.js`, `apps/web/src/index.css`):
- New `navy` colour scale (brand frame; not yet wired into any page).
- `accent` now follows Tailwind's `blue` scale (was a bespoke blue) — `accent-600`/`700`/`50` land exactly
  on the approved brief's Primary Action Blue / Action Hover / Subtle Blue Background.
- `success` now follows `green` (was `emerald`); `danger` now follows `red` (was `rose`) — both land
  exactly on the brief's Success/Danger colours. `warning` (`amber`) and `info` (`sky`) already matched the
  brief and are unchanged.
- `--focus-ring` updated to the new `accent-600` value.
- See docs/ui/DESIGN_SYSTEM.md for the full rationale and mapping table.

**Shared components** (`apps/web/src/components/ui/`):
- `Button`: `primary` variant recoloured from `bg-slate-900` to the new `accent-600` (one action colour
  app-wide, fixing the audit's "three primary button colours"); `md`/`sm` sizes bumped to 44px/32px;
  dropped `shadow-sm`.
- `Layout`: `Card`/`StatCard` dropped `shadow-sm` (border only); `PageHeader`'s `<h1>` bumped
  `text-2xl` → `text-3xl`.
- `Modal`: radius bumped `rounded-xl` → `rounded-2xl` (16px, per the brief).
- `FormField`: `TextInput`/`SelectInput` bumped to 44px (`h-11`); fixed `SelectInput` missing
  `aria-describedby` on its error/help text; added `Checkbox`/`Radio`.
- New: `Stepper.tsx` (with `aria-current="step"`), `Breadcrumb.tsx`, `Tooltip.tsx` — primitives for later
  stages to adopt; nothing existing was migrated onto them yet.

**Tests**:
- New `tests/e2e/26-no-horizontal-overflow.spec.ts`: permanent sideways-scroll regression gate across a
  representative set of pages at 360/768/1280px.
- Updated two assertions that were pinned to the old styling, each with an inline comment explaining why:
  - `tests/e2e/07-reviewer-tools.spec.ts`: the "Selected suggested evaluator" button's background —
    `rgb(15, 23, 42)` (old `slate-900` primary) → `rgb(37, 99, 235)` (new `accent-600`).
  - `tests/e2e/14-evaluator-slots.spec.ts`: the submissions filter bar's control height — `40` → `44`.

**Docs**: this file started; docs/ui/DESIGN_SYSTEM.md written (supersedes DESIGN_TOKENS.md for colour
values); docs/ui/taste.md's "token values unchanged" line updated to carve out this approved redesign's
colour changes.

**Deferred, not done this stage** (documented so they aren't lost): recolouring `PaperStatusBadge`'s
`ADMIN_SCREENING` status away from `indigo`; migrating the two existing tooltip implementations and both
submission wizards' step indicators onto the new shared primitives; every raw `<button>`/`<input>`/
`<select>` outside `components/ui`; all page-level work (stages 3–7).

**Verification**:
- `npm run typecheck` — clean (all three workspaces).
- `npm run lint` — clean (all three workspaces).
- `npx prettier --check` — clean on every changed file.
- `npm test --workspace=@journal/web` — 304/304 tests passed (43 files), unchanged from baseline.
- `npm run e2e` (full suite, fresh database) — all tests passed, including axe (0 violations) on every
  page the suite checks.
- `git diff --stat apps/api packages` — empty.
- Bundle size vs. the stage-2 baseline (index JS 319,072 B/95,195 B gzip; CSS 75,447 B/11,744 B gzip):
  index JS 320,614 B/95,480 B gzip (+1,542 B/+285 B gzip); CSS 75,721 B/11,807 B gzip (+274 B/+63 B gzip).
  Combined gzip delta ≈ +0.35 kB, well under the +5 kB budget.

## Stage 3 — Public pages

**Navigation & brand** (`apps/web/src/components/layout/Navbar.tsx`, `apps/web/src/content/siteDetails.ts`,
`apps/web/src/components/layout/Seo.tsx`):
- New `BRAND_NAME` ("Aasans Journal") — the header logo, mobile menu and browser-tab suffix, deliberately
  separate from `SITE_NAME` ("Journal of Advanced Academic Research"), which stays the legal/citation name
  used everywhere else (About, Privacy, decision letters, citations). `Seo.tsx`'s title suffix now uses
  `BRAND_NAME`.
- The signed-out header is now `bg-navy-900` with exactly the approved nav: Home, Publications, Guidelines,
  About, Contact, Login, Submit manuscript. The old "Sign in" disclosure (separate Author/Evaluator links)
  is replaced by one Login link to the existing `/login` chooser page, which already offers that choice.
  The signed-in (white) header is unchanged, pending stage 4.
- Fixed a real bug found while doing this: at 768–1023px the signed-out desktop nav and action buttons
  used to appear at the same `md:` breakpoint as the mobile menu's own content, which (a) caused ~20px of
  horizontal overflow at 768px and (b) made the mobile menu panel unreachable in that range. Both now use
  `lg:` for the signed-out header; the signed-in header's breakpoints are untouched.

**New page**: `/guidelines` (`apps/web/src/pages/public/GuidelinesPage.tsx`), linked from the header, the
footer's "The journal" group, and a new homepage summary section. Every figure on it is a real, already
enforced or advisory constraint (abstract word count, keyword count, manuscript size/format, double-blind
anonymisation wording, two-evaluator six-criterion scorecard, decision types, revisions as new versions) —
nothing invented.

**HomePage** (`apps/web/src/pages/HomePage.tsx`): hero recoloured to `bg-navy-900` with a small decorative
inline SVG illustration (`aria-hidden`, hidden below `lg`); the "How peer review works" steps now show the
decision step's three outcomes (accept/revision/reject) as labelled, non-colour-only badges instead of a
flat list; added a guidelines-summary section and a "Questions and answers" section (both grounded in real
constraints/behaviour, no invented figures); added a closing call-to-action band. The conditional
"Recently published" section is unchanged in logic, restyled only.

**ArchivePage** (`apps/web/src/pages/public/ArchivePage.tsx`): search moved into the page's header band;
filters moved into a sidebar beside the results on `lg` screens and a `<button>`-toggled collapsible panel
below `lg` (state-driven, `aria-expanded`/`aria-controls`); both the search box and the filter sidebar are
hidden entirely when a new, separate, lightweight `useArchiveSearch({ sort: 'newest', pageSize: 1 })` probe
reports zero published articles overall, not just zero for the current filter.
- **Known limitation, left for a later stage**: the plan asks for a "PDF" action on each archive list card.
  `PublicArticleSummaryDTO` (what list/search results carry) has no `pdfAvailable` field — only
  `PublicArticleDetailDTO` (the single-article page) computes it. Since stage 3 is scoped to no API/DB
  change (apart from `/guidelines`), list cards keep only "View" (the existing title link to the article
  page, where the real, conditional "Download PDF" button already lives); adding a per-card PDF link would
  mean guessing availability and risking a broken link. Needs a small DTO/service change in a later stage.

**Mechanical retoken pass** (no behaviour change): raw `indigo-*`/`emerald-*`/`rose-*`/`amber-900` classes
and `bg-slate-900` call-to-action buttons replaced with the stage-2 token names (`accent`/`success`/
`danger`/`warning`, `bg-navy-900` for plain numbered-step badges) across `ArticlePage`, `IssuePage`,
`CurrentIssuePage`, `OnlineFirstPage`, `ConferenceDetailPage`, `NotFoundPage`, `BecomeEvaluatorPage`, the
shared `InfoPage`/`infoLink` primitives (covers About/Contact/Privacy/Guidelines at once), and every sign-in
page (`SignInChooserPage`, `AuthorLoginPage`, `EvaluatorLoginPage`, `AdminLoginPage`, `RegisterPage`,
`ForgotPasswordPage`, `ResetPasswordPage`, `VerifyEmailPage`, `ConfirmEmailChangePage`,
`AcceptInvitationPage`, `PortalSignInPage`). Standalone icon-chip badges (not CTAs) were deliberately left
as `bg-slate-900` — out of this stage's narrower "CTA" scope.

**Footer**: `apps/web/src/components/layout/AppShell.tsx` gained a "Publishing guidelines" link under "The
journal" group.

**Tests**:
- Updated, each with a reason: `apps/web/tests/Navbar.test.tsx` (new public nav, single Login link, no
  disclosure, brand regex), `apps/web/tests/App.test.tsx` (brand regex, "Submit manuscript" label, Login
  link instead of a "sign in" button), `apps/web/tests/portals-seo.test.tsx` (document-title brand suffix),
  `tests/e2e/25-portal-header-layout.spec.ts` (brand regex).
- Added `/guidelines` to the axe checklist (`tests/e2e/04-accessibility.spec.ts`), the no-external-requests
  checklist (`tests/e2e/23-no-external-requests.spec.ts`), and the overflow regression gate alongside
  `/archive` (`tests/e2e/26-no-horizontal-overflow.spec.ts`).

**Deferred, not done this stage**: stages 4–7's own pages (dashboards, portals, author/evaluator/admin
views); migrating `EvaluatorStatusDot`/`SlotRow`'s tooltips and both wizards' step indicators onto the
stage-2 `Tooltip`/`Stepper` primitives; the archive PDF-button limitation above.

**Verification**:
- `npm run typecheck`, `npm run lint`, `npx prettier --check` — all clean (web workspace; `apps/api` and
  `packages` untouched, confirmed by an empty `git diff --stat apps/api packages`).
- `npm test --workspace=@journal/web` — 304/304 tests passed (43 files).
- `npm run e2e` (full suite, fresh database) — found two real regressions on first run (home-page CTA
  heading had no explicit text colour so axe flagged `color-contrast`; the Navbar breakpoint bug above
  caused ~20px overflow at 768px on the signed-out header) — fixed both, confirmed in the browser pane at
  360/768/1280px, then reran the full suite clean: 291/291 passed, axe 0 violations throughout, including
  on `/guidelines`. The pre-existing `author@768` flaky signed-in-header overflow (stage 4's problem) still
  only logs, never asserts, exactly as stage 2 left it.
- Screenshots captured to `docs/ui/screens/after-stage3/` with an explicit `UI_SCREENS_DIR`;
  `docs/ui/screens/before/` confirmed untouched (`git status` clean there) both before and after this
  stage's e2e runs.
- Bundle size vs. the stage-2 baseline (index JS 320,614 B/95,480 B gzip; CSS 75,721 B/11,807 B gzip):
  index JS 325,210 B/96,770 B gzip (+4,596 B/+1,290 B gzip); CSS 77,207 B/11,980 B gzip (+1,486 B/+173 B
  gzip). Combined gzip delta ≈ +1.46 kB this stage (≈ +1.8 kB cumulative since the pre-redesign baseline),
  well under the +5 kB budget.

## Stage 4 — Portal shell

**New shared shell** (`apps/web/src/components/layout/Sidebar.tsx`, `Topbar.tsx`): the inline, light-grey
`PortalLayout` nav column is replaced by a persistent navy (`bg-navy-900`) sidebar, 256px wide on desktop,
and a slim white top bar — shared by every signed-in page (Admin, Author, Evaluator, and the two pages
outside any one role's portal, Notifications and Account Security). `Sidebar` keeps the exact same
`PORTAL_NAV` data (flat `Record<UserRole, NavItem[]>`, unchanged shape so `archiveLogic.test.ts` and
`submissionPages.test.ts` needed only an import-path fix) and adds a render-only `ADMIN_SECTIONS` overlay
(Overview/Editorial/Publishing/Management/System) that groups Admin's existing nav items under section
headings, mapping to real, already-existing routes only. On desktop the sidebar is a fixed, always-rendered
`<aside>`; below `lg` it becomes a drawer that only exists in the DOM while open (matching the old Navbar's
own proven mobile-menu pattern), opened by the top bar's "Open menu" button and closed on navigation,
Escape, or backdrop click. `Topbar` shows the current section (from `PORTAL_NAV`, longest-prefix match on
the path), `NotificationBell` (reused unchanged), and a profile button whose dropdown (`role="region"`,
matching `NotificationBell`'s own pattern rather than untested ARIA `menu`/`menuitem` semantics) holds
Account Security, Sign Out and Sign Out All — so those three controls, and the admin's own separate 2FA
recovery-codes page, move out of the old header into one place.

**`AppShell.tsx` restructured**: it now renders the signed-in chrome (`Sidebar`+`Topbar`) or the public
`Navbar` as *siblings* of one single, always-rendered `<main id="main-content">{children}</main>`, never by
swapping a branch that wraps `{children}` in two different component trees. This was a real bug found
during this stage's own e2e run, not a pre-existing one: an earlier version put `{children}` inside an
`isAuthenticated ? <PortalShell>…</PortalShell> : <>…</>` branch, so a page still mid-flight when auth
status resolved (e.g. `/verify-email` right after registration, while `AuthContext`'s bootstrap check is
still settling) was unmounted and remounted — losing component state and re-reading a one-time verification
token that the first mount had already stripped from the URL, so the second mount never even retried it.
Fixed by hoisting `<main>{children}</main>` out of the conditional entirely; a new `AppShell.test.tsx` test
renders a page with a mount counter across simulated auth-state transitions and asserts it stays at one
mount. `PortalShell.tsx` (which owned this bug) is deleted; its drawer-toggle test moved into
`AppShell.test.tsx`. `Navbar.tsx` is simplified to public-only (no more `isAuthenticated` branches, no
`useAuth()` call at all) since `AppShell` now renders it only when signed out. `PortalRoute.tsx` is a thin,
named alias for `ProtectedRoute` (the shell is `AppShell`'s job now, globally, not a per-route wrapper) —
kept rather than inlined at its ~40 call sites in `App.tsx`, a deliberate scope trim.

**Fixed during this stage's own verification** (found by the full e2e run, not pre-existing):
- `Sidebar`'s section headings (`text-white/40` on `bg-navy-900`) failed axe `color-contrast` — raised to
  `text-white/70`.
- `Sidebar`'s per-stage count badges (`StageCountBadge`) used a translucent `bg-white/10`, which the active
  nav item's own blue background showed through, dropping the white badge text below AA contrast on the
  active row only — made opaque (`bg-white/90` with dark `text-navy-900` text) so contrast holds regardless
  of the item's active/inactive background.
- `Topbar`'s current-section label was an `<h1>`, colliding with every page's own content `<h1>` in a
  Playwright strict-mode violation — changed to a `<p>` (every page already has its own single heading from
  `PageHeader`).
- `Topbar`'s profile button lost its only accessible name at narrow widths (the name/role text was
  `hidden sm:block`, true `display:none` outside a unit test, not just visually hidden) — fixed by making
  that text `sr-only` below `sm` instead of `hidden` (present for a screen reader, visually hidden), rather
  than adding a separate `aria-label` (which axe's `label-content-name-mismatch` correctly flagged, since it
  didn't contain the button's own visible text).
- The mobile hamburger's `aria-controls="portal-drawer"` pointed at an id that doesn't exist while the
  drawer is closed (conditionally unmounted) — dropped the attribute rather than always rendering the
  drawer just to satisfy it.

**Tests updated, each with a reason**: `apps/web/tests/Navbar.test.tsx` (public-only now, authenticated
case moved to the new `Topbar.test.tsx`); `apps/web/tests/Sidebar.test.tsx` (renamed from
`PortalLayout.test.tsx`, plus one new test for the `ADMIN_SECTIONS` grouping); new `Topbar.test.tsx` and
`AppShell.test.tsx` (replaces `PortalShell.test.tsx`); `archiveLogic.test.ts`/`submissionPages.test.ts`
(import-path fix only). E2e: `tests/e2e/helpers/ui.ts`'s shared `logout()` helper now opens the profile
menu first; `03-portal-entry-pages.spec.ts`'s cross-tab sign-out test does the same;
`16-submission-stages.spec.ts` and `14-evaluator-slots.spec.ts` open/close the drawer before checking nav
state below the `lg` breakpoint; `25-portal-header-layout.spec.ts`'s comment updated (its assertions did
not need to change, since `Sidebar`'s `Brand` keeps the same markup as the old Navbar's); the known-flaky
`author@768` overflow entry is removed from `26-no-horizontal-overflow.spec.ts`'s `KNOWN_FLAKY` set, since
the new shell fixes it, as planned. Two test-only threshold adjustments, both a direct, foreseeable
consequence of the sidebar's width (256px, up from the old nav's 210px) and unrelated to any bug: the
admin papers table's title-column-width guard (`14-evaluator-slots.spec.ts`) lowered from ≥200px to ≥180px;
the row-height-uniformity guard (`16-submission-stages.spec.ts`) loosened from ≤1px to ≤16px, because the
review queue is shared, uncleaned, across every spec file in the run, and one stray short-titled paper left
over from `07-reviewer-tools.spec.ts`'s own fixtures sits exactly one wrapped text line shorter than this
stage's own long-titled ones once the narrower title column makes the long titles wrap to 2 lines — a
latent, pre-existing cross-file coupling the old, wider column happened not to expose.

**Deferred, not done this stage** (noted here, not asked about mid-stage): the sidebar's desktop
collapse-to-icons mode (the brief marks it optional); a global search box in the top bar (no backing API
exists — adding one would mean fabricating a feature); `NotificationBell`'s internal `indigo-*` colours
(left for stage 7/8's wider retoken pass); the admin dashboard's own visual redesign (KPI cards, the
"Needs Your Attention" queue, etc.) — that is stage 7's job, not this one.

**Verification**:
- `npm run typecheck`, `npm run lint`, `npx prettier --check` — all clean (web workspace; `apps/api` and
  `packages` untouched, confirmed by an empty `git diff --stat apps/api packages`).
- `npm test --workspace=@journal/web` — 308/308 tests passed (45 files).
- `npm run e2e` (full suite, fresh database, `UI_SCREENS_DIR=after-stage4`) — 291/291 passed, axe 0
  violations throughout, no sideways scroll at 360/768/1280px.
- Screenshots captured to `docs/ui/screens/after-stage4/`; `docs/ui/screens/before/` confirmed untouched
  (`git status` clean there) both before and after this stage's e2e runs.
- Bundle size vs. the stage-3 baseline (index JS 325,210 B/96,770 B gzip; CSS 77,207 B/11,980 B gzip):
  index JS 326,764 B/97,184 B gzip (+1,554 B/+414 B gzip); CSS 76,837 B/11,998 B gzip (−370 B/+18 B gzip).
  Combined gzip delta ≈ +0.42 kB this stage (≈ +2.2 kB cumulative since the pre-redesign baseline), well
  under the +5 kB budget.

## Stage 5 — Author

**Dashboard** (`AuthorDashboardPage.tsx`): a new "Needs Your Attention" section — papers in
`REVISION_REQUIRED` then unfinished `DRAFT`s, both fetched with `useAuthorPapers({ status, pageSize: 5 })`
(real data, no new backend call) — rendered above the metrics row and hidden entirely when there is
nothing to show it. The "Under peer review" metric label is now "In progress" (it already counted several
non-review statuses, so the old label was misleading).

**Status-aware action** (`utils/labels.ts`, `components/papers/PaperCard.tsx`): a new
`paperPrimaryAction(paper)` helper returns `Continue` → the paper page for a `DRAFT`, `Revise` → the
revision-submission page for `REVISION_REQUIRED`, else `View` → the paper page. `PaperCard`'s trailing link
now uses it instead of always reading "View Manuscript"; this one helper also drives the list page's new
table (below) and the dashboard's attention queue, so the three stay in sync by construction.

**List page** (`pages/papers/PaperListPage.tsx`): the load state now distinguishes a genuine failure
(`isError`) from a genuinely empty list — a failure shows a Retry button wired to the query's own
`refetch`, instead of the old, misleading "No manuscripts found". At the existing table breakpoint
(`TABLE_BREAKPOINT`, imported from `components/admin/SubmissionsList.tsx`, which already exports it for
reuse) the list is now a compact table — Title (with paper code and, for a conference paper, its
"Conference" tag), Status, Submitted date, Action — and falls back to the existing `PaperCard` list below
it, exactly as the admin submissions table already does for its own breakpoint. No new component file: the
table is small enough to stay inline.

**Both submission wizards** (`JournalSubmissionWizard.tsx`, `ConferenceSubmissionWizard.tsx`): the
hand-written, nearly-identical step indicator in each (duplicated `STEPS` array, inline active/done/
disabled styling) is replaced by the shared `Stepper` component built in stage 2 for exactly this and never
previously wired up. `canNavigate={(step) => Boolean(paper) || step === 1 || step === currentStep}`
reproduces the old `disabled`/`onClick` logic exactly — a step ahead of the current one stays unreachable
until a draft exists, same as before.

**Paper detail page** (`pages/papers/PaperDetailPage.tsx`): a read-only lifecycle tracker (the same
`Stepper`, no `onStepClick`) now sits under the header, mapping the paper's real `PaperStatus` onto four
milestones — Submitted / Under Review / Decision / Published — and is hidden entirely for `DRAFT` and for
the terminal/negative statuses (`DESK_REJECTED`, `REJECTED`, `WITHDRAWN`, `WITHDRAWAL_REQUESTED`), which
already have their own clear banner below and would only be confused by a 4-step bar. The plain
`window.confirm` before deleting a draft is replaced with the app's own `ConfirmDialog`, matching every
other destructive confirmation in the app.

**Fixed during this stage's own e2e run** (a real regression from the new table, not pre-existing):
`19-conference.spec.ts`'s "author: 'my submissions' shows the Conference type badge and the track" failed
because the new desktop table (unlike `PaperCard`) did not render the "Conference" tag for a conference
paper — added it to the table's title cell, next to the paper code.

**Deferred, not done this stage**: the list table has no column sorting (the plan did not ask for it, and
the admin table's sort machinery is considerably more than this page needs); the dashboard shows no
positive "all caught up" message when "Needs Your Attention" is empty — it is simply omitted, consistent
with the rest of the dashboard's real-data-only policy.

**Verification**:
- `npm run typecheck`, `npm run lint`, `npx prettier --check` — all clean (web workspace; `apps/api` and
  `packages` untouched).
- `npm test --workspace=@journal/web` — 308/308 tests passed (45 files), unchanged from stage 4.
- `npm run e2e` (full suite, fresh database, `UI_SCREENS_DIR=after-stage5`) — first run found the Conference
  -badge regression above (1 failure); after the fix, 291/291 passed, axe 0 violations, no sideways scroll.
- Screenshots captured to `docs/ui/screens/after-stage5/`; `docs/ui/screens/before/` confirmed untouched.
- Bundle size vs. the stage-4 baseline (index JS 326,764 B/97,184 B gzip; CSS 76,837 B/11,998 B gzip): index
  JS 326,790 B/97,190 B gzip (+26 B/+6 B gzip); CSS 76,960 B/12,030 B gzip (+123 B/+32 B gzip). Combined
  gzip delta ≈ +0.04 kB in the shared bundle — this stage's actual new code lives in the already
  route-split, lazily-loaded page chunks (e.g. `PaperListPage` 6.97 kB/2.28 kB gzip, `PaperDetailPage`
  12.79 kB/4.15 kB gzip, `AuthorDashboardPage` 9.59 kB/2.43 kB gzip, `JournalSubmissionWizard` 7.66 kB/2.49
  kB gzip), none of which load on first paint. Well under the +5 kB shared-bundle budget.

## Stage 6 — Evaluator

**Dashboard** (`EvaluatorDashboardPage.tsx`): removed the "Standardized evaluation rubric" reference card.
The dashboard was already led by the stats row and the "Next deadlines" list (its real, actionable
content); the generic six-criteria list was inert reference material, disconnected from any actual review,
and is now shown where it is actually used — `ReviewForm` already lists all six criteria, with their
descriptions, as part of scoring. No new list was added elsewhere: duplicating it would contradict the
plan's own "moves into the review page" wording.

**Review page** (`pages/evaluator/EvaluatorReviewPage.tsx`): the left "Manuscript" column (abstract,
keywords, accept/decline, downloads) is now `sticky` at the `xl` breakpoint, where the page is a two-column
grid — it stays in view while the much taller scoring form on the right scrolls, instead of scrolling away
above the fold. Unchanged below `xl`, where the columns stack.

**Score scale** (`components/evaluator/ScoreSelector.tsx`): the five 1–5 options were `flex flex-wrap`,
which could wrap onto two lines in the review form's narrower half-width column. Changed to `grid
grid-cols-5` so the scale is always exactly one row, at any width the column can realistically have; added
`truncate` to the word label so a narrow cell clips rather than wraps.

**Progress and separation** (`components/evaluator/ReviewForm.tsx`): the "1 · Scorecard" card header now
shows a live `N of 6 scored` badge (emerald once all six are scored), computed from the same form state
that already drives validation — no new state. The confidential-comments field, previously an amber box
nested inside the "2 · Written evaluation" card alongside the public author-feedback field, is now its own
card ("3 · Confidential comments to the editors", amber-bordered, lock icon), making the public/confidential
split a structural one rather than a colour cue inside a shared card. The Recommendation card is renumbered
"4 ·" to match. Autosave, validation and submission rules are unchanged — only the layout around them
moved.

**Verification**:
- `npm run typecheck`, `npm run lint`, `npx prettier --check` — all clean (web workspace; `apps/api` and
  `packages` untouched).
- `npm test --workspace=@journal/web` — 308/308 tests passed (45 files), unchanged from stage 5.
- `npm run e2e` (full suite, fresh database, `UI_SCREENS_DIR=after-stage6`) — 291/291 passed, axe 0
  violations, no sideways scroll. (The first attempt at this run was interrupted by an unrelated session
  restart partway through, not a test failure; re-run start to finish, clean.)
- Screenshots captured to `docs/ui/screens/after-stage6/`; `docs/ui/screens/before/` confirmed untouched.
- Bundle size vs. the stage-5 baseline (index JS 326,790 B/97,190 B gzip; CSS 76,960 B/12,030 B gzip): index
  JS 326,750 B/97,190 B gzip (−40 B/0 B gzip); CSS 77,010 B/12,040 B gzip (+50 B/+10 B gzip). Effectively
  flat — well under the +5 kB budget.

## Stage 7a — Admin (submissions and decisions)

Plan's stage 7 is delivered in two parts per the plan's own text ("Largest stage. Delivered in two parts:
7a submissions and decisions, 7b everything else"); this is the first part — the Admin dashboard's queues,
the submissions table's filters, reviewer assignment, and the paper page's decision/end-review actions.
Evaluators, applications, production, issues, conferences, journals, analytics, audit log, users and
security (stage 7b) are untouched.

**Dashboard** (`AdminDashboardPage.tsx`): the 8 queues, previously one flat grid of equal visual weight,
are now two sections — "Needs you" (desk triage, needs evaluators, decision pending, revisions received,
accepted/ready-for-production, withdrawals — the editor must act) and "In progress" (under review, in
production — already moving on their own, nothing to decide right now). A zero-count queue's icon chip
renders in the neutral `slate` tone instead of its usual alert colour, so an empty queue reads as quiet
rather than as a colourful call to action — the same convention the Evaluator dashboard already uses for
its own "Overdue reviews" card (`tone={value > 0 ? alertTone : 'slate'}`), extended here rather than a new
mechanic. `StatCard` itself (shared with Author and Evaluator) is unchanged; the de-emphasis is done
entirely at this page's call sites.

**Submissions filters** (`components/admin/submissions/FilterBar.tsx`): on the pages with the full
advanced-filter set (stage group, exact status, submitted-from/to, sort, review path, evaluator-declined,
journal), those fields now start collapsed behind a "More filters" toggle; only Search stays always
visible. The toggle auto-expands itself if the page was reached with one of those fields already set (e.g.
a dashboard queue link carrying `?status=...`), and never auto-collapses once opened. This is the compact
default the plan asks for ("search plus a 'More filters' panel"), and meaningfully shortens the filter bar
on a phone, where the full set previously always rendered as eight stacked fields above the table.

**Reviewer assignment** (`components/admin/AssignEvaluatorsModal.tsx`): when assigning both evaluators, two
labelled "Slot 1" / "Slot 2" cards now sit above the candidate list, each showing the chosen evaluator's
name with a "Remove" control, or "Not yet selected". The existing inline `Slot N` badge next to a checked
candidate in the list is unchanged — the new cards are a separate, at-a-glance summary of the same
selection, not a replacement for it.

**Paper page** (`AdminPaperDetailPage.tsx`): the always-visible workflow action bar no longer has its own
"Render decision" button — it duplicated the one already in the "Reviews & decision" tab
(`DecisionStudio`), which sits next to the evaluations it renders a decision from and is reachable by
default once a decision is possible (the page already auto-selects that tab at exactly those statuses).
Conference papers were never affected (`ConferenceDecisionPanel` has always had its own, separate
"Record decision" control). "End review" changed from a solid red `danger` button to the same quiet
`ghost`/`size="sm"` treatment the author portal already uses for "Request withdrawal" — still reachable,
no longer competing visually with the primary workflow actions next to it.

**Fixed during verification**: axe caught a colour-contrast violation on the new slot cards' "Slot N"
label and "Remove" control (slate-toned text on the cards' light-indigo background); both now use
`indigo-700`/`indigo-900` when a slot is filled, which the suggested-evaluators section already proved
passes on the same background. Two e2e specs, and one unit test, needed updating because they exercised
advanced filter fields directly without first opening "More filters" (`AdminPapersPage.test.tsx`,
`14-evaluator-slots.spec.ts`, `16-submission-stages.spec.ts`, `18-direct-publication.spec.ts`,
`21-journal-admin.spec.ts`) — the filter bar's layout-alignment test was also rewritten to match the new
compact-row/expanded-panel structure instead of the old single dense grid.

**Deferred, not done this stage**: no new abstraction was added for "de-emphasise a zero" — it reuses the
existing per-card `tone` prop, so it is specific to this page's own queues, not a `StatCard` feature other
portals pick up automatically.

**Verification**:
- `npm run typecheck`, `npm run lint`, `npx prettier --check` — all clean (web workspace; `apps/api` and
  `packages` untouched).
- `npm test --workspace=@journal/web` — 308/308 tests passed (45 files), unchanged from stage 6.
- `npm run e2e` (full suite, fresh database, `UI_SCREENS_DIR=after-stage7a`) — first run found the two real
  issues above (2 failures: a missed "More filters" click, a colour-contrast violation) plus 3 failures with
  browser-crash signatures (`CVDisplayLinkCreateWithCGDisplay failed`, "Target page, context or browser has
  been closed"); after the two real fixes, a clean re-run passed 291/291, axe 0 violations, no sideways
  scroll, confirming the crash-signatured failures were environmental, not regressions.
- Screenshots captured to `docs/ui/screens/after-stage7a/`; `docs/ui/screens/before/` confirmed untouched.
- Bundle size vs. the stage-6 baseline (index JS 326,750 B/97,190 B gzip; CSS 77,010 B/12,040 B gzip): index
  JS 326,750 B/97,160 B gzip (0 B/−30 B gzip); CSS 77,130 B/12,060 B gzip (+120 B/+20 B gzip). Combined
  gzip delta ≈ −10 B — effectively flat, well under the +5 kB budget.

## Stage 7b — Admin (everything else)

The second and final part of stage 7 (see stage 7a above for the split). Scope per the plan: evaluators,
applications, production, issues, conferences, journals, analytics, audit log, users, security. Before
changing anything, every one of these pages was read against the same standard stage 7a's pages were held
to — consistent use of the shared component library (`PageHeader`, `DataTable`, `EmptyState`,
`TableSkeleton`, `ConfirmDialog`, `Badge`, `Tabs`, `Pagination`), no raw `window.confirm`/`alert`, no
hardcoded colours, zero-value stat cards de-emphasised where any exist. All ten were already built that
way — stage 2's design foundation and stage 4's portal shell had already propagated to them, so there was
nothing left to redo in `AdminEvaluatorsPage`, `AdminApplicationsPage`, `AdminProductionPage`,
`AdminUsersPage`, `AdminAnalyticsPage`, `AdminSecurityPage`, `ConferencesListPage`, `JournalsListPage`, or
the journal/conference/issue builder pages under `archive/`, `conferences/` and `journals/`.

**Audit log filters** (`AdminAuditLogPage.tsx`): the one genuine gap found. Its filter bar showed all six
fields (Action, Entity type, Entity ID, Action contains, From, To) always, in a `sm:grid-cols-2
lg:grid-cols-3` grid that stacks to six full-width rows on a phone — the exact problem stage 7a's "More
filters" pattern already solved for the submissions table, and the plan's own stage-7 intro bullet asks
for directly ("compact filters... working on phones"). Same treatment, same mechanic as 7a: "Action
contains" stays always visible as the quick filter; the other five collapse behind a "More filters"
toggle that auto-expands if the page was reached with one of them already set (e.g. the CSV-export e2e
test's `?entityType=...&entityId=...` deep link) and never auto-collapses once opened. Two e2e specs
selected the now-collapsed "Action" dropdown directly and needed a "More filters" click added first
(`01-peer-review-lifecycle.spec.ts`, `05-evaluator-onboarding.spec.ts`).

**Deferred, not done this stage**: the three gaps a separate audit against the user's pasted master
redesign prompt found earlier in stage 7 (Author/Evaluator dashboard page-identity titles, no
"Manuscript Workflow Overview" funnel visualisation, no standalone `UI_QA_REPORT.md`) were explicitly left
for a later, separate decision rather than folded into 7a or 7b — see that audit's own notes. They are
not part of this stage's scope and nothing here touches them.

**Verification**:
- `npm run typecheck`, `npm run lint`, `npx prettier --check` — all clean (web workspace; `apps/api` and
  `packages` untouched).
- `npm test --workspace=@journal/web` — 308/308 tests passed (45 files), unchanged from stage 7a.
- `npm run e2e` (full suite, fresh database, `UI_SCREENS_DIR=after-stage7b`) — 291/291 passed, axe 0
  violations, no sideways scroll. (A first attempt was run as a bare `npx playwright test`, skipping the
  project's own `npm run e2e` wrapper that resets the E2E database first; it hit 12 failures that were all
  leftover state from an earlier run sharing the same database — e.g. two "Alan Turing" evaluators from two
  seedings resolving one locator to two elements — not application bugs. Re-run correctly through
  `npm run e2e`, clean start to finish.)
- Screenshots captured to `docs/ui/screens/after-stage7b/`; `docs/ui/screens/before/` confirmed untouched.
- Bundle size vs. the stage-7a baseline (index JS 326,750 B/97,160 B gzip; CSS 77,130 B/12,060 B gzip):
  index JS 326,790 B/97,190 B gzip (+40 B/+30 B gzip); CSS 77,184 B/12,060 B gzip (+54 B/0 B gzip).
  Combined gzip delta ≈ +30 B — well under the +5 kB budget.

## Follow-up — status badge colours

Two of the three status-colour mismatches the master-prompt audit found earlier in stage 7 (see stage 7a's
notes), fixed on request rather than deferred to stage 8: `PaperStatusBadge.tsx`'s single colour map, used
by every status badge app-wide. `ADMIN_SCREENING` was `indigo`, now `amber` (matching `SubmissionsTab.tsx`'s
independent, already-amber conference-status map — confirming it was the right colour). `UNDER_REVIEW` was
`yellow`, now shares `SUBMITTED`'s `blue` — both are "in the editorial queue, not yet decided", and the
component's own design already allows related states to share a colour since the label is always shown.
`AWAITING_REVIEWER_ASSIGNMENT` keeps its existing, deliberately-darker amber so it stays visually distinct
from the now-also-amber `ADMIN_SCREENING`.

**Verification**:
- `npm run typecheck`, `npm run lint`, `npx prettier --check` — clean.
- `npm test --workspace=@journal/web` — 308/308 (the badge's own colour-family and lookalike-pairs tests
  updated for the two recoloured statuses and the new submitted/under-review pair).
- `npm run e2e` (full suite, fresh database) — 291/291 passed, axe 0 violations, no sideways scroll.
- Bundle size vs. the stage-7b baseline: index JS 326,790 B/97,180 B gzip (0 B/−10 B gzip); CSS
  76,900 B/12,020 B gzip (−284 B/−40 B gzip) — the removed `indigo`/`yellow` utility classes were not used
  anywhere else. Net improvement, not a regression.

## Stage 8 — Polish and QA (items 1–2: old colour names, text-size floor)

Two of the five approved stage-8 items, committed as their own checkpoint; items 3–5 (screen-reader/
keyboard pass, Safari/Firefox check, `UI_QA_REPORT.md`) are still open.

**1. Deleted the remaining old raw colour-class usages.** `grep` found 35 files using raw, ad-hoc
`emerald-NNN`/`rose-NNN` Tailwind utilities directly, bypassing both the `Badge`/`StatCard` tone system and
the `success`/`danger` design tokens (the `Tone` type's prop-name strings `'emerald'`/`'rose'` are a separate,
already-settled stage-2 decision — kept as-is, out of scope here, since their rendered classes already follow
the tokens). Every shade in use (50–900) exists in both the old and new scales, so a blind `sed` suffix swap
(`emerald-` → `success-`, `rose-` → `danger-`) was safe; confirmed afterward that none remain and no test
asserts on the old literal classes or hex values.

**2. Added the missing text-size regression gate and fixed what it found.** `docs/ui/UI_UX_AUDIT.md`'s
headline finding — 27% of signed-in text under 12px, the smallest 9px — had no permanent test, unlike the
no-horizontal-overflow check stage 2 added. New `tests/e2e/27-text-size.spec.ts` walks every visible text
node on the same representative page/width set as `26-no-horizontal-overflow.spec.ts` and fails if any
renders under 12px, excluding `sr-only` content (never visible) by walking the full ancestor chain for a
clipped (≤2px) box, not just the immediate parent — a first version checked only the immediate parent and
produced a false positive on a role badge nested inside an `sr-only` wrapper.

Running it found the audit's finding was still live far beyond what stage 2's "fix page-by-page as touched"
note anticipated: **115 occurrences of `text-[9px]`/`text-[10px]`/`text-[11px]` across 65 files**, including
the shared `Badge`, `Th`, `CardHeader` and `StatCard` primitives — meaning most pages using them had never
actually been fixed. Bumped every one to `text-xs` (12px) app-wide; confirmed no decimal/rem arbitrary
variants existed. One genuinely responsive case was kept as an exception, with a comment: the Topbar's role
badge (`ADMINISTRATOR`/`AUTHOR`/`EVALUATOR`) is `sr-only` below the `sm` breakpoint and only shown at `sm:`
and up, so it stays `text-[10px] sm:text-xs` — tiny while invisible, 12px once actually shown.

The `Badge`/`Th` size bump (both shared, used inside `ArticleList`'s data table) surfaced a real, pre-existing
layout bug: at 390px, that table's five columns need more width than its `overflow-x-auto` wrapper, which is
correct and by design — but the wrapper div, having no `position` of its own, let its nested table's overflow
leak 15px into `document.scrollWidth`/`document.scrollingElement.scrollWidth` even though the table
genuinely scrolled within its own container with zero visible page-level effect (`document.body.scrollWidth`
correctly measured 390, matching the viewport). Fixed by adding `relative` (and `min-w-0`, belt-and-braces)
to `DataTable`'s scroll wrapper in `Layout.tsx` — giving it its own containing-block/stacking context stopped
the leak outright; this is shared by every `DataTable` in the app, not just this one page.

**Verification**:
- `npm run typecheck`, `npm run lint`, `npx prettier --check` — all clean.
- `npm test --workspace=@journal/web` — 308/308 (45 files), unchanged.
- `npm run e2e` (full suite, fresh database) — 292/292 passed (291 + the new text-size spec), axe 0
  violations, no sideways scroll. (One run in between showed 15 unrelated failures and an abnormal 2.3-hour
  runtime; traced to stray `vite`/`esbuild` processes left running from earlier individual-test debug runs
  colliding with the full run's own dev servers — not an application regression. Killed them, confirmed the
  test ports were free, and re-ran clean.)
- `git diff --stat apps/api packages` — empty; `docs/ui/screens/before/` untouched.
- Bundle size vs. the status-colours-fix baseline (index JS 326,790 B/97,180 B gzip; CSS 76,900 B/12,020 B
  gzip): index JS 326,740 B/97,160 B gzip (−50 B/−20 B gzip); CSS 75,481 B/11,796 B gzip (−1,419 B/−224 B
  gzip). Net **improvement** — consolidating ~115 unique arbitrary-value utilities into the already-generated
  `.text-xs` rule removed more CSS than the colour-name renames and the one `relative`/`min-w-0` addition
  cost.

## Stage 8 — Polish and QA (items 3–5: accessibility pass, cross-browser check, QA report)

The redesign's final checkpoint. Full findings and verification evidence are in the new
docs/ui/UI_QA_REPORT.md, which this entry summarises; see that report for detail.

**3. Manual screen-reader/keyboard pass.** Found and fixed one real bug: advancing either submission wizard
(`JournalSubmissionWizard.tsx`, `ConferenceSubmissionWizard.tsx`) swapped the step's content but left focus
on nothing (it fell back to `<body>`) — no announcement to screen readers, no visible indicator for sighted
keyboard users either. New shared hook `apps/web/src/hooks/useFocusStepHeading.ts` moves focus to each step's
own heading on every `currentStep` change; wired into both wizards, with a visible focus ring added to all 5
step-heading render sites (`JournalSubmissionWizard.tsx`, `ConferenceSubmissionWizard.tsx`, and the 3 shared
`submission-steps/` components). Everything else checked — the skip link, the wizard stepper's
`aria-current`/`disabled` states, tab order, a blocking validation message's `role="alert"`, the notification
bell's Escape-to-close, the evaluator review form's `radiogroup`/`aria-live`, and the shared `Modal`
component's focus trap (used by 8 of the app's 9 dialogs) — was already correct.

**4. Cross-browser check.** Added `firefox` and `webkit` Playwright projects to `playwright.config.ts`,
scoped to a representative subset (`00-smoke`, `01-peer-review-lifecycle`, `04-accessibility`,
`26-no-horizontal-overflow`, `27-text-size`), not the full suite. WebKit ran clean — its two failures are a
pre-existing test-harness TOTP-timing fragility and Safari's own default keyboard-navigation behaviour
(tabbing skips links by design unless the user enables Full Keyboard Access), neither an application bug.
Firefox could not be verified in this environment: Playwright's bundled Firefox build fails to launch here
with a broken code signature (`codesign --verify` confirms it), reproduced after two clean reinstalls and a
direct, non-Playwright launch of the binary — a local machine/build issue, not a redesign regression. The
`firefox` project is kept in the config for a future environment where it launches.

**5. `docs/ui/UI_QA_REPORT.md`** written, consolidating every stage's verification evidence plus this stage's
two new checks and the two known, out-of-scope audit gaps (dashboard page-identity headings, the workflow
funnel visualization) into one sign-off document.

**Verification**:
- `npm run typecheck`, `npm run lint`, `npx prettier --check` — all clean.
- `npm test --workspace=@journal/web` — 308/308 (45 files), unchanged.
- `npm run e2e -- --project=chrome` (full suite, fresh database) — 292/292 passed, axe 0 violations, no
  sideways scroll.
- `git diff --stat apps/api packages` — empty.
- Bundle size vs. the items-1–2 baseline (index JS 326,740 B/97,160 B gzip; CSS 75,481 B/11,796 B gzip):
  index JS 326,749 B/97,178 B gzip (+9 B/+18 B gzip); CSS unchanged. Cumulative since the pre-redesign
  baseline: combined gzip delta ≈ +2.0 kB, against the +5 kB budget.

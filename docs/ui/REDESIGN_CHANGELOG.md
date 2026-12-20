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

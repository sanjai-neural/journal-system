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

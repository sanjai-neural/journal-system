# UI redesign progress log

Pattern reference: shadcn-admin (MIT), read-only for layout/structure ideas, never copied into this repo's
source. Chunk 1A's work (tokens, fonts, six form/feedback primitives) didn't call for studying it — no
layout or pattern work yet. Deferred to chunk 1B (Card/PageHeader/DataTable) and 1C (shell), where
`docs/ui/THIRD_PARTY.md` will be created if any snippet is ever actually copied (ideas only, so far none).
No new UI library added.

## Chunk 1A — design foundation (done)

| Commit | What |
| --- | --- |
| `2c2600d` | New `tests/e2e/screens/capture-screens.spec.ts` (`UI_SCREENS_DIR=before\|after`) and `tests/e2e/23-no-external-requests.spec.ts`. Captured the BEFORE baseline against the unmodified app. |
| `7095971` | Self-hosted fonts: dropped the Google Fonts CDN `<link>` tags; Inter + Source Serif 4 via `@fontsource`, imported in `apps/web/src/main.tsx`. Serif moves from Merriweather to Source Serif 4 (the brief's suggested academic serif) — the one intentional token-value change this chunk; sans (Inter) is unchanged. |
| `d742450` | Design tokens: `tailwind.config.js` — "brand" renamed to `accent` (same hex), new `success`/`warning`/`danger`/`info` scales alias the existing emerald/amber/rose/sky hex values. `index.css` — `--radius`/`--radius-md`/`--radius-lg` and `--shadow-sm`/`--shadow`/`--shadow-lg` equal Tailwind's current defaults and now back `borderRadius`/`boxShadow` app-wide; `--focus-ring` (accent-600) replaces a hardcoded indigo hex on the global `:focus-visible` outline. Documented in `docs/ui/DESIGN_TOKENS.md`. |
| `1a34ce4` | Restyled `Button`, `FormField`, `FileField`, `Feedback`, `Toast` onto the new tokens (same rendered colours, except the indigo→accent focus-ring consolidation). `DownloadButton` was in scope but needed no change. |

### Screenshots

`docs/ui/screens/before/` — 7 pages × 360/1280px (14 files): `home`, `login`, `archive`, `article`,
`author-dashboard`, `admin-papers`, `evaluator-review`. Re-run with `UI_SCREENS_DIR=after npx playwright
test tests/e2e/screens/capture-screens.spec.ts` once chunk 1C finishes to produce the AFTER set.

### Gates (chunk 1A)

All run against the current state (no `apps/api` changes — confirmed by `git diff --stat apps/api/`):

- `npm run typecheck --workspace=@journal/web` — clean
- `npm run lint --workspace=@journal/web` — clean
- `npx prettier --check .` — clean
- `npm run test --workspace=@journal/web` — 298/298 passed
- Playwright (fresh E2E DB via `npm run e2e --`): `00-smoke`, `01-peer-review-lifecycle`,
  `04-accessibility`, `16-submission-stages`, `18-direct-publication`, `23-no-external-requests` —
  76/76 passed (these touch every restyled component: Button, FormField, FileField, Feedback/Alert, Toast,
  and the axe/WCAG AA contrast checks on their new colours)

Full API suite and the full Playwright suite (twice, fresh DB) are chunk 1C's gate per the agreed split,
since 1A/1B touch no backend code.

### Known deviation from docs/ui/taste.md

taste.md lists "font family" among tokens whose *values* should stay unchanged. The serif swap
(Merriweather → Source Serif 4) is a value change, explicitly pre-approved for this chunk in the redesign
brief's approval message. Flagged here for visibility; every other token value is unchanged.

### Not done in 1A (by design, per the approved chunk split)

- `brand`/`accent` and the new `success`/`warning`/`danger`/`info` tokens are used only inside the 6
  restyled components. The many other `indigo-*`/`rose-*`/etc. usages elsewhere in the app are untouched.
- Bundle size before/after — tracked in chunk 1C (1A's font/token/6-component change is visually and
  functionally neutral; not a meaningful bundle comparison point on its own).

## Chunk 1B — done

| Commit | What |
| --- | --- |
| `74cb5f8` | Restyled `Modal`, `Tabs`, `SearchList` (indigo→accent, rose→danger, amber→warning). `ConfirmDialog`/`Popover`/`Pagination` had no colour literals — unchanged. `Badge`/`StatCard` (`Layout.tsx`) keep their public tone names but render through the new tokens. `DataTable` gained an optional `toolbar` slot. |

Full reasoning for what changed vs. what was already there (`PageHeader`/`Card`/`StatCard`/`EmptyState`
already existed), and why `StatusChip` and a sticky `DataTable` header are out of scope, is in
`docs/ui/DESIGN_TOKENS.md` under "Chunk 1B".

### Gates (chunk 1B)

- `npm run typecheck --workspace=@journal/web` / `lint` / `npx prettier --check .` — clean
- `npm run test --workspace=@journal/web` — 298/298 passed
- Playwright (fresh E2E DB): `04-accessibility`, `09-admin-users`, `11-admin-analytics`,
  `14-evaluator-slots` — 60/60 passed; `16-submission-stages` — 65/65 passed on its own (it failed once in
  a single combined run with the other four specs sharing one un-reset database across ~250 tests; re-run
  alone and in the original 1A batch it passed both times — a cross-spec data/ordering interaction, not a
  regression from this chunk's CSS-only changes)
- No `apps/api` changes (`git diff --stat apps/api/`)

## Chunk 1C — done

| Commit | What |
| --- | --- |
| `ec25374` | Restyled `Navbar`/`PortalLayout` onto the tokens (role badges, focus rings, sign-out-all, the pending-applications count). `AppShell` had no colour literals — unchanged. `AuthorDashboardPage`'s banner now uses `PageHeader`/`Badge`, matching `AdminDashboardPage` and `EvaluatorDashboardPage` (both already on `PageHeader` before this redesign). No mobile drawer added — see that commit's message and `docs/ui/DESIGN_TOKENS.md`/this file for why. |

### Screenshots

`docs/ui/screens/after/` — the same 7 pages × 360/1280px, captured against the finished chunk 1C state with
`UI_SCREENS_DIR=after npm run e2e -- tests/e2e/screens/capture-screens.spec.ts`. Visual diff highlights:
role badges and primary actions now render in the one accent blue instead of ad-hoc indigo; the author
dashboard's banner lost its own card wrapper and now matches the admin/evaluator dashboards' shared
`PageHeader` look (no border-box around the whole header, just the bottom divider).

**Operational note for whoever next runs the full Playwright suite:** `tests/e2e/screens/capture-screens.spec.ts`
defaults to `UI_SCREENS_DIR=before` when the env var isn't set, so a bare `npm run e2e` (no args) run — as
chunk 1C's "full suite" gate requires — overwrites `docs/ui/screens/before/` with whatever the *current*
code looks like. Both full-suite runs below did this; both times it was restored with
`git checkout -- docs/ui/screens/before/` immediately after (the committed baseline in git history was
never at risk, only the working tree). Do the same after any future full-suite run, or the historical BEFORE
baseline silently disappears from disk (though not from git history).

### Bundle size (chunk 1A → 1C combined, vs. the pre-redesign commit `adaf8ab`)

Built from a temporary `git worktree` at `adaf8ab` (before) vs. the current tree (after); nothing in the
working tree was touched to get the "before" numbers.

| Asset | Before | After | Change |
| --- | --- | --- | --- |
| JS (`index-*.js`) | 828.16 kB (gzip 218.41 kB) | 827.99 kB (gzip 218.47 kB) | ~0 — token/class renames only, no new JS logic |
| CSS (`index-*.css`) | 48.49 kB (gzip 8.88 kB) | 72.72 kB (gzip 11.53 kB) | +24.23 kB raw / +2.65 kB gzip — new `accent`/`success`/`warning`/`danger`/`info` utility classes now generated *alongside* the old `indigo`/`rose`/etc. ones still used by the untouched rest of the app; shrinks once those are migrated too |
| Fonts | 0 (Google Fonts CDN, not bundled) | ~212 kB across all 9 self-hosted Latin woff2 weights/styles; a typical page fetches 2–3 of those (one weight each of Inter and Source Serif 4, ≈ 40–70 kB), cached across the whole site after the first load | New cost of self-hosting (pre-approved, for the external-request/CSP win — `tests/e2e/23-no-external-requests.spec.ts`) |

### Gates (chunk 1C — full gate per the agreed split)

- `npm run typecheck` / `npm run lint` / `npx prettier --check .` (all workspaces) — clean
- `npm run test --workspace=@journal/web` — 298/298 passed
- `npm run test --workspace=@journal/api` (full API suite) — 2156/2156 passed, 99 files
- Full Playwright suite, fresh `journal_e2e_test_db` via `npm run e2e --`, run **twice** — 278/278 passed
  both times (every spec 00–23 plus the screenshot-capture spec)
- No `apps/api` changes across the whole redesign (`git diff --stat apps/api/`, confirmed empty every chunk)

## Redesign complete (chunks 1A, 1B, 1C)

What's left, deliberately out of scope and documented above rather than silently skipped: the many
`indigo-*`/`rose-*`/etc. usages outside the ~15 components touched across 1A–1C; a `StatusChip` icon
variant (the project's actual "never colour-only" rule is already met by always showing the word); a sticky
`DataTable` header (needs the shell's final header height to offset against); and a drawer-style mobile
portal nav (the existing horizontally-scrolling one is shipped, tested and not literally "missing"). Any of
these would be a new, separately-scoped chunk, not a continuation of this one.

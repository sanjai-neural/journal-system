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

## Chunk 1C — not started

Restyle `AppShell`/`PortalLayout`/`Navbar` (restyle only — no new shell); apply `PageHeader` to each
portal's top-level pages; AFTER screenshots; bundle size before/after; `THIRD_PARTY.md` if any shadcn-admin
snippet was actually copied (none has been so far — ideas only). Gate: full API suite + full Playwright
suite, fresh DB, twice.

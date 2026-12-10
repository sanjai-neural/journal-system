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

## Chunk 2 — serif bug, portal shell tidy-up, journal-style public pages

### Step 1 — the serif bug (commit `b468ffa`)

`tailwind.config.js`'s `fontFamily.serif` was `['Source Serif 4', 'Georgia', 'serif']` — unquoted. Tailwind
emits that literally as `font-family: Source Serif 4, Georgia, serif;`, which is invalid CSS (a multi-word
font name must be quoted); browsers drop the whole declaration and every `font-serif` heading silently fell
back to Inter. Confirmed by building and grepping the generated CSS before and after the fix. Fixed to
`['"Source Serif 4"', 'Georgia', 'serif']`, and added the missing `@fontsource/source-serif-4/600.css`
import (headings render semibold, and only 300/400/700 were imported).

New `apps/web/tests/tailwindFontFamily.test.ts`: fails if any `fontFamily` entry contains a space or digit
and isn't quoted. New `tests/e2e/24-serif-heading-font.spec.ts`: loads `/`, asserts the h1's computed
`font-family` starts with `Source Serif 4` and that `document.fonts.check()` confirms the face actually
loaded at the heading's rendered weight (checking the default weight failed — the 600 face is what's
actually used, and lazy font-loading never fetches a weight that's never rendered).

**Mutation test, performed before committing:** reverted the quoting (`sed` back to the bare name) — the
new unit test failed with `"Source Serif 4" in fontFamily.serif contains a space or digit and must be
wrapped in quotes...: expected false to be true`. Restored the fix, re-confirmed both new tests green, then
committed.

### Steps 2–3 — portal header and footer (commit `1566038`)

**Header.** `Navbar.tsx`'s desktop nav (Dashboard/Submissions/Archive) duplicated `PortalLayout`'s own
sidebar once the sidebar appears (the `lg` breakpoint, 1024px+). That nav is now `lg:hidden` for signed-in
users — shown only below `lg`, where there is no sidebar yet — and unchanged for signed-out visitors (who
have no sidebar at any width). Added `whitespace-nowrap` to the compact header action buttons (Account
Security, Sign Out, Sign Out All) so their icon/label pairs can't wrap mid-word as the bar narrows.

Tried `whitespace-nowrap` on the brand text ("Journal of Advanced Research") first, on the theory that it
should never grow past 2 lines. That broke the public, signed-out header: at 768px (where the full
Authors/Evaluators/Archive nav plus Sign-in/Submit buttons are all visible together) the brand needs to be
able to wrap to avoid pushing the page into horizontal scroll — `tests/e2e/04-accessibility.spec.ts`'s "no
horizontal scrolling" check caught this immediately (14px overflow at 320px and 768px). Reverted that part;
the brand mark was already within 2 lines (title + a subtitle hidden below `sm`) without forcing it.

New `tests/e2e/25-portal-header-layout.spec.ts`: signs in as an author and checks, at 1024/1152/1280px, that
the header has no horizontal overflow and the brand renders at most 2 visible lines.

**Footer.** Signed-in portal pages now get a compact one-line footer (copyright + a "Public Archive" link)
via a new `isAuthenticated` branch in `AppShell.tsx`. The full Readers/Authors/Evaluators directory
(`FOOTER_GROUPS`) is unchanged and stays on signed-out, public pages only — a signed-in author, evaluator or
admin has already chosen their audience. `tests/e2e/04-accessibility.spec.ts`'s footer-links check only
covers `/` (public), so it's unaffected.

### Step 4 — stat grids (commit `bd6adb4`)

Checked all three dashboards. The author dashboard's metrics row was `grid-cols-4` with **5** `StatCard`-like
divs — a lone orphan card alone on a second row at `lg`+. Evaluator dashboard (4 cards, 2×2 at `sm` / one row
at `xl`) and admin analytics' "Headline figures" (4 `StatCard`s, same pattern) were already balanced — left
unchanged.

Fixed the author grid to `grid-cols-1` → `md:grid-cols-3` (3+2, no orphan) → `xl:grid-cols-5` (one row); no
breakpoint in between ever produces a single-item last row. Gave the primary stat ("Active Submissions", the
most actionable figure for an author) a touch more visual weight: an accent left-border and a larger value
(`text-3xl` vs `text-2xl`).

Note: the task referenced "taste.md U23" for the primary-stat-weight rule. `docs/ui/taste.md` has no such
numbered item — it's a short, unnumbered Keep/Off list (see chunk 1's own notes on stale instruction
references). Applied the stated principle ("not all stats equal weight") directly instead.

### Step 5 — public journal pages (commit `90b82e1`)

Read `docs/ui/screens/after/{home,archive,article}-{1280,360}.png` first. Home and the archive card list
(`ArticleCards.tsx`) already matched the target: serif titles, and each row already showed title, authors,
date, article-type badge and DOI. Only the article page's content order and the archive filters needed work.

**Article page** (`ArticlePage.tsx`): reordered header markup to title → authors+affiliations →
badges/DOI/date/volume-issue → abstract (now `max-w-[70ch]`) → Download PDF (moved the "Cite this article"
card to sit right after the download button instead of at the very bottom of the page) → keywords as chips
(moved to come after the citation card). The "Editorially accepted — not externally peer reviewed" notice
(`ReviewNotice`) keeps its exact wording and stays directly under the title, prominent. The DOI link's text,
target and accessible name are unchanged — only its position moved — so
`tests/e2e/01-peer-review-lifecycle.spec.ts`'s `getByRole('link', { name: new RegExp(DOI) })` check still
passes without modification.

**Archive page** (`ArchivePage.tsx`): the five filters (Volume/Issue/Subject/Author/Sort by) moved from a
tall left sidebar into one compact horizontal toolbar (flex-wrap row inside a `Card`) above the results list,
which now spans the full width. Every field keeps its exact label and `aria-label`/`id` wiring.

SEO tags and JSON-LD were not touched.

### Step 6 — AFTER-2 screenshots (commit `289ebe0`)

`tests/e2e/screens/capture-screens.spec.ts` only recognised `UI_SCREENS_DIR=after`, silently falling back to
`before` for any other value — including `after-2`. This is exactly the gotcha chunk 1C hit (a bare
full-suite run overwrites the real baseline) except worse: it would have silently corrupted `before/` again
on the very first attempt to use a new name. Widened the check to accept any bare directory name (still
defaulting to `before` if unset, rejecting anything with a path separator), then captured all 7 pages ×
360/1280px into `docs/ui/screens/after-2/` with `UI_SCREENS_DIR=after-2`.

As predicted, the *first* capture attempt (made before the spec fix landed, passing the old literal-`after`
check) silently wrote into `docs/ui/screens/before/` again. Restored with
`git checkout -- docs/ui/screens/before/` before committing — identical to the chunk 1C incident, now with a
matching code fix instead of just a documented workaround.

### Gates (chunk 2 — full gate, per the task's instructions)

Every screenshot-producing run below used an explicit `UI_SCREENS_DIR` (a disposable `gate-tmp-1` /
`gate-tmp-2` name for the two full-suite gate runs), and each temp directory was deleted immediately after;
`docs/ui/screens/before/` and `after-2/` were never touched by a gate run.

- `npm run typecheck` (all 3 workspaces) — clean
- `npm run lint` (all 3 workspaces) — clean. (Running eslint directly over `tests/e2e/` — not part of the
  `npm run lint` workspace gate — turned up one pre-existing `prefer-const` error in
  `01-peer-review-lifecycle.spec.ts:60`, confirmed via `git diff` to predate chunk 2 entirely; left alone as
  out of scope.)
- `npx prettier --check .` — clean
- `npm run test --workspace=@journal/web` — 300/300 passed
- `npm run test --workspace=@journal/api` (full API suite) — 2156/2156 passed, 99 files
- Full Playwright suite, fresh `journal_e2e_test_db` via `npm run e2e --`, run **twice** — 282/282 passed
  both times (every spec 00–25 plus the screenshot-capture spec)
- No `apps/api` changes across all of chunk 2 (`git diff --stat 7b5e966 289ebe0 -- apps/api/` — empty)

### Mutation test result

Unquoting `fontFamily.serif` made `apps/web/tests/tailwindFontFamily.test.ts` fail with the expected message
(see Step 1). The fix was restored and verified green before the commit that introduced the test.

### Deliberately skipped / left for a later chunk

- The pre-existing `prefer-const` lint error in `tests/e2e/01-peer-review-lifecycle.spec.ts:60` (unrelated to
  this chunk's files).
- No account-menu grouping was built for the portal header — removing the duplicate sidebar nav at `lg`+
  freed enough space that Account Security / Sign Out / Sign Out All already fit at 1024–1280px (verified by
  `tests/e2e/25-portal-header-layout.spec.ts`), so the more complex keyboard/Esc/aria-expanded disclosure the
  task allowed for was not needed.

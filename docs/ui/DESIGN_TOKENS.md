# Design tokens — chunk 1A

> **Superseded by [docs/ui/DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) as of the redesign's stage 2.** This file
> is kept as the historical record of chunks 1A/1B/1C/2; the colour values it documents below changed in
> stage 2 (see DESIGN_SYSTEM.md). Radius, shadow, spacing and font family are unchanged and still correct here.

Foundation layer for the UI redesign (docs/ui/REDESIGN_PROGRESS.md). Per docs/ui/taste.md, no existing
token *value* changes here — only names/usage are consolidated so each concept has one place to change it.
The one approved value change is the serif font family (see Fonts below), pre-approved for this chunk.

## Where things live

- `apps/web/tailwind.config.js` — `theme.extend.colors`, `fontFamily`, `borderRadius`, `boxShadow`.
- `apps/web/src/index.css` — CSS variables for radius/shadow/focus-ring, plus the dataviz vars already there.

## Colors

- **Neutral** — Tailwind's built-in `slate` scale. Already the neutral scale used everywhere in this app;
  not duplicated under a new name.
- **Accent (academic blue)** — `colors.accent.50`–`950` in tailwind.config.js. Was named `brand` (same hex
  values, 0 usages anywhere, so the rename is a no-op visually). This is the one scale to edit to change the
  app's accent colour. Used for focus rings and other accent highlights.
- **Semantic** — `colors.success` / `warning` / `danger` / `info`, each aliasing the exact hex values of
  Tailwind's `emerald` / `amber` / `rose` / `sky` scales (the colours already used for these meanings
  throughout the app). Introduced so status/alert/toast components reference *what a colour means*
  (`bg-danger-50`) instead of an arbitrary palette name (`bg-rose-50`); the rendered colour is unchanged.
  All the text/background pairs used so far (e.g. `danger-800` on `danger-50`, white on `accent-600`) were
  checked for WCAG AA contrast (≥ 4.5:1) before use.
- `colors.academic.*` is unchanged (still used by a few existing pages/components outside this chunk's scope).

## Radius / shadow / focus ring

`--radius` / `--radius-md` / `--radius-lg` and `--shadow-sm` / `--shadow` / `--shadow-lg` in `index.css`
equal Tailwind's own default values for `rounded` / `rounded-md` / `rounded-lg` and `shadow-sm` / `shadow` /
`shadow-lg`. tailwind.config.js's `borderRadius`/`boxShadow` extend those same keys to read from the CSS
variables, so every existing use of those class names (already the overwhelming majority of this app, not
just the components touched in this chunk) now resolves through one variable — a future radius or shadow
change is a one-line edit to `index.css`, with no component changes needed.

`--focus-ring` (`index.css`) drives the global `:focus-visible` outline colour and is set to `accent-600`,
replacing a hardcoded indigo hex — the default focus ring is now the same accent token as everything else.

## Spacing

Unchanged: Tailwind's default 0.25rem-based spacing scale, already used consistently. No new token needed.

## Fonts

Self-hosted via `@fontsource` (no external request — see `tests/e2e/23-no-external-requests.spec.ts`),
replacing the Google Fonts CDN `<link>` tags that were in `apps/web/index.html`:

- **Sans (`font-sans`)** — Inter, unchanged, now loaded from `@fontsource/inter` (weights 300–700) instead
  of the CDN.
- **Serif (`font-serif`)** — switched from Merriweather to **Source Serif 4** (`@fontsource/source-serif-4`,
  weights 300/400/700 + 300 italic), pre-approved for this chunk as the one intentional token-value change.

Imported once, in `apps/web/src/main.tsx`.

## Components restyled against these tokens (chunk 1A)

`Button`, `FormField` (`TextInput`/`TextArea`/`SelectInput`), `FileField`, `Feedback` (`EmptyState`/`Alert`),
`Toast` — ad-hoc `indigo-*` focus-ring/accent classes moved to `accent-*`, and `rose-*`/`emerald-*`/`amber-*`/
`sky-*` status colours moved to the matching `danger-*`/`success-*`/`warning-*`/`info-*` semantic token.
Rendered colours are unchanged (same underlying hex), except the accent consolidation described above.
`DownloadButton` was in scope but needed no change — it has no colour literals of its own, only `Button`
props.

Everything else in the app (the many other `indigo-*`/`rose-*`/etc. usages outside these six files) is out
of scope for 1A and untouched; later chunks move more surfaces onto these tokens.

## Chunk 1B

The brief's "NEW: PageHeader, Card, StatCard, EmptyState" already existed (`Card`/`CardHeader`/`PageHeader`/
`Badge`/`StatCard`/`DataTable`/`Th`/`Td` in `apps/web/src/components/ui/Layout.tsx`, `EmptyState` in
`Feedback.tsx`), each already used across dozens of pages — same surprise as chunk 1A's AppShell. Restyled
onto tokens instead of rebuilt:

- **Modal, Tabs, SearchList** — `indigo-*` focus rings/accents moved to `accent-*`; SearchList's error/note
  text moved to `danger-*`/`warning-*`. `ConfirmDialog`, `Popover`, `Pagination` had no colour literals of
  their own (they compose `Button`/`Modal`) — unchanged.
- **`Badge` / `StatCard`** (`Layout.tsx`) — the `TONES` map's *tone names* (`indigo`, `emerald`, `amber`,
  `rose`, `sky`, `slate`) are a public prop used by ~40 call sites and are unchanged; only the classes each
  name renders moved to the matching token (`indigo` → `accent-*`, `emerald` → `success-*`, etc.).
- **`DataTable`** — added an optional `toolbar` prop (a row rendered above the table, for filters/search/
  actions), additive and backward compatible. A sticky header was in the brief but is deferred: `Navbar` is
  already `sticky top-0 z-30` (`components/layout/Navbar.tsx`), and a naive `sticky top-0` table header
  would fight it for the same screen position across ~20 table pages; doing this correctly needs an offset
  tied to the shell's actual header height, which chunk 1C (the shell restyle) is where that height is
  finalised. Revisit there if still wanted.
- **`StatusChip` (text + icon, never colour-only)** — not built as a new component. The project's real rule
  (docs/ui/taste.md: "never made colour-only; each keeps its text/icon/shape **alongside** colour") is
  already met by always showing the word, which every status badge in this app already does — e.g.
  `PaperStatusBadge` (`components/papers/PaperStatusBadge.tsx`), whose docstring states exactly this and
  which has its own WCAG-contrast unit test. `PaperStatusBadge`/`DirectBadge`/etc. are a deliberate,
  per-status, already-contrast-tested 17-colour system explicitly protected by taste.md's "Keep" list
  ("Status indicators that carry real meaning... kept"); adding icons to it is a materially different,
  higher-risk change (used in ~10 files, including a fixed-width compact table mode) than this chunk's
  generic-primitive restyle, and wasn't requested on its own — left untouched.

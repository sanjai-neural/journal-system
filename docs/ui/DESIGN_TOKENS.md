# Design tokens — chunk 1A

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

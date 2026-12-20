# Design system

The authoritative source for this app's design tokens and shared UI primitives, from the approved UI/UX
redesign (docs/ui/REDESIGN_PLAN.md) onward. Supersedes docs/ui/DESIGN_TOKENS.md for colour values; that
file stays as the historical record of chunks 1A/1B/1C/2. Updated at the end of every redesign stage.

## Where things live

- `apps/web/tailwind.config.js` — `theme.extend.colors`, `fontFamily`, `borderRadius`, `boxShadow`.
- `apps/web/src/index.css` — CSS variables for radius/shadow/focus-ring, plus the dataviz vars.
- `apps/web/src/components/ui/` — the shared primitives (`Button`, `FormField`, `Layout`, `Modal`, …),
  exported from `index.ts`. Restyling one of these restyles every page that uses it.

## Colour

Approved brief (docs/ui/REDESIGN_PLAN.md): Primary Navy `#0B1F3A`, Navy Hover `#16345B`, Primary Action Blue
`#2563EB`, Action Hover `#1D4ED8`, Light Blue Accent `#38BDF8`, Background `#F8FAFC`, Card `#FFFFFF`,
Heading `#0F172A`, Secondary text `#64748B`, Border `#E2E8F0`, Subtle blue background `#EFF6FF`, Success
`#15803D`, Warning `#B45309`, Danger `#DC2626`.

Nearly every one of those hex values is already a stop on a standard Tailwind colour scale. Stage 2 used
that instead of inventing a parallel palette:

| Token | Family | Notes |
| --- | --- | --- |
| `navy` (new) | — | 900/800 are the brief's own hex (`#0B1F3A`/`#16345B`); the rest are generated steps toward white/black from that anchor. Brand frame only (header/sidebar/hero) — wire-up starts stage 4. |
| `accent` | Tailwind `blue` | `accent-600` = `#2563eb`, `accent-700` = `#1d4ed8`, `accent-50` = `#eff6ff` — all exact matches. The app's one action colour: buttons, links, focus rings. |
| `success` | Tailwind `green` | `success-700` = `#15803d`, exact match. Was `emerald` (chunk 1A); same alias name, new hex. |
| `danger` | Tailwind `red` | `danger-600` = `#dc2626`, exact match. Was `rose` (chunk 1A); same alias name, new hex. |
| `warning` | Tailwind `amber` | `warning-700` = `#b45309`, already matched — unchanged. |
| `info` | Tailwind `sky` | `info-400` = `#38bdf8`, already matched — unchanged (the brief's Light Blue Accent). |
| `academic.*` | — | Unchanged; still used outside the redesign's scope so far. |

Neutral (`slate`), the Main Background (`slate-50`), Card (`white`), Heading (`slate-900`), Secondary text
(`slate-500`) and Border (`slate-200`) were already exactly the brief's values before this redesign
touched anything — no token change needed for those.

`PaperStatusBadge`'s per-status colours (`DRAFT`/`SUBMITTED`/`UNDER_REVIEW`/… ) are **not** part of this
token system — they render raw Tailwind classes directly, independently tested in
`apps/web/tests/PaperStatusBadge.test.tsx`, and out of scope here. The audit's note that `ADMIN_SCREENING`
(indigo) now visually competes with the app's blue action colour is deferred to a later stage, so that
change can be made deliberately with its pinned test updated alongside it.

## Type

Tailwind's default scale already covers the brief's ranges (hero 40–60px, page heading 28–36px, section
heading 20–24px, body 14–16px) — no new `fontSize` scale was added. `PageHeader`'s `<h1>` moved from
`text-2xl` (24px) to `text-3xl` (30px) to land inside the brief's page-heading range; other headings are
unchanged pending the pages that use them being touched in a later stage. Minimum body text stays 12px
(`text-xs`) — see the audit's `text <12px` findings, to be fixed page-by-page as each is touched.

## Control size

Single-line inputs and the `Button` `md` size are 44px tall (`h-11`), the brief's touch-target minimum;
`Button`'s `sm` size (dense, inline contexts) is 32px (`h-8`). `TextArea` sizes by its `rows` prop, not a
fixed height.

## Radius / shadow

Unchanged from chunk 1A (`--radius`/`--radius-md`/`--radius-lg` in `index.css`, equal to Tailwind's own
`rounded`/`rounded-md`/`rounded-lg`) — except `Modal`, bumped to `rounded-2xl` (16px) per the brief, and
`Card`/`StatCard`, which dropped `shadow-sm` in favour of a border only (the brief prefers borders over
shadows for surface separation).

## Components

- **Restyled in stage 2** (now read the tokens above): `Button`, `FormField`
  (`TextInput`/`TextArea`/`SelectInput`/new `Checkbox`/`Radio`), `Layout` (`Card`/`CardHeader`/
  `PageHeader`/`Badge`/`StatCard`/`Th`/`Td`), `Modal`.
- **New in stage 2**: `Checkbox`, `Radio` (in `FormField.tsx`), `Stepper` (`Stepper.tsx` — the step
  indicator duplicated in both submission wizards, now with `aria-current="step"`; wiring the wizards onto
  it is stage 5), `Breadcrumb` (`Breadcrumb.tsx`, unwired until a page needs it), `Tooltip` (`Tooltip.tsx`
  — generalises the pattern already hand-written twice in `EvaluatorStatusDot`/`SlotRow`; those two keep
  their own copy until next touched, to avoid an unscoped risk this stage).
- **Fixed**: `SelectInput` now links its error/help text via `aria-describedby`, matching `TextInput`/
  `TextArea` (the audit's accessibility finding).
- **Not yet touched**: every raw `<button>`/`<input>`/`<select>` outside `components/ui` (the audit found
  ~70/45/9 of them), and the public/author/evaluator/admin pages themselves — later stages, page by page.

## Regression gate

`tests/e2e/26-no-horizontal-overflow.spec.ts`: a representative set of pages must not scroll sideways at
360/768/1280px. One known, intermittent failure (the signed-in header at 768px — a stage-4 shell problem)
is logged, not asserted, so the gate itself never flakes; it must be asserted and fixed by stage 8.

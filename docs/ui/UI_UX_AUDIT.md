# UI/UX audit — Phase 1

Date: 2026-12-20. Scope: `apps/web`. No application code was changed for this audit.

## How it was measured

47 pages were opened in real Chrome against the isolated E2E stack (its own database, real submissions, real
reviews), signed in as author, evaluator and administrator, each at 360, 768 and 1280px. Every page was checked
for sideways scrolling, rendered text size, control height and WCAG A/AA violations (axe-core).

- Screenshots and raw numbers: `docs/screenshots/redesign-before/` (141 images + `metrics.json`; git-ignored, local only)
- The build measured is the **working tree**, which includes uncommitted work. The live site is slightly older.

Not covered: conference and journal builder pages with data, a published article page, issue pages, modals,
e-mailed-link pages (reset password, accept invitation, confirm e-mail change), real phones, Safari and Firefox,
and a manual screen-reader pass.

## Verdict

The engineering is sound: typed, tested, accessible to automated checks, with a real component library.
The problem is **visual consistency, text size and the navigation shell**, not architecture. This calls for a
re-skin plus a new shell and a few screen redesigns, not a rewrite.

| Measure | Result |
| --- | --- |
| Automated WCAG A/AA violations | **0 on all 47 pages** — must stay 0 |
| Signed-in text at 12px or smaller | **86%** (2150 of 2493 text elements, 33 pages at 1280px) |
| Signed-in text below 12px | **27%** (666 of 2493; the smallest is 9px) |
| Pages that scroll sideways | **10 of 47**: all 9 author pages, and admin Users |
| Controls under 44px tall at 360px | 916 of 1097 (many are inline links, which are exempt) |
| Different "primary button" colours | **3** (near-black, blue, indigo) |

## 1. Existing architecture

| Area | What is there |
| --- | --- |
| Frontend | React 18, TypeScript strict, Vite, React Router 6, TanStack Query |
| Styling | Tailwind CSS 3 with tokens in `tailwind.config.js` and CSS variables in `index.css`. No UI kit |
| Icons / fonts | `lucide-react`; Inter and Source Serif 4, self-hosted (your brief's fonts are already installed) |
| Backend | Express + Prisma + PostgreSQL, `/api/v1`. Not touched by this redesign |
| Roles | AUTHOR, EVALUATOR, ADMIN. Enforced by the API; `PortalRoute` only guards the UI |
| Homepage | Pre-rendered at build time (`src/prerender.tsx`, `scripts/prerender-home.mjs`) and needs an `<h1>` |
| Tests | 43 web test files, 26 Playwright specs, including axe checks and a no-external-requests check |
| Bundle | Main JS 319 kB (95 kB gzip), CSS 75 kB (12 kB gzip); pages are lazy-loaded |

An earlier redesign (`docs/ui/REDESIGN_PROGRESS.md`) introduced the tokens but deliberately kept the old colours
and moved only about 15 components onto them. That is why the app looks half-finished: two systems coexist.

## 2. Pages

| Group | Routes |
| --- | --- |
| Public | `/`, `/archive`, `/archive/current-issue`, `/archive/online-first`, `/archive/issues/:id`, `/archive/:identifier`, `/journals`, `/journals/:slug/archive/...`, `/conferences`, `/conferences/:slug`, `/become-an-evaluator`, `/about`, `/contact`, `/privacy`, 404 |
| Sign-in | `/login`, `/author/login`, `/author/register`, `/evaluator/login`, `/evaluator/accept-invitation`, `/admin/login`, `/verify-email`, `/forgot-password`, `/reset-password`, `/confirm-email-change`, `/unauthorized` |
| Author | `/author`, `/author/papers`, `/author/papers/:id`, `.../compare`, `.../revision`, `/author/submit/journal`, `/author/submit/conference`, `/author/profile` |
| Evaluator | `/evaluator`, `/evaluator/assignments`, `/evaluator/assignments/:id`, `/evaluator/history`, `/evaluator/profile`, `/evaluator/invitations/:token`, `/evaluator/pc-invitations/:token` |
| Admin | `/admin`, `/admin/papers` (New), `.../reviewing`, `.../review-submitted`, `.../all`, `/admin/papers/:id`, `/admin/evaluators`, `/admin/applications`, `/admin/production`, `/admin/archive/{settings,issues,issues/:id,unassigned}`, `/admin/conferences`, `/admin/conferences/:id`, `/admin/journals`, `/admin/journals/:id`, `/admin/analytics`, `/admin/audit-logs`, `/admin/users`, `/admin/security` |
| Shared | `/notifications`, `/account-security` |

All of them need the new tokens and shell. The ones that need real redesign work are in section 8.

## 3. Consistency problems

1. **Three primary buttons.** `Button` is near-black (`slate-900`), the author dashboard uses `accent-600`
   (`#026bc9`), the submission wizards use `indigo-600`. An author meets all three in one submission.
2. **Two colour systems.** 281 `indigo-*` uses in 73 files against 24 `accent-*` in 10; `emerald/amber/rose`
   (229 uses) next to `success/warning/danger` (54).
3. **Components bypassed.** 70 raw `<button>`, 45 raw `<input>`, 9 raw `<select>` and about 64 hand-built cards
   outside `components/ui`. The author area is the worst: dashboard, paper list, paper detail, all wizard steps.
4. **Page titles differ**: 12 separate `<h1>` class strings, from 20px to 36px, for the same kind of page.
5. **Five meanings of colour for "portal"**: blue, green and amber badges for the three roles, also used as status colours.
6. **Uppercase everywhere**: labels, card headings, badges and stat titles are all small grey capitals, so
   nothing stands out.
7. **Native dialogs**: deleting a draft uses `window.confirm()` and `alert()` (`PaperDetailPage.tsx:41,48`)
   although `ConfirmDialog` and `Toast` exist.

## 4. UX problems

| # | Where | Problem | Severity |
| --- | --- | --- | --- |
| 1 | `PaperListPage`, `AuthorDashboardPage` | If loading fails, the author is told **"You have not submitted any manuscripts yet"**. A network error looks like lost work | High |
| 2 | Author dashboard | "Active submissions — *Under peer review*" also counts papers that are only submitted or in screening. In the test it showed 3 when 1 was under review | High |
| 3 | Author dashboard | Nothing says what to do next: a paper waiting for a revision looks like every other card | High |
| 4 | Author dashboard | Shows the literal word "Department" when the author has none | Medium |
| 5 | Paper list | Each paper takes a 160px card; five papers fill a screen. No filter for rejected, withdrawn or decision-pending papers | Medium |
| 6 | Header | "Sign Out All", a rarely used destructive action, is permanently visible in red beside Sign Out | Medium |
| 7 | Evaluator review | The 5-point scale wraps ("5 Outstanding" alone on a second row) for all six criteria. The manuscript panel scrolls away, leaving an empty column | High |
| 8 | Evaluator dashboard | A static list of the six criteria takes as much room as the actual work | Low |
| 9 | Admin dashboard | Eight equal cards, mostly zeros; "needs you now" is not separated from "for information" | Medium |
| 10 | Admin sidebar | 18 links in one long list. "Archive Settings → Journal details", "Journals" and "Public Archive" are easy to confuse | Medium |
| 11 | Admin paper page | "Render decision" appears twice; "End review" is the loudest element on the page, louder than the decision | Medium |
| 12 | Admin "All papers" on a phone | Eight stacked filters: about 650px of scrolling before the first paper | Medium |
| 13 | Archive | With no articles, the visitor still sees a search box and five filters | Low |
| 14 | Public navigation | No links to Home, About or submission guidelines in the header; there is no guidelines page at all | Medium |

## 5. Accessibility

Zero automated violations is a real strength, with skip link, focus management on navigation, focus-trapped
modals, keyboard tabs and reduced-motion support already in place. What automation does not catch:

- **Text size.** 9–11px labels are legal but hard to read, especially for long review work.
- `SelectInput` does not link its error or help text to the field (`aria-describedby`), unlike the text inputs.
- The wizard step indicator does not mark the current step (`aria-current="step"`).
- Field borders (`#CBD5E1` on white, 1.5:1) are faint.
- On phones many buttons are 28–36px tall.

## 6. Responsive problems

| Width | Page | Overflow | Cause |
| --- | --- | --- | --- |
| 768 | All author pages | 57px | Header holds brand, nav, bell, badge and three buttons; the title is clipped at the top |
| 360 | Journal wizard | 36px | Four step labels in one row |
| 360 | Conference wizard | 53px | Same |
| 360 | Author dashboard | 10px | Header action buttons do not wrap |
| 360 | Admin users | 154px | Table content escapes its scroll area |

Portal navigation below 1024px is a sideways-scrolling strip. An administrator on a phone sees about 2 of 18
entries, with no sign that there are more.

## 7. Component inventory against your list

| Status | Components |
| --- | --- |
| Exists, restyle only | Button, Input, Textarea, Select, Card, Badge, Alert, Modal, Dropdown (`Popover`), Tabs, Pagination, Data table, Search list, File uploader, Status timeline, Sidebar, Navbar, Empty state, Skeleton, Toast, Confirmation dialog |
| Exists twice, merge into one | Step indicator (copied in both wizards), Tooltip (two local versions) |
| Missing | Checkbox/Radio (17 raw inputs), Breadcrumb |

## 8. Your brief and mockup against what the system can do

You asked for no invented data and no placeholder buttons, so these need care:

| In the brief or mockup | Reality | Proposal |
| --- | --- | --- |
| Name "AASANS Journal" | Code says "Journal of Advanced Academic Research"; live site says "Journal of Advanced Research" | **Your decision** (see plan) |
| "Messages" menu | No messaging exists; notifications do | Use Notifications |
| "Submit Book" | No such service | Leave out |
| Article counts next to archive filters, e.g. "Education (24)" | The API returns counts for issues only | Keep the filters, without counts |
| Search box on the author's list | The author API filters by status only | Status filters now; search needs a small API change, so it is left out |
| "Guidelines" page | Does not exist | Add one, using only rules the system enforces |
| "Reviewer" | The system, e-mails and tests say "Evaluator" | Keep Evaluator |
| Dashboard "Accepted" / "Published" / "Total" | API supplies all three | Show them |
| "Provide 150–300 words" | The system advises 150–350 words before submission and does not enforce it | Show 150–350 as advice; do not block on it |
| Laptop photograph in the hero | We have no licensed photo | Drawn SVG illustration; smaller and faster |

### Your palette, checked for contrast

All your colours work, with three rules needed to keep WCAG AA (4.5:1):

| Pair | Ratio | Rule |
| --- | --- | --- |
| White on `#0B1F3A` / `#2563EB` / `#1D4ED8` | 16.5 / 5.2 / 6.7 | Good |
| `#64748B` on white / page background | 4.8 / 4.55 | Good, but **4.4 on `#EFF6FF`: use `#475569` on tinted areas** |
| `#DC2626` on white | 4.8 | Good, but **4.0–4.4 on pale red: use `#B91C1C` in badges and alerts** |
| `#38BDF8` on navy / white | 7.7 / 2.1 | **Navy backgrounds only**, never on white |
| `#15803D`, `#B45309` on their pale tints | 4.5–4.8 | Good |

## 9. Files likely to change

| Area | Files |
| --- | --- |
| Tokens | `tailwind.config.js`, `src/index.css`, `src/main.tsx` |
| Library | `src/components/ui/*` (14 files) |
| Shell | `AppShell`, `Navbar`, `PortalLayout`, `NotificationBell` |
| Public | `HomePage`, `pages/public/*`, `components/archive/*`, `components/public/*`, `pages/auth/*` |
| Author | `AuthorDashboardPage`, `pages/papers/*`, `components/papers/**`, `AuthorProfilePage` |
| Evaluator | `EvaluatorDashboardPage`, `pages/evaluator/*`, `components/evaluator/*` |
| Admin | `pages/admin/**`, `components/admin/**` |
| Not touched | `apps/api`, `packages/shared-types`, database, environment files |

## 10. Risk assessment

| Risk | Level | How it is handled |
| --- | --- | --- |
| **A push to `perf/speed-and-ai-readiness` publishes to the live site** | High | Work on a separate branch; no push without your word |
| **20 uncommitted files** (About, Contact, Privacy, the rename) overlap with the shell | High | Commit them first, as their own change |
| 1,328 test look-ups by role, label or text; some check exact classes or colours (specs 07, 14, 16, 24, 25 and three web tests) | High | Keep labels and roles; update style assertions deliberately, never loosen behavioural ones |
| Blind review: a layout change reveals an identity | High | Only existing API fields are shown; specs 01, 02, 07, 13 must pass in the author, evaluator and admin stages |
| Moving Sign Out breaks every sign-out test | Medium | Keep exactly one visible "Sign Out" button |
| Homepage pre-render or the strict content policy breaks | Medium | No inline scripts or outside images; run the production smoke test in stage 3 |
| Dense admin tables grow when text grows | Medium | Table text 14px, details 12px; nothing below 12px |
| Slower pages | Low | No new dependency; limit of +5 kB gzip on the main bundle |

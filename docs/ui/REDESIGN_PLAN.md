# Redesign plan

Status: **awaiting approval**. Evidence for every item is in `UI_UX_AUDIT.md`.

## Decisions needed from you

| # | Question | Recommendation |
| --- | --- | --- |
| 1 | What name goes in the header? | **"Aasans Journal" as the website brand**; each journal keeps its own title on its articles and citations. The system already supports several journals, so this fits. Changing the journal's formal title, e-mails or citations is a separate job |
| 2 | The 20 uncommitted files | Commit them first on the current branch, then start a new local branch, `redesign/ui`. Nothing is pushed |
| 3 | Add a "Publishing guidelines" page (`/guidelines`)? | Yes, in stage 3. It is one new public route; no existing route changes |

## Design direction

Navy frame, white work surface, one blue for action.

- **Navy `#0B1F3A`**: public header, hero, sidebar. It carries the brand.
- **Blue `#2563EB`**: the main action and links, and nothing else. One primary button per view.
- **Sky `#38BDF8`**: small accents, on navy only.
- **Status colours** only ever mean status, and always come with the word.
- **Source Serif 4** for page titles, paper titles and abstracts. **Inter** for everything else. Figures in Inter.
- Sentence case instead of small grey capitals.

| Element | Today | Target |
| --- | --- | --- |
| Body / interface text | 12px | 14px (public reading text 16px) |
| Smallest text | 9px | 12px |
| Field and main button height | 36–38px | 44px (compact table buttons 32px, 44px on touch) |
| Page title | 20–36px, 12 variants | 28px, one component |
| Card corners | 12px | 12px, border only, no shadow |
| Button / field corners | 8px | 8px |
| Motion | mixed | 150–200ms, off for reduced-motion |

### Shell

```
Desktop (1024px and up)                    Phone and tablet
┌────────────┬───────────────────────────┐  ┌───────────────────────┐
│ ◫ Aasans   │ Breadcrumb      🔔  AR ▾  │  │ ☰  Aasans      🔔  AR │
│   Journal  ├───────────────────────────┤  ├───────────────────────┤
│            │ Page title       [Action] │  │ Page title            │
│ Dashboard  │                           │  │ [Action]              │
│ Submissions│ White cards on #F8FAFC    │  │                       │
│ …          │                           │  │ ☰ opens the same menu │
│ Sign out   │                           │  │ as a navy drawer      │
└────────────┴───────────────────────────┘  └───────────────────────┘
```

- One menu definition (`PORTAL_NAV`) feeds both sidebar and drawer.
- Admin entries gain groups: **Submissions**, **People**, **Publishing**, **Oversight**. Same links, same addresses.
- "Sign out of all devices" and "Account security" move into the profile menu. "Sign out" stays visible.

## Approach that keeps the changes small

Every colour in your palette is a standard Tailwind value (`blue-600`, `green-700`, `amber-700`, `red-600`…), so
stage 2 changes the **token values in one file** and points the old names (`indigo`, `emerald`, `rose`) at the new
scales. The whole app becomes one colour family at once, without editing 73 files in bulk. Each later stage renames
the classes in the files it touches anyway, and stage 8 deletes the old names.

No new dependency. No UI kit. No API, database, route or permission change (apart from the added `/guidelines`).

## Stages

Each stage ends with changed files, test results and before/after screenshots, then **stops for your approval**.

### Stage 2 — Foundation
- New token values, navy scale, type sizes, field heights; temporary aliases for old colour names.
- Restyle `components/ui`; add `Checkbox`/`Radio`, `Stepper`, `Breadcrumb`, `Tooltip`. Link select errors to their field.
- Give "In screening" its own status colour, since indigo and blue merge.
- New permanent test: every page at 360/768/1280px must not scroll sideways. It starts with the 10 known failures
  listed, and the list must be empty by stage 7.
- Docs: `DESIGN_SYSTEM.md` replaces `DESIGN_TOKENS.md`; `taste.md` currently says "token values unchanged", so that
  line is updated. Start `REDESIGN_CHANGELOG.md`.

### Stage 3 — Public pages
- Navy header: Home, Publications, Guidelines, About, Contact, Login, Submit manuscript. Accessible mobile menu.
- Homepage: hero with your headline and a drawn illustration, three audience cards, review process **including the
  revision and rejection paths**, commitments, guidelines summary, recent articles (only when they exist), questions
  and answers, closing call to action, footer.
- Archive: search in the header band, filters beside results on desktop and collapsed on phones, View and PDF on each
  article. Filters are hidden when nothing is published yet.
- Article, issue, journals, conferences, evaluator application, About, Contact, Privacy and all sign-in pages.
- Extra check: production smoke test (pre-rendered homepage, security policy).

### Stage 4 — Portal shell
- Sidebar, drawer, top bar, profile menu, breadcrumbs, grouped admin menu. Fixes the 768px overflow on all author pages.

### Stage 5 — Author
- Dashboard: **"Needs your attention"** first (revisions due, unfinished drafts), then accurate figures (the
  "Under peer review" label becomes "In progress"), then the two submission actions, then recent papers.
- List: compact table that becomes cards on phones; every status can be filtered; the action matches the paper
  (Continue, Revise, View).
- A failed load says so and offers Retry, instead of "no manuscripts".
- Both wizards: one shared `Stepper`, shared fields, inline errors, counters that match the real rules, and a final
  confirmation. Validation, file rules and anonymisation unchanged.
- Paper page: progress tracker from the real timeline; delete uses the app's own dialog.

### Stage 6 — Evaluator
- Dashboard led by invitations and deadlines; the criteria list moves into the review page.
- Review page: manuscript panel stays in view, the 1–5 scale fits one row, progress shows "4 of 6 scored", and the
  confidential section is clearly separated. Autosave and submission rules unchanged.

### Stage 7 — Admin
- Dashboard split into "Needs you" and "In progress", zeros played down.
- Tables with compact filters (search plus a "More filters" panel), working on phones.
- Reviewer assignment: two clearly separate slots. Paper page: one "Render decision"; "End review" made quieter.
- Evaluators, applications, production, issues, conferences, journals, analytics, audit log, users, security.
- Largest stage. Delivered in two parts: 7a submissions and decisions, 7b everything else.

### Stage 8 — Polish and QA
- Delete the old colour names, finish motion and empty/loading/error states, screen-reader and keyboard pass,
  Safari and Firefox check, `UI_QA_REPORT.md`.

## Checks after every stage

| Check | Must be |
| --- | --- |
| Type check, lint, formatting | Clean |
| Web unit tests and full Playwright run | All pass; any edited assertion is listed with its reason |
| Automated accessibility | 0 violations, as today |
| Sideways scrolling at 360 / 768 / 1280 | None on finished pages |
| Text under 12px | None on finished pages |
| `git diff apps/api packages` | Empty |
| Main bundle | At most +5 kB gzip over today in total |

## What will not change

Roles and permissions, review blindness, the two-evaluator rule, decision and publication gates, validation,
file handling, API contracts, existing addresses, wording of decision letters, confidentiality notices and the
"Editorially accepted — not externally peer reviewed" label.

## Going back

Each stage is its own set of commits on `redesign/ui`, so any stage can be undone alone. The live site changes only
if you decide to merge and push.

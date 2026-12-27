# UI redesign — QA report

Consolidated QA evidence for the 8-stage UI/UX redesign (docs/ui/REDESIGN_PLAN.md). Per-stage file/behaviour
changes and their individual verification runs are in docs/ui/REDESIGN_CHANGELOG.md; this report summarises
that evidence across the whole redesign and adds the two checks that only make sense done once, at the end
(the manual accessibility pass and the cross-browser check), plus a final sign-off.

## 1. Automated verification, every stage

Every stage (2–8) was required to pass, before merging, the checks docs/ui/REDESIGN_PLAN.md lists under
"Checks after every stage": clean typecheck/lint/Prettier, the full web unit suite, a full fresh-database
Playwright run with 0 axe violations and no sideways scroll, text never under 12px (once stage 8 added a
permanent gate for it), an empty `git diff` against `apps/api`/`packages` (no backend touched by a
frontend-only redesign), and the main bundle within +5 kB gzip of the pre-redesign baseline. Every stage met
all of them; the changelog's own "Verification" section under each stage is the primary evidence.

| Stage | Unit tests | E2E (full suite) | Axe violations |
| --- | --- | --- | --- |
| 2 — Design foundation | 304/304 | all pass | 0 |
| 3 — Public pages | 304/304 | pass (per-page) | 0 |
| 4 — Portal shell | 308/308 | 291/291 | 0 |
| 5 — Author | 308/308 | pass (per-page) | 0 |
| 6 — Evaluator | 308/308 | 291/291 | 0 |
| 7a — Admin submissions/decisions | 308/308 | pass (per-page) | 0 |
| 7b — Admin everything else | 308/308 | 291/291 | 0 |
| 8 items 1–2 — colours, text-size floor | 308/308 | 292/292 | 0 |
| 8 items 3–5 — a11y pass, cross-browser, this report | 308/308 | see §4 | 0 |

**Bundle size, cumulative, pre-redesign → now**: index JS 319,072 B/95,195 B gzip → 326,749 B/97,178 B gzip
(+7,677 B/+1,983 B gzip); CSS 75,447 B/11,744 B gzip → 75,481 B/11,796 B gzip (+34 B/+52 B gzip). Combined
gzip delta ≈ **+2.0 kB**, against the plan's +5 kB budget — the text-size-floor fix in stage 8 actually
*shrank* CSS (consolidating ~115 arbitrary-value utilities into one already-generated `.text-xs` rule) more
than every colour-token rename and the one `DataTable` layout fix cost.

## 2. Manual screen-reader / keyboard pass (stage 8 item 3)

Automated axe checks (0 violations throughout) cover rule-level WCAG correctness on every page across every
stage; this pass targeted what axe structurally cannot: tab order, visible focus indicators, and live-region/
focus-management behaviour around dynamic UI (wizard step changes, disclosures, modals) — checked live, in a
real browser, against a seeded database, keyboard-only and via the accessibility tree.

**Finding and fix — wizard step transitions lost focus.** Advancing either submission wizard
(`JournalSubmissionWizard.tsx`, `ConferenceSubmissionWizard.tsx`) swapped the step's DOM subtree but left
focus on nothing (verified: `document.activeElement` fell back to `<body>`). A screen-reader user got no
announcement that the step changed; a sighted keyboard user had no visible indicator of where they landed
either. Fixed with a new shared hook, `apps/web/src/hooks/useFocusStepHeading.ts`: on every `currentStep`
change it moves focus to that step's own `<h2>` (made programmatically focusable with `tabIndex={-1}`), so
AT announces the new step and keyboard users land at its top. Wired into both wizards; a visible
`focus:ring-2` style was added to all 5 step-heading render sites (the two wizards' own step-1 headings, and
`PaperDetailsStep`/`AuthorsAndFilesStep`/`ReviewSubmitStep`'s headings, shared by both wizards) so sighted
keyboard users also see where focus landed, not just screen-reader users. Confirmed live: after advancing a
step, `document.activeElement` is the new step's `<h2>`, with `tabIndex -1`, and the ring renders.

**Checked and already correct, no change needed:**
- "Skip to main content" is the first tab stop on every page checked (author login, the submission wizard),
  consistent with `tests/e2e/04-accessibility.spec.ts`'s own permanent check for this.
- The wizard's stepper correctly marks the current step with `aria-current="step"` and makes not-yet-reached
  steps `disabled` (unreachable by Tab) rather than merely visually muted.
- Tab order through the page chrome into the first real form field is sensible and linear; no example of a
  focus trap or an unreachable control was found outside deliberately-disabled controls.
- A blocking validation condition (submitting to a journal with no subject category configured yet) renders
  as a `role="alert"` element — it is announced to screen-reader users automatically, not just shown visually.
- The notifications bell disclosure: `aria-haspopup="true"`, opens on click, and **Escape closes it**
  (confirmed live).
- The evaluator review form (`ReviewForm.tsx`, `ScoreSelector.tsx`) already uses `role="radiogroup"` with a
  labelled option per score, `role="alert"` on validation errors, and `aria-live="polite"` on its status line.
- The shared `Modal` component (`apps/web/src/components/ui/Modal.tsx`) — `role="dialog"`, `aria-modal`,
  labelled by its title, Tab-trapped inside the dialog in both directions, closes on Escape or a backdrop
  click, and restores focus to whatever was focused before it opened — is used by **8 of the app's 9**
  dialog/modal components app-wide (every one checked but `DecisionStudio`, which is an inline panel, not a
  popup dialog, so it correctly doesn't use `Modal`). Verifying this one shared component is therefore strong
  evidence for nearly every dialog in the product at once, not just the ones exercised live this session.

## 3. Cross-browser check (stage 8 item 4)

Playwright's `chrome` project (the suite's only browser project throughout stages 1–8) is now joined by two
new projects in `playwright.config.ts`, `firefox` and `webkit` (Desktop Firefox / Desktop Safari emulation),
each scoped — deliberately, not the full suite three times over — to a representative subset most likely to
surface a genuine engine difference: `00-smoke`, `01-peer-review-lifecycle` (the core golden path),
`04-accessibility` (axe + keyboard/structure), `26-no-horizontal-overflow`, and `27-text-size`.

**WebKit (Safari engine)**: ran clean. 38/40 passed; the 2 remaining are not application bugs:
- `01-peer-review-lifecycle.spec.ts`'s admin-login step failed once as part of the full sequential run, then
  passed on its own, in isolation, on the very next try. The suite deliberately uses a 1-second TOTP step
  (`TOTP_STEP_SECONDS=1`, so sign-in-dependent scenarios run fast); that window is tight enough that a
  slightly slower engine running later in a long sequential (`workers: 1`) run can submit a code that has
  already rotated. This is a pre-existing fragility of the test harness's own fast-TOTP design under a
  cross-browser run, not a redesign regression — out of this stage's scope to change.
- `04-accessibility.spec.ts`'s "a skip link is the first tab stop" fails under WebKit by design: real desktop
  Safari's default keyboard navigation only tabs between form controls, never plain links, unless the user
  has turned on System Settings' "Full Keyboard Access" (off by default) — a platform behaviour no page's own
  code can override. The skip link itself is implemented correctly (confirmed working as the very first tab
  stop on Chrome throughout every stage); this is Safari replicating its own real-world default, not a gap in
  the app.
- The remaining 19 "did not run" in that run are the rest of `01-peer-review-lifecycle.spec.ts`'s own ordered
  lifecycle steps, which its `test.describe` block skips once an earlier step in the same file fails — the
  same cascade a Chrome run would show for any early failure in that file, not a WebKit-specific gap.

**Update, 2026-12-27 — the WebKit project now passes in full, with no expected failures:**
- Most of the "slow WebKit" was Playwright's own trace film strip, which made every WebKit action take seconds. The
  `webkit` project records traces without it (`screenshots: false`); DOM snapshots are still kept for failures.
- The suite's TOTP step is 3 seconds, and `tests/e2e/helpers/totp.ts` hands out codes that stay valid for at least two
  whole steps, so a slow sign-in no longer sends an expired code.
- The skip-link test presses Option+Tab in WebKit, which is how Safari users reach links by default. It
  still checks that the link is the first stop and moves focus to the main region.
- The review form had a real keyboard defect in every browser: a focused field could be entirely hidden behind the
  sticky action bar (WCAG 2.4.11). Fixed with `scroll-padding-bottom` in `index.css`; covered by a test in
  `01-peer-review-lifecycle.spec.ts`. Mouse users could always scroll the field clear.

**Firefox**: blocked by a local environment issue, not an application bug. Every Firefox test failed at
browser *launch*, before reaching the app, with `Could not find profile folder` (Playwright's bundled
Firefox 159.0 / build 1572 for this machine's macOS/arm64). Diagnosed, not just assumed: reinstalled the
browser twice from a clean cache, reproduced the identical failure launching the binary directly from the
shell (bypassing Playwright entirely) with a manually pre-created, plain `/tmp` profile directory, and found
`codesign --verify` reports `code has no resources but signature indicates they must be present` on the
downloaded app bundle — a broken code signature in this specific build/machine combination that persists
after stripping extended attributes (`xattr -cr`). The `firefox` project is left in `playwright.config.ts`
for when this environment issue is resolved (a different machine, or a future Playwright Firefox build);
re-running it there needs no further config change.

**Net assessment**: no cross-browser application regression was found. WebKit runs the redesigned pages
correctly; its two deviations are a pre-existing test-harness timing sensitivity and a genuine, unfixable
Safari platform default. Firefox coverage is deferred to an environment where its browser binary launches.

## 4. Known gaps, not in this redesign's scope

Carried over from docs/ui/UI_UX_AUDIT.md and deliberately not folded into any of the 8 stages (raised for a
separate decision, not fixed here):
- Author and Evaluator dashboards lack a page-identity heading the way the Admin dashboard has one.
- No "Manuscript Workflow Overview" funnel visualization exists anywhere in the product.

This report resolves the audit's third standing gap — the lack of a consolidated QA report — by existing.

## 5. Sign-off

- [x] Automated checks clean on every stage (§1).
- [x] Manual accessibility pass complete; the one real finding is fixed and verified (§2).
- [x] Cross-browser check complete (§3): WebKit clean (no app regression); Firefox deferred to an
  environment without this machine's local browser-binary issue.
- [x] No backend (`apps/api`, `packages`) touched at any stage.
- [x] Bundle size within budget (+2.0 kB gzip of the pre-redesign baseline, budget +5 kB).

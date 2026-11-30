# Conference Phase C3 — Reviewing and Batch Decision Release

**Status: approved, with amendments (2026-11-30, see below). No code, schema or AGENTS.md change in this commit.**
Scope: C3a (program committee + assignment), C3b (reviews + decisions + secrecy), C3c (batch release).
Out of scope here (per the brief): C4 (camera-ready, registration, presentation, shepherding/revision
outcomes — deferred), C5 (proceedings), payments.

Decisions already made by the owner (not re-opened below): exactly two reviewers per paper, reusing the
existing slot machinery and DB trigger unchanged; no configurable reviewer count; supplementary files stay
invisible to reviewers; decisions are recorded by the admin and released together in one batch, authors see
nothing before release; outcomes are ACCEPT or REJECT only; accepted papers stay `ACCEPTED` until C5.

---

## Approved amendments (2026-11-30)

The design below is amended as follows; every section past this one has been edited in place to match, so
the document is internally consistent — this list is the record of what changed and why, not a second,
separate spec.

**(a) Release blockers.** Every conference paper whose status is **not** `DESK_REJECTED`, `WITHDRAWN`,
`ACCEPTED` or `REJECTED` must have a current `ConferenceDecision`, or release is blocked with a per-paper
reason naming that paper. `WITHDRAWAL_REQUESTED` is itself a blocking reason ("resolve the withdrawal
request first"), not an exemption. The blocking check is re-run under the conference lock immediately
before the release transaction starts, authoritatively — so by the time any paper's row is actually
touched, every paper in the batch has already passed. One paper's row failing unexpectedly inside the
transaction therefore cannot happen by construction; it is not "caught and skipped," it is prevented from
ever being reached. (§5)

**(b) Guard widening split across chunks.** C3a widens all three guard layers through `DECISION_PENDING`
only (`UNDER_REVIEW`, `REVIEWS_COMPLETED`, `DECISION_PENDING`); C3b adds `ACCEPTED` and `REJECTED`. A new
C3a test asserts that the second evaluator's review submission on a conference paper completes the round
and moves the paper to `DECISION_PENDING` without error — the first point at which a conference paper
reaches a status beyond what C1/C2 ever exercised. (§3, §10)

**(c) Explicit "Start review" action; no implicit transition in assignment.** `SUBMISSIONS_CLOSED` →
`IN_REVIEW` is its own admin action, `POST /admin/conferences/:conferenceId/start-review`, not a side effect
of the first assignment. It requires `Conference.reviewDeadline` to be set and in the future, and is
audited. `assignEvaluators`/`replaceSlot`/`assignSlot` no longer move the conference's status at all; for a
conference paper they instead *require* `Conference.status === 'IN_REVIEW'` and `reviewDeadline` still in
the future, else a 409 naming the problem and telling the admin to extend the review deadline — via the
existing deadline-extension mechanism if one applies, or by editing the conference's own `reviewDeadline`,
which the `chk_conference_deadline_order` CHECK (`20261128180700_conference_guards/migration.sql:20-34`)
still governs (a reviewDeadline pushed out must not land after `notificationDate`/`cameraReadyDeadline`/
`startDate`/`endDate`, so the error says so rather than letting the CHECK reject it unexplained). (§3, §5)

**(d) DB trigger: the decision itself is part of the guard, not just the status.** `fn_guard_conference_paper_status`
additionally requires, for a `CONFERENCE` paper entering `ACCEPTED` or `REJECTED`, that a `ConferenceDecision`
row for that paper exists with `releasedAt IS NOT NULL` **and** `outcome` matching the target status
(`ACCEPT`↔`ACCEPTED`, `REJECT`↔`REJECTED`) — not merely that the status is in the allowed list. Release
must therefore stamp `releasedAt` on the decision *before* updating `Paper.status` in the same transaction
(the natural order; stating it explicitly because the trigger now depends on it). This is the layer-3
backstop for the entire secrecy mechanism, not just the lifecycle: even a code path that skipped every
service-layer check could not move a paper to a decided status without a matching released decision
already on record. Mutation-checked when built: temporarily drop the subquery, show a test that updates
`Paper.status` to `ACCEPTED` with no released decision now succeeds (it must not), restore. (§3, §8, §10)

**(e) Two extra leak tests.** (i) The entire `Paper` row — including `updatedAt` and every other column, not
only `status` — is byte-for-byte unchanged by recording a decision; `recordDecision` must never call
`tx.paper.update(...)` in any form, including a no-op update. (ii) A static test enumerates every source
file that imports or references the `ConferenceDecision` Prisma model (a `grep`/AST check over `src/`) and
asserts the set is exactly the allow-listed handful of modules (the recording service, the release service,
the author-feedback gate extension, their tests) — so a future, unrelated change cannot start reading the
table from some other surface without that test naming it first. (§4, §10)

**(f) Release notifications and e-mail failure handling.** The in-app notification to each author is sent
*inside* the release transaction (matching how `DecisionsService.renderDecision` notifies in-app
immediately, `decisions.service.ts:219-225` — only the e-mail is deferred to the outbox, not the in-app
notice). E-mails still go through the `ConferenceDecisionEmail` outbox, but — unlike the existing
issue-release e-mail outbox, which only logs a failure — a failed row is surfaced on the release screen by
name, and a new admin action, `POST /admin/conferences/:conferenceId/retry-failed-release-emails`, re-claims
and resends exactly the `FAILED` rows for that conference. Nothing is ever silently lost; this is a
deliberate improvement over the issue-release precedent, not a port of its at-most-once-and-forget
tradeoff. (§5)

**(g) Scope cuts, confirmed.** `ConferenceCommitteeMember.maxActiveReviews` is dropped — workload capacity
for a PC member is always the evaluator's own `EvaluatorExpertise.maxActiveReviews`, with no per-conference
override. No keyword/expertise auto-suggestion for the assignment picker (confirmed, not revisited). No
decision override after release (confirmed; only a pre-release change-of-mind exists, via the same
`isCurrent` chain). No PDF decision letter for a conference paper — `ConferenceDecision.decisionLetter` is
plain text, read on the author's existing feedback page; the journal's `decision-letter.pdf.ts`/
`decision-letter.service.ts` are not extended to conference papers in C3. (§2, §8, §12)

---

## 1. Reuse inventory

The entire peer-review machinery is paper-keyed, not journal-keyed, and needs **no code change** to run for
a conference paper once the guards (§3) admit it:

| Mechanism | Current behaviour | Evidence | C3 change |
|---|---|---|---|
| `ReviewRound`/`ReviewAssignment`/`Review`/`ReviewScore` schema | Generic, keyed by `paperId` | `prisma/schema.prisma:443-544` | none |
| Slot-start/slot-complete automation (`AWAITING_REVIEWER_ASSIGNMENT`→`UNDER_REVIEW`→`REVIEWS_COMPLETED`→`DECISION_PENDING`) | `ReviewRoundService.tryStartRound`/`tryCompleteRound`, no target check | `review-round.service.ts:70-178` | none |
| DB trigger "both slots must be accepted/submitted" | `fn_verify_review_round_start`, keyed on `reviewRoundId`/`slotNumber`, no `Paper` join | `20261103051000_harden_integrity_and_conflicts/migration.sql:52-84` | none |
| Six criteria, scoring, review submission | `reviews.service.ts`, generic | — | none |
| Conflict-of-interest + same-affiliation blocking | `ConflictService.buildContext`/`evaluate`, keyed on `paperId` | `conflict.service.ts:66-168` | none |
| Reminders (invitation/review-due sweep, atomic claim) | `AssignmentsService.remindAssignment`, `ReminderService` | `assignments.service.ts:1215-1295` | none |
| Review-quality rating (editor-only) | `ReviewQualityRating`, admin-only table | `prisma/schema.prisma:494-506` | none |
| Evaluator invitation accept/decline (token + session) | `AssignmentResponseService` | `assignment-response.service.ts` | wording only (below) |
| Replace a vacated slot | `AssignmentsService.replaceSlot`/`assignSlot` | `assignments.service.ts:634-1137` | add a PC-membership check (§2) |
| Decision/status pure functions (`assignmentAccessFor`, per-status action list) | Target-agnostic switch on `PaperStatus` | `editorial.queries.ts:54-67,170-195` | none to the function; the admin UI routes `RENDER_DECISION` to the conference decision screen when `submissionTarget === CONFERENCE` |
| Batch release transaction + outbox pattern | `passReleaseGate`/`releaseIssue` + `queueReleaseEmails`/`sendPendingReleaseEmails` (claim-before-send, idempotent, resumable) | `release.service.ts:32-54`, `release-email.service.ts` | direct precedent for §5, new tables |

**What must change (wording/deadline), with exact file:line:**

1. `AssignmentsService.createInvitedAssignment` builds the evaluator's in-app notice from
   `params.paper.subjectCategory` (`assignments.service.ts:426`) and the e-mail payload's
   `subjectCategory: params.paper.subjectCategory!` (`assignments.service.ts:438`) — `subjectCategory` is
   `NULL` for a conference paper (`schema.prisma:337`). Both call sites, plus `resendInvitation`
   (`assignments.service.ts:1201`) and `AssignmentResponseService.getInvitationDetails`
   (`assignment-response.service.ts:68-73`, whose own comment "an evaluator invitation only ever exists for
   a JOURNAL paper" becomes false), need a tiny shared helper —
   `categoryLabelFor(paper, track) => paper.subjectCategory ?? track!.name` — in place of the bare field.
2. Deadline: `assignEvaluators`/`replaceSlot`/`assignSlot` compute
   `addDays(new Date(), reviewDeadlineDays ?? env.DEFAULT_REVIEW_DEADLINE_DAYS)` (e.g.
   `assignments.service.ts:492,511`). For a conference paper the deadline is fixed, not relative:
   `deadline = conference.reviewDeadline` (required once a conference reaches `IN_REVIEW`, already a
   required-after-publish field per the C1 design). The three call sites take a `deadline: Date` already
   computed by the caller — the cleanest seam is a one-line branch where each computes `days`/`deadline`
   today, keyed on `paper.submissionTarget`, not a change to the shared body of any of the three functions.
3. Candidate/suggestion listing: `AssignmentsService.listCandidates` already calls `assertJournalWorkflow`
   (`assignments.service.ts:182`) and so 409s for a conference paper today; it becomes the base to build
   the PC-filtered picker from (§2) rather than a change to the journal directory query.
4. `EvaluatorSuggestionService`'s keyword/expertise auto-suggest (`evaluator-suggestion.service.ts`) is
   **not ported to C3**: the admin picks directly from the conference's accepted PC, optionally filtered by
   track interest (§2). This is the one place I am not reusing a journal mechanism; flagged in §12 for your
   call.

---

## 2. Program committee (PC)

A conference-scoped reviewer roster, independent of the global `EVALUATOR` role (every PC member must
already be an `EVALUATOR` account, but not every `EVALUATOR` is on every conference's committee).

**New table** `ConferenceCommitteeMember`: `id`, `conferenceId` → `Conference`, `evaluatorId` → `User`,
`status` (`INVITED` | `ACCEPTED` | `DECLINED`), `trackInterests String[]` (optional, `ConferenceTrack.id`
values, informational filter only — not enforced), `invitedAt`, `respondedAt`, `declineReason`,
`cancelledAt` (admin revoked the invitation/membership). Unique on `(conferenceId, evaluatorId)`. No
per-conference capacity override (amendment g): workload capacity is always the evaluator's own
`EvaluatorExpertise.maxActiveReviews`, read exactly where assignment capacity is read today
(`assignments.service.ts:302`).

Invitation reuses `InvitationToken` (new `purpose` value, e.g. `CONFERENCE_PC_INVITATION`) and
`AssignmentResponseService`'s token/session accept-decline shape, not a new flow.

**Declared conflicts**: reuse `ConflictOfInterest` exactly as-is (`schema.prisma:843-859`) — it is already
generic over `evaluatorId` + `paperId`/`authorId`, so a PC member can declare a conflict with a specific
conference paper or its authors through the same mechanism and table journal evaluators already use.

**Assignment picker**: `AssignmentsService.loadAndValidateEvaluators` (`assignments.service.ts:228-314`)
gains one more absolute check for a conference paper — the evaluator must have an `ACCEPTED`,
non-`cancelled` `ConferenceCommitteeMember` row for `paper.conferenceId` — else refused with a new error
code (e.g. `NOT_PROGRAM_COMMITTEE_MEMBER`), evaluated alongside the existing conflict/capacity checks, not
replacing them. Same-affiliation blocking and capacity overrides are unchanged.

**Chair/admin conflict**: journal's `assignEvaluators`/`replaceSlot`/`assignSlot` and `renderDecision` do
**not** today check whether the acting admin is themselves an author — only `DirectPublishService` does
(`direct-publish.service.ts:52-80`, reusing `ConflictService` with the admin's own identity in place of an
evaluator's). C3 adds the same `assertNoConflict`-shaped check to conference assignment and decision
actions (new, conference-only — journal's admin-side flows are not touched, so no journal behaviour
changes). An admin who is an author/co-author of a conference paper gets `403 EDITOR_CONFLICT_OF_INTEREST`
on `.../assignments`, `.../assignments/slots/:n*`, and the new decision-recording route for that paper;
another admin must act.

---

## 3. Guards: before / after

Layer 1 is the entry-point guard (`assertJournalWorkflow`, `conference-guard.ts`), layer 2 the status-service
backstop (`PaperStatusService.transition`'s `CONFERENCE_ALLOWED_STATUSES`, `paper-status.service.ts:15-23`),
layer 3 the DB trigger (`fn_guard_conference_paper_status`,
`20261128180700_conference_guards/migration.sql:67-85`). All three move together.

**Layer 1 — entry points, before → after**

| Route | Before | After |
|---|---|---|
| `GET/POST .../papers/:id/evaluator-candidates`, `.../evaluator-suggestions` | 409 (`evaluator-suggestion.service.ts:154`, `assignments.service.ts:182`) | candidates: **allowed**, filtered to the paper's PC (§2). suggestions: **stays refused** (§1.4) |
| `POST .../papers/:id/assignments`, `.../assignments/slots/:n/replace`, `PUT .../assignments/slots/:n` | 409 (`assignments.service.ts:496,651,917`) | **allowed**, with the PC + chair-conflict checks added, and (amendment c) requires `conference.status === 'IN_REVIEW'` and `reviewDeadline` still in the future — never moves the conference's own status as a side effect |
| new: `POST /admin/conferences/:conferenceId/start-review` | n/a | **new route** (amendment c): `SUBMISSIONS_CLOSED` → `IN_REVIEW`, requires `reviewDeadline` set and in the future, audited |
| `POST .../assignments/:id/cancel`, `.../resend-invitation`, `.../remind` | not guarded today (no `assertJournalWorkflow` call — they key off the assignment, not the paper) | **unchanged**: already works for either target, since nothing about cancelling/reminding is journal-specific |
| `POST .../papers/:id/decisions` (existing journal route) | 409 (`decisions.service.ts:146`) | **stays refused** for a conference paper — the new decision is recorded through a new, separate route (§4), never this one |
| `POST .../papers/:id/decisions/override`, `.../editor-only-round` | 409 (`decisions.service.ts:263,390`) | **stays refused** (no override or editor-only-round concept in C3) |
| `POST .../papers/:id/direct-publish` | 409 (`direct-publish.service.ts:95`) | **stays refused** |
| `POST .../publications`, issue assignment, archive contents | 409 (`publications.service.ts:226,263`, `contents.service.ts:178`) | **stays refused** (nothing publishes in C3) |
| new: `POST /admin/conference-papers/:id/decision` (record), `POST /admin/conferences/:id/release-decisions` (batch release) | n/a | **new routes**, admin + conference-paper-only by construction |

**Layer 2 — `CONFERENCE_ALLOWED_STATUSES`** (`paper-status.service.ts:15-23`)

| Before | After C3a | After C3b |
|---|---|---|
| `DRAFT, SUBMITTED, ADMIN_SCREENING, DESK_REJECTED, AWAITING_REVIEWER_ASSIGNMENT, WITHDRAWAL_REQUESTED, WITHDRAWN` | adds `UNDER_REVIEW, REVIEWS_COMPLETED, DECISION_PENDING` (amendment b) | adds `ACCEPTED, REJECTED` |

Every one of these five is already permitted by the *existing, unchanged* `PAPER_STATUS_TRANSITIONS` graph
(`paper-status.machine.ts:9-28`) from `AWAITING_REVIEWER_ASSIGNMENT` through to a terminal decision — no new
status value, no new transition, only the conference-specific allow-list widening in two steps. `IN_PRODUCTION`/
`PUBLISHED` stay excluded (C5).

**Layer 3 — DB trigger `fn_guard_conference_paper_status`**
(`20261128180700_conference_guards/migration.sql:67-76`): the `NOT IN (...)` list gets the same five
additions, split the same way across C3a/C3b, via `CREATE OR REPLACE FUNCTION` (the existing pattern
already used for this function) — no new trigger, no backfill, every existing row already satisfies the
wider list. In C3b the trigger gains a second, independent condition (amendment d, §8): entering `ACCEPTED`
or `REJECTED` additionally requires a matching released `ConferenceDecision` to exist, not merely that the
target status is in the allowed set.

**Route-sweep allow-list** (`tests/conference-guards.test.ts:16-42`): `ALLOWED` gains
`GET /admin/papers/:paperId/evaluator-candidates`, `POST .../assignments`,
`POST .../assignments/slots/:slotNumber/replace`, `PUT .../assignments/slots/:slotNumber`, and the two new
conference-specific routes once they exist under a `:paperId`-free or differently-shaped path (the batch
release route takes a `:conferenceId`, not a `:paperId`, so it is swept by a parallel, not-yet-existing
`:conferenceId` sweep, not this one). The second test's explicit 409 list
(`tests/conference-guards.test.ts:117-142`) drops `evaluator-candidates`, `evaluator-suggestions` (suggestions
stays on it — still refused), and `assignments`; keeps `decisions`, `direct-publish`, `editor-only-round`.

---

## 4. Decision secrecy — the core risk

**Mechanism.** A new, separate table, `ConferenceDecision`, never `EditorialDecision`. Recording a decision
does **not** call `PaperStatusService.transition` at all — the paper is already at `DECISION_PENDING`
by the time an admin can decide (the existing automatic `tryCompleteRound` already puts it there,
`review-round.service.ts:145-156`, unchanged), and it **stays there** until release. `ConferenceDecision`
carries `releasedAt DateTime?`; `NULL` means secret, recorded-only. Release is the only code path that ever
sets `releasedAt` and ever moves `Paper.status` to `ACCEPTED`/`REJECTED` — reusing `statusForDecision`
(`paper-status.machine.ts:121-133`, already maps `ACCEPT`/`REJECT` correctly) and
`PaperStatusService.transition` exactly as `DecisionsService.renderDecision` does today
(`decisions.service.ts:181-202`), just deferred to the batch step and fired once per paper inside it.

Recording a decision's own audit action is a **new, distinct** action name, e.g.
`CONFERENCE_DECISION_RECORDED` — never `PAPER_STATUS_CHANGED` (the action `AuthorFeedbackService.getTimeline`
filters FOR, `author-feedback.service.ts:115`) — so even an unmodified timeline query cannot surface it
before release; this is verified by reading that filter, not assumed.

**Leak-surface inventory** — every place paper or conference data reaches an author, evaluator or the
public, and why each is safe before release:

| Surface | Why it is safe pre-release | Evidence |
|---|---|---|
| Author paper/status API (`GET /papers/:id`) | Reads `Paper.status`, which is still `DECISION_PENDING`; never joins `ConferenceDecision` | `papers.repository.ts`/`papers.controller.ts` (no `ConferenceDecision` reference exists to add by accident — new code, reviewed at PR time) |
| Status history/timeline (`GET /papers/:id/timeline`) | Filters to actions `PAPER_SUBMITTED`/`PAPER_STATUS_CHANGED` only; recording never writes either | `author-feedback.service.ts:111-116` |
| Author feedback (`GET /papers/:id/feedback`) | Reads `EditorialDecision`-linked rounds only (`decisions: {some: {isCurrent:true}}`); `ConferenceDecision` is a different table entirely | `author-feedback.service.ts:53-58` — the C3b change here is additive: for a `CONFERENCE` paper, also check `ConferenceDecision.releasedAt IS NOT NULL` before including anything, mirroring the existing `isCurrent` gate |
| Notifications / e-mails | Recording a decision calls neither `NotificationService.notify` nor any `notificationEmails.*` — only release does, once, via the outbox (§5) | contrast with `decisions.service.ts:219-225,234` which notifies immediately; the conference recorder intentionally omits this entirely |
| Audit views visible to authors | Authors have no audit-log-reading endpoint at all (only `admin.routes.ts:221-247`, `authorizeRole(ADMIN)`-gated); the distinct action name is belt-and-suspenders, not the only protection | `routes/admin.routes.ts:62-63,221-247` |
| Public conference pages/counts | `public-conferences.service.ts` has no decision-related query today (confirmed empty on this); any count it computes must stay `Paper.status`-based, which is unchanged until release | grep: zero matches for decision/ACCEPT/REJECT in that file |
| Analytics/dashboards | Admin-only routes (`admin.routes.ts:248-260`); journal-only filters already exist and must be preserved (`analytics.service.ts:35`) and extended, never merged, for any new conference figure |
| Caches/sorting/filters | The admin paper list/queue is role-gated already; no non-admin list exists that could expose a "has decision" filter |
| Reviewer-facing views | No evaluator-facing code path reads `EditorialDecision` today (grep: zero matches under `modules/reviews`), and none will be added for `ConferenceDecision` either |
| Admin queue exports (`GET /admin/audit-logs/export`) | Admin-only; a decided-but-unreleased action is visible to *other* admins, which is the same trust boundary the editorial office already shares for every other admin action — not a leak to authors/evaluators/the public |

Each row above becomes one test in §10, not just a design claim.

---

## 5. Batch release

Direct precedent: issue release's gate-then-transaction-then-outbox shape
(`release.service.ts:32-54`, `release-email.service.ts`), reused structurally, not by import (different
entities).

**Preview** (`GET`, read-only): per outcome (`ACCEPT`/`REJECT`) and per track, counts of recorded decisions;
separately, the **blocking checklist** (amendment a) — every conference paper whose status is not
`DESK_REJECTED`, `WITHDRAWN`, `ACCEPTED` or `REJECTED` must have a current `ConferenceDecision`, else it is
a blocker named by paper code and reason (no decision yet; or, for `WITHDRAWAL_REQUESTED`, "resolve the
withdrawal request first" — not an exemption from the rule, a distinct reason for it). Modelled on
`ReleaseBlockerDTO`/`releaseBlockers` (`release-gate.ts`), one blocker per paper with a human reason.

**Release action**: `POST /admin/conferences/:conferenceId/release-decisions`, behind
`requireRecentStepUp()` (the existing recent-2FA middleware — this is exactly the shape of action the design
doc that introduced it named as a candidate, and it belongs on the irreversible/high-blast-radius list from
that audit). Idempotent: a conference already `DECISIONS_RELEASED` 409s immediately; a decision already
`releasedAt IS NOT NULL` is skipped, not re-released, so a retried call (or two admins racing) changes
nothing twice. One transaction, locking the conference row first (mirroring `lockIssue`): re-runs the
blocking checklist under the lock, authoritatively (amendment a — a paper that fails it is never reached by
the per-paper loop below, so no row update can fail unexpectedly inside the transaction), then for every
un-released `ConferenceDecision` with `isCurrent = true`, in this order: stamp `releasedAt` (amendment d —
the trigger checks for this), transition the paper via `PaperStatusService.transition`, notify the author
in-app *inside this same transaction* (amendment f, matching `decisions.service.ts:219-225`'s immediate
in-app notice), write one `CONFERENCE_DECISIONS_RELEASED` audit entry **per paper** (so the per-paper trail
stays granular) plus one summary entry with the total counts, and queue one `ConferenceDecisionEmail` row
(new table, same shape as `ReleaseEmail`: `id, conferenceId, paperId, conferenceDecisionId, recipient,
recipientName, status, claimedAt, sentAt, error, createdAt`, unique on `(conferenceId, paperId)`). Conference
status moves `IN_REVIEW` → `DECISIONS_RELEASED` in the same transaction (new transition in
`conference-status.machine.ts`'s `TRANSITIONS` table, §8). After commit, `sendPendingReleaseDecisionEmails()`
claims and sends each row exactly like `sendPendingReleaseEmails` does today, **except** (amendment f) a
failed row is not merely logged: it stays queryable as `FAILED` on the release screen by paper and
recipient, and `POST /admin/conferences/:conferenceId/retry-failed-release-emails` re-claims and resends
exactly the `FAILED` rows for that conference — nothing is silently lost, a deliberate improvement over the
issue-release outbox's log-and-forget tradeoff.

`IN_REVIEW` itself (amendment c): a separate, explicit admin action,
`POST /admin/conferences/:conferenceId/start-review` — never a side effect of assignment. Requires
`Conference.reviewDeadline` to be set and in the future; audited. `assignEvaluators`/`replaceSlot`/
`assignSlot` require `conference.status === 'IN_REVIEW'` and `reviewDeadline` still in the future for a
conference paper, refusing with a 409 that names the problem and points at extending the review deadline
(subject to `chk_conference_deadline_order`, §8) rather than silently starting review or silently letting
the deadline sail past.

**A paper decided after release**: cannot happen by construction — the blocking-checklist re-check under the
conference lock means a decision recorded between the preview and the release click is *included*, not
missed; a decision recorded *after* release has already happened is simply a new row with no release
transaction left to catch it, so it is refused outright (`conference.status !== IN_REVIEW` at record time)
until a later phase defines a supplementary-release action — out of scope here, flagged in §12.

---

## 6. Reviewer isolation & double-blind — verification, not new code

Every one of these already holds for any paper, journal or conference, because the mechanism is
paper-keyed, not target-keyed; C3 only needs to **prove** each still holds once conference papers actually
reach these states (today they cannot, so the existing tests never exercise it):

| Protection | Where it lives today | How C3 verifies it |
|---|---|---|
| Blinded file only, no author identity to the evaluator | `AssignmentResponseService.getInvitationDetails` builds its DTO from `paper.title/abstract/...`, never an author field; the manuscript download route serves `blindedFileKey` only while unsubmitted | new test: a conference evaluator's invitation/manuscript payload, byte-for-byte diffed against the same assertions `blinded-scrub-fail-closed.test.ts` already makes for journal papers |
| Evaluator 1 cannot see evaluator 2's review before submitting | `DecisionsService.getReviewsForDecision` is admin-only; no evaluator route reads another assignment's `Review` row | existing `reviews.test.ts` cross-reviewer-blindness assertions, re-run against a conference paper |
| Confidential comments editor-only | `Review.confidentialComments` is never selected into any evaluator- or author-facing query (grep-verified, §4 table) | same byte-for-byte diff as above |
| Author-visible comments only after release | §4's `getFeedback` gate | the leak-surface test for that row, run both before and after release |

No new isolation mechanism is designed here — the task is re-running the existing proof under the new
target, which is why §10 calls these "leak tests," not new features.

---

## 7. AGENTS.md — approved text (new §3.5; §3.4 gets only a minimal, non-contradictory edit to its "until
these phases exist" list — its blinding/confidentiality sentence is untouched. Applied in this task; see
the commit for the exact diff.)

> **C3 — Conference reviewing and batch decision release.** A conference paper is reviewed by exactly two
> members of that conference's Program Committee (a per-conference reviewer roster, distinct from global
> evaluator status), through the same `ReviewRound`/slot/review machinery and database trigger as a journal
> paper, unchanged. The assignment picker is limited to Program Committee members who have accepted; the
> same conflict-of-interest and same-affiliation rules apply, plus a Program-Committee-membership check.
> An admin who is an author or co-author of a conference paper may not assign reviewers to it or decide on
> it. Supplementary files are never shown to a conference paper's reviewers. Review deadlines come from the
> conference's own review deadline, not a per-assignment day count.
>
> An editorial decision on a conference paper (`ACCEPT` or `REJECT` only; no revision outcome exists for a
> conference paper) is recorded by the admin but has no effect on the paper's status or visibility until the
> chair releases every recorded decision for that conference together, in one batch action. Before release,
> the paper's status, history and every author-, evaluator- and public-facing view show nothing beyond
> "awaiting editorial decision" — identical to a journal paper at the same stage. The batch release requires
> the administrator's recent-2FA step-up, is idempotent, and moves every released paper to `ACCEPTED` or
> `REJECTED` and the conference to `DECISIONS_RELEASED` together. An accepted conference paper remains
> `ACCEPTED`; direct publication, production, publication/archive and issue assignment remain refused for a
> conference paper, as they are today, until the camera-ready and proceedings phases (C4/C5) are designed
> and approved.

---

## 8. Data model

New enum `ConferenceCommitteeStatus { INVITED ACCEPTED DECLINED }`.
New enum `ConferenceDecisionOutcome { ACCEPT REJECT }`.

New table `ConferenceCommitteeMember` (§2): `id, conferenceId→Conference, evaluatorId→User, status, trackInterests String[], invitedAt, respondedAt DateTime?, declineReason String?, cancelledAt DateTime?`. `@@unique([conferenceId, evaluatorId])`. No `maxActiveReviews` column (amendment g).

New table `ConferenceDecision`: `id, paperId→Paper, reviewRoundId→ReviewRound, decidedById→User, outcome ConferenceDecisionOutcome, decisionLetter Text, decidedAt DateTime @default(now()), isCurrent Boolean @default(true), isOverride Boolean @default(false), previousDecisionId String? @unique, overrideReason String?, releasedAt DateTime?`. Partial unique index `(paperId) WHERE "isCurrent" = true` (same style as `idx_current_assignment_per_evaluator`), written in raw SQL like every other partial index in this schema. `decisionLetter` is plain text, no PDF (amendment g) — read directly by the author-feedback gate extension (§4), not rendered by `decision-letter.pdf.ts`.

**Trigger update (amendment d, C3b)**: `fn_guard_conference_paper_status` gains, for the `NEW.status IN ('ACCEPTED', 'REJECTED')` case specifically, a second condition alongside the allowed-set check:
```
EXISTS (
  SELECT 1 FROM "ConferenceDecision"
  WHERE "paperId" = NEW.id AND "isCurrent" AND "releasedAt" IS NOT NULL
    AND "outcome" = (CASE NEW.status WHEN 'ACCEPTED' THEN 'ACCEPT' WHEN 'REJECTED' THEN 'REJECT' END)::"ConferenceDecisionOutcome"
)
```
— sketched here to fix the intent precisely; the exact SQL is written when C3b is built. Release's own
ordering (stamp `releasedAt`, then transition) satisfies this; nothing else may enter either status.

New table `ConferenceDecisionEmail` (§5): `id, conferenceId→Conference, paperId→Paper, conferenceDecisionId→ConferenceDecision, recipient, recipientName, status ReleaseEmailStatus (reused enum), claimedAt, sentAt, error, createdAt`. `@@unique([conferenceId, paperId])`.

`InvitationToken.purpose` gains `CONFERENCE_PC_INVITATION` (whatever that column's current type is — enum or checked string; same shape as the existing `REVIEW_INVITATION` purpose).

`conference-status.machine.ts`'s `TRANSITIONS`: `SUBMISSIONS_CLOSED: [..., 'IN_REVIEW']`, `IN_REVIEW: ['DECISIONS_RELEASED']`.

No column changes to `Paper` or `Conference` — both already carry everything needed (`Paper.status`,
`ConferenceStatus.IN_REVIEW`/`DECISIONS_RELEASED` already exist in the enum, unused until now,
`schema.prisma:142-143`; `Conference.reviewDeadline` already exists, `schema.prisma:763`).

Migration naming: `date -u` at design time gave `20261130042919`; the latest committed migration is
`20261129150500_admin_step_up`. Whoever builds C3a should re-run `date -u` at build time and name the new
migration folder after it (e.g. `20261130HHMMSS_conference_committee_and_decisions`), per the project's
migration-order guard (`apps/api/tests/migration-order.test.ts`). No backfill: every new table starts empty;
the trigger/CHECK widening affects no existing row (every current row's status is already in the narrower
set).

---

## 9. Routes, pages, analytics

**New admin routes** (all under `adminRouter`, all require the Program-Committee/chair-conflict checks
where relevant):
`GET/POST /admin/conferences/:conferenceId/committee`, `POST .../committee/:memberId/cancel`,
`POST /admin/conferences/:conferenceId/start-review` (amendment c),
`POST /admin/conference-papers/:paperId/decision` (record; body: `outcome`, `decisionLetter`),
`GET /admin/conferences/:conferenceId/release-preview`,
`POST /admin/conferences/:conferenceId/release-decisions` (`requireRecentStepUp()`),
`POST /admin/conferences/:conferenceId/retry-failed-release-emails` (amendment f).
Existing routes reused unchanged once layer 1 admits them: `.../evaluator-candidates`, `.../assignments`,
`.../assignments/slots/:n*`, `.../assignments/:id/cancel|resend-invitation|remind`.

**Evaluator-side**: existing invitation/assignment routes and pages, unchanged beyond the wording fix (§1);
the evaluator's own "my assignments" list already shows paper title/track-or-category and deadline
generically.

**Admin pages**: a Program Committee tab on the conference builder (invite, list by status, cancel);
assignment reuses the existing two-slot picker UI, filtered server-side to the PC; a review-monitoring view
(round status, submitted/pending per paper) reusing the existing admin papers-table patterns; a decision
screen (per paper: outcome + letter, "recorded" badge, no release button here); a release screen on the
conference page (preview counts/checklist, the step-up-gated release action, and — amendment f — any
`FAILED` e-mail rows listed by paper with a "retry failed" action).

**Author-side**: no new page — the existing paper-detail/status page already reflects `DECISION_PENDING`
and, once released, `ACCEPTED`/`REJECTED` through the same status-badge and feedback components journal
papers use; §4's `getFeedback` extension is the only change, and it is additive.

**Analytics**: journal-only dashboard figures are unchanged (`analytics.service.ts:35`,
`conference-journal-numbers-unchanged.test.ts`, extended to cover every new status C3 allows — see §10).
Any new conference-specific figure (committee size, assignment progress, release counts) is a clearly
separate counter, never merged into a journal number.

---

## 10. Test plan

- **Leak tests**, one per §4 row: author status/detail API, timeline, feedback, notifications (assert zero
  sent at record time), audit export (admin-only, not an author/evaluator/public leak), public conference
  page/counts, analytics, admin list/filter reachability, evaluator views — each asserted both *before* and
  *after* release, so the "after" half proves release actually works rather than the mechanism being
  permanently silent.
- **Concurrency**: two admins recording/overriding a decision on the same paper at once (one wins, same
  `isCurrent`-chain pattern `EditorialDecision` already uses); release racing a late decision recorded under
  the conference lock (must be included, not lost — §5); two admins clicking release at once (idempotent,
  exactly one `DECISIONS_RELEASED` transition, exactly one set of e-mails per paper).
- **Mutation checks**: temporarily let `recordDecision` call `PaperStatusService.transition` →
  the pre-release leak test must fail; temporarily skip the blocking-checklist re-check under the lock → the
  race test must fail; temporarily widen/narrow `CONFERENCE_ALLOWED_STATUSES` or the DB trigger's list →
  `tests/conference-guards.test.ts`'s route sweep must fail; temporarily drop the trigger's released-decision
  subquery (amendment d) → a test that updates a conference paper to `ACCEPTED` with no released decision,
  which must fail, instead succeeds. Each shown failing, then restored.
- **C3a**: a new test that the second evaluator's review submission on a conference paper completes the
  round and moves the paper to `DECISION_PENDING` without error (amendment b).
- **Extra leak tests (amendment e)**: the whole `Paper` row, every column including `updatedAt`, is
  byte-for-byte unchanged by `recordDecision`; a static test that the only files referencing the
  `ConferenceDecision` model are the allow-listed ones.
- **Release e-mail retry (amendment f)**: a forced send failure leaves a `FAILED` row visible on the release
  screen by name; retry re-claims and resends exactly that row, exactly once, and succeeds.
- **Reviewer isolation**: §6's table, each row as its own test against a conference paper.
- **Playwright**: chair invites PC members → assigns two accepted members → both review → chair records
  ACCEPT/REJECT for several papers → release preview shows correct counts/checklist → step-up → release →
  authors' pages update → evaluators' and public pages show nothing they shouldn't at any step; axe on the
  committee tab, assignment picker, decision screen and release screen.
- Extend `conference-journal-numbers-unchanged.test.ts` to cover every status C3 newly allows.

---

## 11. Chunk plan

- **C3a — Program committee & assignment.** Schema (`ConferenceCommitteeMember`, enum, `InvitationToken`
  purpose), invite/accept/decline, the explicit `start-review` action (amendment c), PC-filtered picker +
  chair-conflict + `IN_REVIEW`/deadline checks on assignment, deadline/wording fixes (§1), guard widening
  through `DECISION_PENDING` only (amendment b), the round-completion test (amendment b). Gates:
  typecheck/lint/Prettier, API tests (new + the guard sweep), Playwright for PC invite + assignment, axe.
- **C3b — Reviews & decisions, secrecy.** Guard widening to add `ACCEPTED`/`REJECTED`, with the trigger's
  released-decision condition (amendment d); `ConferenceDecision` table + record-decision route; every leak
  test in §4/§10 plus the two extra ones (amendment e); the `getFeedback` gate extension (dormant until C3c
  can release anything, but written and tested against a synthetic already-released row so it is not dead
  code). Gates: same, plus the full leak-test suite and its mutation checks.
- **C3c — Batch release.** `ConferenceDecisionEmail` + outbox with failed-row listing and retry (amendment
  f), release-preview/release-decisions/retry routes, conference status transitions, step-up wiring,
  Playwright release flow + axe, concurrency tests. Gates: full suite (API, web, contract, Playwright on a
  fresh DB).

Each chunk: its own commit(s), its own gate run, and `docs/CONFERENCE_C3_PROGRESS.md` updated at the end
(same resumable-checkpoint convention as `docs/STEP_UP_PROGRESS.md` — exact failing-test list, what's done,
where to resume if a usage limit is hit mid-chunk).

---

## 12. Risks and open items (none require an AGENTS.md change beyond §7's own text)

Resolved by the approved amendments (§"Approved amendments"), no longer open: keyword/expertise
auto-suggestion for the picker (confirmed not ported, amendment g); per-conference capacity override
(dropped, amendment g); decision override after release (confirmed none exists, amendment g); a PDF
decision letter for conferences (confirmed none, amendment g).

- A decision recorded, then needing to change *before* release: still designed as an override using the
  same `isCurrent`/`previousDecisionId` chain `EditorialDecision` uses (§8) — unchanged by the amendments,
  restated here because §12 is the risk list, not because it is newly open.
- The batch release's per-paper audit entries (one per paper plus one summary) could be a lot of rows for a
  large conference; acceptable given `AuditLog` is already unbounded and indexed on `entityType`/`entityId`,
  but noted.
- The `start-review` action (amendment c) introduces a new required-field precondition
  (`reviewDeadline` set and in the future) that a conference built under C1/C2 before this phase existed may
  not satisfy; the admin simply cannot start review until it is set — not a migration/backfill concern since
  no row is forced into a new state, only blocked from entering one until the precondition is met.
- No conflict found between this brief and the current code or AGENTS.md that needs a rule change beyond
  §7's own proposed text — the "chair/admin conflict-of-interest" check is new behaviour, not a rule change,
  since AGENTS.md never said journal admins were exempt from it; it simply never existed as code for the
  journal path either (only `DirectPublishService` has it today), and this design does not add it there.

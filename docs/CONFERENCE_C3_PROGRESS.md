# Conference C3 (reviewing + batch release) — progress checkpoint

## C3a — Program Committee & assignment: done and verified

All gates green. Nothing left open in C3a; C3b (reviews & decision secrecy) has not been started.

### What's done
- Schema: `ConferenceCommitteeMember` + `ConferenceCommitteeStatus` enum; `InvitationToken.committeeMemberId`;
  `InvitationToken`'s `chk_invitation_token_purpose` CHECK widened to admit `CONFERENCE_PC_INVITATION` (the
  init migration had this constraint and it was missed on the first pass — found by the API test suite,
  fixed in the same migration). Migration `20261130171655_conference_committee`, applied to `journal_db`,
  `journal_test_db` and `journal_e2e_test_db`.
- Guard widening (layer 2 service list + layer 3 DB trigger) through `DECISION_PENDING` only —
  `ACCEPTED`/`REJECTED` remain refused until C3b, exactly per amendment b.
- `ConferenceCommitteeService`: invite (re-invites a declined/cancelled row), list, cancel, and the token +
  authenticated-session respond flow — mirrors `AssignmentResponseService` exactly, reusing
  `NotificationType.ASSIGNMENT_UPDATE` (no new enum value) and the existing invitation-token mechanism.
- `ConferencesService.startReview`: explicit chair action (never implicit in assignment, amendment c),
  gated on a `reviewDeadline` already set in the future.
- `AssignmentsService`: PC-filtered candidate picker, chair-conflict check (shared with direct-publish via
  the new `ConflictService.assertAdminNoConflict`), `IN_REVIEW` + deadline preconditions, PC-membership
  check on `assignEvaluators`/`replaceSlot`/`assignSlot`, `categoryLabelFor` (track name, never the null
  journal `subjectCategory`) threaded through every evaluator-facing message/email that used to assume a
  journal paper.
- Web: admin "Program Committee" tab on the conference builder (invite dialog, member list, cancel, "Start
  review" button); evaluator-facing public token page `/evaluator/pc-invitations/:token`; the conference's
  "Submissions" tab title is now a link to the paper detail page (`AdminPaperDetailPage`), closing the one
  real UI gap found while building the Playwright spec — without it there was no way to reach "Assign
  evaluators" for a conference paper at all, since `/admin/papers` itself is journal-only by design
  (AGENTS.md §3.4) and the conference's own queue had no detail link.
- `docs/API_CONTRACT.md`: 192 → 199 routes (7 new: `start-review`, committee list/invite/cancel,
  `pc-invitations` GET/respond, authenticated committee respond).
- `AGENTS.md` §3.4/§3.5: already applied in the prior (design-approval) task; unchanged here.

### Gate results
- `npx tsc --noEmit` (api, web): clean.
- `npm run lint` (api, web): clean.
- `npx prettier --check` on every changed file: clean.
- `apps/api` full suite: **1756/1756 passed** (new: `conference-committee.test.ts` 12,
  `conference-review-assignment.test.ts` 7; `conference-guards.test.ts` updated for the now-allowed
  `evaluator-candidates` route and the `assignments` route's new refusal code).
- `apps/web` full suite: **259/259 passed**, no regressions.
- Playwright `tests/e2e/19-conference.spec.ts`: **23/23 passed** (8 new, appended as describe block 5),
  including an axe scan at every new UI surface (Program Committee tab empty state, invite dialog, PC
  invitation page, Start review button, assignment dialog). Full suite not re-run in this chunk (C3c's gate
  calls for that); this one file was run standalone, twice, both green.

### Found and fixed while building this chunk (not scope creep — needed for the above to pass)
1. `chk_invitation_token_purpose` DB CHECK constraint (see above) — the migration added the new purpose
   to the enum-shaped column's comment/type but not this hand-maintained raw-SQL CHECK; caught by
   `conference-committee.test.ts`, fixed in the same migration file, re-applied to all three databases with
   the migration-tracking checksum corrected (`migrate resolve`).
2. Backdating a single conference deadline field directly in a test broke the DB's
   `chk_conference_deadline_order` CHECK (it compares the six deadline fields to each other, not to `now()`).
   Fixed by backdating all six fields together, preserving their relative order
   (`backdatedDeadlines()` helper in `conference-review-assignment.test.ts`).
3. `EvaluatorCandidateDTO`'s id field is `userId`, not `id` — caught by the new picker test.
4. Declining a Program Committee invitation requires a `declineReason` (≥5 chars), same as a review
   invitation decline — `respondToCommitteeInvitation()`'s test helper now supplies one.
5. The conference's "Submissions" tab had no way to reach a paper's detail/assignment page (see above) —
   added the missing link rather than routing the Playwright spec around the gap, since a chair with no
   browser path to "Assign evaluators" is a real product gap, not a test-only inconvenience.

### Where to resume
C3a is complete and committed. The next task is C3b (reviews & decision secrecy, per §11): guard widening to
add `ACCEPTED`/`REJECTED` with the trigger's released-decision condition (amendment d), the
`ConferenceDecision` table and record-decision route, every leak test in §4/§10 plus the two extra ones
(amendment e), and the dormant `getFeedback` gate extension. Do not start C3b without a fresh, explicit
instruction — the chunk plan and the Antigravity protocol both require stopping for approval between chunks.

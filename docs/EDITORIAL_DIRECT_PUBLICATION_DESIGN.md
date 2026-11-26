# Editorial Direct Publication — analysis and design (Step 0)

An administrator publishes a paper without evaluator assignment or review approval, on a separate, labelled, audited
path. Peer review stays the default. Payment is out of scope.

**State: implemented.** The owner answered both questions in section 3 on 2026-11-26. Sections 1 and 2 are the
analysis made before any code changed; sections 4 to 6 describe what was built.
Analysis made at commit `8a5f947`; the Archive Settings work this task depends on is present.

## 1. What the code does today

### 1.1 Status machine and where it is enforced
| Place | What it enforces |
|---|---|
| `papers/paper-status.machine.ts` | The transition table. `ACCEPTED` is reachable only from `DECISION_PENDING`, or by an audited override from `REVISION_REQUIRED`/`REJECTED`. `IN_PRODUCTION` only from `ACCEPTED`; `PUBLISHED` only from `IN_PRODUCTION` |
| `papers/paper-status.service.ts` | The single way to change `Paper.status` after submission: row lock, `assertTransition`, audit |
| Trigger `fn_guard_paper_publication_gate` | `IN_PRODUCTION` only from `ACCEPTED`, `PUBLISHED` only from `IN_PRODUCTION` (`BEFORE UPDATE OF status`) |
| Trigger `fn_guard_publication_requires_accepted_paper` | A `Publication` row needs an accepted-or-later paper |
| `publications/publication-records.ts` | The only way a publication record is created (`ACCEPTED` → `IN_PRODUCTION`) |
| Release gate, `publish`, `publish-online-first`, scheduler | All publish through `PaperStatusService.transition(…, PUBLISHED)` |

**No database object ties publication to reviews.** The triggers look at statuses only. The two review triggers
(`fn_verify_review_score_completeness`, `fn_verify_review_round_start`) protect the review process itself.

### 1.2 Rules that mention reviews before acceptance
- **Rule 14 as written does not require reviews**: it requires only an official `ACCEPTED` status.
- What requires reviews today is the service: `renderDecision` needs `DECISION_PENDING` **and** a `COMPLETED` latest
  round. A round completes either through `tryCompleteRound` (two submitted reviews) or because it was created
  `COMPLETED` by **`startEditorOnlyRound`**: after a revision, the editor decides without re-review, on a round with
  **no** reviews. It is a shipped, tested route (`POST /admin/papers/:id/editor-only-round`).
- By induction every such paper still has an earlier round with two submitted reviews: the first decision of a paper
  can only be on a normal round (an editor-only round needs `REVISION_SUBMITTED`, which needs an earlier decision), and
  an override reuses the round of the decision it replaces.
- Rule 5 (two slots per round) concerns the standard workflow; the direct path creates no round.

### 1.3 `EditorialDecision`
- `reviewRoundId` and `decisionLetter` are **required** columns. A paper that never had a round cannot hold a decision
  today.
- `decisionLetter` is **author-visible** (author feedback, decision letter PDF, e-mail). Feedback and the letter are
  built from rounds that have a current decision.
- CHECK `chk_editorial_decision_override`; partial unique `idx_current_decision_per_round`.
- Trigger `fn_guard_editorial_decision_mutation` allows only `isCurrent` true → false and compares a **listed** set of
  columns with `=`. With a nullable round id the comparison becomes `NULL` (every flip refused), and new columns would
  not be protected at all. It must be updated with the new columns.
- `toDecisionDTO` reads `reviewRound.roundNumber`: it must accept "no round".

### 1.4 How assignments are cancelled today
Three code paths: `AssignmentsService.cancelInTransaction` (editor removes a reviewer; used by `assignSlot`; sets
`CANCELLED`, voids invitation tokens, audits, notifies; its wording is already neutral: "The editorial office withdrew
your assignment for «title»"); and two separate inline copies in withdrawal approval and evaluator deactivation. Direct
publication will reuse `cancelInTransaction` and its e-mail.

There is **no cancelled round status** (`PENDING, IN_PROGRESS, COMPLETED`). Many places treat "not `COMPLETED`" as
"open" (`assignments.service.ts`, `editorial.queries.ts`, `admin-users.service.ts` vacated slots).

### 1.5 Submission, evaluator access and review submission
- **Anonymity check:** it gates assignment (`latestReviewableVersion`) and the evaluator download
  (`downloadManuscript` and `hasBlindedManuscript`). Neither publication code path calls it, so it **cannot block**
  direct publication, and it stays unchanged for review.
- **Evaluator download** is allowed for `ACCEPTED`, `IN_PROGRESS` **and `SUBMITTED`** assignments. Cancelling open
  assignments is therefore **not enough**: a reviewer who already submitted would keep the file. The rule must also
  refuse rounds that direct publication closed, and any paper on the direct path.
- **Race with a review submission:** `submitReview` locks the paper row and then re-reads the assignment. Whichever
  transaction takes the lock first wins completely; a later submission gets `409` and writes nothing.
- **Stale-data check:** `Paper.updatedAt` changes with the paper row, but **not** when an assignment changes without a
  status change. Whatever is open under the lock is cancelled, and the response reports the number.

### 1.6 Admin 2FA step-up
**None exists.** No session records when the second factor was last verified. The only re-check is that regenerating
recovery codes asks for a current code. Following the brief, nothing is invented: direct publication will rely on the
mandatory 2FA sign-in, and the report will say so.

### 1.7 Article type
**No equivalent field exists.** A nullable `Paper.articleType` will be added.

### 1.8 Where review data is read, and what direct publication changes
| Reader | Effect |
|---|---|
| Admin paper list and detail (`editorial.queries.ts`) | Needs `reviewPath`, a filter, and decisions without a round |
| Production queue and publications (`publications.service.ts`) | Needs `reviewPath` for the badge |
| Author feedback, decision letter, comparison | Built from rounds with a decision: a direct decision has no round, so no review data and no reason can appear. The author page needs its own "Accepted by editorial decision" wording; the timeline label for `ACCEPTED` too |
| Public article, issue contents, editors' preview (`public-view.ts`) | One shared projection: the label is added there |
| Citation export (`citation.service.ts`), crawler page and RSS (`discovery.service.ts`) | Need the label. BibTeX already uses `note` for Online First, so the two notes are combined |
| `analytics/analytics-dashboard.service.ts` | **Skewed unless changed:** "Submission to first decision", acceptance and rejection rates, decision counts, review turnaround, response time, on-time rate, recruitment and peer-review stages |
| `analytics/analytics.service.ts` (overview) | **Skewed unless changed:** acceptance rate, average days to first decision, decision and publication counts |
| Reminders, reviewer workload, evaluator history | Cancelled assignments already drop out; a reviewer's own history keeps reviews they really wrote |

### 1.9 Development data
`journal_db` (read-only count): 0 decisions, 0 accepted or later papers, 0 publications. The backfill check needs a
seeded copy as well, as in the archive task.

## 2. Conflicts between the brief and the code or `AGENTS.md`

1. **Editor-only round against the new Rule 14 (a). Decided: section 3.** "An ACCEPT decision backed by two submitted
   evaluator reviews" can mean the accepting decision's **own round** has both reviews, or the **paper** has a completed
   round with both. The first reading would make a paper accepted through the editor-only round unpublishable,
   contradicting "the normal peer-review path must remain unchanged". The second keeps today's behaviour, but the
   published version may then be a revision that no reviewer saw.
2. **`AGENTS.md` §3.3 and §5.1. Decided: section 3.** §5.1 draws the status engine and §3.3 gives the admin two
   screening outcomes and decisions made from reviews. The new transitions are in neither. Only a Rule 14 edit is
   approved.
3. **Inside the brief: confirmation and the checkbox.** The API must demand `confirmCancelOpenReviews` for
   `UNDER_REVIEW`, `REVIEWS_COMPLETED`, `DECISION_PENDING` and `REVISION_SUBMITTED`, but the dialog shows the checkbox
   only when open assignments exist. `DECISION_PENDING` has none, so the dialog could never succeed; and
   `AWAITING_REVIEWER_ASSIGNMENT` can have open invitations. **Resolution:** the flag is required for those four
   statuses **and** whenever any assignment is open; the dialog shows the checkbox in exactly those cases, with the count
   (which may be 0, with wording that says completed reviews are set aside).
4. **Statuses the brief does not list.** `ACCEPTED` and `REVISION_REQUIRED` are in neither list. Only listed statuses
   are allowed, so both are refused.
5. **Public label against fact (a risk, not changed).** From `REVIEWS_COMPLETED`, `DECISION_PENDING` or
   `REVISION_SUBMITTED`, external reviews may exist, yet the article will say "not externally peer reviewed". The brief
   asks for the label on every direct article. An editor who wants the paper presented as peer reviewed must use the
   normal decision.
6. **Author withdrawal (a risk, not changed).** Direct publication moves a paper straight to `IN_PRODUCTION`, from
   which an author cannot request withdrawal. An author who submitted for peer review has no step in which to object.

## 3. Owner decisions (2026-11-26)
- **Rule 14 (a):** the **paper** needs a completed review round with two submitted reviews; the `ACCEPT` may be on that
  round or on a later editor-only round. The normal peer-review path is unchanged.
- **`AGENTS.md`:** besides Rule 14, add the direct-publication exception to sections 3.3 and 5.1, and quote old and new
  text in the report.

## 4. Design

### 4.1 Data and migrations
- `Paper.reviewPath` (`PEER_REVIEWED` default, `EDITORIAL_DIRECT`), `Paper.articleType?` (`RESEARCH, EDITORIAL,
  INVITED, COMMENTARY, PROCEEDINGS, CORRECTION, OTHER`).
- `EditorialDecision.basis` (`PEER_REVIEW` default, `EDITORIAL_DIRECT`), `directReason?` (admin-only, 25–2000
  characters), `reviewRoundId` nullable **only** for a direct decision. Its author-visible `decisionLetter` is a fixed
  sentence, "Accepted by editorial decision.", so the reason cannot leak through the letter.
- `RoundStatus` gains `CANCELLED` for a round that direct publication closes; "open round" becomes one helper.
- Existing rows get the defaults; no other column is written.
- Raw SQL: CHECK that basis, round, reason and decision type agree (a direct decision is `ACCEPT`); one current direct
  decision per paper; the decision-mutation trigger updated to protect the new columns, null-safely; `reviewPath` may
  change only once, to `EDITORIAL_DIRECT`, before production and only when the direct decision exists, so the label
  cannot be removed.

### 4.2 One publication-evidence rule, twice enforced
- One service function, called by `PaperStatusService.transition` for every move to `IN_PRODUCTION` or `PUBLISHED`, so no
  path can skip it. The release gate reports a failure as a blocker.
- A database trigger on the same two moves is **feasible** and will be added: the decision is written before the status
  changes in the same transaction. (Found when it was added: one test fixture, `submission-stages`, set production
  statuses on papers that had never been accepted; it now records the acceptance evidence first.)
- It requires the latest current decision to be `ACCEPT` with the basis that matches `reviewPath`; peer-reviewed papers
  also need the two-review evidence of section 3.
- Any existing paper already in production without that evidence could no longer be published. `journal_db` has none;
  the migration's verification query will count them.

### 4.3 Transitions and route
- A separate `DIRECT_PUBLISH_TRANSITIONS` table allows `→ ACCEPTED` from the seven listed statuses, only with a
  `directPublish` option. The normal table is unchanged; the move then goes `ACCEPTED → IN_PRODUCTION` through the
  existing publication-record function.
- `POST /admin/papers/:id/direct-publish`: `reason`, `confirmCancelOpenReviews?`, `expectedUpdatedAt`, `articleType?`.
  One transaction under the paper lock: status, stale data, conflict check, cancellations, round closed, decision,
  `reviewPath`, two transitions, publication record, audit `PAPER_DIRECT_PUBLISH`, author notification. E-mails after
  commit. Limited to 20 per 15 minutes per administrator.
- **Conflict of interest:** refused if the administrator is the submitter or any author, by account id or e-mail
  (case-insensitive), or has a declared conflict on record. Shared e-mail domain and affiliation, which apply to
  evaluators, are **not** applied to administrators. E-mail aliases cannot be detected.

### 4.4 Evaluator access
The file download (both routes) refuses a `CANCELLED` round and any paper on the direct path, so access ends at once for
cancelled **and** already submitted reviewers. A cancelled assignment's page is refused as before. A reviewer who had
submitted can still open their assignment to read **their own** review; it offers no file and cannot submit. Submitted
reviews stay stored and locked; the author never sees them, and a reviewer sees the other review only where both had
already submitted (Rule 7, unchanged). Cancelled evaluators get the existing neutral withdrawal notice and e-mail.

### 4.5 Public label
"Editorially accepted — not externally peer reviewed", derived only from `reviewPath` in one place; no setting. On the
article page, issue contents and preview, article lists, citation export, RSS item text and the crawler page (visible
text; no invented meta tag). No reason, administrator or review data in any public or author payload.

### 4.6 Screens and analytics
As in the brief: dialog with two steps, "Direct" text badge, "Review path" filter, production highlight. Analytics count
peer-reviewed and direct publications separately and leave direct papers out of every review, decision-time and
acceptance statistic.

## 5. Decisions made where the brief was silent, and deviations
| Topic | Decision | Reason |
|---|---|---|
| Confirmation flag | Required for the four review statuses **and** whenever assignments are open; the checkbox appears in exactly those cases, possibly with 0 open | The brief's API rule and checkbox rule contradicted each other (section 2, 3) |
| `ACCEPTED`, `REVISION_REQUIRED` | Refused | In neither list; only listed statuses are allowed |
| `DRAFT` | `404`, like every editor route | Drafts are invisible to editors |
| Conflict of interest | Submitter or author by account or e-mail, or a declared conflict; not shared domain or affiliation | The brief names identity; the other two are evaluator heuristics |
| 2FA step-up | Not added | No recent-verification mechanism exists (section 1.6) |
| Decision letter | Fixed text "Accepted by editorial decision."; the reason is a separate admin-only column | The letter is author-visible |
| Author e-mail | The existing decision e-mail, without the "following peer review" sentence and feedback button | Those would be false |
| Closed rounds | New status `CANCELLED` | Marking them completed would claim a finished review and distort analytics |
| Submitted reviewers | Lose the file; can still read their own review | Their review is their own record |
| Row menu | A "more actions" button under the paper ID | The table had no row menu; no column was added |
| Review path filter | On the third line of "All papers" | Keeps the two aligned filter rows |
| Direct decisions | Cannot be overridden | The paper is already in production, where decisions are final |
| Screening time | Still counts every screened paper | Screening is not review |
| Crawler metadata | Visible text and the standard `description` tag | No invented citation tag |
| Rate limit | 20 per 15 minutes per administrator | Like other sensitive admin actions |

## 6. Risks and known limits
- **The label can be factually harsh:** a paper published directly after external reviews were written still says "not
  externally peer reviewed" (section 2, 5). Use the normal decision to present it as peer reviewed.
- **No author consent or objection step:** the paper goes straight to production, where the author cannot request
  withdrawal. Retraction is the only remedy after publication.
- **No recent-2FA step-up.** A signed-in administrator session is enough; sign-in itself requires 2FA.
- **One administrator is enough**: there is no second-editor approval. The conflict check cannot detect e-mail aliases or
  an editor's undeclared interest.
- **Irreversible:** there is no route to move a paper back to peer review.
- **The camera-ready PDF** carries no automatic label; the editors prepare that file. Copies already cached or indexed
  elsewhere are outside the application. Whether search engines show the description cannot be tested.
- A paper that was already in production without the evidence now required cannot be published; the verification SQL
  counts such papers.
- Concurrency tests run in one process; their real interleaving is decided by the database.


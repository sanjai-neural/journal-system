import type { Journal, JournalSubjectCategory, Issue, Prisma } from '@prisma/client';
import { JournalStatus } from '@prisma/client';
import { conflict, missing } from './common.js';
import { ErrorCode } from '../../constants/http.constants.js';
import { lockIssue } from '../archive/common.js';

/**
 * Every check that gates a JOURNAL submission's chosen journal/issue/category, mirroring the conference
 * precedent exactly (`assertConferenceSubmittable`): run as a soft check at draft create/update, and
 * re-run authoritatively inside the submit transaction, because time has passed and any of these facts
 * could have changed since the draft was last saved (design §4.5).
 */
export function assertJournalOpenForSubmission(journal: Journal): void {
  if (journal.status !== JournalStatus.ACTIVE) {
    throw conflict(
      'This journal is archived and no longer accepts submissions.',
      ErrorCode.JOURNAL_NOT_ACTIVE,
    );
  }
}

/** The chosen issue belongs to the chosen journal, and has not been released. */
export function assertRequestedIssueValid(issue: Issue | null, journalId: string): Issue {
  if (!issue || issue.journalId !== journalId) {
    throw missing('Issue not found', ErrorCode.ISSUE_NOT_FOUND);
  }
  if (issue.releasedAt !== null) {
    throw conflict(
      'This issue has already been released and can no longer be requested.',
      ErrorCode.JOURNAL_ISSUE_ALREADY_RELEASED,
    );
  }
  return issue;
}

/** The chosen subject category belongs to the chosen journal, and is active. */
export function assertSubjectCategoryValid(
  category: JournalSubjectCategory | null,
  journalId: string,
): JournalSubjectCategory {
  if (!category || category.journalId !== journalId) {
    throw missing('Subject category not found', ErrorCode.JOURNAL_SUBJECT_CATEGORY_NOT_FOUND);
  }
  if (!category.isActive) {
    throw conflict(
      'This subject category is no longer active.',
      ErrorCode.JOURNAL_SUBJECT_CATEGORY_INACTIVE,
    );
  }
  return category;
}

/**
 * Runs every check that gates a JOURNAL submission, at both draft save and submit. `requestedIssueId` and
 * `subjectCategoryId` are looked up fresh here (never trusted from a stale caller-held row), inside the
 * caller's transaction, so the result always reflects the current, authoritative state.
 */
export async function assertJournalSubmittable(
  tx: Prisma.TransactionClient,
  journal: Journal,
  input: { requestedIssueId?: string | null; subjectCategoryId?: string | null },
): Promise<void> {
  assertJournalOpenForSubmission(journal);
  if (input.requestedIssueId) {
    const issue = await tx.issue.findUnique({ where: { id: input.requestedIssueId } });
    assertRequestedIssueValid(issue, journal.id);
  }
  if (input.subjectCategoryId) {
    const category = await tx.journalSubjectCategory.findUnique({
      where: { id: input.subjectCategoryId },
    });
    assertSubjectCategoryValid(category, journal.id);
  }
}

/**
 * The same checks, authoritative: called inside `submitPaper`'s transaction, after the paper row is
 * already locked (lock order, design §11: paper rows first, then journal/issue). The requested issue is
 * locked `FOR UPDATE` here, not merely read — the same lock `ReleaseService`/`ContentsService` take on an
 * issue — so a submit racing a release is deterministically serialised by Postgres, never a silent stale
 * read: either the release commits first and this submit then sees `releasedAt` set and is refused, or
 * this submit's lock is taken first and the release waits behind it. No deadlock risk: the paper being
 * submitted is always a DRAFT, which can never be one of the papers a release/placement call locks (those
 * are ACCEPTED/IN_PRODUCTION/PUBLISHED only), so the two paths never contend for the same two rows.
 */
export async function assertJournalSubmittableAtSubmit(
  tx: Prisma.TransactionClient,
  journal: Journal,
  input: { requestedIssueId?: string | null; subjectCategoryId?: string | null },
): Promise<void> {
  assertJournalOpenForSubmission(journal);
  if (input.requestedIssueId) {
    const issue = await lockIssue(tx, input.requestedIssueId);
    assertRequestedIssueValid(issue, journal.id);
  }
  if (input.subjectCategoryId) {
    const category = await tx.journalSubjectCategory.findUnique({
      where: { id: input.subjectCategoryId },
    });
    assertSubjectCategoryValid(category, journal.id);
  }
}

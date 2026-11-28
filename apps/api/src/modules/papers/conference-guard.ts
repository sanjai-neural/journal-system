import { SubmissionTarget } from '@prisma/client';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';

/**
 * Layer 1 of the defence-in-depth guard (docs/CONFERENCE_DESIGN.md §0.B): every journal-only workflow entry
 * point (evaluator assignment, review rounds, editorial decisions, direct publication, production,
 * publication/archive, issue assignment) calls this immediately after taking its paper lock, before any other
 * business check, so a conference paper is refused before any side effect.
 *
 * Layer 2 is the backstop in PaperStatusService.transition; layer 3 is the database trigger
 * "trg_guard_conference_paper_status". AGENTS.md §3.4.
 */
export function assertJournalWorkflow(paper: { submissionTarget: SubmissionTarget }): void {
  if (paper.submissionTarget === SubmissionTarget.CONFERENCE) {
    throw new AppError(
      'This action is for journal papers only. Conference papers follow their own workflow (AGENTS.md §3.4), ' +
        'not yet built past editorial screening.',
      HttpStatus.CONFLICT,
      ErrorCode.CONFERENCE_PAPER_NOT_SUPPORTED_YET,
    );
  }
}

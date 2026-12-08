import { SubmissionTarget } from '@prisma/client';
import { prisma } from '../../db/client.js';
import { env } from '../../config/env.js';

/**
 * The name to show on a document generated for one specific paper (a decision letter, a review
 * certificate): that paper's own journal or conference name, never the platform-wide default — the same
 * leak this codebase already guards against for release e-mails (AGENTS.md §3.6). Falls back to
 * `env.JOURNAL_NAME` only if the paper somehow has neither (never true in practice: every paper has
 * exactly one, enforced by `chk_paper_journal_target`/`chk_paper_conference_target`).
 */
export async function resolvePaperBrandName(paper: {
  submissionTarget: SubmissionTarget;
  journalId: string | null;
  conferenceId: string | null;
}): Promise<string> {
  if (paper.submissionTarget === SubmissionTarget.CONFERENCE && paper.conferenceId) {
    const conference = await prisma.conference.findUnique({
      where: { id: paper.conferenceId },
      select: { name: true },
    });
    if (conference) return conference.name;
  } else if (paper.journalId) {
    const journal = await prisma.journal.findUnique({
      where: { id: paper.journalId },
      select: { name: true },
    });
    if (journal) return journal.name;
  }
  return env.JOURNAL_NAME;
}

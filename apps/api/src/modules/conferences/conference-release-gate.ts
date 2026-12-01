import { PaperStatus } from '@prisma/client';
import type { ConferenceReleaseBlockerDTO } from '@journal/shared-types';

/** A conference paper's status exempts it from needing a decision before release (design §5, amendment a). */
const RELEASE_EXEMPT: readonly PaperStatus[] = [
  PaperStatus.DESK_REJECTED,
  PaperStatus.WITHDRAWN,
  PaperStatus.ACCEPTED,
  PaperStatus.REJECTED,
];

export interface ReleaseGatePaper {
  id: string;
  paperCode: string;
  status: PaperStatus;
  hasCurrentDecision: boolean;
}

/**
 * THE conference release gate (amendment a): every paper not already exempt must have a current decision,
 * or release is blocked naming that paper and why. WITHDRAWAL_REQUESTED is its own blocking reason, not an
 * exemption — the withdrawal must be resolved first. Pure and side-effect free so it can be re-run, under a
 * lock, with the exact same result either as a preview or as the release transaction's authoritative check.
 */
export function conferenceReleaseBlockers(
  papers: ReleaseGatePaper[],
): ConferenceReleaseBlockerDTO[] {
  const blockers: ConferenceReleaseBlockerDTO[] = [];
  for (const paper of papers) {
    if (RELEASE_EXEMPT.includes(paper.status)) continue;
    if (paper.status === PaperStatus.WITHDRAWAL_REQUESTED) {
      blockers.push({
        paperId: paper.id,
        paperCode: paper.paperCode,
        reason: 'Resolve the withdrawal request first.',
      });
      continue;
    }
    if (!paper.hasCurrentDecision) {
      blockers.push({
        paperId: paper.id,
        paperCode: paper.paperCode,
        reason: `No decision has been recorded yet (current status: ${paper.status}).`,
      });
    }
  }
  return blockers;
}

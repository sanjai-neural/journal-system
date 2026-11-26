import {
  AssignmentStatus,
  DecisionBasis,
  EditorialDecisionType,
  ReviewPath,
  RoundStatus,
  type Prisma,
} from '@prisma/client';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';

/**
 * THE publication-evidence rule (AGENTS.md Rule 14), used for every move into production or publication and shown by
 * the release checklist. PostgreSQL enforces the same rule in fn_publication_evidence_ok.
 *
 *  - The latest current decision must be an ACCEPT.
 *  - PEER_REVIEWED (a): it is a peer-review decision AND the paper has a completed round with two submitted, locked
 *    reviews. The ACCEPT may be on that round or on a later editor-only round deciding a revision.
 *  - EDITORIAL_DIRECT (b): it is an editorial-direct decision with a recorded reason.
 */
export const publicationEvidenceSelect = {
  reviewPath: true,
  decisions: {
    where: { isCurrent: true },
    select: { id: true, decisionType: true, basis: true, directReason: true, renderedAt: true },
  },
  reviewRounds: {
    where: { status: RoundStatus.COMPLETED },
    select: {
      assignments: {
        where: { status: AssignmentStatus.SUBMITTED, review: { is: { isLocked: true } } },
        select: { id: true },
      },
    },
  },
} satisfies Prisma.PaperSelect;

export type PublicationEvidence = Prisma.PaperGetPayload<{
  select: typeof publicationEvidenceSelect;
}>;

export const REQUIRED_REVIEWS = 2;

/** Why the paper may not be published, or null when it may. */
export function publicationEvidenceProblem(paper: PublicationEvidence): string | null {
  const latest = [...paper.decisions].sort(
    (a, b) => b.renderedAt.getTime() - a.renderedAt.getTime() || (a.id < b.id ? 1 : -1),
  )[0];
  if (!latest || latest.decisionType !== EditorialDecisionType.ACCEPT) {
    return 'it has no current ACCEPT decision';
  }
  if (paper.reviewPath === ReviewPath.EDITORIAL_DIRECT) {
    return latest.basis === DecisionBasis.EDITORIAL_DIRECT && latest.directReason?.trim()
      ? null
      : 'it has no editorial-direct decision with a recorded reason';
  }
  if (latest.basis !== DecisionBasis.PEER_REVIEW) {
    return 'its acceptance is not a peer-review decision';
  }
  return paper.reviewRounds.some((r) => r.assignments.length >= REQUIRED_REVIEWS)
    ? null
    : 'it has no completed review round with two submitted evaluator reviews';
}

/** Throws unless the paper has the evidence its review path requires. The caller holds the paper lock. */
export async function assertPublicationEvidence(
  tx: Prisma.TransactionClient,
  paperId: string,
): Promise<void> {
  const paper = await tx.paper.findUniqueOrThrow({
    where: { id: paperId },
    select: publicationEvidenceSelect,
  });
  const problem = publicationEvidenceProblem(paper);
  if (problem) {
    throw new AppError(
      `This paper cannot be published: ${problem} (Rule 14).`,
      HttpStatus.CONFLICT,
      ErrorCode.PUBLICATION_GATE_VIOLATION,
    );
  }
}

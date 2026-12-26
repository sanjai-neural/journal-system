import { prisma } from '../../src/db/client.js';
import { SCORE_CRITERIA } from './flow.js';
import type { TestUser } from './factory.js';

/**
 * The records Rule 14 (a) requires before a paper may enter production: a completed round with two submitted, locked
 * reviews and a current ACCEPT decision. For fixtures that set a paper's status directly instead of walking the
 * workflow (which `acceptedPaper` does, through the real routes).
 */
export async function givePeerReviewEvidence(
  paperId: string,
  admin: TestUser,
  evaluators: [TestUser, TestUser],
): Promise<void> {
  const version = await prisma.paperVersion.findFirstOrThrow({ where: { paperId } });
  const round = await prisma.reviewRound.create({
    data: {
      paperId,
      paperVersionId: version.id,
      status: 'COMPLETED',
      targetDeadline: new Date(),
      completedAt: new Date(),
    },
  });
  for (const [index, evaluator] of evaluators.entries()) {
    const assignment = await prisma.reviewAssignment.create({
      data: {
        reviewRoundId: round.id,
        evaluatorId: evaluator.id,
        slotNumber: index + 1,
        status: 'SUBMITTED',
        deadlineAt: new Date(),
      },
    });
    const review = await prisma.review.create({
      data: {
        assignmentId: assignment.id,
        recommendation: 'ACCEPT',
        commentsForAuthor: 'A fixture review.',
        isLocked: false,
        scores: { create: SCORE_CRITERIA.map((criterion) => ({ criterion, score: 4 })) },
      },
    });
    await prisma.review.update({ where: { id: review.id }, data: { isLocked: true } });
  }
  await prisma.editorialDecision.create({
    data: {
      paperId,
      reviewRoundId: round.id,
      editorId: admin.id,
      decisionType: 'ACCEPT',
      decisionLetter: 'A fixture acceptance.',
    },
  });
}

/** The paid fee the database requires for PAID_AWAITING_PUBLICATION, for fixtures that set the status directly. */
export async function giveAcceptedAndPaidFee(paperId: string): Promise<void> {
  await prisma.paper.update({ where: { id: paperId }, data: { status: 'ACCEPTED' } });
  await prisma.paperPayment.create({
    data: {
      paperId,
      amountInr: 1500,
      status: 'PAID',
      paidAt: new Date(),
      razorpayPaymentId: `pay_${paperId}`,
    },
  });
}

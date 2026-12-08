// Backfill: seed ReviewPanelMember from each JOURNAL paper's existing committed assignments, per
// docs/EVALUATOR_CONTINUITY_DESIGN.md §2.5. A script, not a migration: "which round is latest" and "which
// slots were committed" are judgement calls on existing data, not DDL a future `migrate deploy` should
// silently re-run (see §2.5's rationale, mirroring the archive-backfill precedent).
//
// For every JOURNAL paper with at least one ReviewRound that has a committed (ACCEPTED/IN_PROGRESS/
// SUBMITTED) assignment: take its latest such round, and for each of slots 1 and 2 with a committed
// assignment in that round, insert one active ReviewPanelMember row (assignedAt = that assignment's
// respondedAt). CONFERENCE papers are skipped unconditionally. Idempotent: a paper that already has an
// active panel row for a slot is left alone.
//
// Usage:
//   tsx scripts/backfill-review-panel.ts --dry-run    (prints what it would insert; writes nothing)
//   tsx scripts/backfill-review-panel.ts              (writes for real)
import { AssignmentStatus, PrismaClient, SubmissionTarget } from '@prisma/client';

const COMMITTED_ASSIGNMENT_STATUSES: AssignmentStatus[] = [
  AssignmentStatus.ACCEPTED,
  AssignmentStatus.IN_PROGRESS,
  AssignmentStatus.SUBMITTED,
];

interface PlannedRow {
  paperId: string;
  paperCode: string;
  slotNumber: number;
  evaluatorId: string;
  establishedInRoundId: string;
  roundNumber: number;
  assignedAt: Date;
}

export async function planBackfill(prisma: PrismaClient): Promise<PlannedRow[]> {
  const papers = await prisma.paper.findMany({
    where: { submissionTarget: SubmissionTarget.JOURNAL },
    select: {
      id: true,
      paperCode: true,
      reviewRounds: {
        where: { assignments: { some: { status: { in: COMMITTED_ASSIGNMENT_STATUSES } } } },
        orderBy: { roundNumber: 'desc' },
        take: 1,
        select: {
          id: true,
          roundNumber: true,
          assignments: {
            where: { status: { in: COMMITTED_ASSIGNMENT_STATUSES } },
            select: { slotNumber: true, evaluatorId: true, respondedAt: true, invitedAt: true },
          },
        },
      },
      panelMembers: {
        where: { replacedAt: null },
        select: { slotNumber: true },
      },
    },
  });

  const planned: PlannedRow[] = [];
  for (const paper of papers) {
    const latestRound = paper.reviewRounds[0];
    if (!latestRound) continue;

    const activeSlots = new Set(paper.panelMembers.map((m) => m.slotNumber));
    for (const assignment of latestRound.assignments) {
      if (activeSlots.has(assignment.slotNumber)) continue; // already backfilled / already a panel member
      planned.push({
        paperId: paper.id,
        paperCode: paper.paperCode,
        slotNumber: assignment.slotNumber,
        evaluatorId: assignment.evaluatorId,
        establishedInRoundId: latestRound.id,
        roundNumber: latestRound.roundNumber,
        // respondedAt is set once the evaluator commits; fall back to invitedAt for completeness, though
        // every COMMITTED_ASSIGNMENT_STATUSES row should have one.
        assignedAt: assignment.respondedAt ?? assignment.invitedAt,
      });
    }
  }
  return planned;
}

async function run(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const prisma = new PrismaClient();
  try {
    const planned = await planBackfill(prisma);

    if (planned.length === 0) {
      console.log(
        'Nothing to backfill: no JOURNAL paper has a committed slot lacking a panel row.',
      );
      return;
    }

    console.log(
      `${dryRun ? '[dry run] ' : ''}${planned.length} ReviewPanelMember row(s) to insert:`,
    );
    for (const row of planned) {
      console.log(
        `  paper ${row.paperCode} slot ${row.slotNumber}: evaluator ${row.evaluatorId} ` +
          `(from round ${row.roundNumber}, id ${row.establishedInRoundId}, assignedAt ${row.assignedAt.toISOString()})`,
      );
    }

    if (dryRun) {
      console.log('Dry run: no rows written.');
      return;
    }

    for (const row of planned) {
      await prisma.reviewPanelMember.create({
        data: {
          paperId: row.paperId,
          slotNumber: row.slotNumber,
          evaluatorId: row.evaluatorId,
          establishedInRoundId: row.establishedInRoundId,
          assignedAt: row.assignedAt,
        },
      });
    }
    console.log(`Inserted ${planned.length} ReviewPanelMember row(s).`);
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && /backfill-review-panel\.(ts|js)$/.test(process.argv[1])) {
  void run();
}

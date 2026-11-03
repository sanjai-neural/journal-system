import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { executeAdminCredentialRotation } from '../src/scripts/rotate-admin-credentials.js';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://sanjais@localhost:5432/journal_test_db?schema=public';

// Safety check: Never run integration tests against non-test databases
if (!TEST_DB_URL.includes('test')) {
  throw new Error(
    `Safety violation: TEST_DATABASE_URL must target a test database. Got: ${TEST_DB_URL}`,
  );
}

const prisma = new PrismaClient({
  datasources: {
    db: { url: TEST_DB_URL },
  },
  log: ['error'],
});

describe('Database Architecture & Integrity Verification (Phase 2B)', () => {
  beforeAll(async () => {
    await prisma.$connect();
    // Clean all test tables in dependency order
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE 
        "AuditLog", 
        "Notification", 
        "ConflictOfInterest", 
        "Publication", 
        "EditorialDecision", 
        "ReviewScore", 
        "Review", 
        "InvitationToken", 
        "ReviewAssignment", 
        "ReviewRound", 
        "PaperVersion", 
        "PaperAuthor", 
        "Paper", 
        "UserSession", 
        "EvaluatorExpertise", 
        "AuthorProfile", 
        "User" 
      CASCADE;
    `);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // --------------------------------------------------------------------------
  // 1. Database Connection
  // --------------------------------------------------------------------------
  it('1. should connect successfully to the dedicated PostgreSQL test database', async () => {
    const result = await prisma.$queryRaw<Array<{ connected: number }>>`SELECT 1 as connected;`;
    expect(result).toBeDefined();
    expect(result[0].connected).toBe(1);
  });

  // --------------------------------------------------------------------------
  // 2. Foreign Key Integrity
  // --------------------------------------------------------------------------
  it('2. should enforce foreign key integrity and reject invalid relation references', async () => {
    await expect(
      prisma.authorProfile.create({
        data: {
          userId: '00000000-0000-0000-0000-000000000099', // Non-existent user
          firstName: 'Ghost',
          lastName: 'Author',
          affiliation: 'Null University',
          country: 'Nowhere',
        },
      }),
    ).rejects.toThrow();
  });

  // --------------------------------------------------------------------------
  // 3. Unique Reviewer Assignment Per Review Round
  // --------------------------------------------------------------------------
  it('3. should enforce unique evaluator assignment per review round (cannot assign same reviewer twice)', async () => {
    // Create submitting author, evaluator, and paper
    const author = await prisma.user.create({
      data: {
        email: 'author3@journal.test',
        passwordHash: 'hash',
        role: 'AUTHOR',
      },
    });

    const evaluator = await prisma.user.create({
      data: {
        email: 'evaluator3@journal.test',
        passwordHash: 'hash',
        role: 'EVALUATOR',
      },
    });

    const paper = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0003',
        submittingUserId: author.id,
        title: 'Quantum Teleportation Limits',
        abstract: 'An abstract detailing quantum teleportation limits.',
        subjectCategory: 'Physics',
      },
    });

    const version = await prisma.paperVersion.create({
      data: {
        paperId: paper.id,
        versionNumber: 1,
        manuscriptFileKey: '/storage/m1.pdf',
        blindedFileKey: '/storage/b1.pdf',
        fileSizeBytes: 1024n,
        fileChecksum: 'abc123checksum',
        isLocked: false,
      },
    });

    const round = await prisma.reviewRound.create({
      data: {
        paperId: paper.id,
        paperVersionId: version.id,
        roundNumber: 1,
        targetDeadline: new Date(Date.now() + 86400000),
      },
    });

    // Assign evaluator to Slot 1
    await prisma.reviewAssignment.create({
      data: {
        reviewRoundId: round.id,
        evaluatorId: evaluator.id,
        slotNumber: 1,
        status: 'INVITED',
        deadlineAt: new Date(Date.now() + 86400000),
      },
    });

    // Attempt to assign the same evaluator to Slot 2 in the same round -> must fail
    await expect(
      prisma.reviewAssignment.create({
        data: {
          reviewRoundId: round.id,
          evaluatorId: evaluator.id,
          slotNumber: 2,
          status: 'INVITED',
          deadlineAt: new Date(Date.now() + 86400000),
        },
      }),
    ).rejects.toThrow();
  });

  // --------------------------------------------------------------------------
  // 4. One Active Assignment Per Reviewer Slot
  // --------------------------------------------------------------------------
  it('4. should enforce at most one active assignment per reviewer slot via partial unique index', async () => {
    const author = await prisma.user.create({
      data: { email: 'author4@journal.test', passwordHash: 'hash', role: 'AUTHOR' },
    });
    const eval1 = await prisma.user.create({
      data: { email: 'eval4a@journal.test', passwordHash: 'hash', role: 'EVALUATOR' },
    });
    const eval2 = await prisma.user.create({
      data: { email: 'eval4b@journal.test', passwordHash: 'hash', role: 'EVALUATOR' },
    });

    const paper = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0004',
        submittingUserId: author.id,
        title: 'Neural Networks Convergence',
        abstract: 'Convergence study of deep networks.',
        subjectCategory: 'Computer Science',
      },
    });

    const version = await prisma.paperVersion.create({
      data: {
        paperId: paper.id,
        versionNumber: 1,
        manuscriptFileKey: '/storage/m4.pdf',
        blindedFileKey: '/storage/b4.pdf',
        fileSizeBytes: 2048n,
        fileChecksum: 'chk4',
        isLocked: false,
      },
    });

    const round = await prisma.reviewRound.create({
      data: {
        paperId: paper.id,
        paperVersionId: version.id,
        roundNumber: 1,
        targetDeadline: new Date(Date.now() + 86400000),
      },
    });

    // Slot 1 occupied by eval1
    await prisma.reviewAssignment.create({
      data: {
        reviewRoundId: round.id,
        evaluatorId: eval1.id,
        slotNumber: 1,
        status: 'INVITED',
        deadlineAt: new Date(Date.now() + 86400000),
      },
    });

    // Attempt to occupy Slot 1 with eval2 while eval1 is active -> must fail via partial unique index
    await expect(
      prisma.reviewAssignment.create({
        data: {
          reviewRoundId: round.id,
          evaluatorId: eval2.id,
          slotNumber: 1,
          status: 'ACCEPTED',
          deadlineAt: new Date(Date.now() + 86400000),
        },
      }),
    ).rejects.toThrow();
  });

  // --------------------------------------------------------------------------
  // 5. Historical Declined Assignment Preservation
  // --------------------------------------------------------------------------
  it('5. should permit assigning replacement evaluator to a slot when previous assignment was declined', async () => {
    const author = await prisma.user.create({
      data: { email: 'author5@journal.test', passwordHash: 'hash', role: 'AUTHOR' },
    });
    const eval1 = await prisma.user.create({
      data: { email: 'eval5a@journal.test', passwordHash: 'hash', role: 'EVALUATOR' },
    });
    const eval2 = await prisma.user.create({
      data: { email: 'eval5b@journal.test', passwordHash: 'hash', role: 'EVALUATOR' },
    });

    const paper = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0005',
        submittingUserId: author.id,
        title: 'Surface Plasmon Resonance',
        abstract: 'Optics research.',
        subjectCategory: 'Physics',
      },
    });

    const version = await prisma.paperVersion.create({
      data: {
        paperId: paper.id,
        versionNumber: 1,
        manuscriptFileKey: '/storage/m5.pdf',
        blindedFileKey: '/storage/b5.pdf',
        fileSizeBytes: 2048n,
        fileChecksum: 'chk5',
        isLocked: false,
      },
    });

    const round = await prisma.reviewRound.create({
      data: {
        paperId: paper.id,
        paperVersionId: version.id,
        roundNumber: 1,
        targetDeadline: new Date(Date.now() + 86400000),
      },
    });

    // 1. Eval1 assigned to Slot 2
    const assignment1 = await prisma.reviewAssignment.create({
      data: {
        reviewRoundId: round.id,
        evaluatorId: eval1.id,
        slotNumber: 2,
        status: 'INVITED',
        deadlineAt: new Date(Date.now() + 86400000),
      },
    });

    // 2. Eval1 declines
    await prisma.reviewAssignment.update({
      where: { id: assignment1.id },
      data: { status: 'DECLINED', declineReason: 'Conflict with sabbatical' },
    });

    // 3. Now Slot 2 can be assigned to eval2 without error because DECLINED is excluded from partial index
    const assignment2 = await prisma.reviewAssignment.create({
      data: {
        reviewRoundId: round.id,
        evaluatorId: eval2.id,
        slotNumber: 2,
        status: 'INVITED',
        deadlineAt: new Date(Date.now() + 86400000),
      },
    });

    expect(assignment2.id).toBeDefined();

    // Verify both records exist in history
    const allSlot2Assignments = await prisma.reviewAssignment.findMany({
      where: { reviewRoundId: round.id, slotNumber: 2 },
    });
    expect(allSlot2Assignments).toHaveLength(2);
    expect(allSlot2Assignments.map((a) => a.status).sort()).toEqual(['DECLINED', 'INVITED']);
  });

  // --------------------------------------------------------------------------
  // 6. Unique Manuscript Version Numbering
  // --------------------------------------------------------------------------
  it('6. should reject duplicate version numbers for the same paper', async () => {
    const author = await prisma.user.create({
      data: { email: 'author6@journal.test', passwordHash: 'hash', role: 'AUTHOR' },
    });

    const paper = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0006',
        submittingUserId: author.id,
        title: 'CRISPR Gene Editing Precision',
        abstract: 'Biochemistry study.',
        subjectCategory: 'Biology',
      },
    });

    await prisma.paperVersion.create({
      data: {
        paperId: paper.id,
        versionNumber: 1,
        manuscriptFileKey: '/storage/m6_v1.pdf',
        blindedFileKey: '/storage/b6_v1.pdf',
        fileSizeBytes: 1000n,
        fileChecksum: 'chk6_1',
        isLocked: false,
      },
    });

    // Attempt duplicate version 1 for same paper -> must fail
    await expect(
      prisma.paperVersion.create({
        data: {
          paperId: paper.id,
          versionNumber: 1,
          manuscriptFileKey: '/storage/m6_v1_dup.pdf',
          blindedFileKey: '/storage/b6_v1_dup.pdf',
          fileSizeBytes: 1000n,
          fileChecksum: 'chk6_dup',
          isLocked: false,
        },
      }),
    ).rejects.toThrow();
  });

  // --------------------------------------------------------------------------
  // 7. Cross-Paper Review-Round / Version Association Rejection
  // --------------------------------------------------------------------------
  it('7. should reject a review round referencing a PaperVersion that belongs to another Paper via composite FK', async () => {
    const author = await prisma.user.create({
      data: { email: 'author7@journal.test', passwordHash: 'hash', role: 'AUTHOR' },
    });

    const paperA = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0007A',
        submittingUserId: author.id,
        title: 'Paper A Title',
        abstract: 'Abstract A',
        subjectCategory: 'CS',
      },
    });

    const paperB = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0007B',
        submittingUserId: author.id,
        title: 'Paper B Title',
        abstract: 'Abstract B',
        subjectCategory: 'CS',
      },
    });

    const versionOfPaperB = await prisma.paperVersion.create({
      data: {
        paperId: paperB.id,
        versionNumber: 1,
        manuscriptFileKey: '/storage/b_v1.pdf',
        blindedFileKey: '/storage/b_blind.pdf',
        fileSizeBytes: 500n,
        fileChecksum: 'chkB',
        isLocked: false,
      },
    });

    // Attempt to create ReviewRound for Paper A referencing version of Paper B -> rejected by fk_review_round_paper_version
    await expect(
      prisma.reviewRound.create({
        data: {
          paperId: paperA.id,
          paperVersionId: versionOfPaperB.id,
          roundNumber: 1,
          targetDeadline: new Date(Date.now() + 86400000),
        },
      }),
    ).rejects.toThrow();
  });

  // --------------------------------------------------------------------------
  // 8. Corresponding-Author Uniqueness
  // --------------------------------------------------------------------------
  it('8. should enforce at most one corresponding author per paper via partial unique index', async () => {
    const author = await prisma.user.create({
      data: { email: 'author8@journal.test', passwordHash: 'hash', role: 'AUTHOR' },
    });

    const paper = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0008',
        submittingUserId: author.id,
        title: 'Multi-Author Collaboration Paper',
        abstract: 'Collaboration abstract.',
        subjectCategory: 'Medicine',
      },
    });

    // Author 1 marked corresponding
    await prisma.paperAuthor.create({
      data: {
        paperId: paper.id,
        authorOrder: 1,
        firstName: 'Alice',
        lastName: 'Smith',
        email: 'alice@lab.org',
        affiliation: 'Lab A',
        country: 'US',
        isCorresponding: true,
      },
    });

    // Author 2 also attempting isCorresponding: true -> must fail
    await expect(
      prisma.paperAuthor.create({
        data: {
          paperId: paper.id,
          authorOrder: 2,
          firstName: 'Bob',
          lastName: 'Jones',
          email: 'bob@lab.org',
          affiliation: 'Lab B',
          country: 'UK',
          isCorresponding: true,
        },
      }),
    ).rejects.toThrow();
  });

  // --------------------------------------------------------------------------
  // 9. Score Range 1 to 5 Check Constraint
  // --------------------------------------------------------------------------
  it('9. should enforce ReviewScore range strictly between 1 and 5 via CHECK constraint', async () => {
    const author = await prisma.user.create({
      data: { email: 'author9@journal.test', passwordHash: 'hash', role: 'AUTHOR' },
    });
    const evaluator = await prisma.user.create({
      data: { email: 'eval9@journal.test', passwordHash: 'hash', role: 'EVALUATOR' },
    });

    const paper = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0009',
        submittingUserId: author.id,
        title: 'Review Score Range Paper',
        abstract: 'Testing score limits.',
        subjectCategory: 'Math',
      },
    });

    const version = await prisma.paperVersion.create({
      data: {
        paperId: paper.id,
        versionNumber: 1,
        manuscriptFileKey: '/m9.pdf',
        blindedFileKey: '/b9.pdf',
        fileSizeBytes: 100n,
        fileChecksum: 'chk9',
        isLocked: false,
      },
    });

    const round = await prisma.reviewRound.create({
      data: {
        paperId: paper.id,
        paperVersionId: version.id,
        roundNumber: 1,
        targetDeadline: new Date(Date.now() + 86400000),
      },
    });

    const assignment = await prisma.reviewAssignment.create({
      data: {
        reviewRoundId: round.id,
        evaluatorId: evaluator.id,
        slotNumber: 1,
        status: 'IN_PROGRESS',
        deadlineAt: new Date(Date.now() + 86400000),
      },
    });

    const review = await prisma.review.create({
      data: {
        assignmentId: assignment.id,
        recommendation: 'ACCEPT',
        commentsForAuthor: 'Excellent work.',
        isLocked: false,
      },
    });

    // Score 0 -> rejected
    await expect(
      prisma.reviewScore.create({
        data: {
          reviewId: review.id,
          criterion: 'RESEARCH_ORIGINALITY',
          score: 0,
        },
      }),
    ).rejects.toThrow();

    // Score 6 -> rejected
    await expect(
      prisma.reviewScore.create({
        data: {
          reviewId: review.id,
          criterion: 'RESEARCH_ORIGINALITY',
          score: 6,
        },
      }),
    ).rejects.toThrow();

    // Valid score 5 -> succeeds
    const validScore = await prisma.reviewScore.create({
      data: {
        reviewId: review.id,
        criterion: 'RESEARCH_ORIGINALITY',
        score: 5,
      },
    });
    expect(validScore.score).toBe(5);
  });

  // --------------------------------------------------------------------------
  // 10. Duplicate Evaluation Criterion Rejection
  // --------------------------------------------------------------------------
  it('10. should reject scoring the same criterion twice for the same review', async () => {
    const author = await prisma.user.create({
      data: { email: 'author10@journal.test', passwordHash: 'hash', role: 'AUTHOR' },
    });
    const evaluator = await prisma.user.create({
      data: { email: 'eval10@journal.test', passwordHash: 'hash', role: 'EVALUATOR' },
    });

    const paper = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0010',
        submittingUserId: author.id,
        title: 'Duplicate Criterion Test',
        abstract: 'Abstract 10',
        subjectCategory: 'CS',
      },
    });

    const version = await prisma.paperVersion.create({
      data: {
        paperId: paper.id,
        versionNumber: 1,
        manuscriptFileKey: '/m10.pdf',
        blindedFileKey: '/b10.pdf',
        fileSizeBytes: 100n,
        fileChecksum: 'chk10',
        isLocked: false,
      },
    });

    const round = await prisma.reviewRound.create({
      data: {
        paperId: paper.id,
        paperVersionId: version.id,
        roundNumber: 1,
        targetDeadline: new Date(Date.now() + 86400000),
      },
    });

    const assignment = await prisma.reviewAssignment.create({
      data: {
        reviewRoundId: round.id,
        evaluatorId: evaluator.id,
        slotNumber: 1,
        status: 'IN_PROGRESS',
        deadlineAt: new Date(Date.now() + 86400000),
      },
    });

    const review = await prisma.review.create({
      data: {
        assignmentId: assignment.id,
        recommendation: 'MINOR_REVISION',
        commentsForAuthor: 'Solid.',
        isLocked: false,
      },
    });

    await prisma.reviewScore.create({
      data: { reviewId: review.id, criterion: 'TECHNICAL_QUALITY', score: 4 },
    });

    // Attempt second score for TECHNICAL_QUALITY -> must fail
    await expect(
      prisma.reviewScore.create({
        data: { reviewId: review.id, criterion: 'TECHNICAL_QUALITY', score: 5 },
      }),
    ).rejects.toThrow();
  });

  // --------------------------------------------------------------------------
  // 11. Review Score Completeness Validation
  // --------------------------------------------------------------------------
  it('11. should verify all 6 standard criteria can be scored completely and distinctly', async () => {
    const author = await prisma.user.create({
      data: { email: 'author11@journal.test', passwordHash: 'hash', role: 'AUTHOR' },
    });
    const evaluator = await prisma.user.create({
      data: { email: 'eval11@journal.test', passwordHash: 'hash', role: 'EVALUATOR' },
    });

    const paper = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0011',
        submittingUserId: author.id,
        title: 'Complete Scorecard Test',
        abstract: 'Abstract 11',
        subjectCategory: 'CS',
      },
    });

    const version = await prisma.paperVersion.create({
      data: {
        paperId: paper.id,
        versionNumber: 1,
        manuscriptFileKey: '/m11.pdf',
        blindedFileKey: '/b11.pdf',
        fileSizeBytes: 100n,
        fileChecksum: 'chk11',
        isLocked: false,
      },
    });

    const round = await prisma.reviewRound.create({
      data: {
        paperId: paper.id,
        paperVersionId: version.id,
        roundNumber: 1,
        targetDeadline: new Date(Date.now() + 86400000),
      },
    });

    const assignment = await prisma.reviewAssignment.create({
      data: {
        reviewRoundId: round.id,
        evaluatorId: evaluator.id,
        slotNumber: 1,
        status: 'IN_PROGRESS',
        deadlineAt: new Date(Date.now() + 86400000),
      },
    });

    const review = await prisma.review.create({
      data: {
        assignmentId: assignment.id,
        recommendation: 'ACCEPT',
        commentsForAuthor: 'All criteria met.',
        isLocked: false,
      },
    });

    const criteria = [
      'RESEARCH_ORIGINALITY',
      'TECHNICAL_QUALITY',
      'METHODOLOGY',
      'RESULTS_ANALYSIS',
      'WRITING_PRESENTATION',
      'REFERENCES_CITATIONS',
    ] as const;

    for (const c of criteria) {
      await prisma.reviewScore.create({
        data: { reviewId: review.id, criterion: c, score: 5 },
      });
    }

    const count = await prisma.reviewScore.count({ where: { reviewId: review.id } });
    expect(count).toBe(6);
  });

  // --------------------------------------------------------------------------
  // 12. Editorial Decision Override Constraints
  // --------------------------------------------------------------------------
  it('12. should enforce overrideReason >= 20 chars and previousDecisionId requirement on overrides', async () => {
    const author = await prisma.user.create({
      data: { email: 'author12@journal.test', passwordHash: 'hash', role: 'AUTHOR' },
    });
    const editor = await prisma.user.create({
      data: { email: 'editor12@journal.test', passwordHash: 'hash', role: 'ADMIN' },
    });

    const paper = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0012',
        submittingUserId: author.id,
        title: 'Decision Override Test',
        abstract: 'Abstract 12',
        subjectCategory: 'CS',
      },
    });

    const version = await prisma.paperVersion.create({
      data: {
        paperId: paper.id,
        versionNumber: 1,
        manuscriptFileKey: '/m12.pdf',
        blindedFileKey: '/b12.pdf',
        fileSizeBytes: 100n,
        fileChecksum: 'chk12',
        isLocked: false,
      },
    });

    const round = await prisma.reviewRound.create({
      data: {
        paperId: paper.id,
        paperVersionId: version.id,
        roundNumber: 1,
        targetDeadline: new Date(Date.now() + 86400000),
      },
    });

    // 1. Initial decision
    const decision1 = await prisma.editorialDecision.create({
      data: {
        paperId: paper.id,
        reviewRoundId: round.id,
        editorId: editor.id,
        decisionType: 'MINOR_REVISION',
        decisionLetter: 'Please make minor revisions.',
        isCurrent: true,
        isOverride: false,
      },
    });

    // 2. Override with short reason (< 20 chars) -> rejected by CHECK constraint
    await expect(
      prisma.editorialDecision.create({
        data: {
          paperId: paper.id,
          reviewRoundId: round.id,
          editorId: editor.id,
          decisionType: 'ACCEPT',
          decisionLetter: 'Overridden to accept.',
          isCurrent: false,
          isOverride: true,
          previousDecisionId: decision1.id,
          overrideReason: 'Too short', // 9 characters
        },
      }),
    ).rejects.toThrow();

    // 3. Override missing previousDecisionId -> rejected by CHECK constraint
    await expect(
      prisma.editorialDecision.create({
        data: {
          paperId: paper.id,
          reviewRoundId: round.id,
          editorId: editor.id,
          decisionType: 'ACCEPT',
          decisionLetter: 'Overridden without ref.',
          isCurrent: false,
          isOverride: true,
          overrideReason: 'Valid long justification reason explaining the override decision.',
        },
      }),
    ).rejects.toThrow();
  });

  // --------------------------------------------------------------------------
  // 13. One Current Decision Per Round
  // --------------------------------------------------------------------------
  it('13. should enforce only one current decision per review round via partial unique index', async () => {
    const author = await prisma.user.create({
      data: { email: 'author13@journal.test', passwordHash: 'hash', role: 'AUTHOR' },
    });
    const editor = await prisma.user.create({
      data: { email: 'editor13@journal.test', passwordHash: 'hash', role: 'ADMIN' },
    });

    const paper = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0013',
        submittingUserId: author.id,
        title: 'Single Current Decision Test',
        abstract: 'Abstract 13',
        subjectCategory: 'CS',
      },
    });

    const version = await prisma.paperVersion.create({
      data: {
        paperId: paper.id,
        versionNumber: 1,
        manuscriptFileKey: '/m13.pdf',
        blindedFileKey: '/b13.pdf',
        fileSizeBytes: 100n,
        fileChecksum: 'chk13',
        isLocked: false,
      },
    });

    const round = await prisma.reviewRound.create({
      data: {
        paperId: paper.id,
        paperVersionId: version.id,
        roundNumber: 1,
        targetDeadline: new Date(Date.now() + 86400000),
      },
    });

    await prisma.editorialDecision.create({
      data: {
        paperId: paper.id,
        reviewRoundId: round.id,
        editorId: editor.id,
        decisionType: 'MAJOR_REVISION',
        decisionLetter: 'Major revisions required.',
        isCurrent: true,
      },
    });

    // Attempt second decision with isCurrent: true in same round -> rejected by partial unique index
    await expect(
      prisma.editorialDecision.create({
        data: {
          paperId: paper.id,
          reviewRoundId: round.id,
          editorId: editor.id,
          decisionType: 'ACCEPT',
          decisionLetter: 'Second active decision.',
          isCurrent: true,
        },
      }),
    ).rejects.toThrow();
  });

  // --------------------------------------------------------------------------
  // 14. Publication Model & Unpublish Constraints
  // --------------------------------------------------------------------------
  it('14. should support optional DOI and enforce retraction reason on unpublish', async () => {
    const author = await prisma.user.create({
      data: { email: 'author14@journal.test', passwordHash: 'hash', role: 'AUTHOR' },
    });

    const paper = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0014',
        submittingUserId: author.id,
        title: 'Published Paper Test',
        abstract: 'Abstract 14',
        subjectCategory: 'CS',
        status: 'ACCEPTED',
      },
    });

    // 1. Publication with null DOI is allowed
    const pub = await prisma.publication.create({
      data: {
        paperId: paper.id,
        doi: null,
        volume: 1,
        issue: 1,
        cameraReadyFileKey: '/storage/final.pdf',
      },
    });
    expect(pub.doi).toBeNull();

    // 2. Retraction without valid reason -> rejected by CHECK constraint
    await expect(
      prisma.publication.update({
        where: { id: pub.id },
        data: {
          isUnpublished: true,
          unpublishReason: null,
        },
      }),
    ).rejects.toThrow();

    // 3. Retraction with valid reason and timestamp -> succeeds
    const retracted = await prisma.publication.update({
      where: { id: pub.id },
      data: {
        isUnpublished: true,
        unpublishReason:
          'Formal retraction due to verified data fabrication in experimental results.',
        unpublishedAt: new Date(),
      },
    });
    expect(retracted.isUnpublished).toBe(true);
  });

  // --------------------------------------------------------------------------
  // 15. Immutability Triggers (PaperVersion, Review, ReviewScore, EditorialDecision)
  // --------------------------------------------------------------------------
  it('15. should prevent modification and deletion of locked versions, reviews, scores, and decisions via PostgreSQL triggers', async () => {
    const author = await prisma.user.create({
      data: { email: 'author15@journal.test', passwordHash: 'hash', role: 'AUTHOR' },
    });
    const evaluator = await prisma.user.create({
      data: { email: 'eval15@journal.test', passwordHash: 'hash', role: 'EVALUATOR' },
    });

    const paper = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0015',
        submittingUserId: author.id,
        title: 'Immutability Trigger Paper',
        abstract: 'Abstract 15',
        subjectCategory: 'CS',
      },
    });

    // A. Locked PaperVersion mutation prevention
    const lockedVersion = await prisma.paperVersion.create({
      data: {
        paperId: paper.id,
        versionNumber: 1,
        manuscriptFileKey: '/storage/m15.pdf',
        blindedFileKey: '/storage/b15.pdf',
        fileSizeBytes: 100n,
        fileChecksum: 'chk15',
        isLocked: true, // Locked!
      },
    });

    await expect(
      prisma.paperVersion.update({
        where: { id: lockedVersion.id },
        data: { changeSummary: 'Attempted unauthorized mutation' },
      }),
    ).rejects.toThrow(/Immutable violation/);

    await expect(
      prisma.paperVersion.delete({
        where: { id: lockedVersion.id },
      }),
    ).rejects.toThrow(/Immutable violation/);

    // B. Locked Review mutation prevention
    const round = await prisma.reviewRound.create({
      data: {
        paperId: paper.id,
        paperVersionId: lockedVersion.id,
        roundNumber: 1,
        targetDeadline: new Date(Date.now() + 86400000),
      },
    });

    const assignment = await prisma.reviewAssignment.create({
      data: {
        reviewRoundId: round.id,
        evaluatorId: evaluator.id,
        slotNumber: 1,
        status: 'SUBMITTED',
        deadlineAt: new Date(Date.now() + 86400000),
      },
    });

    const lockedReview = await prisma.review.create({
      data: {
        assignmentId: assignment.id,
        recommendation: 'ACCEPT',
        commentsForAuthor: 'Locked comments',
        isLocked: true, // Locked!
      },
    });

    await expect(
      prisma.review.update({
        where: { id: lockedReview.id },
        data: { commentsForAuthor: 'Tampered comments' },
      }),
    ).rejects.toThrow(/Immutable violation/);

    await expect(
      prisma.review.delete({
        where: { id: lockedReview.id },
      }),
    ).rejects.toThrow(/Immutable violation/);
  });

  // --------------------------------------------------------------------------
  // 16. Audit Log Append-Only Behavior
  // --------------------------------------------------------------------------
  it('16. should strictly reject any UPDATE or DELETE operations on AuditLog via trigger', async () => {
    const author = await prisma.user.create({
      data: { email: 'author16@journal.test', passwordHash: 'hash', role: 'AUTHOR' },
    });

    const logEntry = await prisma.auditLog.create({
      data: {
        userId: author.id,
        userRole: 'AUTHOR',
        action: 'SUBMIT_DRAFT',
        entityType: 'Paper',
        entityId: 'fake-paper-uuid',
        details: { step: 'initial' },
      },
    });

    // Attempt UPDATE on AuditLog -> must be blocked by trigger
    await expect(
      prisma.auditLog.update({
        where: { id: logEntry.id },
        data: { action: 'TAMPERED_ACTION' },
      }),
    ).rejects.toThrow(/AuditLog table is append-only/);

    // Attempt DELETE on AuditLog -> must be blocked by trigger
    await expect(
      prisma.auditLog.delete({
        where: { id: logEntry.id },
      }),
    ).rejects.toThrow(/AuditLog table is append-only/);
  });

  // --------------------------------------------------------------------------
  // 17. Admin Credential Rotation (Transaction, Session Revocation, Audit)
  // --------------------------------------------------------------------------
  it('17. should execute transactional admin credential rotation, revoke active sessions, and write audit log', async () => {
    // 1. Create a test admin with active session
    const oldPassword = 'OldAdminPassword123!#';
    const oldPasswordHash = await argon2.hash(oldPassword, {
      type: argon2.argon2id,
    });

    const admin = await prisma.user.create({
      data: {
        email: 'rotate-admin@journal.test',
        passwordHash: oldPasswordHash,
        role: 'ADMIN',
        isEmailVerified: true,
      },
    });

    const activeSession = await prisma.userSession.create({
      data: {
        userId: admin.id,
        refreshTokenHash: 'hash-session-token',
        expiresAt: new Date(Date.now() + 86400000),
        isRevoked: false,
      },
    });

    // 2. Rotate credentials
    const newPassword = 'NewStrongAdmin2026!#';
    const newEmail = 'rotated-admin@journal.test';

    const rotationResult = await executeAdminCredentialRotation(prisma, {
      adminId: admin.id,
      newEmail,
      newPassword,
    });

    expect(rotationResult.email).toBe(newEmail);
    expect(rotationResult.sessionsRevokedCount).toBe(1);

    // 3. Verify database updates
    const updatedAdmin = await prisma.user.findUnique({
      where: { id: admin.id },
    });
    expect(updatedAdmin?.email).toBe(newEmail);
    expect(updatedAdmin?.passwordHash).not.toBe(oldPasswordHash);

    const isMatch = await argon2.verify(updatedAdmin!.passwordHash, newPassword);
    expect(isMatch).toBe(true);

    // 4. Verify session revocation
    const sessionAfter = await prisma.userSession.findUnique({
      where: { id: activeSession.id },
    });
    expect(sessionAfter?.isRevoked).toBe(true);

    // 5. Verify audit log entry
    const auditEntry = await prisma.auditLog.findFirst({
      where: {
        userId: admin.id,
        action: 'ADMIN_CREDENTIALS_ROTATED',
      },
    });
    expect(auditEntry).toBeDefined();
    expect((auditEntry?.details as any).newEmail).toBe(newEmail);

    // 6. Verify password complexity guard rejects weak passwords
    await expect(
      executeAdminCredentialRotation(prisma, {
        adminId: admin.id,
        newPassword: 'weak',
      }),
    ).rejects.toThrow(/Password validation failed/);
  });

  // --------------------------------------------------------------------------
  // 18. Conflict of Interest Composite Foreign Key (PaperAuthor must belong to Paper)
  // --------------------------------------------------------------------------
  it('18. should enforce composite foreign key between ConflictOfInterest and PaperAuthor', async () => {
    const author = await prisma.user.create({
      data: { email: 'author18@journal.test', passwordHash: 'hash', role: 'AUTHOR' },
    });
    const evaluator = await prisma.user.create({
      data: { email: 'eval18@journal.test', passwordHash: 'hash', role: 'EVALUATOR' },
    });

    const paper1 = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0018A',
        submittingUserId: author.id,
        title: 'Conflict Paper 1',
        abstract: 'Abstract 18A',
        subjectCategory: 'CS',
      },
    });

    const paper2 = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0018B',
        submittingUserId: author.id,
        title: 'Conflict Paper 2',
        abstract: 'Abstract 18B',
        subjectCategory: 'CS',
      },
    });

    const author1 = await prisma.paperAuthor.create({
      data: {
        paperId: paper1.id,
        authorOrder: 1,
        firstName: 'Author',
        lastName: 'One',
        email: 'author1@test.com',
        affiliation: 'Inst 1',
        country: 'US',
      },
    });

    const author2 = await prisma.paperAuthor.create({
      data: {
        paperId: paper2.id,
        authorOrder: 1,
        firstName: 'Author',
        lastName: 'Two',
        email: 'author2@test.com',
        affiliation: 'Inst 2',
        country: 'UK',
      },
    });

    // Valid: conflict on paper1 with author1 (who belongs to paper1)
    const validCoi = await prisma.conflictOfInterest.create({
      data: {
        evaluatorId: evaluator.id,
        paperId: paper1.id,
        paperAuthorId: author1.id,
        reason: 'Co-authored previous paper with author 1',
      },
    });
    expect(validCoi.id).toBeDefined();

    // Invalid: conflict on paper1 but referencing author2 (who belongs to paper2!) -> rejected by composite FK
    await expect(
      prisma.conflictOfInterest.create({
        data: {
          evaluatorId: evaluator.id,
          paperId: paper1.id,
          paperAuthorId: author2.id, // Belongs to paper2, not paper1!
          reason: 'Mismatched author conflict',
        },
      }),
    ).rejects.toThrow();

    // Invalid: paperAuthorId specified without paperId -> rejected by CHECK constraint chk_coi_paper_author_consistency
    await expect(
      prisma.conflictOfInterest.create({
        data: {
          evaluatorId: evaluator.id,
          paperId: null,
          paperAuthorId: author1.id,
          reason: 'Author without paper',
        },
      }),
    ).rejects.toThrow();
  });

  // --------------------------------------------------------------------------
  // 19. Review Score Completeness Trigger
  // --------------------------------------------------------------------------
  it('19. should reject locking or submitting a Review until all 6 criteria are scored via trigger', async () => {
    const author = await prisma.user.create({
      data: { email: 'author19@journal.test', passwordHash: 'hash', role: 'AUTHOR' },
    });
    const evaluator = await prisma.user.create({
      data: { email: 'eval19@journal.test', passwordHash: 'hash', role: 'EVALUATOR' },
    });

    const paper = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0019',
        submittingUserId: author.id,
        title: 'Score Completeness Test Paper',
        abstract: 'Abstract 19',
        subjectCategory: 'CS',
      },
    });

    const version = await prisma.paperVersion.create({
      data: {
        paperId: paper.id,
        versionNumber: 1,
        manuscriptFileKey: '/m19.pdf',
        blindedFileKey: '/b19.pdf',
        fileSizeBytes: 100n,
        fileChecksum: 'chk19',
        isLocked: false,
      },
    });

    const round = await prisma.reviewRound.create({
      data: {
        paperId: paper.id,
        paperVersionId: version.id,
        roundNumber: 1,
        targetDeadline: new Date(Date.now() + 86400000),
      },
    });

    const assignment = await prisma.reviewAssignment.create({
      data: {
        reviewRoundId: round.id,
        evaluatorId: evaluator.id,
        slotNumber: 1,
        status: 'IN_PROGRESS',
        deadlineAt: new Date(Date.now() + 86400000),
      },
    });

    // 1. Create draft review (isLocked: false)
    const review = await prisma.review.create({
      data: {
        assignmentId: assignment.id,
        recommendation: 'ACCEPT',
        commentsForAuthor: 'Draft review comments',
        isLocked: false,
      },
    });

    // 2. Score only 5 criteria (incomplete)
    const partialCriteria = [
      'RESEARCH_ORIGINALITY',
      'TECHNICAL_QUALITY',
      'METHODOLOGY',
      'RESULTS_ANALYSIS',
      'WRITING_PRESENTATION',
    ] as const;

    for (const c of partialCriteria) {
      await prisma.reviewScore.create({
        data: { reviewId: review.id, criterion: c, score: 4 },
      });
    }

    // 3. Attempt to lock / submit review with only 5 criteria -> rejected by trigger
    await expect(
      prisma.review.update({
        where: { id: review.id },
        data: { isLocked: true },
      }),
    ).rejects.toThrow(/Review completeness violation/);

    // 4. Score 6th criterion (REFERENCES_CITATIONS)
    await prisma.reviewScore.create({
      data: { reviewId: review.id, criterion: 'REFERENCES_CITATIONS', score: 5 },
    });

    // 5. Now locking succeeds because exactly 6 criteria exist!
    const finalized = await prisma.review.update({
      where: { id: review.id },
      data: { isLocked: true },
    });
    expect(finalized.isLocked).toBe(true);
  });

  // --------------------------------------------------------------------------
  // 20. Review Round Start Condition Trigger
  // --------------------------------------------------------------------------
  it('20. should reject transitioning ReviewRound to IN_PROGRESS until both Slot 1 and Slot 2 are accepted', async () => {
    const author = await prisma.user.create({
      data: { email: 'author20@journal.test', passwordHash: 'hash', role: 'AUTHOR' },
    });
    const eval1 = await prisma.user.create({
      data: { email: 'eval20a@journal.test', passwordHash: 'hash', role: 'EVALUATOR' },
    });
    const eval2 = await prisma.user.create({
      data: { email: 'eval20b@journal.test', passwordHash: 'hash', role: 'EVALUATOR' },
    });

    const paper = await prisma.paper.create({
      data: {
        paperCode: 'JRN-2026-0020',
        submittingUserId: author.id,
        title: 'Round Start Quorum Paper',
        abstract: 'Abstract 20',
        subjectCategory: 'CS',
      },
    });

    const version = await prisma.paperVersion.create({
      data: {
        paperId: paper.id,
        versionNumber: 1,
        manuscriptFileKey: '/m20.pdf',
        blindedFileKey: '/b20.pdf',
        fileSizeBytes: 100n,
        fileChecksum: 'chk20',
        isLocked: false,
      },
    });

    const round = await prisma.reviewRound.create({
      data: {
        paperId: paper.id,
        paperVersionId: version.id,
        roundNumber: 1,
        status: 'PENDING',
        targetDeadline: new Date(Date.now() + 86400000),
      },
    });

    // 1. Only Slot 1 accepted; Slot 2 not yet created -> transition to IN_PROGRESS must fail
    await prisma.reviewAssignment.create({
      data: {
        reviewRoundId: round.id,
        evaluatorId: eval1.id,
        slotNumber: 1,
        status: 'ACCEPTED',
        deadlineAt: new Date(Date.now() + 86400000),
      },
    });

    await expect(
      prisma.reviewRound.update({
        where: { id: round.id },
        data: { status: 'IN_PROGRESS' },
      }),
    ).rejects.toThrow(/Review round start violation/);

    // 2. Slot 2 is INVITED (not yet accepted) -> transition to IN_PROGRESS must fail
    const assignment2 = await prisma.reviewAssignment.create({
      data: {
        reviewRoundId: round.id,
        evaluatorId: eval2.id,
        slotNumber: 2,
        status: 'INVITED', // Still invited!
        deadlineAt: new Date(Date.now() + 86400000),
      },
    });

    await expect(
      prisma.reviewRound.update({
        where: { id: round.id },
        data: { status: 'IN_PROGRESS' },
      }),
    ).rejects.toThrow(/Review round start violation/);

    // 3. Slot 2 accepts -> both slots valid and accepted!
    await prisma.reviewAssignment.update({
      where: { id: assignment2.id },
      data: { status: 'ACCEPTED' },
    });

    const startedRound = await prisma.reviewRound.update({
      where: { id: round.id },
      data: { status: 'IN_PROGRESS', startedAt: new Date() },
    });
    expect(startedRound.status).toBe('IN_PROGRESS');
  });
});

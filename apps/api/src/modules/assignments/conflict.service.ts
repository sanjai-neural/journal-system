import type { Prisma, PrismaClient } from '@prisma/client';

type Client = PrismaClient | Prisma.TransactionClient;

/** Public mailbox providers never imply a shared institution. */
const FREE_MAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'yahoo.co.uk',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'gmx.com',
  'mail.com',
  'qq.com',
  '163.com',
  'yandex.com',
  'zoho.com',
]);

export type BlockingConflict =
  | 'DECLARED_CONFLICT'
  | 'IS_AUTHOR'
  | 'SHARED_INSTITUTION_DOMAIN'
  | 'ALREADY_ASSIGNED_THIS_ROUND'
  | 'SAME_AFFILIATION';

/** Conflicts an editor may knowingly override, with a written reason that is audited. Everything else is absolute. */
export const OVERRIDABLE_CONFLICTS: readonly BlockingConflict[] = ['SAME_AFFILIATION'];

export interface EvaluatorConflictReport {
  conflicts: BlockingConflict[];
}

export interface PaperConflictContext {
  paperId: string;
  submittingUserId: string;
  authors: Array<{ id: string; userId: string | null; email: string; affiliation: string }>;
  submitterEmail: string | null;
  /** Evaluators that already hold a record in the target round (any status). */
  roundEvaluatorIds: Set<string>;
  /** evaluatorId → true when a declared COI exists for this paper / one of its authors. */
  declared: Set<string>;
}

const normalize = (value: string): string => value.trim().toLowerCase();

export const emailDomain = (email: string): string => normalize(email).split('@')[1] ?? '';

/**
 * Conflict-of-interest detection for reviewer assignment (PRD §6.1.2, contract §6.4).
 * Blocking: declared conflict, evaluator is (or is linked to) an author, shared institutional e-mail
 * domain with any author, already in the round. Blocking but overridable with a reason: identical affiliation string.
 */
export class ConflictService {
  public static async buildContext(
    client: Client,
    paperId: string,
    roundId?: string | null,
  ): Promise<PaperConflictContext> {
    const paper = await client.paper.findUniqueOrThrow({
      where: { id: paperId },
      select: {
        id: true,
        submittingUserId: true,
        submittingUser: { select: { email: true } },
        authors: { select: { id: true, userId: true, email: true, affiliation: true } },
      },
    });

    const authorIds = paper.authors.map((a) => a.id);
    const authorUserIds = [
      paper.submittingUserId,
      ...paper.authors.map((a) => a.userId).filter(Boolean),
    ] as string[];

    const declaredRows = await client.conflictOfInterest.findMany({
      where: {
        OR: [
          { paperId },
          ...(authorIds.length > 0 ? [{ paperAuthorId: { in: authorIds } }] : []),
          { authorId: { in: authorUserIds } },
        ],
      },
      select: { evaluatorId: true },
    });

    const roundEvaluatorIds = new Set<string>();
    if (roundId) {
      const existing = await client.reviewAssignment.findMany({
        where: { reviewRoundId: roundId },
        select: { evaluatorId: true },
      });
      existing.forEach((a) => roundEvaluatorIds.add(a.evaluatorId));
    }

    return {
      paperId,
      submittingUserId: paper.submittingUserId,
      authors: paper.authors,
      submitterEmail: paper.submittingUser.email,
      roundEvaluatorIds,
      declared: new Set(declaredRows.map((r) => r.evaluatorId)),
    };
  }

  public static evaluate(
    context: PaperConflictContext,
    evaluator: { id: string; email: string; affiliation: string | null },
  ): EvaluatorConflictReport {
    const conflicts: BlockingConflict[] = [];
    const evaluatorEmail = normalize(evaluator.email);

    if (context.declared.has(evaluator.id)) conflicts.push('DECLARED_CONFLICT');

    const isAuthor =
      evaluator.id === context.submittingUserId ||
      context.authors.some(
        (a) => a.userId === evaluator.id || normalize(a.email) === evaluatorEmail,
      );
    if (isAuthor) conflicts.push('IS_AUTHOR');

    const authorDomains = new Set(
      [
        ...context.authors.map((a) => emailDomain(a.email)),
        context.submitterEmail ? emailDomain(context.submitterEmail) : '',
      ].filter((d) => d && !FREE_MAIL_DOMAINS.has(d)),
    );
    const evalDomain = emailDomain(evaluator.email);
    if (evalDomain && !FREE_MAIL_DOMAINS.has(evalDomain) && authorDomains.has(evalDomain)) {
      conflicts.push('SHARED_INSTITUTION_DOMAIN');
    }

    if (context.roundEvaluatorIds.has(evaluator.id)) conflicts.push('ALREADY_ASSIGNED_THIS_ROUND');

    if (
      evaluator.affiliation &&
      context.authors.some(
        (a) => normalize(a.affiliation) === normalize(evaluator.affiliation as string),
      )
    ) {
      conflicts.push('SAME_AFFILIATION');
    }

    return { conflicts };
  }
}

export const CONFLICT_LABELS: Record<BlockingConflict, string> = {
  DECLARED_CONFLICT: 'has a declared conflict of interest with this manuscript or its authors',
  IS_AUTHOR: 'is an author or co-author of this manuscript',
  SHARED_INSTITUTION_DOMAIN: 'shares an institutional e-mail domain with an author',
  ALREADY_ASSIGNED_THIS_ROUND: 'already holds an assignment record in this review round',
  SAME_AFFILIATION: 'has the same affiliation as an author of this manuscript',
};

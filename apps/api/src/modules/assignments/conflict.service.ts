import { AssignmentStatus, type Prisma, type PrismaClient } from '@prisma/client';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { ACTIVE_ASSIGNMENT_STATUSES } from './review-round.service.js';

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
  | 'DECLINED_THIS_ROUND'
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
  /** Evaluators who currently hold an assignment (invited … submitted) in the target round. */
  assignedThisRound: Set<string>;
  /** Evaluators who declined in the target round. An editor's own removal (CANCELLED) blocks nobody. */
  declinedThisRound: Set<string>;
  /** evaluatorId → true when a declared COI exists for this paper / one of its authors. */
  declared: Set<string>;
}

const normalize = (value: string): string => value.trim().toLowerCase();

export const emailDomain = (email: string): string => normalize(email).split('@')[1] ?? '';

/**
 * Conflict-of-interest detection for reviewer assignment (PRD §6.1.2, contract §6.4).
 * Blocking: declared conflict, evaluator is (or is linked to) an author, shared institutional e-mail
 * domain with any author, currently assigned in the round, or declined in it. Blocking but overridable with a reason: identical affiliation string.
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

    const assignedThisRound = new Set<string>();
    const declinedThisRound = new Set<string>();
    if (roundId) {
      const existing = await client.reviewAssignment.findMany({
        where: { reviewRoundId: roundId },
        select: { evaluatorId: true, status: true },
      });
      for (const record of existing) {
        if (ACTIVE_ASSIGNMENT_STATUSES.includes(record.status)) {
          assignedThisRound.add(record.evaluatorId);
        } else if (record.status === AssignmentStatus.DECLINED) {
          declinedThisRound.add(record.evaluatorId);
        }
        // CANCELLED: removed by an editor, so the evaluator may be invited again
      }
    }

    return {
      paperId,
      submittingUserId: paper.submittingUserId,
      authors: paper.authors,
      submitterEmail: paper.submittingUser.email,
      assignedThisRound,
      declinedThisRound,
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

    if (context.assignedThisRound.has(evaluator.id)) conflicts.push('ALREADY_ASSIGNED_THIS_ROUND');
    if (context.declinedThisRound.has(evaluator.id)) conflicts.push('DECLINED_THIS_ROUND');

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

  /**
   * An editor never acts on their own work: not as submitter, not as any author, nor with a declared
   * conflict. Shared by direct publication and conference reviewer assignment/decision.
   */
  public static async assertAdminNoConflict(
    client: Client,
    paperId: string,
    adminId: string,
    action: string,
  ): Promise<void> {
    const admin = await client.user.findUniqueOrThrow({
      where: { id: adminId },
      select: { id: true, email: true },
    });
    const context = await this.buildContext(client, paperId);
    const found = this.evaluate(context, { ...admin, affiliation: null }).conflicts;
    const submitterByEmail =
      context.submitterEmail !== null &&
      normalize(context.submitterEmail) === normalize(admin.email);
    const reason =
      found.includes('IS_AUTHOR') || submitterByEmail
        ? 'you are the submitter or an author of this manuscript'
        : found.includes('DECLARED_CONFLICT')
          ? 'a conflict of interest between you and this manuscript or its authors is on record'
          : null;
    if (reason) {
      throw new AppError(
        `You cannot ${action}: ${reason}. Another administrator has to handle it.`,
        HttpStatus.FORBIDDEN,
        ErrorCode.EDITOR_CONFLICT_OF_INTEREST,
      );
    }
  }
}

export const CONFLICT_LABELS: Record<BlockingConflict, string> = {
  DECLARED_CONFLICT: 'has a declared conflict of interest with this manuscript or its authors',
  IS_AUTHOR: 'is an author or co-author of this manuscript',
  SHARED_INSTITUTION_DOMAIN: 'shares an institutional e-mail domain with an author',
  ALREADY_ASSIGNED_THIS_ROUND: 'already holds an assignment in this review round',
  DECLINED_THIS_ROUND: 'declined this manuscript in this review round',
  SAME_AFFILIATION: 'has the same affiliation as an author of this manuscript',
};

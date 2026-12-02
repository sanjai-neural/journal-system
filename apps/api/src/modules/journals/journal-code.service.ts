import { AppError } from '../../middlewares/error.middleware.js';
import { HttpStatus, ErrorCode } from '../../constants/http.constants.js';
import type { PrismaTransactionClient } from '../../db/client.js';

export class JournalCodeService {
  /**
   * Generates a collision-safe, strictly sequential journal paper code: <shortName>-<year>-<4 digits>
   * (e.g. JRN-2026-0001 for the default journal, matching PaperCodeService's exact format and sequence —
   * zero renumbering, zero gap). A PostgreSQL transactional advisory lock, keyed by journalId (not by
   * shortName or calendar year alone), serialises generation per journal across concurrent requests, exactly
   * like ConferenceCodeService does per conference.
   */
  static async generateCode(
    tx: PrismaTransactionClient,
    journal: { id: string; shortName: string },
  ): Promise<string> {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtext(${`journal_code_gen_${journal.id}`}))
    `;

    const year = new Date().getFullYear();
    const prefix = `${journal.shortName}-${year}-`;

    const latest = await tx.paper.findFirst({
      where: { paperCode: { startsWith: prefix } },
      orderBy: { paperCode: 'desc' },
      select: { paperCode: true },
    });

    let sequence = 1;
    if (latest) {
      const match = latest.paperCode.match(/-(\d+)$/);
      if (match) sequence = parseInt(match[1], 10) + 1;
    }

    while (sequence <= 9999) {
      const candidateCode = `${prefix}${String(sequence).padStart(4, '0')}`;
      const existing = await tx.paper.findUnique({
        where: { paperCode: candidateCode },
        select: { id: true },
      });
      if (!existing) return candidateCode;
      sequence++;
    }

    throw new AppError(
      'This journal has reached its maximum number of submissions for this year.',
      HttpStatus.SERVICE_UNAVAILABLE,
      ErrorCode.ANNUAL_SEQUENCE_EXHAUSTED,
    );
  }
}

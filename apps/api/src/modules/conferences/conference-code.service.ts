import { AppError } from '../../middlewares/error.middleware.js';
import { HttpStatus, ErrorCode } from '../../constants/http.constants.js';
import type { PrismaTransactionClient } from '../papers/paper-code.service.js';

export class ConferenceCodeService {
  /**
   * Generates a collision-safe, strictly sequential conference paper code:
   * ACRONYM + last two digits of editionYear + "-" + NNNN (e.g. ICAI27-0001 for editionYear 2027).
   *
   * A PostgreSQL transactional advisory lock, keyed by conferenceId (not by acronym or year), serialises
   * generation per conference across concurrent requests — so two conferences have independent counters
   * even if they share an acronym prefix or edition year, exactly like PaperCodeService does per calendar
   * year for journal papers.
   */
  static async generateCode(
    tx: PrismaTransactionClient,
    conference: { id: string; acronym: string; editionYear: number },
  ): Promise<{ paperCode: string; sequence: number }> {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtext(${`conference_code_gen_${conference.id}`}))
    `;

    const yearSuffix = String(conference.editionYear).slice(-2).padStart(2, '0');
    const prefix = `${conference.acronym}${yearSuffix}-`;

    const latest = await tx.paper.findFirst({
      where: { paperCode: { startsWith: prefix } },
      orderBy: { paperCode: 'desc' },
      select: { paperCode: true },
    });

    let sequence = 1;
    if (latest) {
      const match = latest.paperCode.match(/-(\d+)$/);
      if (match) {
        sequence = parseInt(match[1], 10) + 1;
      }
    }

    while (sequence <= 9999) {
      const candidateCode = `${prefix}${String(sequence).padStart(4, '0')}`;
      const existing = await tx.paper.findUnique({
        where: { paperCode: candidateCode },
        select: { id: true },
      });
      if (!existing) {
        return { paperCode: candidateCode, sequence };
      }
      sequence++;
    }

    throw new AppError(
      'This conference has reached its maximum number of submissions.',
      HttpStatus.SERVICE_UNAVAILABLE,
      ErrorCode.CONFERENCE_SEQUENCE_EXHAUSTED,
    );
  }
}

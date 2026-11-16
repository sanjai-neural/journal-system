import { PrismaClient } from '@prisma/client';
import { AppError } from '../../middlewares/error.middleware.js';
import { HttpStatus, ErrorCode } from '../../constants/http.constants.js';

export type PrismaTransactionClient = Omit<
  PrismaClient,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'
>;

export class PaperCodeService {
  /**
   * Generates a collision-safe, strictly sequential paper code in the format:
   * JRN-YYYY-NNNN (e.g., JRN-2026-0001)
   *
   * Utilizes PostgreSQL transactional advisory locks (pg_advisory_xact_lock)
   * to serialize generation per calendar year across concurrent requests.
   */
  static async generateCode(tx: PrismaTransactionClient): Promise<string> {
    const year = new Date().getFullYear();

    // Acquire PostgreSQL advisory lock on year-scoped hash string
    // Serializes concurrent paper creation for this year across all processes
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtext(${`paper_code_gen_${year}`}))
    `;

    const prefix = `JRN-${year}-`;

    // Query highest paper code for the current year
    const latest = await tx.paper.findFirst({
      where: {
        paperCode: {
          startsWith: prefix,
        },
      },
      orderBy: {
        paperCode: 'desc',
      },
      select: {
        paperCode: true,
      },
    });

    let sequence = 1;
    if (latest) {
      const match = latest.paperCode.match(/JRN-\d{4}-(\d+)/);
      if (match) {
        sequence = parseInt(match[1], 10) + 1;
      }
    }

    // Safety check with collision protection loop
    while (sequence <= 9999) {
      const candidateCode = `${prefix}${String(sequence).padStart(4, '0')}`;
      const existing = await tx.paper.findUnique({
        where: { paperCode: candidateCode },
        select: { id: true },
      });
      if (!existing) {
        return candidateCode;
      }
      sequence++;
    }

    throw new AppError(
      'Maximum annual submission quota reached.',
      HttpStatus.SERVICE_UNAVAILABLE,
      ErrorCode.ANNUAL_SEQUENCE_EXHAUSTED,
    );
  }
}

import { PaperAuthor, PaperStatus, UserRole } from '@prisma/client';
import { prisma } from '../../db/client.js';
import { PaperAuthorsRepository } from './paper-authors.repository.js';
import { PapersRepository } from './papers.repository.js';
import { PrismaTransactionClient } from './paper-code.service.js';
import {
  CreatePaperAuthorPayload,
  PaperAuthorDTO,
  UpdatePaperAuthorPayload,
} from '@journal/shared-types';
import { AppError } from '../../middlewares/error.middleware.js';
import { HttpStatus, ErrorCode } from '../../constants/http.constants.js';

export class PaperAuthorsService {
  private static async assertDraftAndOwnership(
    paperId: string,
    userId: string,
    tx?: PrismaTransactionClient,
  ) {
    let paper;
    if (tx) {
      await tx.$executeRaw`SELECT 1 FROM "Paper" WHERE id = ${paperId} FOR UPDATE`;
      paper = await tx.paper.findUnique({ where: { id: paperId } });
    } else {
      paper = await PapersRepository.findById(paperId);
    }

    if (!paper) {
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    }
    if (paper.submittingUserId !== userId) {
      throw new AppError(
        'Access denied: You do not own this paper',
        HttpStatus.FORBIDDEN,
        ErrorCode.PAPER_ACCESS_DENIED,
      );
    }
    if (paper.status !== PaperStatus.DRAFT) {
      throw new AppError(
        `Cannot modify authors: Paper is in status ${paper.status}`,
        HttpStatus.CONFLICT,
        ErrorCode.PAPER_STATUS_CONFLICT,
      );
    }
    return paper;
  }

  static async listAuthors(paperId: string, userId: string): Promise<PaperAuthorDTO[]> {
    const paper = await PapersRepository.findById(paperId);
    if (!paper) {
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    }
    if (paper.submittingUserId !== userId) {
      throw new AppError('Access denied', HttpStatus.FORBIDDEN, ErrorCode.PAPER_ACCESS_DENIED);
    }

    const authors = await PaperAuthorsRepository.listByPaperId(paperId);
    return authors.map(this.toDTO);
  }

  static async addAuthor(
    paperId: string,
    userId: string,
    payload: CreatePaperAuthorPayload,
  ): Promise<PaperAuthorDTO> {
    return prisma.$transaction(async (tx) => {
      await this.assertDraftAndOwnership(paperId, userId, tx);

      const normalizedEmail = payload.email.toLowerCase().trim();

      // 1. Check duplicate email on this paper
      const existingEmail = await PaperAuthorsRepository.findByEmail(paperId, normalizedEmail, tx);
      if (existingEmail) {
        throw new AppError(
          'An author with this email address already exists on this manuscript.',
          HttpStatus.CONFLICT,
          ErrorCode.DUPLICATE_AUTHOR_EMAIL,
        );
      }

      // 2. Check authorOrder conflict
      const existingOrder = await PaperAuthorsRepository.findByOrder(
        paperId,
        payload.authorOrder,
        tx,
      );
      if (existingOrder) {
        throw new AppError(
          `Author order position ${payload.authorOrder} is already occupied.`,
          HttpStatus.CONFLICT,
          ErrorCode.AUTHOR_ORDER_CONFLICT,
        );
      }

      // 3. Check corresponding author invariant
      if (payload.isCorresponding) {
        const currentCorresponding = await PaperAuthorsRepository.findCorrespondingAuthor(
          paperId,
          tx,
        );
        if (currentCorresponding) {
          throw new AppError(
            'A corresponding author is already designated for this manuscript. Update or un-set the existing one first.',
            HttpStatus.CONFLICT,
            ErrorCode.CORRESPONDING_AUTHOR_CONFLICT,
          );
        }
      }

      // 4. Check if email links to an existing User
      const linkedUser = await tx.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true },
      });

      const author = await PaperAuthorsRepository.create(
        paperId,
        {
          userId: linkedUser?.id || null,
          authorOrder: payload.authorOrder,
          firstName: payload.firstName,
          lastName: payload.lastName,
          email: normalizedEmail,
          affiliation: payload.affiliation,
          country: payload.country,
          orcid: payload.orcid,
          isCorresponding: payload.isCorresponding,
        },
        tx,
      );

      // Write AuditLog
      await tx.auditLog.create({
        data: {
          userId,
          userRole: UserRole.AUTHOR,
          action: 'CO_AUTHOR_ADDED',
          entityType: 'PaperAuthor',
          entityId: author.id,
          details: {
            paperId,
            authorOrder: author.authorOrder,
            name: `${author.firstName} ${author.lastName}`,
            email: author.email,
            isCorresponding: author.isCorresponding,
          },
        },
      });

      return this.toDTO(author);
    });
  }

  static async updateAuthor(
    paperId: string,
    authorId: string,
    userId: string,
    payload: UpdatePaperAuthorPayload,
  ): Promise<PaperAuthorDTO> {
    return prisma.$transaction(async (tx) => {
      await this.assertDraftAndOwnership(paperId, userId, tx);

      const existing = await PaperAuthorsRepository.findById(authorId, paperId, tx);
      if (!existing) {
        throw new AppError('Author not found', HttpStatus.NOT_FOUND, ErrorCode.AUTHOR_NOT_FOUND);
      }

      const normalizedEmail = payload.email?.toLowerCase().trim();

      // Email change uniqueness check
      if (normalizedEmail && normalizedEmail !== existing.email.toLowerCase()) {
        const emailTaken = await PaperAuthorsRepository.findByEmail(paperId, normalizedEmail, tx);
        if (emailTaken && emailTaken.id !== authorId) {
          throw new AppError(
            'Another author on this manuscript already uses this email.',
            HttpStatus.CONFLICT,
            ErrorCode.DUPLICATE_AUTHOR_EMAIL,
          );
        }
      }

      // Order change uniqueness check
      if (payload.authorOrder && payload.authorOrder !== existing.authorOrder) {
        const orderTaken = await PaperAuthorsRepository.findByOrder(
          paperId,
          payload.authorOrder,
          tx,
        );
        if (orderTaken && orderTaken.id !== authorId) {
          throw new AppError(
            `Author order position ${payload.authorOrder} is already occupied.`,
            HttpStatus.CONFLICT,
            ErrorCode.AUTHOR_ORDER_CONFLICT,
          );
        }
      }

      // Corresponding author change check
      if (payload.isCorresponding === true && !existing.isCorresponding) {
        const currentCorresponding = await PaperAuthorsRepository.findCorrespondingAuthor(
          paperId,
          tx,
        );
        if (currentCorresponding && currentCorresponding.id !== authorId) {
          throw new AppError(
            'A corresponding author is already designated for this manuscript.',
            HttpStatus.CONFLICT,
            ErrorCode.CORRESPONDING_AUTHOR_CONFLICT,
          );
        }
      }

      // Re-check linked user if email changed
      let linkedUserId = existing.userId;
      if (normalizedEmail && normalizedEmail !== existing.email.toLowerCase()) {
        const linkedUser = await tx.user.findUnique({
          where: { email: normalizedEmail },
          select: { id: true },
        });
        linkedUserId = linkedUser?.id || null;
      }

      const updated = await PaperAuthorsRepository.update(
        authorId,
        paperId,
        {
          firstName: payload.firstName,
          lastName: payload.lastName,
          email: normalizedEmail,
          affiliation: payload.affiliation,
          country: payload.country,
          orcid: payload.orcid,
          authorOrder: payload.authorOrder,
          isCorresponding: payload.isCorresponding,
          ...(linkedUserId ? { user: { connect: { id: linkedUserId } } } : {}),
        },
        tx,
      );

      // Write AuditLog
      await tx.auditLog.create({
        data: {
          userId,
          userRole: UserRole.AUTHOR,
          action: 'CO_AUTHOR_UPDATED',
          entityType: 'PaperAuthor',
          entityId: updated.id,
          details: {
            paperId,
            updatedFields: Object.keys(payload),
          },
        },
      });

      return this.toDTO(updated);
    });
  }

  static async removeAuthor(paperId: string, authorId: string, userId: string): Promise<void> {
    return prisma.$transaction(async (tx) => {
      await this.assertDraftAndOwnership(paperId, userId, tx);

      const existing = await PaperAuthorsRepository.findById(authorId, paperId, tx);
      if (!existing) {
        throw new AppError('Author not found', HttpStatus.NOT_FOUND, ErrorCode.AUTHOR_NOT_FOUND);
      }

      await PaperAuthorsRepository.delete(authorId, paperId, tx);

      // Write AuditLog
      await tx.auditLog.create({
        data: {
          userId,
          userRole: UserRole.AUTHOR,
          action: 'CO_AUTHOR_REMOVED',
          entityType: 'PaperAuthor',
          entityId: authorId,
          details: {
            paperId,
            email: existing.email,
            authorOrder: existing.authorOrder,
          },
        },
      });
    });
  }

  static async setCorrespondingAuthor(
    paperId: string,
    authorId: string,
    userId: string,
  ): Promise<PaperAuthorDTO[]> {
    return prisma.$transaction(async (tx) => {
      await this.assertDraftAndOwnership(paperId, userId, tx);

      const existing = await PaperAuthorsRepository.findById(authorId, paperId, tx);
      if (!existing) {
        throw new AppError('Author not found', HttpStatus.NOT_FOUND, ErrorCode.AUTHOR_NOT_FOUND);
      }

      await PaperAuthorsRepository.setCorrespondingAuthor(authorId, paperId, tx);

      // Write AuditLog
      await tx.auditLog.create({
        data: {
          userId,
          userRole: UserRole.AUTHOR,
          action: 'CORRESPONDING_AUTHOR_SET',
          entityType: 'PaperAuthor',
          entityId: authorId,
          details: {
            paperId,
            correspondingAuthor: existing.email,
          },
        },
      });

      const updatedAuthors = await PaperAuthorsRepository.listByPaperId(paperId, tx);
      return updatedAuthors.map(this.toDTO);
    });
  }

  private static toDTO(a: PaperAuthor): PaperAuthorDTO {
    return {
      id: a.id,
      paperId: a.paperId,
      userId: a.userId,
      authorOrder: a.authorOrder,
      firstName: a.firstName,
      lastName: a.lastName,
      email: a.email,
      affiliation: a.affiliation,
      country: a.country,
      orcid: a.orcid,
      isCorresponding: a.isCorresponding,
    };
  }

  /**
   * Re-sequences the whole co-author roster in one atomic operation (contract: authors/reorder).
   * `authorIds` must list every existing co-author exactly once, in the desired order.
   */
  static async reorderAuthors(
    paperId: string,
    userId: string,
    authorIds: string[],
  ): Promise<PaperAuthorDTO[]> {
    return prisma.$transaction(async (tx) => {
      await this.assertDraftAndOwnership(paperId, userId, tx);

      const authors = await PaperAuthorsRepository.listByPaperId(paperId, tx);
      const existingIds = new Set(authors.map((a) => a.id));
      const requestedIds = new Set(authorIds);
      if (
        authorIds.length !== authors.length ||
        requestedIds.size !== authorIds.length ||
        authorIds.some((id) => !existingIds.has(id))
      ) {
        throw new AppError(
          'authorIds must list every co-author of this manuscript exactly once.',
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
        );
      }

      // Two-phase update avoids transient violations of the (paperId, authorOrder) unique index.
      for (let i = 0; i < authorIds.length; i++) {
        await tx.paperAuthor.update({
          where: { id: authorIds[i] },
          data: { authorOrder: 1000 + i + 1 },
        });
      }
      for (let i = 0; i < authorIds.length; i++) {
        await tx.paperAuthor.update({ where: { id: authorIds[i] }, data: { authorOrder: i + 1 } });
      }

      await tx.auditLog.create({
        data: {
          userId,
          userRole: UserRole.AUTHOR,
          action: 'CO_AUTHORS_REORDERED',
          entityType: 'Paper',
          entityId: paperId,
          details: { authorIds },
        },
      });

      const reordered = await PaperAuthorsRepository.listByPaperId(paperId, tx);
      return reordered.map(this.toDTO);
    });
  }
}

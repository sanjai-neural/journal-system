import { PaperAuthor, Prisma } from '@prisma/client';
import { prisma } from '../../db/client.js';
import { PrismaTransactionClient } from './paper-code.service.js';

export class PaperAuthorsRepository {
  static async listByPaperId(
    paperId: string,
    tx?: PrismaTransactionClient,
  ): Promise<PaperAuthor[]> {
    const client = tx || prisma;
    return client.paperAuthor.findMany({
      where: { paperId },
      orderBy: { authorOrder: 'asc' },
    });
  }

  static async findById(
    id: string,
    paperId: string,
    tx?: PrismaTransactionClient,
  ): Promise<PaperAuthor | null> {
    const client = tx || prisma;
    return client.paperAuthor.findFirst({
      where: { id, paperId },
    });
  }

  static async findByEmail(
    paperId: string,
    email: string,
    tx?: PrismaTransactionClient,
  ): Promise<PaperAuthor | null> {
    const client = tx || prisma;
    return client.paperAuthor.findFirst({
      where: {
        paperId,
        email: email.toLowerCase().trim(),
      },
    });
  }

  static async findByOrder(
    paperId: string,
    authorOrder: number,
    tx?: PrismaTransactionClient,
  ): Promise<PaperAuthor | null> {
    const client = tx || prisma;
    return client.paperAuthor.findUnique({
      where: {
        paperId_authorOrder: {
          paperId,
          authorOrder,
        },
      },
    });
  }

  static async create(
    paperId: string,
    data: {
      userId?: string | null;
      authorOrder: number;
      firstName: string;
      lastName: string;
      email: string;
      affiliation: string;
      country: string;
      orcid?: string | null;
      isCorresponding?: boolean;
    },
    tx?: PrismaTransactionClient,
  ): Promise<PaperAuthor> {
    const client = tx || prisma;
    return client.paperAuthor.create({
      data: {
        paperId,
        userId: data.userId || null,
        authorOrder: data.authorOrder,
        firstName: data.firstName,
        lastName: data.lastName,
        email: data.email.toLowerCase().trim(),
        affiliation: data.affiliation,
        country: data.country,
        orcid: data.orcid || null,
        isCorresponding: !!data.isCorresponding,
      },
    });
  }

  static async update(
    id: string,
    paperId: string,
    data: Prisma.PaperAuthorUpdateInput,
    tx?: PrismaTransactionClient,
  ): Promise<PaperAuthor> {
    const client = tx || prisma;
    return client.paperAuthor.update({
      where: { id_paperId: { id, paperId } },
      data,
    });
  }

  static async delete(id: string, paperId: string, tx?: PrismaTransactionClient): Promise<void> {
    const client = tx || prisma;
    await client.paperAuthor.delete({
      where: { id_paperId: { id, paperId } },
    });
  }

  static async setCorrespondingAuthor(
    authorId: string,
    paperId: string,
    tx?: PrismaTransactionClient,
  ): Promise<void> {
    const client = tx || prisma;
    // Step 1: clear all corresponding flags for this paper
    await client.paperAuthor.updateMany({
      where: { paperId },
      data: { isCorresponding: false },
    });
    // Step 2: set the specified author as corresponding
    await client.paperAuthor.update({
      where: { id_paperId: { id: authorId, paperId } },
      data: { isCorresponding: true },
    });
  }

  static async findCorrespondingAuthor(
    paperId: string,
    tx?: PrismaTransactionClient,
  ): Promise<PaperAuthor | null> {
    const client = tx || prisma;
    return client.paperAuthor.findFirst({
      where: { paperId, isCorresponding: true },
    });
  }
}

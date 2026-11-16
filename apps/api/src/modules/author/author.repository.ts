import { AuthorProfile, Prisma } from '@prisma/client';
import { prisma } from '../../db/client.js';

export class AuthorRepository {
  static async getProfileByUserId(userId: string) {
    return prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
        isEmailVerified: true,
        authorProfile: true,
      },
    });
  }

  static async updateProfile(
    userId: string,
    data: Prisma.AuthorProfileUpdateInput,
  ): Promise<AuthorProfile> {
    return prisma.authorProfile.upsert({
      where: { userId },
      update: data,
      create: {
        userId,
        firstName: (data.firstName as string) || 'Author',
        lastName: (data.lastName as string) || 'User',
        affiliation: (data.affiliation as string) || 'Affiliation Pending',
        country: (data.country as string) || 'Unspecified',
        salutation: (data.salutation as string) || null,
        department: (data.department as string) || null,
        orcid: (data.orcid as string) || null,
        biography: (data.biography as string) || null,
      },
    });
  }
}

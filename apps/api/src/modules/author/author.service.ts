import { AuthorProfileDTO, UpdateAuthorProfilePayload } from '@journal/shared-types';
import { UserRole } from '@prisma/client';
import { AuthorRepository } from './author.repository.js';
import { prisma } from '../../db/client.js';

export class AuthorService {
  static async getProfile(userId: string): Promise<AuthorProfileDTO> {
    const user = await AuthorRepository.getProfileByUserId(userId);
    if (!user) {
      throw new Error('USER_NOT_FOUND');
    }

    const p = user.authorProfile;
    return {
      id: p?.id,
      userId: user.id,
      email: user.email,
      salutation: p?.salutation || null,
      firstName: p?.firstName || '',
      lastName: p?.lastName || '',
      affiliation: p?.affiliation || '',
      department: p?.department || null,
      country: p?.country || '',
      orcid: p?.orcid || null,
      biography: p?.biography || null,
      isEmailVerified: user.isEmailVerified,
    };
  }

  static async updateProfile(
    userId: string,
    payload: UpdateAuthorProfilePayload,
  ): Promise<AuthorProfileDTO> {
    const updated = await AuthorRepository.updateProfile(userId, {
      salutation: payload.salutation,
      firstName: payload.firstName,
      lastName: payload.lastName,
      affiliation: payload.affiliation,
      department: payload.department,
      country: payload.country,
      orcid: payload.orcid,
      biography: payload.biography,
    });

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, isEmailVerified: true },
    });

    // Write AuditLog
    await prisma.auditLog.create({
      data: {
        userId,
        userRole: UserRole.AUTHOR,
        action: 'AUTHOR_PROFILE_UPDATED',
        entityType: 'AuthorProfile',
        entityId: updated.id,
        details: {
          updatedFields: Object.keys(payload),
        },
      },
    });

    return {
      id: updated.id,
      userId: updated.userId,
      email: user?.email || '',
      salutation: updated.salutation,
      firstName: updated.firstName,
      lastName: updated.lastName,
      affiliation: updated.affiliation,
      department: updated.department,
      country: updated.country,
      orcid: updated.orcid,
      biography: updated.biography,
      isEmailVerified: !!user?.isEmailVerified,
    };
  }
}

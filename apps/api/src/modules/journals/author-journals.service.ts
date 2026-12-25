import { JournalStatus, VolumeStatus } from '@prisma/client';
import type {
  AuthorIssueSummaryDTO,
  AuthorJournalSummaryDTO,
  AuthorSubjectCategorySummaryDTO,
  AuthorVolumeSummaryDTO,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';

/**
 * Author-facing linked lists for "Paper position" (design §4.4): active journals, open volumes, unreleased
 * issues, active subject categories. Deliberately thin — never an article list, a page range, or any count
 * that would tell an author how full an issue already is. Each query is already scoped by `journalId`
 * (never a different journal's rows); an unmatched `journalId`/`volumeId` combination yields an empty list,
 * never an error, the same posture `JournalSubjectCategoriesService.list` already takes for an admin.
 */
export class AuthorJournalsService {
  public static async listJournals(): Promise<AuthorJournalSummaryDTO[]> {
    return prisma.journal.findMany({
      where: { status: JournalStatus.ACTIVE },
      orderBy: { name: 'asc' },
      select: { id: true, slug: true, name: true, shortName: true, publicationFeeInr: true },
    });
  }

  public static async listVolumes(journalId: string): Promise<AuthorVolumeSummaryDTO[]> {
    return prisma.volume.findMany({
      where: { journalId, status: VolumeStatus.OPEN },
      orderBy: [{ year: 'desc' }, { number: 'desc' }],
      select: { id: true, number: true, year: true, title: true },
    });
  }

  public static async listIssues(
    journalId: string,
    volumeId?: string,
  ): Promise<AuthorIssueSummaryDTO[]> {
    return prisma.issue.findMany({
      where: {
        journalId,
        releasedAt: null,
        ...(volumeId ? { volumeId } : {}),
      },
      orderBy: [{ number: 'asc' }],
      select: { id: true, number: true, title: true, isSpecialIssue: true, volumeId: true },
    });
  }

  public static async listSubjectCategories(
    journalId: string,
  ): Promise<AuthorSubjectCategorySummaryDTO[]> {
    return prisma.journalSubjectCategory.findMany({
      where: { journalId, isActive: true },
      orderBy: { displayOrder: 'asc' },
      select: { id: true, name: true },
    });
  }
}

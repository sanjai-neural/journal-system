import { UserRole, type JournalSettings, type Prisma } from '@prisma/client';
import type { JournalDetailsFields, JournalSettingsDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { env } from '../../config/env.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { personName } from '../assignments/review-round.service.js';
import { assertVersion, type Actor } from './common.js';

const SINGLETON = 1;

const withEditor = {
  updatedBy: {
    select: { email: true, authorProfile: { select: { firstName: true, lastName: true } } },
  },
} satisfies Prisma.JournalSettingsInclude;

type Row = Prisma.JournalSettingsGetPayload<{ include: typeof withEditor }>;

const FIELDS = [
  'journalName',
  'shortName',
  'printIssn',
  'onlineIssn',
  'publisher',
  'doiPrefix',
  'publicationFrequency',
  'issuesPerVolumeHint',
  'licenseName',
  'licenseUrl',
  'contactEmail',
] as const satisfies ReadonlyArray<keyof JournalDetailsFields>;

const toDTO = (row: Row): JournalSettingsDTO => ({
  ...(Object.fromEntries(FIELDS.map((f) => [f, row[f]])) as unknown as JournalDetailsFields),
  version: row.version,
  updatedAt: row.updatedAt.toISOString(),
  updatedByName: row.updatedBy
    ? personName(row.updatedBy.authorProfile, row.updatedBy.email)
    : null,
  releaseSchedulerEnabled: env.ENABLE_RELEASE_SCHEDULER,
});

/** Journal details used by public pages, feeds and citations. Falls back to the configured name until saved. */
export async function publicJournalDetails(): Promise<JournalDetailsFields> {
  const row: JournalSettings | null = await prisma.journalSettings.findUnique({
    where: { id: SINGLETON },
  });
  return row
    ? (Object.fromEntries(FIELDS.map((f) => [f, row[f]])) as unknown as JournalDetailsFields)
    : {
        journalName: env.JOURNAL_NAME,
        shortName: null,
        printIssn: null,
        onlineIssn: null,
        publisher: null,
        doiPrefix: null,
        publicationFrequency: null,
        issuesPerVolumeHint: null,
        licenseName: null,
        licenseUrl: null,
        contactEmail: null,
      };
}

export class SettingsService {
  /** The single row, created on first use from the configured journal name (no migration seeds it). */
  private static async row(): Promise<Row> {
    await prisma.journalSettings.createMany({
      data: [{ id: SINGLETON, journalName: env.JOURNAL_NAME }],
      skipDuplicates: true,
    });
    return prisma.journalSettings.findUniqueOrThrow({
      where: { id: SINGLETON },
      include: withEditor,
    });
  }

  public static async get(): Promise<JournalSettingsDTO> {
    return toDTO(await this.row());
  }

  public static async update(
    input: JournalDetailsFields & { expectedVersion: number },
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<JournalSettingsDTO> {
    await this.row();
    const { expectedVersion, ...fields } = input;
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "JournalSettings" WHERE "id" = ${SINGLETON} FOR UPDATE`;
      const before = await tx.journalSettings.findUniqueOrThrow({ where: { id: SINGLETON } });
      assertVersion(before.version, expectedVersion);
      await tx.journalSettings.update({
        where: { id: SINGLETON },
        data: { ...fields, version: { increment: 1 }, updatedById: admin.id },
      });
      const changes = Object.fromEntries(
        FIELDS.filter((f) => before[f] !== fields[f]).map((f) => [
          f,
          { from: before[f], to: fields[f] },
        ]),
      );
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'JOURNAL_SETTINGS_UPDATED',
        entityType: 'JournalSettings',
        entityId: String(SINGLETON),
        details: { changes } as Prisma.InputJsonValue,
        ...meta,
      });
    });
    return this.get();
  }
}

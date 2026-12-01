import { UserRole, type Prisma } from '@prisma/client';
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

/**
 * Multi-journal support (AGENTS.md §3.6, chunk 2): every public surface (discovery, citations, the public
 * archive) reads the real `Journal` row for its own journal, never the single global `JournalSettings`
 * singleton the old, now-removed `publicJournalDetails()` read. `JournalSettingsPage`/`SettingsService`
 * above are untouched this chunk — the admin still edits the one `JournalSettings` row, which no public
 * surface reads anymore; chunk 3's journal CRUD repoints that admin surface at `Journal` itself, retiring
 * `JournalSettings` for good.
 */
export async function publicJournalDetailsFor(journalId: string): Promise<JournalDetailsFields> {
  const journal = await prisma.journal.findUniqueOrThrow({ where: { id: journalId } });
  return {
    journalName: journal.name,
    shortName: journal.shortName,
    printIssn: journal.printIssn,
    onlineIssn: journal.onlineIssn,
    publisher: journal.publisher,
    doiPrefix: journal.doiPrefix,
    publicationFrequency: journal.publicationFrequency,
    issuesPerVolumeHint: journal.issuesPerVolumeHint,
    licenseName: journal.licenseName,
    licenseUrl: journal.licenseUrl,
    contactEmail: journal.contactEmail,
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

import { Prisma, UserRole, type Journal } from '@prisma/client';
import type { JournalDetailsFields, JournalSettingsDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { env } from '../../config/env.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { ErrorCode } from '../../constants/http.constants.js';
import { assertVersion, conflict, type Actor } from './common.js';
import { DEFAULT_JOURNAL_SLUG } from '../journals/default-journal.js';
import { journalNotFound } from '../journals/common.js';

const FIELDS = [
  'printIssn',
  'onlineIssn',
  'publisher',
  'doiPrefix',
  'publicationFrequency',
  'issuesPerVolumeHint',
  'licenseName',
  'licenseUrl',
  'contactEmail',
] as const;

const toFields = (j: Journal): JournalDetailsFields => ({
  journalName: j.name,
  shortName: j.shortName,
  printIssn: j.printIssn,
  onlineIssn: j.onlineIssn,
  publisher: j.publisher,
  doiPrefix: j.doiPrefix,
  publicationFrequency: j.publicationFrequency,
  issuesPerVolumeHint: j.issuesPerVolumeHint,
  licenseName: j.licenseName,
  licenseUrl: j.licenseUrl,
  contactEmail: j.contactEmail,
});

const toDTO = (j: Journal): JournalSettingsDTO => ({
  ...toFields(j),
  version: j.version,
  updatedAt: j.updatedAt.toISOString(),
  // Journal (chunk 1) has no updatedById column, unlike the old JournalSettings singleton it replaces here
  // — a deliberate, minor degradation (no migration this chunk); who created it is still in the audit log.
  updatedByName: null,
  releaseSchedulerEnabled: env.ENABLE_RELEASE_SCHEDULER,
  journalId: j.id,
  journalSlug: j.slug,
  isDefault: j.slug === DEFAULT_JOURNAL_SLUG,
});

/**
 * Multi-journal support (AGENTS.md §3.6, chunks 2-3): every public surface, and now the admin settings page
 * too, reads/writes the real `Journal` row for the journal in question. `JournalSettings` is read and
 * written by nothing in the application any more (`tests/journal-settings-table-unused.test.ts` is the
 * static guard); it is kept only as a table, retired in a later chunk.
 */
export async function publicJournalDetailsFor(journalId: string): Promise<JournalDetailsFields> {
  const journal = await prisma.journal.findUniqueOrThrow({ where: { id: journalId } });
  return toFields(journal);
}

export class SettingsService {
  private static async resolve(journalId?: string): Promise<Journal> {
    const journal = await prisma.journal.findUnique({
      where: journalId ? { id: journalId } : { slug: DEFAULT_JOURNAL_SLUG },
    });
    if (!journal) throw journalNotFound();
    return journal;
  }

  public static async get(journalId?: string): Promise<JournalSettingsDTO> {
    return toDTO(await this.resolve(journalId));
  }

  public static async update(
    input: JournalDetailsFields & { expectedVersion: number; journalId?: string },
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<JournalSettingsDTO> {
    const { expectedVersion, journalId, journalName, shortName, ...fields } = input;
    const target = await this.resolve(journalId);
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Journal" WHERE "id" = ${target.id} FOR UPDATE`;
      const before = await tx.journal.findUniqueOrThrow({ where: { id: target.id } });
      assertVersion(before.version, expectedVersion);
      const identityChange = shortName !== before.shortName;
      if (identityChange) {
        // The database trigger (trg_guard_journal_identity) enforces this too; this check exists so the
        // caller gets a clean 409 instead of a raw Postgres error from the trigger firing underneath.
        const referenced =
          (await tx.volume.count({ where: { journalId: target.id } })) > 0 ||
          (await tx.paper.count({ where: { journalId: target.id } })) > 0;
        if (referenced) {
          throw conflict(
            'The short name cannot change once this journal has a volume or paper.',
            ErrorCode.JOURNAL_IDENTITY_LOCKED,
          );
        }
      }
      await tx.journal.update({
        where: { id: target.id },
        // shortName is required on Journal; the Zod schema already refuses an empty one before this runs.
        data: { name: journalName, shortName: shortName!, ...fields, version: { increment: 1 } },
      });
      const changes = Object.fromEntries(
        FIELDS.filter((f) => before[f] !== fields[f]).map((f) => [
          f,
          { from: before[f], to: fields[f] },
        ]),
      );
      if (journalName !== before.name) changes.journalName = { from: before.name, to: journalName };
      if (shortName !== before.shortName)
        changes.shortName = { from: before.shortName, to: shortName };
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'JOURNAL_SETTINGS_UPDATED',
        entityType: 'Journal',
        entityId: target.id,
        details: { changes } as Prisma.InputJsonValue,
        ...meta,
      });
    });
    return this.get(target.id);
  }
}

import fs from 'node:fs';
import {
  NotificationType,
  PaperStatus,
  PaymentStatus,
  PublicationMode,
  UserRole,
} from '@prisma/client';
import type { PublicationPlanDTO } from '@journal/shared-types';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { prisma } from '../../db/client.js';
import { logger } from '../../logger.js';
import { AppError } from '../../middlewares/error.middleware.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { ConflictService } from '../assignments/conflict.service.js';
import { countPdfPages } from '../archive/pdf-pages.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import { assertJournalWorkflow } from '../papers/conference-guard.js';
import { FileStorageService } from '../papers/file-storage.service.js';
import { PaperStatusService } from '../papers/paper-status.service.js';
import { readControls } from '../payments/payment-config.js';
import { createPublicationRecord, duplicateDoi } from './publication-records.js';
import { PublicationsService } from './publications.service.js';

const SYSTEM = { id: null, role: 'SYSTEM' };
const refuse = (message: string) =>
  new AppError(message, HttpStatus.CONFLICT, ErrorCode.PUBLICATION_STATE_CONFLICT);

/**
 * Automatic publication (AGENTS.md §3.7): before the author pays, an administrator approves the exact PDF and DOI; a
 * confirmed payment then publishes it as Online First. Nothing is ever published that nobody approved: without an
 * approval the paid paper waits in PAID_AWAITING_PUBLICATION, as in Manual mode.
 */
export class AutomaticPublicationService {
  public static async approve(
    paperId: string,
    file: { buffer: Buffer; originalName: string } | undefined,
    fields: { doi?: string | null; articleNumber?: string | null },
    admin: { id: string },
    meta: RequestMeta = {},
  ): Promise<PublicationPlanDTO> {
    if (!file) {
      throw new AppError(
        'The camera-ready PDF (field "cameraReadyPdf") is required.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.NO_MANUSCRIPT_UPLOADED,
      );
    }
    await PaperStatusService.lock(prisma, paperId); // 404 before anything is stored
    const stored = await FileStorageService.saveCameraReady(
      paperId,
      file.buffer,
      file.originalName,
    );
    try {
      const pageCount = await countPdfPages(file.buffer);
      const { plan, replaced } = await prisma.$transaction(async (tx) => {
        const paper = await PaperStatusService.lock(tx, paperId);
        assertJournalWorkflow(paper);
        await ConflictService.assertAdminNoConflict(
          tx,
          paperId,
          admin.id,
          'approve this paper for publication',
        );
        if ((await readControls(tx)).publicationMode !== PublicationMode.AUTOMATIC) {
          throw refuse('Publication after payment is set to Manual under Payments → Settings.');
        }
        const payment = await tx.paperPayment.findUnique({ where: { paperId } });
        if (paper.status !== PaperStatus.ACCEPTED || payment?.status !== PaymentStatus.REQUESTED) {
          throw refuse(
            'Only an accepted paper whose fee is not paid yet can be approved this way.',
          );
        }
        const doi = fields.doi ?? null;
        if (
          doi &&
          (await tx.publication.findFirst({ where: { doi: { equals: doi, mode: 'insensitive' } } }))
        ) {
          throw duplicateDoi();
        }
        const previous = await tx.publicationPlan.findUnique({ where: { paperId } });
        const data = {
          doi,
          articleNumber: fields.articleNumber ?? null,
          cameraReadyFileKey: stored.fileKey,
          cameraReadyPageCount: pageCount,
          approvedById: admin.id,
          approvedAt: new Date(),
        };
        const saved = await tx.publicationPlan.upsert({
          where: { paperId },
          create: { paperId, ...data },
          update: data,
        });
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'AUTOMATIC_PUBLICATION_APPROVED',
          entityType: 'Paper',
          entityId: paperId,
          details: { paperCode: paper.paperCode, doi, sha256: stored.sha256, pageCount },
          ...meta,
        });
        return { plan: saved, replaced: previous?.cameraReadyFileKey };
      });
      await FileStorageService.cleanupFiles(replaced);
      return {
        doi: plan.doi,
        articleNumber: plan.articleNumber,
        approvedAt: plan.approvedAt.toISOString(),
      };
    } catch (error) {
      await FileStorageService.cleanupFiles(stored.fileKey);
      throw error;
    }
  }

  /** The editor changes their mind: the paper then waits for a person after payment. */
  public static async revoke(
    paperId: string,
    admin: { id: string },
    meta: RequestMeta = {},
  ): Promise<void> {
    const fileKey = await prisma.$transaction(async (tx) => {
      const paper = await PaperStatusService.lock(tx, paperId);
      assertJournalWorkflow(paper);
      const plan = await tx.publicationPlan.findUnique({ where: { paperId } });
      if (!plan) return null;
      if (paper.status !== PaperStatus.ACCEPTED) {
        throw refuse('This paper has already been paid for and is being published.');
      }
      await tx.publicationPlan.delete({ where: { paperId } });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'AUTOMATIC_PUBLICATION_REVOKED',
        entityType: 'Paper',
        entityId: paperId,
        details: { paperCode: paper.paperCode },
        ...meta,
      });
      return plan.cameraReadyFileKey;
    });
    await FileStorageService.cleanupFiles(fileKey);
  }

  /** Publishes a paid paper as approved. Never throws: the payment is already recorded and must stay so. */
  public static async run(paperId: string): Promise<void> {
    try {
      if ((await readControls(prisma)).publicationMode !== PublicationMode.AUTOMATIC) {
        // paid in Manual mode: it waits for an editor, also if the mode is changed later
        await prisma.publicationPlan.deleteMany({ where: { paperId } });
        return;
      }
      const plan = await prisma.publicationPlan.findUnique({ where: { paperId } });
      if (!plan) return;
      const publicationId = await this.enterProduction(paperId);
      if (!publicationId) return;
      await PublicationsService.publish(publicationId, undefined, SYSTEM, {}, 'online-first');
      await prisma.$transaction(async (tx) => {
        await tx.publicationPlan.deleteMany({ where: { paperId } });
        await AuditService.record(tx, {
          userId: null,
          userRole: 'SYSTEM',
          action: 'PAPER_PUBLISHED_AUTOMATICALLY',
          entityType: 'Paper',
          entityId: paperId,
          details: {
            publicationId,
            approvedById: plan.approvedById,
            approvedAt: plan.approvedAt.toISOString(),
          },
        });
      });
    } catch (error) {
      await this.failed(paperId, error).catch((err: unknown) =>
        logger.error({ paperId, err }, 'A failed automatic publication could not be recorded'),
      );
    }
  }

  /** Moves the paid paper into production with the approved PDF. Null when there is nothing left to do. */
  private static async enterProduction(paperId: string): Promise<string | null> {
    return prisma.$transaction(async (tx) => {
      const paper = await PaperStatusService.lock(tx, paperId);
      const plan = await tx.publicationPlan.findUnique({ where: { paperId } });
      if (!plan) return null;
      if (paper.status === PaperStatus.IN_PRODUCTION) {
        // an earlier run stopped here; if an editor has since changed the article, it is theirs to publish
        const started = await tx.publication.findFirst({
          where: { paperId, cameraReadyFileKey: plan.cameraReadyFileKey, issueId: null },
        });
        if (!started) await tx.publicationPlan.delete({ where: { paperId } });
        return started?.id ?? null;
      }
      if (paper.status !== PaperStatus.PAID_AWAITING_PUBLICATION) return null;
      if (!fs.existsSync(FileStorageService.getAbsolutePath(plan.cameraReadyFileKey))) {
        throw refuse('The approved PDF is missing from storage.');
      }
      const publication = await createPublicationRecord(
        tx,
        paper,
        { doi: plan.doi, articleNumber: plan.articleNumber },
        SYSTEM,
      );
      await tx.publication.update({
        where: { id: publication.id },
        data: {
          cameraReadyFileKey: plan.cameraReadyFileKey,
          cameraReadyPageCount: plan.cameraReadyPageCount,
        },
      });
      return publication.id;
    });
  }

  /** A refusal goes to the editors, once. Anything else (a lost connection) is tried again by the next sweep. */
  private static async failed(paperId: string, error: unknown): Promise<void> {
    logger.error({ paperId, err: error }, 'Automatic publication failed');
    if (!(error instanceof AppError)) return;
    await prisma.$transaction(async (tx) => {
      const paper = await PaperStatusService.lock(tx, paperId);
      if (paper.status === PaperStatus.PUBLISHED) return; // another run finished it
      const { count } = await tx.publicationPlan.deleteMany({ where: { paperId } });
      if (count === 0) return;
      await AuditService.record(tx, {
        userId: null,
        userRole: 'SYSTEM',
        action: 'AUTOMATIC_PUBLICATION_FAILED',
        entityType: 'Paper',
        entityId: paperId,
        details: { paperCode: paper.paperCode, reason: error.message },
      });
      await NotificationService.notifyAdmins(tx, {
        type: NotificationType.PAYMENT_UPDATE,
        title: 'A paid paper was not published',
        message: `${paper.paperCode} is paid but could not be published automatically: ${error.message} Please publish it yourself.`,
        actionUrl: `/admin/papers/${paperId}`,
      });
    });
  }

  /** Finishes publications that a restart or a lost connection interrupted. */
  public static async resume(): Promise<void> {
    const plans = await prisma.publicationPlan.findMany({
      where: {
        paper: {
          status: { in: [PaperStatus.PAID_AWAITING_PUBLICATION, PaperStatus.IN_PRODUCTION] },
        },
      },
      take: 50,
      select: { paperId: true },
    });
    for (const { paperId } of plans) await this.run(paperId);
  }
}

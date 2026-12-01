import type { Request, Response } from 'express';
import { asyncHandler } from '../../utils/async-handler.js';
import { sendSuccess } from '../../utils/http-response.js';
import { getRequestMeta } from '../../utils/request-meta.js';
import { streamFile } from '../../utils/stream-file.js';
import { HttpStatus } from '../../constants/http.constants.js';
import type { UploadRequest } from '../../middlewares/file-upload.middleware.js';
import { PublicationsService } from './publications.service.js';
import { PublicArchiveService } from './public-archive.service.js';
import { PublicIssuesService } from '../archive/public-issues.service.js';
import { FileStorageService } from '../papers/file-storage.service.js';
import { requireJournal } from '../journals/journal-context.middleware.js';

export class PublicationsController {
  // ---- Admin ----
  public static productionQueue = asyncHandler(async (_req: Request, res: Response) => {
    sendSuccess(res, await PublicationsService.productionQueue());
  });

  public static list = asyncHandler(async (req: Request, res: Response) => {
    const result = await PublicationsService.list(
      req.query as unknown as Parameters<typeof PublicationsService.list>[0],
    );
    sendSuccess(res, result.items, { meta: result.meta });
  });

  public static get = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await PublicationsService.get(req.params.publicationId));
  });

  public static create = asyncHandler(async (req: Request, res: Response) => {
    const { paperId, ...fields } = req.body;
    sendSuccess(
      res,
      await PublicationsService.moveToProduction(paperId, fields, req.user!, getRequestMeta(req)),
      {
        status: HttpStatus.CREATED,
      },
    );
  });

  public static update = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(
      res,
      await PublicationsService.update(
        req.params.publicationId,
        req.body,
        req.user!,
        getRequestMeta(req),
      ),
    );
  });

  public static publish = asyncHandler(async (req: UploadRequest, res: Response) => {
    const file = req.upload?.files.cameraReadyPdf;
    const data = await PublicationsService.publish(
      req.params.publicationId,
      file ? { buffer: file.buffer, originalName: file.originalName } : undefined,
      req.user!,
      getRequestMeta(req),
    );
    sendSuccess(res, data);
  });

  public static uploadCameraReady = asyncHandler(async (req: UploadRequest, res: Response) => {
    const file = req.upload?.files.cameraReadyPdf;
    const data = await PublicationsService.uploadCameraReady(
      req.params.publicationId,
      file ? { buffer: file.buffer, originalName: file.originalName } : undefined,
      req.user!,
      getRequestMeta(req),
    );
    sendSuccess(res, data, { message: 'Camera-ready PDF stored.' });
  });

  public static publishOnlineFirst = asyncHandler(async (req: UploadRequest, res: Response) => {
    const file = req.upload?.files.cameraReadyPdf;
    const data = await PublicationsService.publish(
      req.params.publicationId,
      file ? { buffer: file.buffer, originalName: file.originalName } : undefined,
      req.user!,
      getRequestMeta(req),
      'online-first',
    );
    sendSuccess(res, data, { message: 'Published Online First.' });
  });

  public static assignIssue = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(
      res,
      await PublicationsService.assignIssue(
        req.params.publicationId,
        req.body,
        req.user!,
        getRequestMeta(req),
      ),
    );
  });

  public static unpublish = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(
      res,
      await PublicationsService.unpublish(
        req.params.publicationId,
        req.body.unpublishReason,
        req.user!,
        getRequestMeta(req),
      ),
    );
  });

  // ---- Public archive ----
  // the cache header is set only once there is something to cache: a "not found" must never be remembered, because the
  // same address starts working the moment the issue is released
  public static archiveIssues = asyncHandler(async (req: Request, res: Response) => {
    const data = await PublicIssuesService.list(requireJournal(req).id);
    res.setHeader('Cache-Control', 'public, max-age=60');
    sendSuccess(res, data);
  });

  public static archiveIssue = asyncHandler(async (req: Request, res: Response) => {
    const data = await PublicIssuesService.detail(req.params.issueId, requireJournal(req).id);
    res.setHeader('Cache-Control', 'public, max-age=60');
    sendSuccess(res, data);
  });

  public static archiveCurrentIssue = asyncHandler(async (req: Request, res: Response) => {
    const data = await PublicIssuesService.current(requireJournal(req).id);
    res.setHeader('Cache-Control', 'public, max-age=60');
    sendSuccess(res, data);
  });

  public static archiveOnlineFirst = asyncHandler(async (req: Request, res: Response) => {
    const result = await PublicIssuesService.onlineFirst(
      req.query as unknown as { page: number; pageSize: number },
      requireJournal(req).id,
    );
    res.setHeader('Cache-Control', 'public, max-age=60');
    sendSuccess(res, result.items, { meta: result.meta });
  });

  public static archiveIssueCover = asyncHandler(async (req: Request, res: Response, next) => {
    const key = await PublicIssuesService.coverKey(req.params.issueId, requireJournal(req).id);
    streamFile(res, next, {
      absolutePath: FileStorageService.getAbsolutePath(key),
      mimeType: key.endsWith('.png') ? 'image/png' : 'image/jpeg',
      fileName: `cover.${key.split('.').pop()}`,
      cacheControl: 'public, max-age=300',
    });
  });

  public static archiveSearch = asyncHandler(async (req: Request, res: Response) => {
    const result = await PublicArchiveService.search(
      req.query as unknown as Parameters<typeof PublicArchiveService.search>[0],
      requireJournal(req).id,
    );
    res.setHeader('Cache-Control', 'public, max-age=60');
    sendSuccess(res, result.items, { meta: result.meta });
  });

  public static archiveVolumes = asyncHandler(async (req: Request, res: Response) => {
    const data = await PublicArchiveService.volumes(requireJournal(req).id);
    res.setHeader('Cache-Control', 'public, max-age=60');
    sendSuccess(res, data);
  });

  public static archiveDetail = asyncHandler(async (req: Request, res: Response) => {
    const data = await PublicArchiveService.detail(req.params.identifier, requireJournal(req).id);
    res.setHeader('Cache-Control', 'public, max-age=60');
    sendSuccess(res, data);
  });

  public static archiveCitation = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(
      res,
      await PublicArchiveService.citation(
        req.params.identifier,
        req.query.format as 'bibtex' | 'apa',
        requireJournal(req).id,
      ),
    );
  });

  public static archiveDownload = asyncHandler(async (req: Request, res: Response, next) => {
    const file = await PublicArchiveService.pdf(req.params.identifier, requireJournal(req).id);
    streamFile(res, next, {
      absolutePath: file.absolutePath,
      mimeType: 'application/pdf',
      fileName: file.fileName,
      cacheControl: 'public, max-age=3600',
    });
  });
}

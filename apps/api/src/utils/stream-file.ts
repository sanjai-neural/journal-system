import type { NextFunction, Response } from 'express';
import fs from 'node:fs';
import { AppError } from '../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../constants/http.constants.js';

interface StreamOptions {
  absolutePath: string;
  mimeType: string;
  fileName: string;
  /** `private` for authenticated manuscripts, `public` for the open-access archive. */
  cacheControl?: string;
}

const safeFileName = (name: string): string => name.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 150);

/**
 * Streams a file as an attachment. The file is opened BEFORE headers are written so that a missing
 * file yields a clean 404 JSON error, and mid-stream failures destroy the socket instead of trying to
 * append an error body to a half-written response.
 */
export function streamFile(res: Response, next: NextFunction, options: StreamOptions): void {
  const stream = fs.createReadStream(options.absolutePath);

  stream.once('open', () => {
    res.setHeader('Content-Type', options.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeFileName(options.fileName)}"`,
    );
    res.setHeader('Cache-Control', options.cacheControl ?? 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    stream.pipe(res);
  });

  stream.once('error', (error) => {
    if (!res.headersSent) {
      next(
        new AppError(
          'Requested file artifact was not found on the storage server.',
          HttpStatus.NOT_FOUND,
          ErrorCode.NOT_FOUND,
        ),
      );
    } else {
      res.destroy(error);
    }
  });

  res.once('close', () => stream.destroy());
}

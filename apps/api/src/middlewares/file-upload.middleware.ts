import type { NextFunction, Request, Response } from 'express';
import { formidable } from 'formidable';
import fs from 'node:fs';
import { AppError } from './error.middleware.js';
import { ErrorCode, HttpStatus } from '../constants/http.constants.js';

export const MAX_MANUSCRIPT_BYTES = 25 * 1024 * 1024; // 25 MB per manuscript / camera-ready file
export const MAX_SUPPLEMENTARY_BYTES = 10 * 1024 * 1024; // 10 MB per supplementary (rebuttal) file
export const MAX_CV_BYTES = 5 * 1024 * 1024; // 5 MB for a reviewer-application CV

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024; // 2 MB for a reviewer profile photo

export interface UploadedFileData {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
  size: number;
}

export interface ParsedUpload {
  files: Record<string, UploadedFileData>;
  fields: Record<string, string>;
}

export interface MultipartSpec {
  /** Accepted file fields. Any other file field is rejected. */
  files: Record<string, { maxBytes: number; aliases?: string[] }>;
  /** Cap for the combined size of all files in one request. */
  maxTotalBytes: number;
}

export interface UploadRequest extends Request {
  upload?: ParsedUpload;
}

const FORMIDABLE_BIGGER_THAN_MAX_FILE_SIZE = 1009;
const FORMIDABLE_BIGGER_THAN_TOTAL_MAX_FILE_SIZE = 1016;

async function unlinkQuietly(paths: string[]): Promise<void> {
  await Promise.all(paths.map((p) => fs.promises.unlink(p).catch(() => undefined)));
}

/**
 * Parses a multipart/form-data request into in-memory buffers.
 *
 * Guarantees:
 *  - every temporary file written by the parser is removed on success AND on every failure path;
 *  - unknown file fields, duplicate fields and oversized files are rejected;
 *  - formidable v3 returns every field/file as an array, which is normalised here.
 */
export function parseMultipart(req: Request, spec: MultipartSpec): Promise<ParsedUpload> {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    return Promise.reject(
      new AppError(
        'Content-Type must be multipart/form-data',
        HttpStatus.BAD_REQUEST,
        ErrorCode.BAD_REQUEST,
      ),
    );
  }

  const fieldAliases = new Map<string, string>();
  for (const [canonical, cfg] of Object.entries(spec.files)) {
    fieldAliases.set(canonical, canonical);
    for (const alias of cfg.aliases ?? []) fieldAliases.set(alias, canonical);
  }
  const largestFile = Math.max(...Object.values(spec.files).map((f) => f.maxBytes));

  const form = formidable({
    maxFileSize: largestFile,
    maxTotalFileSize: spec.maxTotalBytes,
    maxFiles: fieldAliases.size,
    maxFields: 25,
    maxFieldsSize: 256 * 1024,
    minFileSize: 1,
    allowEmptyFiles: false,
  });

  return new Promise<ParsedUpload>((resolve, reject) => {
    form.parse(req, (err, rawFields, rawFiles) => {
      const tempPaths: string[] = [];
      for (const list of Object.values(rawFiles ?? {})) {
        for (const file of list ?? []) {
          if (file?.filepath) tempPaths.push(file.filepath);
        }
      }

      const fail = async (error: AppError): Promise<void> => {
        await unlinkQuietly(tempPaths);
        reject(error);
      };

      void (async () => {
        if (err) {
          if (
            err.code === FORMIDABLE_BIGGER_THAN_MAX_FILE_SIZE ||
            err.code === FORMIDABLE_BIGGER_THAN_TOTAL_MAX_FILE_SIZE
          ) {
            return fail(
              new AppError(
                'Uploaded file exceeds the maximum allowed size.',
                HttpStatus.PAYLOAD_TOO_LARGE,
                ErrorCode.FILE_TOO_LARGE,
              ),
            );
          }
          return fail(
            new AppError(
              'Malformed multipart upload.',
              HttpStatus.BAD_REQUEST,
              ErrorCode.BAD_REQUEST,
            ),
          );
        }

        const files: Record<string, UploadedFileData> = {};
        try {
          for (const [fieldName, list] of Object.entries(rawFiles ?? {})) {
            const canonical = fieldAliases.get(fieldName);
            if (!canonical) {
              return await fail(
                new AppError(
                  `Unexpected file field "${fieldName}".`,
                  HttpStatus.BAD_REQUEST,
                  ErrorCode.UNEXPECTED_FIELD,
                ),
              );
            }
            if (!list || list.length === 0) continue;
            if (list.length > 1 || files[canonical]) {
              return await fail(
                new AppError(
                  `Only one file may be supplied for "${canonical}".`,
                  HttpStatus.BAD_REQUEST,
                  ErrorCode.VALIDATION_ERROR,
                ),
              );
            }
            const file = list[0];
            const limit = spec.files[canonical].maxBytes;
            if (file.size > limit) {
              return await fail(
                new AppError(
                  `File "${canonical}" exceeds the ${Math.floor(limit / (1024 * 1024))} MB limit.`,
                  HttpStatus.BAD_REQUEST,
                  ErrorCode.FILE_TOO_LARGE,
                ),
              );
            }
            files[canonical] = {
              buffer: await fs.promises.readFile(file.filepath),
              originalName: file.originalFilename || canonical,
              mimeType: file.mimetype || 'application/octet-stream',
              size: file.size,
            };
          }

          const fields: Record<string, string> = {};
          for (const [name, values] of Object.entries(rawFields ?? {})) {
            if (!values || values.length === 0) continue;
            if (values.length > 1) {
              return await fail(
                new AppError(
                  `Duplicate form field "${name}".`,
                  HttpStatus.BAD_REQUEST,
                  ErrorCode.VALIDATION_ERROR,
                ),
              );
            }
            fields[name] = values[0];
          }

          await unlinkQuietly(tempPaths);
          resolve({ files, fields });
        } catch {
          await fail(
            new AppError(
              'Failed to process the uploaded file.',
              HttpStatus.INTERNAL_SERVER_ERROR,
              ErrorCode.INTERNAL_SERVER_ERROR,
            ),
          );
        }
      })();
    });
  });
}

/** Express middleware factory that stores the parsed multipart payload on `req.upload`. */
export function multipartUpload(spec: MultipartSpec) {
  return (req: UploadRequest, _res: Response, next: NextFunction): void => {
    parseMultipart(req, spec)
      .then((parsed) => {
        req.upload = parsed;
        next();
      })
      .catch(next);
  };
}

/** Draft manuscript upload: original + optional blinded copy (+ change summary). */
export const handleManuscriptUpload = multipartUpload({
  files: {
    manuscript: { maxBytes: MAX_MANUSCRIPT_BYTES, aliases: ['file'] },
    blindedManuscript: { maxBytes: MAX_MANUSCRIPT_BYTES },
  },
  maxTotalBytes: MAX_MANUSCRIPT_BYTES * 2,
});

/** Revision upload: revised original + blinded copy + point-by-point response letter. */
export const handleRevisionUpload = multipartUpload({
  files: {
    manuscript: { maxBytes: MAX_MANUSCRIPT_BYTES },
    blindedManuscript: { maxBytes: MAX_MANUSCRIPT_BYTES },
    rebuttalLetter: { maxBytes: MAX_SUPPLEMENTARY_BYTES },
  },
  maxTotalBytes: MAX_MANUSCRIPT_BYTES * 2 + MAX_SUPPLEMENTARY_BYTES,
});

/** Public evaluator application: a CV (PDF or DOCX) and a profile photo. */
export const handleApplicationUpload = multipartUpload({
  files: {
    cv: { maxBytes: MAX_CV_BYTES },
    photo: { maxBytes: MAX_PHOTO_BYTES },
  },
  maxTotalBytes: MAX_CV_BYTES + MAX_PHOTO_BYTES,
});

/** Reviewer profile photo (JPG, PNG or WebP; the content is checked when it is stored). */
export const handlePhotoUpload = multipartUpload({
  files: {
    photo: { maxBytes: MAX_PHOTO_BYTES },
  },
  maxTotalBytes: MAX_PHOTO_BYTES,
});

/** Camera-ready (final publication) PDF upload. */
export const handleCameraReadyUpload = multipartUpload({
  files: {
    cameraReadyPdf: { maxBytes: MAX_MANUSCRIPT_BYTES },
  },
  maxTotalBytes: MAX_MANUSCRIPT_BYTES,
});

/**
 * For an action that may reuse a camera-ready PDF already in storage: a multipart request is parsed with the same limits
 * as above; any other request simply carries no file.
 */
export const handleOptionalCameraReadyUpload = (
  req: UploadRequest,
  res: Response,
  next: NextFunction,
): void => {
  if ((req.headers['content-type'] || '').toLowerCase().includes('multipart/form-data')) {
    handleCameraReadyUpload(req, res, next);
    return;
  }
  next();
};

/** Issue cover image (PNG or JPEG; the content is checked when it is stored). */
export const handleCoverUpload = multipartUpload({
  files: {
    cover: { maxBytes: 5 * 1024 * 1024 },
  },
  maxTotalBytes: 5 * 1024 * 1024,
});

/** Conference file upload (call for papers, guidelines, template); `kind` and `title` arrive as fields. */
export const handleConferenceFileUpload = multipartUpload({
  files: {
    file: { maxBytes: MAX_SUPPLEMENTARY_BYTES },
  },
  maxTotalBytes: MAX_SUPPLEMENTARY_BYTES,
});

/** Optional supplementary file on a submission (PDF or ZIP; the content is checked when it is stored). */
export const handleSupplementaryUpload = multipartUpload({
  files: {
    supplementary: { maxBytes: MAX_SUPPLEMENTARY_BYTES },
  },
  maxTotalBytes: MAX_SUPPLEMENTARY_BYTES,
});

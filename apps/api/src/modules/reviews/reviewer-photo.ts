import path from 'node:path';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { FileStorageService } from '../papers/file-storage.service.js';

/**
 * Where a reviewer's photo is on disk. A photo identifies the reviewer (Rule 8), so only the reviewer's own route and
 * the admin route may call this.
 */
export async function reviewerPhotoFile(userId: string) {
  const row = await prisma.evaluatorExpertise.findUnique({
    where: { userId },
    select: { photoFileKey: true },
  });
  if (!row?.photoFileKey) {
    throw new AppError('No profile photo.', HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND);
  }
  const ext = path.extname(row.photoFileKey).slice(1);
  return {
    absolutePath: FileStorageService.getAbsolutePath(row.photoFileKey),
    mimeType: ext === 'jpg' ? 'image/jpeg' : `image/${ext}`,
    fileName: `reviewer-photo.${ext}`,
  };
}

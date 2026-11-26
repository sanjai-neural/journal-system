import fs from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { FileStorageService } from '../papers/file-storage.service.js';

/** Number of pages of a PDF, or null when it cannot be read (damaged or encrypted). Never guesses. */
export async function countPdfPages(buffer: Buffer): Promise<number | null> {
  try {
    const doc = await PDFDocument.load(buffer, { updateMetadata: false });
    const count = doc.getPageCount();
    return count > 0 ? count : null;
  } catch {
    return null;
  }
}

export async function countStoredPdfPages(fileKey: string): Promise<number | null> {
  try {
    return await countPdfPages(
      await fs.promises.readFile(FileStorageService.getAbsolutePath(fileKey)),
    );
  } catch {
    return null;
  }
}

export function storedFileExists(fileKey: string | null): boolean {
  if (!fileKey) return false;
  try {
    return fs.existsSync(FileStorageService.getAbsolutePath(fileKey));
  } catch {
    return false;
  }
}

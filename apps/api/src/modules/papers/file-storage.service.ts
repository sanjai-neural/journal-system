import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { HttpStatus, ErrorCode } from '../../constants/http.constants.js';
import { stripImageMetadata } from '../../utils/strip-image-metadata.js';
import { assertFileClean } from '../../services/file-scanner/file-scanner.service.js';
import { scrubBlindedInWorker } from './file-sanitizer.pool.js';

export const MAX_MANUSCRIPT_FILE_SIZE = 25 * 1024 * 1024; // 25 MB
export const MAX_SUPPLEMENTARY_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
export const MAX_COVER_SIZE = 5 * 1024 * 1024; // 5 MB

export type DocumentType = 'pdf' | 'docx';

export interface UploadedDocumentInput {
  buffer: Buffer;
  originalName: string;
}

export interface StoredFileResult {
  manuscriptFileKey: string;
  blindedFileKey: string;
  rebuttalFileKey?: string;
  fileSizeBytes: bigint;
  fileChecksum: string;
  extension: DocumentType;
  blindedChecksum?: string;
  /**
   * Set only when the blinded copy was scrubbed AND the output passed the independent verification. A stored blinded
   * file always has this value; without it the upload is refused and nothing is stored.
   */
  blindedScrubVerifiedAt?: Date;
  /** Non-fatal notices to surface to the uploader. */
  warnings: string[];
}

export class FileStorageService {
  private static getBaseDir(): string {
    // UPLOAD_BASE_DIR may be overridden at runtime (integration tests use an isolated temp directory).
    const customDir = process.env.UPLOAD_BASE_DIR || env.STORAGE_DIR;
    return path.resolve(customDir);
  }

  /**
   * Inspects buffer magic bytes to guarantee file signature integrity.
   */
  public static validateMagicBytes(buffer: Buffer): DocumentType | null {
    if (buffer.length < 4) return null;
    // PDF Magic bytes: %PDF (0x25, 0x50, 0x44, 0x46)
    if (buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46) {
      return 'pdf';
    }
    // DOCX / ZIP Magic bytes: PK\x03\x04 (0x50, 0x4B, 0x03, 0x04)
    if (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
      return 'docx';
    }
    return null;
  }

  /**
   * Validates that a ZIP buffer contains the required Office Open XML structure for Word documents.
   * Specifically checks for '[Content_Types].xml' and 'word/document.xml' in the central directory.
   */
  public static validateDocxStructure(buffer: Buffer): boolean {
    if (buffer.length < 22) return false;

    // Search for End of Central Directory (EOCD) signature: 0x06054b50 (PK\x05\x06)
    // EOCD can be within the last 65,557 bytes (22 bytes header + up to 65,535 bytes comment)
    const maxSearch = Math.min(buffer.length, 65557);
    let eocdOffset = -1;

    for (let i = buffer.length - 22; i >= buffer.length - maxSearch; i--) {
      if (
        buffer[i] === 0x50 &&
        buffer[i + 1] === 0x4b &&
        buffer[i + 2] === 0x05 &&
        buffer[i + 3] === 0x06
      ) {
        eocdOffset = i;
        break;
      }
    }

    if (eocdOffset === -1) return false;

    try {
      const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
      const cdSize = buffer.readUInt32LE(eocdOffset + 12);
      const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

      // Sanity checks on central directory bounds and entry count
      if (
        totalEntries === 0 ||
        totalEntries > 2000 || // Safety limit against header-flooding zip bombs
        cdOffset < 0 ||
        cdOffset + cdSize > buffer.length
      ) {
        return false;
      }

      let currentOffset = cdOffset;
      let hasContentTypes = false;
      let hasWordDocument = false;

      for (let entry = 0; entry < totalEntries; entry++) {
        // Central directory header signature: 0x02014b50 (PK\x01\x02)
        if (
          currentOffset + 46 > buffer.length ||
          buffer[currentOffset] !== 0x50 ||
          buffer[currentOffset + 1] !== 0x4b ||
          buffer[currentOffset + 2] !== 0x01 ||
          buffer[currentOffset + 3] !== 0x02
        ) {
          return false;
        }

        const fileNameLength = buffer.readUInt16LE(currentOffset + 28);
        const extraFieldLength = buffer.readUInt16LE(currentOffset + 30);
        const fileCommentLength = buffer.readUInt16LE(currentOffset + 32);

        if (currentOffset + 46 + fileNameLength > buffer.length) {
          return false;
        }

        const fileName = buffer.toString(
          'utf8',
          currentOffset + 46,
          currentOffset + 46 + fileNameLength,
        );

        if (fileName === '[Content_Types].xml') {
          hasContentTypes = true;
        }
        if (fileName === 'word/document.xml') {
          hasWordDocument = true;
        }

        if (hasContentTypes && hasWordDocument) {
          return true;
        }

        currentOffset += 46 + fileNameLength + extraFieldLength + fileCommentLength;
      }

      return hasContentTypes && hasWordDocument;
    } catch {
      return false;
    }
  }

  /**
   * Validates document size, magic bytes, extension, and OOXML structure.
   */
  public static validateBuffer(
    buffer: Buffer,
    originalName: string,
    maxBytes: number = MAX_MANUSCRIPT_FILE_SIZE,
  ): DocumentType {
    if (buffer.length > maxBytes) {
      throw new AppError(
        `File size exceeds the maximum limit of ${Math.floor(maxBytes / (1024 * 1024))} MB.`,
        HttpStatus.PAYLOAD_TOO_LARGE,
        ErrorCode.FILE_TOO_LARGE,
      );
    }

    const detectedType = this.validateMagicBytes(buffer);
    if (!detectedType) {
      throw new AppError(
        'File content does not match allowed signatures (PDF or DOCX required).',
        HttpStatus.BAD_REQUEST,
        ErrorCode.INVALID_FILE_TYPE,
      );
    }

    const ext = path.extname(originalName).toLowerCase().replace('.', '');
    if (detectedType === 'pdf') {
      if (ext !== 'pdf') {
        throw new AppError(
          'File extension must be .pdf for PDF documents.',
          HttpStatus.BAD_REQUEST,
          ErrorCode.INVALID_FILE_TYPE,
        );
      }
    } else if (detectedType === 'docx') {
      if (ext !== 'docx') {
        throw new AppError(
          'File extension must be .docx for DOCX documents.',
          HttpStatus.BAD_REQUEST,
          ErrorCode.INVALID_FILE_TYPE,
        );
      }

      // Verify authentic OOXML structure
      if (!this.validateDocxStructure(buffer)) {
        throw new AppError(
          'Invalid DOCX file: Archive is missing required WordprocessingML document components.',
          HttpStatus.BAD_REQUEST,
          ErrorCode.INVALID_FILE_TYPE,
        );
      }
    }

    return detectedType;
  }

  private static sha256(buffer: Buffer): string {
    return crypto.createHash('sha256').update(buffer).digest('hex');
  }

  /**
   * Saves a manuscript version to the private filesystem (outside any web root).
   *
   * Pipeline per document: validate (size, signature, extension, OOXML) → malware scan →
   * (blinded copy only) identifying-metadata scrub and verification → write under server-generated UUID keys.
   * The scrub FAILS CLOSED: if the blinded copy cannot be proven anonymous the call throws before anything is
   * written (`BlindedFileRejectedError`, 422). On any later failure, files already written by this call are removed.
   */
  public static async saveManuscript(
    paperId: string,
    versionId: string,
    manuscriptBuffer: Buffer,
    manuscriptOriginalName: string,
    blindedBuffer?: Buffer,
    blindedOriginalName?: string,
    rebuttal?: UploadedDocumentInput,
  ): Promise<StoredFileResult> {
    const manuscriptType = this.validateBuffer(manuscriptBuffer, manuscriptOriginalName);
    const manuscriptSha256 = this.sha256(manuscriptBuffer);
    await assertFileClean(manuscriptBuffer, 'manuscript');

    let blindedType: DocumentType | undefined;
    let blindedPayload: Buffer | undefined;
    let blindedSha256: string | undefined;
    let blindedScrubVerifiedAt: Date | undefined;
    const warnings: string[] = [];

    if (blindedBuffer && blindedOriginalName) {
      blindedType = this.validateBuffer(blindedBuffer, blindedOriginalName);
      const uploadedBlindedSha = this.sha256(blindedBuffer);

      // Double-blind safety invariant: Blinded manuscript MUST NOT be identical to the original
      if (manuscriptSha256 === uploadedBlindedSha) {
        throw new AppError(
          'The blinded manuscript cannot be identical to the original manuscript. Author names, affiliations, and identifying metadata must be removed.',
          HttpStatus.BAD_REQUEST,
          ErrorCode.INVALID_FILE_TYPE,
        );
      }

      await assertFileClean(blindedBuffer, 'blinded manuscript');

      // Runs in a worker thread pool, never this request-handling thread (29 Nov audit finding #1). Throws
      // BlindedFileRejectedError when the copy cannot be anonymised and verified: the upload stops here.
      const sanitized = await scrubBlindedInWorker(blindedBuffer, blindedType);
      blindedPayload = sanitized.buffer;
      blindedScrubVerifiedAt = new Date();
      blindedSha256 = this.sha256(blindedPayload);
    }

    let rebuttalType: DocumentType | undefined;
    if (rebuttal) {
      rebuttalType = this.validateBuffer(
        rebuttal.buffer,
        rebuttal.originalName,
        MAX_SUPPLEMENTARY_FILE_SIZE,
      );
      await assertFileClean(rebuttal.buffer, 'response letter');
    }

    const uniqueId = crypto.randomUUID();
    const relativeSubdir = path.join('manuscripts', paperId, versionId);
    const baseDir = this.getBaseDir();
    const targetDir = path.join(baseDir, relativeSubdir);
    await fs.promises.mkdir(targetDir, { recursive: true });

    const writtenKeys: string[] = [];
    const write = async (fileName: string, data: Buffer): Promise<string> => {
      const relativePath = path.join(relativeSubdir, fileName);
      await fs.promises.writeFile(path.join(baseDir, relativePath), data, {
        flag: 'wx',
        mode: 0o640,
      });
      writtenKeys.push(relativePath);
      return relativePath;
    };

    try {
      const manuscriptFileKey = await write(
        `manuscript-${uniqueId}.${manuscriptType}`,
        manuscriptBuffer,
      );
      const blindedFileKey =
        blindedPayload && blindedType
          ? await write(`blinded-${uniqueId}.${blindedType}`, blindedPayload)
          : '';
      const rebuttalFileKey =
        rebuttal && rebuttalType
          ? await write(`rebuttal-${uniqueId}.${rebuttalType}`, rebuttal.buffer)
          : undefined;

      return {
        manuscriptFileKey,
        blindedFileKey,
        rebuttalFileKey,
        fileSizeBytes: BigInt(manuscriptBuffer.length),
        fileChecksum: manuscriptSha256,
        extension: manuscriptType,
        blindedChecksum: blindedSha256,
        blindedScrubVerifiedAt,
        warnings,
      };
    } catch (error) {
      await this.cleanupFiles(...writtenKeys);
      throw error;
    }
  }

  /**
   * Stores the final camera-ready PDF in the `published/` area. PDF only, 25 MB maximum.
   */
  public static async saveCameraReady(
    publicationId: string,
    buffer: Buffer,
    originalName: string,
  ): Promise<{ fileKey: string; sizeBytes: number; sha256: string }> {
    const type = this.validateBuffer(buffer, originalName);
    if (type !== 'pdf') {
      throw new AppError(
        'The camera-ready publication file must be a PDF.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.INVALID_FILE_TYPE,
      );
    }
    await assertFileClean(buffer, 'camera-ready PDF');

    const relativeSubdir = path.join('published', publicationId);
    const baseDir = this.getBaseDir();
    await fs.promises.mkdir(path.join(baseDir, relativeSubdir), { recursive: true });
    const fileKey = path.join(relativeSubdir, `camera-ready-${crypto.randomUUID()}.pdf`);
    await fs.promises.writeFile(path.join(baseDir, fileKey), buffer, { flag: 'wx', mode: 0o640 });

    return { fileKey, sizeBytes: buffer.length, sha256: this.sha256(buffer) };
  }

  /**
   * Stores an issue cover (PNG or JPEG only, judged by its content) under `covers/<issueId>/` with a server-generated
   * name, in private storage like every other upload.
   */
  public static async saveIssueCover(
    issueId: string,
    buffer: Buffer,
  ): Promise<{ fileKey: string; sizeBytes: number; sha256: string }> {
    if (buffer.length > MAX_COVER_SIZE) {
      throw new AppError(
        'The cover image exceeds the 5 MB limit.',
        HttpStatus.PAYLOAD_TOO_LARGE,
        ErrorCode.FILE_TOO_LARGE,
      );
    }
    const type = this.imageType(buffer);
    if (!type) {
      throw new AppError(
        'The cover must be a PNG or JPEG image.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.INVALID_FILE_TYPE,
      );
    }
    await assertFileClean(buffer, 'issue cover');
    const relativeSubdir = path.join('covers', issueId);
    const baseDir = this.getBaseDir();
    await fs.promises.mkdir(path.join(baseDir, relativeSubdir), { recursive: true });
    const fileKey = path.join(relativeSubdir, `cover-${crypto.randomUUID()}.${type}`);
    await fs.promises.writeFile(path.join(baseDir, fileKey), buffer, { flag: 'wx', mode: 0o640 });
    return { fileKey, sizeBytes: buffer.length, sha256: this.sha256(buffer) };
  }

  /** "png" or "jpg" by magic bytes, otherwise null. */
  public static imageType(buffer: Buffer): 'png' | 'jpg' | null {
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (buffer.length > png.length && png.every((byte, i) => buffer[i] === byte)) return 'png';
    if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return 'jpg';
    }
    return null;
  }

  /**
   * Checks a profile photo (JPG, PNG or WebP by content, never by name; malware scan) and removes its location and
   * camera data, WITHOUT storing it.
   */
  public static async inspectPhoto(
    buffer: Buffer,
  ): Promise<{ type: 'jpg' | 'png' | 'webp'; picture: Buffer }> {
    const isWebp =
      buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP';
    const type = isWebp ? 'webp' : this.imageType(buffer);
    if (!type) {
      throw new AppError(
        'The profile photo must be a JPG, PNG or WebP image.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.INVALID_FILE_TYPE,
      );
    }
    await assertFileClean(buffer, 'profile photo');
    const picture = stripImageMetadata(buffer, type);
    if (!picture) {
      throw new AppError(
        'The profile photo file is damaged. Please choose another image.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.INVALID_FILE_TYPE,
      );
    }
    return { type, picture };
  }

  /** Writes an inspected photo to private storage under `subdir` with a server-generated name. */
  public static async savePhoto(
    subdir: string,
    photo: { type: string; picture: Buffer },
  ): Promise<string> {
    const baseDir = this.getBaseDir();
    await fs.promises.mkdir(path.join(baseDir, subdir), { recursive: true });
    const fileKey = path.join(subdir, `${crypto.randomUUID()}.${photo.type}`);
    await fs.promises.writeFile(path.join(baseDir, fileKey), photo.picture, {
      flag: 'wx',
      mode: 0o640,
    });
    return fileKey;
  }

  /** A reviewer account's profile photo. */
  public static async saveReviewerPhoto(buffer: Buffer): Promise<string> {
    return this.savePhoto('reviewer-photos', await this.inspectPhoto(buffer));
  }

  /**
   * Validates and malware-scans an applicant's CV WITHOUT storing it. Callers run this for every submission before any
   * duplicate check, so the answer to a valid-looking request never depends on whether the e-mail address is known.
   */
  public static async inspectApplicationCv(
    buffer: Buffer,
    originalName: string,
    maxBytes: number,
  ): Promise<{ type: DocumentType; sizeBytes: number; sha256: string }> {
    const type = this.validateBuffer(buffer, originalName, maxBytes);
    await assertFileClean(buffer, 'application CV');
    return { type, sizeBytes: buffer.length, sha256: this.sha256(buffer) };
  }

  /** Writes an already-inspected CV to private storage under `applications/<id>/` with a server-generated name. */
  public static async saveApplicationCv(
    applicationId: string,
    buffer: Buffer,
    type: DocumentType,
  ): Promise<{ fileKey: string }> {
    const relativeSubdir = path.join('applications', applicationId);
    const baseDir = this.getBaseDir();
    await fs.promises.mkdir(path.join(baseDir, relativeSubdir), { recursive: true });
    const fileKey = path.join(relativeSubdir, `cv-${crypto.randomUUID()}.${type}`);
    await fs.promises.writeFile(path.join(baseDir, fileKey), buffer, { flag: 'wx', mode: 0o640 });
    return { fileKey };
  }

  /** Removes everything stored for an application (used when an insert loses a race or fails). */
  public static async removeApplicationFiles(applicationId: string): Promise<void> {
    try {
      const dir = this.getAbsolutePath(path.join('applications', applicationId));
      await fs.promises.rm(dir, { recursive: true, force: true });
    } catch (err) {
      console.error('Failed to remove application files:', applicationId, err);
    }
  }

  /**
   * Validates a supplementary upload: PDF (full magic-byte + no-structure-check) or a bare ZIP (the same
   * PK\x03\x04 signature DOCX uses, WITHOUT the DOCX-specific OOXML structure requirement — docs/CONFERENCE_DESIGN.md
   * §1.8/§0.I). The file is never extracted, parsed or rendered beyond this signature check and the malware scan.
   */
  public static validateSupplementaryBuffer(
    buffer: Buffer,
    originalName: string,
    maxBytes: number = MAX_SUPPLEMENTARY_FILE_SIZE,
  ): 'pdf' | 'zip' {
    if (buffer.length > maxBytes) {
      throw new AppError(
        `File size exceeds the maximum limit of ${Math.floor(maxBytes / (1024 * 1024))} MB.`,
        HttpStatus.PAYLOAD_TOO_LARGE,
        ErrorCode.FILE_TOO_LARGE,
      );
    }
    const detected = this.validateMagicBytes(buffer);
    if (!detected) {
      throw new AppError(
        'File content does not match allowed signatures (PDF or ZIP required).',
        HttpStatus.BAD_REQUEST,
        ErrorCode.INVALID_FILE_TYPE,
      );
    }
    const ext = path.extname(originalName).toLowerCase().replace('.', '');
    if (detected === 'pdf') {
      if (ext !== 'pdf') {
        throw new AppError(
          'File extension must be .pdf for PDF documents.',
          HttpStatus.BAD_REQUEST,
          ErrorCode.INVALID_FILE_TYPE,
        );
      }
      return 'pdf';
    }
    if (ext !== 'zip') {
      throw new AppError(
        'File extension must be .zip for ZIP archives.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.INVALID_FILE_TYPE,
      );
    }
    return 'zip';
  }

  /** Writes a supplementary file under `supplementary/<paperId>/<versionId>/` with a server-generated name. */
  public static async saveSupplementaryFile(
    paperId: string,
    versionId: string,
    buffer: Buffer,
    originalName: string,
  ): Promise<{ fileKey: string; sizeBytes: number; sha256: string; type: 'pdf' | 'zip' }> {
    const type = this.validateSupplementaryBuffer(buffer, originalName);
    await assertFileClean(buffer, 'supplementary file');
    const relativeSubdir = path.join('supplementary', paperId, versionId);
    const baseDir = this.getBaseDir();
    await fs.promises.mkdir(path.join(baseDir, relativeSubdir), { recursive: true });
    const fileKey = path.join(relativeSubdir, `supp-${crypto.randomUUID()}.${type}`);
    await fs.promises.writeFile(path.join(baseDir, fileKey), buffer, { flag: 'wx', mode: 0o640 });
    return { fileKey, sizeBytes: buffer.length, sha256: this.sha256(buffer), type };
  }

  /**
   * Stores a conference file (CFP, guidelines, template) under `conferences/<conferenceId>/`. CALL_FOR_PAPERS,
   * GUIDELINES and OTHER are PDF only; TEMPLATE may also be DOCX (the only other format with a real structure
   * check today — docs/CONFERENCE_DESIGN.md §4, templates decision).
   */
  public static async saveConferenceFile(
    conferenceId: string,
    kind: 'CALL_FOR_PAPERS' | 'GUIDELINES' | 'TEMPLATE' | 'OTHER',
    buffer: Buffer,
    originalName: string,
  ): Promise<{ fileKey: string; sizeBytes: number; sha256: string; contentType: string }> {
    const type = this.validateBuffer(buffer, originalName, MAX_SUPPLEMENTARY_FILE_SIZE);
    if (type === 'docx' && kind !== 'TEMPLATE') {
      throw new AppError(
        'Only a template may be a DOCX file; the call for papers, guidelines and other files must be PDF.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.INVALID_FILE_TYPE,
      );
    }
    await assertFileClean(buffer, 'conference file');
    const relativeSubdir = path.join('conferences', conferenceId);
    const baseDir = this.getBaseDir();
    await fs.promises.mkdir(path.join(baseDir, relativeSubdir), { recursive: true });
    const fileKey = path.join(
      relativeSubdir,
      `${kind.toLowerCase()}-${crypto.randomUUID()}.${type}`,
    );
    await fs.promises.writeFile(path.join(baseDir, fileKey), buffer, { flag: 'wx', mode: 0o640 });
    const contentType =
      type === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    return { fileKey, sizeBytes: buffer.length, sha256: this.sha256(buffer), contentType };
  }

  /**
   * Resolves absolute path from relative storage key, preventing directory traversal.
   */
  public static getAbsolutePath(fileKey: string): string {
    const baseDir = this.getBaseDir();
    const resolved = path.resolve(baseDir, fileKey);
    const relative = path.relative(baseDir, resolved);
    if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error('PATH_TRAVERSAL_DETECTED');
    }
    return resolved;
  }

  /**
   * Cleans up file artifacts from storage on failure.
   */
  public static async cleanupFiles(...fileKeys: (string | undefined | null)[]): Promise<void> {
    for (const key of fileKeys) {
      if (!key) continue;
      try {
        const fullPath = this.getAbsolutePath(key);
        await fs.promises.unlink(fullPath).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== 'ENOENT') throw err;
        });
      } catch (err) {
        console.error('Failed to clean up file:', key, err);
      }
    }
  }
}

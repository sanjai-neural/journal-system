import JSZip from 'jszip';
import {
  EncryptedPDFError,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRef,
  PDFStream,
  type PDFObject,
} from 'pdf-lib';
import { env } from '../../config/env.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';

/** Why a blinded manuscript could not be anonymised. Only these coarse categories are ever logged or audited. */
export type BlindedRejectionReason =
  'ENCRYPTED' | 'CORRUPT' | 'TIMEOUT' | 'TOO_LARGE' | 'NOT_VERIFIED' | 'EMPTY';

const ADVICE =
  'Export it again without document properties (author, company, comments, tracked changes), or print it to a new, flattened PDF, and upload it again.';

/** Fixed, safe wording: never contains file content, file names or library error text. */
const MESSAGES: Record<BlindedRejectionReason, string> = {
  ENCRYPTED:
    'Your blinded manuscript could not be anonymised and was not saved, because the PDF is password-protected or encrypted. Remove the protection (for example by printing it to a new PDF) and upload it again.',
  CORRUPT: `Your blinded manuscript could not be anonymised and was not saved, because the file could not be read. ${ADVICE}`,
  TIMEOUT: `Your blinded manuscript could not be anonymised in the time allowed and was not saved. ${ADVICE}`,
  TOO_LARGE: `Your blinded manuscript could not be anonymised and was not saved, because it expands beyond the permitted size. ${ADVICE}`,
  NOT_VERIFIED: `Your blinded manuscript could not be anonymised and was not saved, because we could not confirm that author information was removed. ${ADVICE}`,
  EMPTY: `Your blinded manuscript could not be anonymised and was not saved, because the anonymised copy was empty. ${ADVICE}`,
};

/**
 * Raised whenever the blinded copy cannot be proven anonymous. The upload is refused (422) and nothing is stored.
 * Rule 8 (double-blind): there is deliberately no way to obtain the original bytes from a failed scrub.
 */
export class BlindedFileRejectedError extends AppError {
  public readonly reason: BlindedRejectionReason;

  constructor(reason: BlindedRejectionReason) {
    super(
      MESSAGES[reason],
      HttpStatus.UNPROCESSABLE_ENTITY,
      ErrorCode.BLINDED_FILE_NOT_ANONYMISABLE,
    );
    this.reason = reason;
  }
}

export interface SanitizeResult {
  /** The anonymised, independently verified bytes. Never the uploaded original. */
  buffer: Buffer;
}

const MAX_DOCX_ENTRY_BYTES = 60 * 1024 * 1024; // zip-bomb guard per entry
const MAX_DOCX_TOTAL_BYTES = 200 * 1024 * 1024;

const PDF_INFO_KEEP = new Set(['Title', 'CreationDate', 'ModDate', 'Trapped']);
const ANONYMOUS = 'Anonymous';

/** Matches an element by its local name, whatever namespace prefix the producer chose. */
const elementPattern = (localName: string): RegExp =>
  new RegExp(
    `(<(?:[\\w.-]+:)?${localName}(?:\\s[^>]*)?>)[\\s\\S]*?(</(?:[\\w.-]+:)?${localName}>)`,
    'g',
  );

/** Blanks the text content of every `<tag ...>content</tag>` element. */
const blankElement = (xml: string, localName: string): string =>
  xml.replace(elementPattern(localName), '$1$2');

/** True when an element with this local name still holds visible text. */
const hasText = (xml: string, localName: string): boolean =>
  new RegExp(`<(?:[\\w.-]+:)?${localName}(?:\\s[^>]*)?>[^<]*[^<\\s][^<]*</`).test(xml);

/**
 * pdf-lib is compiled to ES5, where subclassing `Error` breaks `instanceof`, so its `EncryptedPDFError` cannot be
 * recognised by class alone; its message is the stable signal.
 */
const isEncryptedPdfError = (error: unknown): boolean =>
  error instanceof EncryptedPDFError ||
  (error instanceof Error && /\bis encrypted\b/i.test(error.message));

const withTimeout = async <T>(work: Promise<T>, ms: number): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new BlindedFileRejectedError('TIMEOUT')), ms);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

/**
 * Removes identifying metadata from the *blinded* copy of a manuscript (Rule 8) and PROVES it did.
 *
 * Fail closed: the only outcomes are an anonymised, independently verified buffer, or a thrown
 * {@link BlindedFileRejectedError}. The uploaded bytes are never returned.
 *
 * The author still has to attest that the visible content is anonymous; hidden metadata (author, company,
 * last-modified-by, tracked-change and comment authors, XMP packets, thumbnails, leftover objects) is what is scrubbed.
 */
export class FileSanitizerService {
  public static async scrubBlinded(
    buffer: Buffer,
    type: 'pdf' | 'docx',
    options: { timeoutMs?: number } = {},
  ): Promise<SanitizeResult> {
    try {
      const output = await withTimeout(
        this.scrubAndVerify(buffer, type),
        options.timeoutMs ?? env.BLIND_SCRUB_TIMEOUT_MS,
      );
      return { buffer: output };
    } catch (error) {
      const rejection = error instanceof BlindedFileRejectedError ? error : this.classify(error);
      // Only the category is logged: never the file name, its contents or the library's own message.
      console.warn(`Blinded ${type.toUpperCase()} refused (${rejection.reason}).`);
      throw rejection;
    }
  }

  private static classify(error: unknown): BlindedFileRejectedError {
    if (isEncryptedPdfError(error)) return new BlindedFileRejectedError('ENCRYPTED');
    return new BlindedFileRejectedError('NOT_VERIFIED');
  }

  private static async scrubAndVerify(buffer: Buffer, type: 'pdf' | 'docx'): Promise<Buffer> {
    const output = type === 'docx' ? await this.scrubDocx(buffer) : await this.scrubPdf(buffer);
    if (!output || output.length === 0) throw new BlindedFileRejectedError('EMPTY');
    if (type === 'docx') await this.verifyDocx(output);
    else await this.verifyPdf(output);
    return output;
  }

  // ---------------------------------------------------------------- DOCX

  public static async scrubDocx(buffer: Buffer): Promise<Buffer> {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(buffer);
    } catch {
      throw new BlindedFileRejectedError('CORRUPT');
    }

    let total = 0;
    zip.forEach((_path, entry) => {
      const size = (entry as unknown as { _data?: { uncompressedSize?: number } })._data
        ?.uncompressedSize;
      if (typeof size === 'number') {
        total += size;
        if (size > MAX_DOCX_ENTRY_BYTES || total > MAX_DOCX_TOTAL_BYTES) {
          throw new BlindedFileRejectedError('TOO_LARGE');
        }
      }
    });

    const rewrite = async (path: string, transform: (xml: string) => string): Promise<void> => {
      const file = zip.file(path);
      if (!file) return;
      const xml = await file.async('string');
      zip.file(path, transform(xml));
    };

    await rewrite('docProps/core.xml', (xml) =>
      ['creator', 'lastModifiedBy', 'description'].reduce(blankElement, xml),
    );
    await rewrite('docProps/app.xml', (xml) => ['Company', 'Manager'].reduce(blankElement, xml));
    await rewrite('docProps/custom.xml', (xml) => blankElement(xml, 'lpwstr'));

    // Tracked-change, comment and "people" authorship inside every document part (any depth, any prefix).
    const wordParts: string[] = [];
    zip.forEach((path) => {
      if (/^word\/.+\.xml$/.test(path)) wordParts.push(path);
    });
    for (const part of wordParts) {
      await rewrite(part, (xml) =>
        xml
          .replace(/(\s[\w.-]+:author=)(?:"[^"]*"|'[^']*')/g, `$1"${ANONYMOUS}"`)
          .replace(/(\s[\w.-]+:(?:initials|userId)=)(?:"[^"]*"|'[^']*')/g, '$1""'),
      );
    }

    // Embedded thumbnail is a rendering of page 1 (frequently shows the author block).
    zip.forEach((path) => {
      if (/^docProps\/thumbnail\.[a-z]+$/i.test(path)) zip.remove(path);
    });
    await rewrite('_rels/.rels', (xml) =>
      xml.replace(/<Relationship\b[^>]*thumbnail[^>]*\/>/gi, ''),
    );

    return zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
  }

  /**
   * Independent check of the scrub OUTPUT (it shares no code path with the scrub itself, so a scrub bug cannot
   * vouch for itself). Anything that still looks identifying makes the upload fail.
   */
  public static async verifyDocx(output: Buffer): Promise<void> {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(output);
    } catch {
      throw new BlindedFileRejectedError('NOT_VERIFIED');
    }
    const fail = (): never => {
      throw new BlindedFileRejectedError('NOT_VERIFIED');
    };
    const text = async (path: string): Promise<string | null> => {
      const file = zip.file(path);
      return file ? file.async('string') : null;
    };

    // A scrubbed file must still be a Word document.
    if (!zip.file('[Content_Types].xml') || !zip.file('word/document.xml')) fail();

    const core = await text('docProps/core.xml');
    if (core && ['creator', 'lastModifiedBy', 'description'].some((t) => hasText(core, t))) fail();
    const app = await text('docProps/app.xml');
    if (app && ['Company', 'Manager'].some((t) => hasText(app, t))) fail();
    const custom = await text('docProps/custom.xml');
    if (custom && hasText(custom, 'lpwstr')) fail();

    const paths: string[] = [];
    zip.forEach((path) => paths.push(path));
    if (paths.some((p) => /^docProps\/thumbnail\./i.test(p))) fail();
    const rels = await text('_rels/.rels');
    if (rels && /thumbnail/i.test(rels)) fail();

    for (const path of paths.filter((p) => /^word\/.+\.xml$/.test(p))) {
      const xml = (await text(path)) ?? '';
      for (const m of xml.matchAll(/\s[\w.-]+:author=(?:"([^"]*)"|'([^']*)')/g)) {
        if ((m[1] ?? m[2]) !== ANONYMOUS) fail();
      }
      if (/\s[\w.-]+:(?:initials|userId)=(?:"[^"]+"|'[^']+')/.test(xml)) fail();
    }
  }

  // ----------------------------------------------------------------- PDF

  public static async scrubPdf(buffer: Buffer): Promise<Buffer> {
    let doc: PDFDocument;
    try {
      doc = await PDFDocument.load(buffer, { updateMetadata: false });
    } catch (error) {
      throw new BlindedFileRejectedError(isEncryptedPdfError(error) ? 'ENCRYPTED' : 'CORRUPT');
    }

    // Document information dictionary: drop everything except neutral technical fields.
    const infoRef = doc.context.trailerInfo.Info;
    const info = infoRef ? doc.context.lookup(infoRef, PDFDict) : undefined;
    if (info) {
      for (const key of [...info.keys()]) {
        if (!PDF_INFO_KEEP.has(key.decodeText())) info.delete(key);
      }
    }

    // Annotation author field (/T) on comments and markups.
    for (const page of doc.getPages()) {
      const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
      if (!annots) continue;
      for (let i = 0; i < annots.size(); i++) {
        const annot = annots.lookupMaybe(i, PDFDict);
        annot?.delete(PDFName.of('T'));
      }
    }

    // XMP packets (catalog, pages, images, forms, fonts) are unlinked, then every object that is no longer reachable
    // is dropped: pdf-lib would otherwise write the orphaned XMP stream, and old object streams, back out.
    this.unlinkMetadataAndPrune(doc);

    const saved = await doc.save({ useObjectStreams: false });
    return Buffer.from(saved);
  }

  private static unlinkMetadataAndPrune(doc: PDFDocument): void {
    const { context } = doc;
    const reachable = new Set<string>();
    const stack: PDFObject[] = [];
    const { Root, Info } = context.trailerInfo;
    if (Root) stack.push(Root);
    if (Info) stack.push(Info);

    while (stack.length > 0) {
      const object = stack.pop() as PDFObject;
      if (object instanceof PDFRef) {
        if (reachable.has(object.tag)) continue;
        reachable.add(object.tag);
        const target = context.lookup(object);
        if (target) stack.push(target);
      } else if (object instanceof PDFDict) {
        object.delete(PDFName.of('Metadata'));
        for (const [, value] of object.entries()) stack.push(value);
      } else if (object instanceof PDFArray) {
        for (const value of object.asArray()) stack.push(value);
      } else if (object instanceof PDFStream) {
        stack.push(object.dict);
      }
    }

    for (const [ref] of context.enumerateIndirectObjects()) {
      if (!reachable.has(ref.tag)) context.delete(ref);
    }
  }

  /** Independent check of the scrub output, as for DOCX. */
  public static async verifyPdf(output: Buffer): Promise<void> {
    const fail = (): never => {
      throw new BlindedFileRejectedError('NOT_VERIFIED');
    };
    // Raw bytes: no XMP packet and no author key may remain anywhere in the file, linked or not.
    const raw = output.toString('latin1');
    if (/xmpmeta/i.test(raw) || raw.includes('/Author')) fail();

    let doc: PDFDocument;
    try {
      doc = await PDFDocument.load(output, { updateMetadata: false });
    } catch {
      return fail();
    }
    if (doc.getPageCount() < 1) fail();
    if (doc.catalog.has(PDFName.of('Metadata'))) fail();
    const infoRef = doc.context.trailerInfo.Info;
    const info = infoRef ? doc.context.lookup(infoRef, PDFDict) : undefined;
    if (info && info.keys().some((key) => !PDF_INFO_KEEP.has(key.decodeText()))) fail();
    for (const page of doc.getPages()) {
      const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
      if (!annots) continue;
      for (let i = 0; i < annots.size(); i++) {
        if (annots.lookupMaybe(i, PDFDict)?.has(PDFName.of('T'))) fail();
      }
    }
  }
}

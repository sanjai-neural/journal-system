import JSZip from 'jszip';
import { PDFArray, PDFDict, PDFDocument, PDFName } from 'pdf-lib';

export interface SanitizeResult {
  buffer: Buffer;
  /** True when identifying metadata was removed from the document. */
  scrubbed: boolean;
  warnings: string[];
}

const MAX_DOCX_ENTRY_BYTES = 60 * 1024 * 1024; // zip-bomb guard per entry
const MAX_DOCX_TOTAL_BYTES = 200 * 1024 * 1024;

const PDF_INFO_KEEP = new Set(['Title', 'CreationDate', 'ModDate', 'Trapped']);

/** Blanks the text content of every `<tag ...>content</tag>` element. */
const blankElement = (xml: string, tag: string): string =>
  xml.replace(new RegExp(`(<${tag}(?:\\s[^>]*)?>)[\\s\\S]*?(</${tag}>)`, 'g'), '$1$2');

/**
 * Removes identifying metadata from the *blinded* copy of a manuscript (Rule 8).
 *
 * The author still has to attest that the visible content is anonymous, but hidden metadata
 * (author/company/last-modified-by, tracked-change authors, comment authors, XMP packets,
 * embedded thumbnails of page 1) routinely leaks identity and is scrubbed automatically.
 */
export class FileSanitizerService {
  public static async scrubBlinded(buffer: Buffer, type: 'pdf' | 'docx'): Promise<SanitizeResult> {
    try {
      const scrubbed = type === 'docx' ? await this.scrubDocx(buffer) : await this.scrubPdf(buffer);
      return { buffer: scrubbed, scrubbed: true, warnings: [] };
    } catch (error) {
      console.warn(
        `Blinded ${type.toUpperCase()} metadata scrub failed; storing original bytes:`,
        error instanceof Error ? error.message : error,
      );
      return {
        buffer,
        scrubbed: false,
        warnings: [
          `Hidden document metadata could not be removed automatically from the blinded ${type.toUpperCase()}. ` +
            'Please clear author information from the file properties before submission.',
        ],
      };
    }
  }

  public static async scrubDocx(buffer: Buffer): Promise<Buffer> {
    const zip = await JSZip.loadAsync(buffer);

    let total = 0;
    zip.forEach((_path, entry) => {
      const size = (entry as unknown as { _data?: { uncompressedSize?: number } })._data
        ?.uncompressedSize;
      if (typeof size === 'number') {
        total += size;
        if (size > MAX_DOCX_ENTRY_BYTES || total > MAX_DOCX_TOTAL_BYTES) {
          throw new Error('DOCX archive expands beyond the permitted size.');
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
      ['dc:creator', 'cp:lastModifiedBy', 'dc:description'].reduce(blankElement, xml),
    );
    await rewrite('docProps/app.xml', (xml) => ['Company', 'Manager'].reduce(blankElement, xml));
    await rewrite('docProps/custom.xml', (xml) => blankElement(xml, 'vt:lpwstr'));

    // Tracked-change / comment authorship inside the document parts.
    const wordParts: string[] = [];
    zip.forEach((path) => {
      if (/^word\/[^/]+\.xml$/.test(path)) wordParts.push(path);
    });
    for (const part of wordParts) {
      await rewrite(part, (xml) =>
        xml
          .replace(/(\s(?:w|w14|w15):author=")[^"]*(")/g, '$1Anonymous$2')
          .replace(/(\s(?:w|w14|w15):initials=")[^"]*(")/g, '$1$2')
          .replace(/(\sw15:userId=")[^"]*(")/g, '$1$2'),
      );
    }

    // Embedded thumbnail is a rendering of page 1 (frequently shows the author block).
    zip.forEach((path) => {
      if (/^docProps\/thumbnail\.[a-z]+$/i.test(path)) zip.remove(path);
    });
    await rewrite('_rels/.rels', (xml) =>
      xml.replace(/<Relationship\b[^>]*thumbnail[^>]*\/>/gi, ''),
    );

    const output = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
    return output;
  }

  public static async scrubPdf(buffer: Buffer): Promise<Buffer> {
    const doc = await PDFDocument.load(buffer, { updateMetadata: false });

    // Document information dictionary: drop everything except neutral technical fields.
    const infoRef = doc.context.trailerInfo.Info;
    const info = infoRef ? doc.context.lookup(infoRef, PDFDict) : undefined;
    if (info) {
      for (const key of [...info.keys()]) {
        if (!PDF_INFO_KEEP.has(key.decodeText())) info.delete(key);
      }
    }

    // XMP metadata packet (can duplicate author/creator tool information).
    doc.catalog.delete(PDFName.of('Metadata'));

    // Annotation author field (/T) on comments and markups.
    for (const page of doc.getPages()) {
      const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
      if (!annots) continue;
      for (let i = 0; i < annots.size(); i++) {
        const annot = annots.lookupMaybe(i, PDFDict);
        annot?.delete(PDFName.of('T'));
      }
    }

    const saved = await doc.save({ useObjectStreams: false });
    return Buffer.from(saved);
  }
}

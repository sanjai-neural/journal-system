import zlib from 'node:zlib';

/**
 * Raw content streams, inflated. Useful for scanning non-text parts of a PDF; text drawn with the bundled Unicode fonts
 * is stored as glyph ids, so read it with `extractPdf` instead.
 */
export const inflatedStreams = (buffer: Buffer): string =>
  [...buffer.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)]
    .map((m) => {
      const raw = Buffer.from(m[1], 'latin1');
      try {
        return zlib.inflateSync(raw).toString('latin1');
      } catch {
        return raw.toString('latin1');
      }
    })
    .join('\n');

export interface ExtractedPdf {
  pageCount: number;
  /** One entry per drawn text run, in page order. */
  runs: string[];
  /** All runs joined by single spaces: wrapped lines read as the original sentence. */
  text: string;
  /** Document information dictionary (Title, Author, ...). */
  info: Record<string, unknown>;
}

/**
 * Reads the text a person would see, the way a PDF reader does (through the font's ToUnicode map), so assertions are about
 * real characters, and negative assertions ("must not contain a name") cannot pass vacuously on glyph ids.
 */
export async function extractPdf(buffer: Buffer): Promise<ExtractedPdf> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useSystemFonts: false,
    verbosity: 0,
  }).promise;
  const runs: string[] = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const content = await (await doc.getPage(i)).getTextContent();
    for (const item of content.items) if ('str' in item && item.str !== '') runs.push(item.str);
  }
  const meta = await doc.getMetadata();
  const result = {
    pageCount: doc.numPages,
    runs,
    text: runs.join(' '),
    info: (meta.info ?? {}) as Record<string, unknown>,
  };
  await (doc as unknown as { destroy?: () => Promise<void> }).destroy?.();
  return result;
}

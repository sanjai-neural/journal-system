import zlib from 'node:zlib';

/**
 * pdf-lib deflates page content and stores standard-font text as hex strings. This inflates every stream and decodes
 * those strings, so assertions run against what a reader would actually see (and cannot pass vacuously on compressed bytes).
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

/** The readable text lines of a pdf-lib document built with the standard fonts, one entry per drawn text run. */
export const pdfTextRuns = (buffer: Buffer): string[] =>
  [...inflatedStreams(buffer).matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map((m) =>
    Buffer.from(m[1], 'hex').toString('latin1'),
  );

export const pdfText = (buffer: Buffer): string => pdfTextRuns(buffer).join('\n');

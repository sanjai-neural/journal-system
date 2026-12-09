/**
 * Reads the text a person would see in a downloaded PDF, the way a PDF reader does (through the font's
 * ToUnicode map), so a negative assertion ("the peer's comment must not appear") cannot pass vacuously on
 * undecoded glyph ids. Mirrors apps/api/tests/helpers/pdf.ts for the same reason, for e2e specs.
 */
export async function extractPdfText(buffer: Buffer): Promise<string> {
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
  await (doc as unknown as { destroy?: () => Promise<void> }).destroy?.();
  return runs.join(' ');
}

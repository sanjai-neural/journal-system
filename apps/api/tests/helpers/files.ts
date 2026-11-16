import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';

/** Builds a structurally valid PDF whose bytes are unique per `label`. */
export async function samplePdf(
  label = 'Sample manuscript',
  options: { author?: string } = {},
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 300]);
  page.drawText(label.slice(0, 80), { x: 20, y: 150, size: 12 });
  if (options.author) {
    doc.setAuthor(options.author);
    doc.setCreator(options.author);
    doc.setProducer(`Producer of ${options.author}`);
  }
  return Buffer.from(await doc.save());
}

/** Builds a minimal but valid .docx package with identifying document properties. */
export async function sampleDocx(
  label = 'Sample manuscript',
  options: { creator?: string; company?: string; commentAuthor?: string } = {},
): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/></Relationships>',
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:ins w:id="1" w:author="${options.commentAuthor ?? 'Reviewer Person'}" w:date="2026-01-01T00:00:00Z"><w:r><w:t>${label}</w:t></w:r></w:ins></w:p></w:body></w:document>`,
  );
  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${label}</dc:title><dc:creator>${options.creator ?? 'Dr. Identifiable Author'}</dc:creator><cp:lastModifiedBy>${options.creator ?? 'Dr. Identifiable Author'}</cp:lastModifiedBy></cp:coreProperties>`,
  );
  zip.file(
    'docProps/app.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Company>${options.company ?? 'Secret University'}</Company></Properties>`,
  );
  zip.file('docProps/thumbnail.jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** A Windows PE header disguised with a .pdf name — must be rejected by signature checks. */
export function fakeExecutable(): Buffer {
  return Buffer.concat([Buffer.from('MZ'), Buffer.alloc(2048, 0x90)]);
}

/** A ZIP archive that is NOT an Office document (no word/document.xml). */
export async function plainZip(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('hello.txt', 'not a word document');
  return zip.generateAsync({ type: 'nodebuffer' });
}

/** Reads one entry out of a .docx buffer as text. */
export async function readDocxEntry(buffer: Buffer, entry: string): Promise<string | null> {
  const zip = await JSZip.loadAsync(buffer);
  const file = zip.file(entry);
  return file ? file.async('string') : null;
}

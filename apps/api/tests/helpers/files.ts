import JSZip from 'jszip';
import { PDFDocument, PDFHexString, PDFName, PDFString } from 'pdf-lib';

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

// ---------------------------------------------------------------------------
// Fixtures for the blinded-copy anonymisation (fail-closed) tests
// ---------------------------------------------------------------------------

/** A name that must never survive in a blinded file, anywhere in its bytes. */
export const HIDDEN_NAME = 'Zebediah Identifiable';

const xmpPacket = (name: string): string =>
  `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator><rdf:Seq><rdf:li>${name}</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

/**
 * A PDF that names its author in every place a PDF can: Info (Author, Creator, Producer, Subject), the catalog XMP
 * packet, a second XMP packet on the page, and the author field of an annotation.
 */
export async function pdfWithHiddenIdentity(
  name = HIDDEN_NAME,
  label = 'Hidden identity',
  options: { objectStreams?: boolean } = {},
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  page.drawText(label.slice(0, 60), { x: 10, y: 100, size: 12 });
  doc.setAuthor(name);
  doc.setCreator(name);
  doc.setProducer(`Producer of ${name}`);
  doc.setSubject(`Subject by ${name}`);
  const packet = (): ReturnType<typeof doc.context.register> =>
    doc.context.register(doc.context.stream(xmpPacket(name), { Type: 'Metadata', Subtype: 'XML' }));
  doc.catalog.set(PDFName.of('Metadata'), packet());
  page.node.set(PDFName.of('Metadata'), packet());
  const annotation = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Text',
    Rect: [10, 10, 30, 30],
    Contents: PDFString.of('a note'),
    T: PDFString.of(name),
  });
  page.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(annotation)]));
  return Buffer.from(await doc.save({ useObjectStreams: options.objectStreams ?? false }));
}

/** A PDF whose trailer declares encryption (the scrub cannot read it, so it must be refused). */
export async function encryptedPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([200, 200]);
  doc.context.trailerInfo.Encrypt = doc.context.register(
    doc.context.obj({
      Filter: 'Standard',
      V: 1,
      R: 2,
      Length: 40,
      P: -4,
      O: PDFHexString.of('00'.repeat(32)),
      U: PDFHexString.of('00'.repeat(32)),
    }),
  );
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

/** Starts like a PDF (passes the signature check) but is not one. */
export function corruptPdf(): Buffer {
  return Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(4096, 0x41)]);
}

/** A well-formed .docx that names its author in every place Word does, including other namespace prefixes and quotes. */
export async function docxWithHiddenIdentity(name = HIDDEN_NAME, label = 'Hidden identity') {
  const zip = new JSZip();
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  zip.file(
    '[Content_Types].xml',
    `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  );
  zip.file(
    '_rels/.rels',
    `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/></Relationships>`,
  );
  const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  zip.file(
    'word/document.xml',
    `${xml}<w:document ${w}><w:body><w:p><w:ins w:id="1" w:author="${name}" w:date="2026-01-01T00:00:00Z"><w:r><w:t>${label}</w:t></w:r></w:ins><w:del w:id="2" w:author='${name}'><w:r><w:delText>old</w:delText></w:r></w:del></w:p></w:body></w:document>`,
  );
  zip.file(
    'word/comments.xml',
    `${xml}<w:comments ${w}><w:comment w:id="0" w:author="${name}" w:initials="ZI"><w:p><w:r><w:t>note</w:t></w:r></w:p></w:comment></w:comments>`,
  );
  zip.file(
    'word/people.xml',
    `${xml}<w15:people xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w15:person w15:author="${name}"><w15:presenceInfo w15:providerId="Windows Live" w15:userId="0123456789abcdef"/></w15:person></w15:people>`,
  );
  zip.file(
    'word/glossary/document.xml',
    `${xml}<w:glossaryDocument ${w}><w:ins w:id="9" w:author="${name}"/></w:glossaryDocument>`,
  );
  zip.file(
    'docProps/core.xml',
    `${xml}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:x="http://purl.org/dc/elements/1.1/"><dc:title>${label}</dc:title><x:creator>${name}</x:creator><cp:lastModifiedBy>${name}</cp:lastModifiedBy><dc:description>by ${name}</dc:description></cp:coreProperties>`,
  );
  zip.file(
    'docProps/app.xml',
    `${xml}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Company>${name} University</Company><Manager>${name}</Manager></Properties>`,
  );
  zip.file(
    'docProps/custom.xml',
    `${xml}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property name="Owner"><vt:lpwstr>${name}</vt:lpwstr></property></Properties>`,
  );
  zip.file('docProps/thumbnail.jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** A .docx whose central directory is intact (passes the structure check) but whose entry data cannot be read. */
export async function corruptDocx(): Promise<Buffer> {
  const good = await sampleDocx('corrupt');
  const bytes = Buffer.from(good);
  // Break the local-file-header signature of the second entry; the central directory stays valid.
  const signature = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  const first = bytes.indexOf(signature);
  const second = bytes.indexOf(signature, first + 4);
  if (second < 0) throw new Error('fixture error: no second entry to corrupt');
  bytes.fill(0x58, second, second + 4);
  return bytes;
}

/** A .docx that would expand past the allowed size (about 61 MB of zeros compresses to a few tens of KB). */
export async function zipBombDocx(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types/>');
  zip.file('word/document.xml', Buffer.alloc(61 * 1024 * 1024, 0));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** True when the bytes contain the text anywhere (raw, plain or inflated streams). */
export const containsText = (buffer: Buffer, text: string): boolean =>
  buffer.toString('latin1').includes(text) || buffer.toString('utf8').includes(text);

/** A real PDF with exactly `pages` pages. */
export async function pdfWithPages(pages: number, label = 'Article'): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 1; i <= pages; i += 1) {
    doc.addPage([400, 300]).drawText(`${label} page ${i}`, { x: 20, y: 150, size: 12 });
  }
  return Buffer.from(await doc.save());
}

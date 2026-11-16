import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';

export interface CertificateData {
  journalName: string;
  evaluatorName: string;
  paperCode: string;
  roundNumber: number;
  submittedAt: Date;
  issuedAt: Date;
  reference: string;
}

const PAGE: [number, number] = [842, 595]; // A4 landscape
const INK = rgb(0.1, 0.12, 0.18);
const MUTED = rgb(0.35, 0.38, 0.45);
const ACCENT = rgb(0.2, 0.25, 0.55);

const formatDate = (d: Date): string =>
  d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

/**
 * The built-in PDF fonts only cover the WinAnsi (Latin-1) range. Characters outside it would make the renderer throw
 * on an evaluator with, say, a Greek or Polish letter in their name, so they are replaced by "?" rather than failing.
 */
export function printable(text: string, font: PDFFont): string {
  const supported = new Set(font.getCharacterSet());
  return Array.from(text.normalize('NFC'))
    .map((ch) => (supported.has(ch.codePointAt(0) ?? 0) ? ch : '?'))
    .join('');
}

/**
 * Certificate of reviewing. It names the evaluator, the manuscript CODE and the round, and nothing else about the
 * manuscript: no title, authors, scores, recommendation or comments (double-blind and editorial confidentiality).
 */
export async function renderReviewCertificate(data: CertificateData): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Certificate of Reviewing');
  pdf.setAuthor(printable(data.journalName, await pdf.embedFont(StandardFonts.Helvetica)));
  pdf.setProducer('Journal Management System');
  const page = pdf.addPage(PAGE);
  const serif = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const serifRegular = await pdf.embedFont(StandardFonts.TimesRoman);
  const sans = await pdf.embedFont(StandardFonts.Helvetica);
  const { width, height } = page.getSize();

  const centered = (text: string, y: number, font: PDFFont, size: number, color = INK) => {
    const safe = printable(text, font);
    page.drawText(safe, {
      x: (width - font.widthOfTextAtSize(safe, size)) / 2,
      y,
      size,
      font,
      color,
    });
  };

  page.drawRectangle({
    x: 24,
    y: 24,
    width: width - 48,
    height: height - 48,
    borderColor: ACCENT,
    borderWidth: 2,
  });
  page.drawRectangle({
    x: 34,
    y: 34,
    width: width - 68,
    height: height - 68,
    borderColor: ACCENT,
    borderWidth: 0.5,
  });

  centered(data.journalName, height - 100, serif, 20, ACCENT);
  centered('Certificate of Reviewing', height - 160, serif, 38);
  centered('This certifies that', height - 215, serifRegular, 15, MUTED);
  centered(data.evaluatorName, height - 265, serif, 30);
  centered(
    `completed a peer review of manuscript ${data.paperCode} (review round ${data.roundNumber})`,
    height - 315,
    serifRegular,
    16,
  );
  centered(
    `for ${data.journalName}, submitted on ${formatDate(data.submittedAt)}.`,
    height - 340,
    serifRegular,
    16,
  );
  centered(
    'Thank you for your contribution to the peer-review process.',
    height - 385,
    serifRegular,
    14,
    MUTED,
  );

  page.drawLine({
    start: { x: width / 2 - 110, y: 120 },
    end: { x: width / 2 + 110, y: 120 },
    thickness: 0.8,
    color: MUTED,
  });
  centered('Editorial Office', 104, sans, 11, MUTED);
  centered(
    `Reference ${data.reference} · issued ${formatDate(data.issuedAt)} · confirm with the editorial office`,
    62,
    sans,
    9,
    MUTED,
  );

  return Buffer.from(await pdf.save());
}

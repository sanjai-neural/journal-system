import { PDFDocument, rgb } from 'pdf-lib';
import { FontStack, type FontWeight } from '../../utils/pdf-fonts.js';
import { drawText } from '../../utils/pdf-text.js';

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
 * Certificate of reviewing. It names the evaluator, the manuscript CODE and the round, and nothing else about the
 * manuscript: no title, authors, scores, recommendation or comments (double-blind and editorial confidentiality).
 * Names in any script the bundled fonts cover (Latin, Greek, Tamil, Chinese) are printed as written.
 */
export async function renderReviewCertificate(data: CertificateData): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const line1 = `completed a peer review of manuscript ${data.paperCode} (review round ${data.roundNumber})`;
  const line2 = `for ${data.journalName}, submitted on ${formatDate(data.submittedAt)}.`;
  const footer = `Reference ${data.reference} · issued ${formatDate(data.issuedAt)} · confirm with the editorial office`;
  const fixed = [
    'Certificate of Reviewing',
    'This certifies that',
    'Thank you for your contribution to the peer-review process.',
    'Editorial Office',
  ];
  const stack = await FontStack.create(pdf, [
    data.journalName,
    data.evaluatorName,
    line1,
    line2,
    footer,
    ...fixed,
  ]);

  pdf.setTitle('Certificate of Reviewing');
  pdf.setAuthor(data.journalName);
  pdf.setProducer('Journal Management System');
  const page = pdf.addPage(PAGE);
  const { width, height } = page.getSize();
  const maxWidth = width - 140;

  /** Centred, shrunk (down to 12 pt) when the text would not fit between the borders. */
  const centered = (text: string, y: number, size: number, weight: FontWeight, color = INK) => {
    let fitted = size;
    while (fitted > 12 && stack.width(text, fitted, weight) > maxWidth) fitted -= 1;
    drawText(page, stack, text, {
      x: (width - stack.width(text, fitted, weight)) / 2,
      y,
      size: fitted,
      weight,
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

  centered(data.journalName, height - 100, 20, 'bold', ACCENT);
  centered('Certificate of Reviewing', height - 160, 36, 'bold');
  centered('This certifies that', height - 215, 15, 'regular', MUTED);
  centered(data.evaluatorName, height - 265, 30, 'bold');
  centered(line1, height - 315, 16, 'regular');
  centered(line2, height - 340, 16, 'regular');
  centered(fixed[2], height - 385, 14, 'regular', MUTED);

  page.drawLine({
    start: { x: width / 2 - 110, y: 120 },
    end: { x: width / 2 + 110, y: 120 },
    thickness: 0.8,
    color: MUTED,
  });
  centered('Editorial Office', 104, 11, 'regular', MUTED);
  centered(footer, 62, 9, 'regular', MUTED);

  return Buffer.from(await pdf.save());
}

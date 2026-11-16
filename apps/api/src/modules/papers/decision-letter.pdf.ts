import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { printable, wrapText } from '../../utils/pdf-text.js';

export interface DecisionLetterData {
  journalName: string;
  paperCode: string;
  title: string;
  roundNumber: number;
  versionNumber: number;
  decisionLabel: string;
  decidedAt: Date;
  revisionDeadline: Date | null;
  isRevisedDecision: boolean;
  letter: string;
  /** Anonymised, author-visible comments only ("Reviewer 1", "Reviewer 2"). */
  reviews: Array<{ label: string; comments: string }>;
}

const PAGE: [number, number] = [595, 842]; // A4 portrait
const MARGIN = 56;
const BODY = 11;
const LEADING = 15;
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
 * The editorial decision letter as a paginated PDF: the editors' letter and the anonymised reviewer comments the author
 * is already allowed to read. Scores, recommendations, confidential comments and identities never reach this function.
 */
export async function renderDecisionLetter(data: DecisionLetterData): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.setTitle(printable(`Decision letter ${data.paperCode}`, regular));
  pdf.setAuthor(printable(data.journalName, regular));
  pdf.setProducer('Journal Management System');

  const usableWidth = PAGE[0] - 2 * MARGIN;
  let page: PDFPage = pdf.addPage(PAGE);
  let y = PAGE[1] - MARGIN;

  const ensure = (needed: number) => {
    if (y - needed < MARGIN + 24) {
      page = pdf.addPage(PAGE);
      y = PAGE[1] - MARGIN;
    }
  };
  const line = (text: string, font: PDFFont, size: number, color = INK, indent = 0) => {
    ensure(LEADING);
    if (text) page.drawText(printable(text, font), { x: MARGIN + indent, y, size, font, color });
    y -= size >= 14 ? size + 6 : LEADING;
  };
  const paragraph = (text: string, font: PDFFont = regular, size = BODY, color = INK) => {
    for (const l of wrapText(text, font, size, usableWidth)) line(l, font, size, color);
  };
  const heading = (text: string) => {
    y -= 8;
    ensure(40);
    line(text, bold, 13, ACCENT);
  };
  const fact = (label: string, value: string) => {
    const wrapped = wrapText(value, regular, BODY, usableWidth - 110);
    ensure(LEADING * Math.max(1, wrapped.length));
    page.drawText(printable(label, bold), { x: MARGIN, y, size: BODY, font: bold, color: MUTED });
    wrapped.forEach((l, i) => {
      page.drawText(l, {
        x: MARGIN + 110,
        y: y - i * LEADING,
        size: BODY,
        font: regular,
        color: INK,
      });
    });
    y -= LEADING * Math.max(1, wrapped.length);
  };

  line(data.journalName, bold, 14, ACCENT);
  line('Editorial decision', bold, 22);
  y -= 6;
  fact('Manuscript', data.paperCode);
  fact('Title', data.title);
  fact('Review round', `Round ${data.roundNumber} (manuscript version ${data.versionNumber})`);
  fact('Decision', data.decisionLabel + (data.isRevisedDecision ? ' (revised decision)' : ''));
  fact('Date', formatDate(data.decidedAt));
  if (data.revisionDeadline) fact('Revision due', formatDate(data.revisionDeadline));

  heading('Letter from the editors');
  paragraph(data.letter);

  heading('Reviewer comments');
  if (data.reviews.length === 0) {
    paragraph(
      'This round was decided by the editors without external reviewers.',
      regular,
      BODY,
      MUTED,
    );
  } else {
    paragraph('Reviewers are anonymous and appear only by number.', regular, 10, MUTED);
    for (const review of data.reviews) {
      y -= 6;
      ensure(40);
      line(review.label, bold, BODY + 1);
      paragraph(review.comments);
    }
  }

  const pages = pdf.getPages();
  pages.forEach((p, index) => {
    const footer = `${data.paperCode} · Confidential: for the corresponding author · Page ${index + 1} of ${pages.length}`;
    p.drawText(printable(footer, regular), {
      x: MARGIN,
      y: MARGIN - 20,
      size: 8,
      font: regular,
      color: MUTED,
    });
  });
  return Buffer.from(await pdf.save());
}

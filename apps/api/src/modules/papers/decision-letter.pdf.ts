import { PDFDocument, rgb, type PDFPage } from 'pdf-lib';
import { FontStack, type FontWeight } from '../../utils/pdf-fonts.js';
import { drawText, wrapText } from '../../utils/pdf-text.js';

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
  /** Anonymised, author-visible comments only ("Reviewer 1", "Reviewer 2"). For EVALUATOR, exactly one
   * entry (that evaluator's own comments) or none — never a peer's (design §6.2). */
  reviews: Array<{ label: string; comments: string }>;
  /** Default 'AUTHOR' (byte-for-byte unchanged behaviour). 'EVALUATOR' changes the empty-reviews text
   * and the footer so a misdirected PDF cannot be mistaken for an author's own letter (design §6.2). */
  perspective?: 'AUTHOR' | 'EVALUATOR';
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
 * Text in any script the bundled fonts cover (Latin, Greek, Tamil, Chinese) is printed as written.
 */
export async function renderDecisionLetter(data: DecisionLetterData): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const stack = await FontStack.create(pdf, [
    data.journalName,
    data.paperCode,
    data.title,
    data.decisionLabel,
    data.letter,
    ...data.reviews.flatMap((r) => [r.label, r.comments]),
    'Editorial decision Manuscript Title Review round Decision Date Revision due Letter from the editors Reviewer comments',
  ]);
  pdf.setTitle(`Decision letter ${data.paperCode}`);
  pdf.setAuthor(data.journalName);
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
  const line = (text: string, size: number, weight: FontWeight = 'regular', color = INK) => {
    ensure(LEADING);
    if (text) drawText(page, stack, text, { x: MARGIN, y, size, weight, color });
    y -= size >= 14 ? size + 6 : LEADING;
  };
  const paragraph = (text: string, size = BODY, color = INK) => {
    for (const l of wrapText(text, stack, size, usableWidth)) line(l, size, 'regular', color);
  };
  const heading = (text: string) => {
    y -= 8;
    ensure(40);
    line(text, 13, 'bold', ACCENT);
  };
  const fact = (label: string, value: string) => {
    const wrapped = wrapText(value, stack, BODY, usableWidth - 110);
    ensure(LEADING * Math.max(1, wrapped.length));
    drawText(page, stack, label, { x: MARGIN, y, size: BODY, weight: 'bold', color: MUTED });
    wrapped.forEach((l, i) => {
      drawText(page, stack, l, { x: MARGIN + 110, y: y - i * LEADING, size: BODY, color: INK });
    });
    y -= LEADING * Math.max(1, wrapped.length);
  };

  line(data.journalName, 14, 'bold', ACCENT);
  line('Editorial decision', 22, 'bold');
  y -= 6;
  fact('Manuscript', data.paperCode);
  fact('Title', data.title);
  fact('Review round', `Round ${data.roundNumber} (manuscript version ${data.versionNumber})`);
  fact('Decision', data.decisionLabel + (data.isRevisedDecision ? ' (revised decision)' : ''));
  fact('Date', formatDate(data.decidedAt));
  if (data.revisionDeadline) fact('Revision due', formatDate(data.revisionDeadline));

  heading('Letter from the editors');
  paragraph(data.letter);

  const perspective = data.perspective ?? 'AUTHOR';
  heading('Reviewer comments');
  if (data.reviews.length === 0) {
    paragraph(
      perspective === 'EVALUATOR'
        ? 'You did not review this round.'
        : 'This round was decided by the editors without external reviewers.',
      BODY,
      MUTED,
    );
  } else {
    paragraph('Reviewers are anonymous and appear only by number.', 10, MUTED);
    for (const review of data.reviews) {
      y -= 6;
      ensure(40);
      line(review.label, BODY + 1, 'bold');
      paragraph(review.comments);
    }
  }

  const pages = pdf.getPages();
  const confidentialFor =
    perspective === 'EVALUATOR' ? 'for the reviewing evaluator' : 'for the corresponding author';
  pages.forEach((p, index) => {
    const footer = `${data.paperCode} · Confidential: ${confidentialFor} · Page ${index + 1} of ${pages.length}`;
    drawText(p, stack, footer, { x: MARGIN, y: MARGIN - 20, size: 8, color: MUTED });
  });
  return Buffer.from(await pdf.save());
}

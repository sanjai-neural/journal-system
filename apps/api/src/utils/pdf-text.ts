import type { PDFPage, Color } from 'pdf-lib';
import type { FontStack, FontWeight } from './pdf-fonts.js';

/** Draws text left to right with per-character font fallback and returns the width drawn. */
export function drawText(
  page: PDFPage,
  stack: FontStack,
  text: string,
  options: { x: number; y: number; size: number; weight?: FontWeight; color?: Color },
): number {
  let x = options.x;
  for (const run of stack.runs(text, options.weight ?? 'regular')) {
    page.drawText(run.text, {
      x,
      y: options.y,
      size: options.size,
      font: run.font,
      color: options.color,
    });
    x += run.font.widthOfTextAtSize(run.text, options.size);
  }
  return x - options.x;
}

const graphemes = (text: string): string[] =>
  Array.from(
    new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text),
    (s) => s.segment,
  );

/**
 * Word-wraps text to a width, keeping paragraph breaks (a blank line is returned as an empty string). Text with no
 * spaces (Chinese, URLs, long tokens) is broken between grapheme clusters, so a Tamil syllable or an accented letter is
 * never split from its marks and nothing runs off the page.
 */
export function wrapText(
  text: string,
  stack: FontStack,
  size: number,
  maxWidth: number,
  weight: FontWeight = 'regular',
): string[] {
  const width = (s: string) => stack.width(s, size, weight);
  const lines: string[] = [];

  // Split into paragraphs first: a line break is not a drawable glyph.
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const paragraph = raw.replace(/\t/g, ' ');
    if (paragraph.trim() === '') {
      lines.push('');
      continue;
    }
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      let rest = word;
      while (width(rest) > maxWidth) {
        const parts = graphemes(rest);
        let cut = parts.length - 1;
        while (cut > 1 && width(parts.slice(0, cut).join('')) > maxWidth) cut -= 1;
        if (line) {
          lines.push(line);
          line = '';
        }
        lines.push(parts.slice(0, cut).join(''));
        rest = parts.slice(cut).join('');
      }
      const candidate = line ? `${line} ${rest}` : rest;
      if (width(candidate) <= maxWidth) {
        line = candidate;
      } else {
        lines.push(line);
        line = rest;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

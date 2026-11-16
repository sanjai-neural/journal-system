import type { PDFFont } from 'pdf-lib';

/**
 * The built-in PDF fonts only cover the WinAnsi (Latin-1) range. Characters outside it would make the renderer throw
 * on, say, a Greek or Polish letter in a name, so they are replaced by "?" rather than failing the whole document.
 */
export function printable(text: string, font: PDFFont): string {
  const supported = new Set(font.getCharacterSet());
  return Array.from(text.normalize('NFC'))
    .map((ch) => (supported.has(ch.codePointAt(0) ?? 0) ? ch : '?'))
    .join('');
}

/**
 * Word-wraps text to a width, keeping paragraph breaks (a blank line is returned as an empty string). Words wider than
 * the line (URLs, long tokens) are broken by character so nothing runs off the page.
 */
export function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const width = (s: string) => font.widthOfTextAtSize(s, size);
  const lines: string[] = [];

  // Split into paragraphs BEFORE sanitising: a line break is not a drawable glyph and would otherwise become "?".
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const paragraph = printable(raw.replace(/\t/g, ' '), font);
    if (paragraph.trim() === '') {
      lines.push('');
      continue;
    }
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      let rest = word;
      while (width(rest) > maxWidth) {
        // break an over-long token at the longest prefix that fits
        let cut = rest.length - 1;
        while (cut > 1 && width(rest.slice(0, cut)) > maxWidth) cut -= 1;
        if (line) {
          lines.push(line);
          line = '';
        }
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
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

import fs from 'node:fs';
import path from 'node:path';
// fontkit's Indic shaper (Tamil, ...) is compiled with generators that need this global shim.
import 'regenerator-runtime/runtime';
import fontkit from '@pdf-lib/fontkit';
import subsetFont from 'subset-font';
import type { PDFDocument, PDFFont } from 'pdf-lib';

/**
 * Unicode-capable fonts for generated PDFs. The files are bundled in apps/api/assets/fonts (SIL Open Font License 1.1,
 * see the licence texts next to them) and read from disk; nothing is fetched at run time.
 *
 *   latin  Noto Sans: Latin (incl. Polish and other Latin Extended), Greek, Cyrillic, Vietnamese. Regular + Bold.
 *   tamil  Noto Sans Tamil. Regular + Bold.
 *   cjk    Noto Sans SC subset (TrueType outlines, see assets/fonts/README.md): GB2312 (Simplified) and Big5 level-1
 *          (Traditional) hanzi, kana and CJK punctuation.
 *          Regular weight only, also used for bold runs.
 *
 * A character is drawn with the first font that has a glyph for it; a character none of them covers (for example
 * Arabic, Devanagari or Korean) is replaced by "?", never silently dropped.
 */
export type FontWeight = 'regular' | 'bold';
type Script = 'latin' | 'tamil' | 'cjk';

// src/utils and dist/utils are both two levels below the package root, so one relative path serves dev, tests and build.
const FONT_DIR = path.resolve(__dirname, '../../assets/fonts') + path.sep;
const FILES: Record<Script, Record<FontWeight, string>> = {
  latin: { regular: 'NotoSans-Regular.ttf', bold: 'NotoSans-Bold.ttf' },
  tamil: { regular: 'NotoSansTamil-Regular.ttf', bold: 'NotoSansTamil-Bold.ttf' },
  cjk: { regular: 'NotoSansSC-Regular-subset.ttf', bold: 'NotoSansSC-Regular-subset.ttf' },
};
const ORDER: Script[] = ['latin', 'tamil', 'cjk'];

interface FontkitFont {
  hasGlyphForCodePoint(codePoint: number): boolean;
}

const bytesCache = new Map<string, Buffer>();
const parsedCache = new Map<string, FontkitFont>();

const bytesOf = (file: string): Buffer => {
  let bytes = bytesCache.get(file);
  if (!bytes) {
    bytes = fs.readFileSync(FONT_DIR + file);
    bytesCache.set(file, bytes);
  }
  return bytes;
};

/** Parsed once per process; used only to ask which characters a font covers. */
const parsedOf = (file: string): FontkitFont => {
  let font = parsedCache.get(file);
  if (!font) {
    font = fontkit.create(bytesOf(file)) as unknown as FontkitFont;
    parsedCache.set(file, font);
  }
  return font;
};

const scriptFor = (codePoint: number, weight: FontWeight, preferred?: Script): Script | null => {
  const covers = (s: Script) => parsedOf(FILES[s][weight]).hasGlyphForCodePoint(codePoint);
  if (preferred && covers(preferred)) return preferred; // stay in the current run: spaces and digits do not split it
  return ORDER.find(covers) ?? null;
};

export interface TextRun {
  text: string;
  font: PDFFont;
}

export class FontStack {
  private readonly embedded = new Map<string, PDFFont>();

  private constructor(private readonly pdf: PDFDocument) {}

  /**
   * Embeds only what `texts` need.
   *
   * Latin/Greek and Tamil use pdf-lib's own subsetting, which keeps glyph shaping (ligatures, Tamil conjuncts) and the
   * Unicode map that makes the text copyable and searchable.
   *
   * CJK is reduced with HarfBuzz to exactly the characters used and then embedded whole, because pdf-lib's subsetter
   * silently dropped glyphs from this font: text extraction still reported the right characters while the page showed
   * blanks. Only a rendered page (or checking the embedded outlines) reveals that, see tests/pdf-unicode.test.ts.
   */
  public static async create(pdf: PDFDocument, texts: string[]): Promise<FontStack> {
    pdf.registerFontkit(fontkit);
    const stack = new FontStack(pdf);

    const needed = new Set<string>([FILES.latin.regular, FILES.latin.bold]);
    const cjkChars = new Set<string>(['?', ' ']);
    for (const text of texts) {
      for (const weight of ['regular', 'bold'] as const) {
        let current: Script | undefined;
        for (const ch of Array.from(text.normalize('NFC'))) {
          const script = scriptFor(ch.codePointAt(0) ?? 0, weight, current);
          if (!script) continue;
          needed.add(FILES[script][weight]);
          if (script === 'cjk') cjkChars.add(ch);
          current = script;
        }
      }
    }

    for (const file of needed) {
      if (file === FILES.cjk.regular) {
        const small = await subsetFont(bytesOf(file), Array.from(cjkChars).join(''), {
          targetFormat: 'truetype',
        });
        stack.embedded.set(file, await pdf.embedFont(small, { subset: false }));
      } else {
        stack.embedded.set(file, await pdf.embedFont(bytesOf(file), { subset: true }));
      }
    }
    return stack;
  }

  private fontFor(script: Script, weight: FontWeight): PDFFont {
    const font = this.embedded.get(FILES[script][weight]);
    if (!font)
      throw new Error(`Font for ${script} was not embedded; pass all text to FontStack.create`);
    return font;
  }

  /** Splits text into runs that each use one font; uncovered characters become "?". */
  public runs(text: string, weight: FontWeight): TextRun[] {
    const runs: TextRun[] = [];
    let current: Script | undefined;
    for (const original of Array.from(text.normalize('NFC'))) {
      let script = scriptFor(original.codePointAt(0) ?? 0, weight, current);
      let ch = original;
      if (!script) {
        ch = '?';
        script = current ?? 'latin';
      }
      const font = this.fontFor(script, weight);
      const last = runs[runs.length - 1];
      if (last && last.font === font) last.text += ch;
      else runs.push({ text: ch, font });
      current = script;
    }
    return runs;
  }

  public width(text: string, size: number, weight: FontWeight): number {
    return this.runs(text, weight).reduce((w, r) => w + r.font.widthOfTextAtSize(r.text, size), 0);
  }
}

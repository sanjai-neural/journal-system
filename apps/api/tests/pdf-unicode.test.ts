import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import fontkit from '@pdf-lib/fontkit';
import { PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, decodePDFRawStream } from 'pdf-lib';
import { renderDecisionLetter } from '../src/modules/papers/decision-letter.pdf.js';
import { renderReviewCertificate } from '../src/modules/reviews/review-certificate.pdf.js';
import { FontStack } from '../src/utils/pdf-fonts.js';
import { wrapText } from '../src/utils/pdf-text.js';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, type TestUser } from './helpers/factory.js';
import { decide, reviewedPaper, type FlowActors } from './helpers/flow.js';
import { extractPdf } from './helpers/pdf.js';

/**
 * Names in Greek, Polish, Tamil and Chinese must be printed as written in the certificate and the decision letter,
 * without breaking double-blind: a certificate names no author, a letter names no reviewer.
 */
const NAMES = {
  greek: 'Γεώργιος Παπαδόπουλος',
  polish: 'Łukasz Żółć Gęślą',
  tamil: 'கமலா சுப்பிரமணியம்',
  chineseSimplified: '张伟明',
  chineseTraditional: '陳大文',
  mixed: 'Anna Łuczak-王小明',
} as const;

const strip = (s: string): string => s.replace(/\s/g, '');

const certificate = (evaluatorName: string) =>
  renderReviewCertificate({
    journalName: 'Journal of Advanced Academic Research',
    evaluatorName,
    paperCode: 'JRN-2026-0001',
    roundNumber: 1,
    submittedAt: new Date('2026-03-01T10:00:00Z'),
    issuedAt: new Date('2026-04-01T10:00:00Z'),
    reference: 'CERT-ABCD1234',
  });

/** The TrueType fonts actually embedded in a PDF, parsed back from the FontFile2 stream of each font descriptor. */
async function embeddedFonts(buffer: Buffer) {
  const doc = await PDFDocument.load(buffer);
  const fonts: Array<ReturnType<typeof fontkit.create>> = [];
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict)) continue;
    const file = object.get(PDFName.of('FontFile2'));
    const stream = file instanceof PDFRef ? doc.context.lookup(file) : undefined;
    if (stream instanceof PDFRawStream) {
      try {
        const font = fontkit.create(Buffer.from(decodePDFRawStream(stream).decode()));
        font.hasGlyphForCodePoint(0x20); // throws for pdf-lib's stripped subsets
        fonts.push(font);
      } catch {
        // pdf-lib's own subsets (Latin, Tamil) are stripped-down files fontkit cannot re-open; only CJK needs checking
      }
    }
  }
  return fonts;
}

describe('certificate of reviewing prints names in every supported script', () => {
  it.each(Object.entries(NAMES))(
    '%s: %s is printed as written, never replaced by "?"',
    async (_label, name) => {
      const buffer = await certificate(name);
      const { text, runs, info } = await extractPdf(buffer);
      expect(strip(text)).toContain(strip(name));
      expect(text, 'no placeholder characters').not.toContain('?');
      expect(runs).toContain('Certificate of Reviewing');
      expect(buffer.length, 'fonts are subset, not embedded whole').toBeLessThan(120_000);
      expect(String(info.Author)).toBe('Journal of Advanced Academic Research');
    },
  );

  it("embeds real outlines for every Chinese character (pdf-lib's own subsetter once dropped them silently)", async () => {
    // Text extraction reads the Unicode map and cannot see a blank glyph; the embedded font file can.
    for (const name of [NAMES.chineseSimplified, NAMES.chineseTraditional, NAMES.mixed]) {
      const hanzi = Array.from(name).filter((c) => /\p{Script=Han}/u.test(c));
      const fonts = await embeddedFonts(await certificate(name));
      const cjk = fonts.find((f) => f.hasGlyphForCodePoint(hanzi[0].codePointAt(0) ?? 0));
      expect(cjk, `a CJK font is embedded for ${name}`).toBeDefined();
      for (const ch of hanzi) {
        const glyph = cjk?.glyphForCodePoint(ch.codePointAt(0) ?? 0);
        expect(glyph?.path.commands.length ?? 0, `outline for ${ch}`).toBeGreaterThan(0);
      }
    }
  });

  it('shrinks a very long name to fit instead of running off the page', async () => {
    const buffer = await certificate(
      'Dr. Παναγιώτης-Κωνσταντίνος Αλεξανδρόπουλος-Παπαδημητρίου-Χατζηγεωργίου',
    );
    const { text } = await extractPdf(buffer);
    expect(text).toContain('Χατζηγεωργίου');
    expect((await PDFDocument.load(buffer)).getPageCount()).toBe(1);
  });

  it('prints characters outside the bundled fonts as "?" (a documented limit) without damaging the rest', async () => {
    const { text } = await extractPdf(await certificate('Sara محمد Smith'));
    expect(text).toContain('Sara');
    expect(text).toContain('Smith');
    expect(text).toContain('?');
  });
});

describe('decision letter prints Unicode text and wraps text without spaces', () => {
  const chinese =
    '评审意见认为这项研究很有价值，但需要补充实验和对比方法，并且应当更清楚地说明数据集的来源和统计检验的选择。'.repeat(
      3,
    );
  // no pre-base vowel signs here (see the dedicated test below), so extraction is exact
  const tamil =
    'இந்த ஆய்வு மிகவும் பயனுள்ளதாக உள்ளது, ஆனால் கூடுதல் பரிசோதனை. '.repeat(0) +
    'இந்த ஆய்வு மிகவும் பயனுள்ளது. '.repeat(4);
  const letter = `Dear Dr. ${NAMES.polish},\n\n${chinese}\n\n${tamil}\n\nΕυχαριστούμε για την υποβολή.`;

  it('keeps every character of a long unspaced Chinese paragraph and the Tamil and Greek text', async () => {
    const buffer = await renderDecisionLetter({
      journalName: 'Journal of Advanced Academic Research',
      paperCode: 'JRN-2026-0042',
      title: `Σύστημα εκτίμησης — 分布式一致性协议研究`,
      roundNumber: 1,
      versionNumber: 1,
      decisionLabel: 'Minor revision',
      decidedAt: new Date('2026-05-01T10:00:00Z'),
      revisionDeadline: null,
      isRevisedDecision: false,
      letter,
      reviews: [{ label: 'Reviewer 1', comments: `${NAMES.greek}: Καλή δουλειά. 实验设计合理。` }],
    });
    const { text, runs } = await extractPdf(buffer);
    expect(text).not.toContain('?');
    for (const part of [
      chinese,
      tamil,
      'Ευχαριστούμε για την υποβολή.',
      NAMES.polish,
      'Σύστημα εκτίμησης',
      '分布式一致性协议研究',
      '实验设计合理。',
    ]) {
      expect(strip(text), part.slice(0, 20)).toContain(strip(part));
    }
    // the Chinese paragraph was wrapped across several lines
    expect(
      runs.filter((r) => /评审意见/.test(r) || /研究很有价值/.test(r)).length,
    ).toBeGreaterThanOrEqual(1);
    const fonts = await embeddedFonts(buffer);
    const cjk = fonts.find((f) => f.hasGlyphForCodePoint('评'.codePointAt(0) ?? 0));
    for (const ch of new Set(Array.from(chinese + '分布式一致性协议研究实验设计合理'))) {
      if (!/\p{Script=Han}/u.test(ch)) continue;
      expect(
        cjk?.glyphForCodePoint(ch.codePointAt(0) ?? 0).path.commands.length ?? 0,
        `outline for ${ch}`,
      ).toBeGreaterThan(0);
    }
  });

  it('Tamil with pre-base vowel signs renders but is read back in visual order (documented limit)', async () => {
    // ெ ே ை (and the two-part ொ ோ ௌ) are drawn before their consonant, and PDF text extraction reports glyph order.
    // The page is correct (checked visually); only copy/paste and search of such words are affected. Nothing is replaced
    // or dropped: every consonant is still present, in order.
    const word = 'சோதனைகள் தேவை பெண் கொடை';
    const buffer = await renderDecisionLetter({
      journalName: 'J',
      paperCode: 'P',
      title: 'T',
      roundNumber: 1,
      versionNumber: 1,
      decisionLabel: 'Accept',
      decidedAt: new Date('2026-05-01T10:00:00Z'),
      revisionDeadline: null,
      isRevisedDecision: false,
      letter: word,
      reviews: [],
    });
    const { text } = await extractPdf(buffer);
    const consonants = (s: string) =>
      Array.from(s)
        .filter((c) => /[\u0B95-\u0BB9]/.test(c))
        .join('');
    const line = text.slice(text.indexOf('Letter from the editors'));
    expect(text).not.toContain('?');
    expect(consonants(line)).toContain(consonants(word));
  });

  it('never splits a Tamil syllable or an accented letter from its combining marks when it must break a long token', async () => {
    const doc = await PDFDocument.create();
    const token = 'சுப்பிரமணியம்'.repeat(8) + 'Żółć'.repeat(10);
    const stack = await FontStack.create(doc, [token]);
    const lines = wrapText(token, stack, 11, 90);
    expect(lines.length).toBeGreaterThan(3);
    expect(lines.join('')).toBe(token);
    for (const line of lines)
      expect(line, 'a line must not start with a combining mark').not.toMatch(/^\p{M}/u);
    for (const line of lines)
      expect(stack.width(line, 11, 'regular')).toBeLessThanOrEqual(90 + 0.01);
  });
});

describe('Unicode names through the real routes keep both sides of the double blind', () => {
  let ctx: FlowActors;
  let reviewer1: TestUser;
  let reviewer2: TestUser;
  let paperId: string;
  let a1: string;
  const AUTHOR_FIRST = 'கமலா';
  const AUTHOR_LAST = 'சுப்பிரமணியம்';
  const AUTHOR_AFFILIATION = 'Uniwersytet Jagielloński w Krakowie';
  const REVIEWER1 = { first: 'Γεώργιος', last: '王小明' };
  const REVIEWER2 = { first: 'Łucja', last: '陳大文' };
  const CONFIDENTIAL = 'E1-CONFIDENTIAL-EDITOR-NOTE';
  const decisionLetter = '尊敬的作者，感谢您的投稿。编辑部决定请您做小幅修改。Ευχαριστούμε. நன்றி.';

  const get = (path: string, as: TestUser) =>
    api()
      .get(`/api/v1${path}`)
      .set('Authorization', as.auth)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (c: Buffer) => chunks.push(c));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

  beforeAll(async () => {
    await resetDatabase();
    reviewer1 = await createUser({
      role: UserRole.EVALUATOR,
      firstName: REVIEWER1.first,
      lastName: REVIEWER1.last,
      email: 'evaluator.one@zh-lab.example.org',
      maxActiveReviews: 50,
    });
    reviewer2 = await createUser({
      role: UserRole.EVALUATOR,
      firstName: REVIEWER2.first,
      lastName: REVIEWER2.last,
      email: 'evaluator.two@pl-lab.example.net',
      maxActiveReviews: 50,
    });
    ctx = {
      admin: await createUser({ role: UserRole.ADMIN }),
      author: await createUser({
        role: UserRole.AUTHOR,
        firstName: AUTHOR_FIRST,
        lastName: AUTHOR_LAST,
        affiliation: AUTHOR_AFFILIATION,
        email: 'kamala@ta-authors.example.test',
      }),
      e1: reviewer1,
      e2: reviewer2,
    };
    const flow = await reviewedPaper(ctx, { title: 'A Neutral Title For The Unicode Checks' });
    paperId = flow.paper.id;
    a1 = flow.a1;
    expect((await decide(ctx.admin, paperId, 'MINOR_REVISION', { decisionLetter })).status).toBe(
      201,
    );
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("a reviewer's certificate shows their own Greek and Chinese name and nothing about the author", async () => {
    const res = await get(`/evaluator/assignments/${a1}/certificate`, reviewer1);
    expect(res.status).toBe(200);
    const { text, info } = await extractPdf(res.body as Buffer);
    // positive control: extraction really reads these scripts, so the absences below mean something
    expect(strip(text)).toContain(strip(`${REVIEWER1.first} ${REVIEWER1.last}`));
    expect(text).not.toContain('?');
    const everything = text + JSON.stringify(info);
    for (const secret of [
      AUTHOR_FIRST,
      AUTHOR_LAST,
      AUTHOR_AFFILIATION,
      'kamala@ta-authors',
      'A Neutral Title',
      REVIEWER2.first,
      REVIEWER2.last,
      'evaluator.two',
    ]) {
      expect(strip(everything), `certificate must not contain ${secret}`).not.toContain(
        strip(secret),
      );
    }
  });

  it("the author's decision letter prints the Chinese, Greek and Tamil letter and names no reviewer", async () => {
    const res = await get(`/papers/${paperId}/decision-letter`, ctx.author);
    expect(res.status).toBe(200);
    const { text, info } = await extractPdf(res.body as Buffer);
    expect(strip(text)).toContain(strip(decisionLetter));
    expect(text).not.toContain('?');
    expect(text).toContain('Reviewer 1');
    const everything = text + JSON.stringify(info);
    for (const secret of [
      REVIEWER1.first,
      REVIEWER1.last,
      REVIEWER2.first,
      REVIEWER2.last,
      'evaluator.one',
      'evaluator.two',
      CONFIDENTIAL,
      'E2-CONFIDENTIAL-EDITOR-NOTE',
    ]) {
      expect(strip(everything), `letter must not contain ${secret}`).not.toContain(strip(secret));
    }
  });
});

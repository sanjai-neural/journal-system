import { describe, expect, it } from 'vitest';
import {
  describeOverlap,
  findOverlaps,
  proposeRanges,
} from '../src/modules/archive/page-ranges.js';
import { releaseBlockers, type GateSnapshot } from '../src/modules/archive/release-gate.js';
import { isValidIssn, issnCheckDigit } from '../src/modules/archive/issn.js';
import { countPdfPages } from '../src/modules/archive/pdf-pages.js';
import { pdfWithPages } from './helpers/files.js';

/** The pure rules of the archive: release gate, page ranges, ISSN and PDF page counts. */

const article = (n: number, patch: Partial<GateSnapshot['articles'][number]> = {}) => ({
  publicationId: `p${n}`,
  paperCode: `JRN-${n}`,
  paperStatus: 'IN_PRODUCTION' as const,
  evidenceProblem: null,
  hasCameraReady: true,
  startPage: n * 10 - 9,
  endPage: n * 10,
  articleNumber: `A${n}`,
  doi: `10.1000/x.${n}`,
  ...patch,
});
const ready = (patch: Partial<GateSnapshot> = {}): GateSnapshot => ({
  status: 'OPEN',
  volumeStatus: 'OPEN',
  articles: [article(1), article(2)],
  ...patch,
});
const codes = (snapshot: GateSnapshot) => releaseBlockers(snapshot).map((b) => b.code);

describe('the release gate', () => {
  it('passes a complete open or scheduled issue, with or without DOIs and article numbers', () => {
    expect(codes(ready())).toEqual([]);
    expect(codes(ready({ status: 'SCHEDULED' }))).toEqual([]);
    expect(codes(ready({ articles: [article(1, { doi: null, articleNumber: null })] }))).toEqual(
      [],
    );
    // a draft volume does not block; a published (Online First) article is fine
    expect(
      codes(ready({ volumeStatus: 'DRAFT', articles: [article(1, { paperStatus: 'PUBLISHED' })] })),
    ).toEqual([]);
  });

  it.each([
    ['a draft issue', { status: 'DRAFT' }, 'ISSUE_NOT_OPEN'],
    ['a released issue', { status: 'RELEASED' }, 'ISSUE_NOT_OPEN'],
    ['a closed issue', { status: 'CLOSED' }, 'ISSUE_NOT_OPEN'],
    ['a closed volume', { volumeStatus: 'CLOSED' }, 'VOLUME_CLOSED'],
    ['no article', { articles: [] }, 'NO_ARTICLES'],
    [
      'a paper not in production',
      { articles: [article(1, { paperStatus: 'ACCEPTED' })] },
      'PAPER_NOT_IN_PRODUCTION',
    ],
    [
      'a missing camera-ready PDF',
      { articles: [article(1, { hasCameraReady: false })] },
      'MISSING_CAMERA_READY',
    ],
    ['no first page', { articles: [article(1, { startPage: null })] }, 'MISSING_PAGE_RANGE'],
    ['no last page', { articles: [article(1, { endPage: null })] }, 'MISSING_PAGE_RANGE'],
    [
      'a backwards range',
      { articles: [article(1, { startPage: 9, endPage: 3 })] },
      'INVALID_PAGE_RANGE',
    ],
    [
      'overlapping ranges',
      { articles: [article(1), article(2, { startPage: 10, endPage: 14 })] },
      'OVERLAPPING_PAGES',
    ],
    [
      'a repeated article number',
      { articles: [article(1), article(2, { articleNumber: ' a1 ' })] },
      'DUPLICATE_ARTICLE_NUMBER',
    ],
    [
      'missing publication evidence',
      { articles: [article(1, { evidenceProblem: 'it has no current ACCEPT decision' })] },
      'MISSING_PUBLICATION_EVIDENCE',
    ],
    ['a malformed DOI', { articles: [article(1, { doi: 'doi:123' })] }, 'INVALID_DOI'],
  ])('blocks %s', (_name, patch, code) => {
    expect(codes(ready(patch as Partial<GateSnapshot>))).toContain(code);
  });

  it('reports every reason at once, naming the articles', () => {
    const blockers = releaseBlockers(
      ready({
        status: 'DRAFT',
        volumeStatus: 'CLOSED',
        articles: [article(1, { hasCameraReady: false, startPage: null })],
      }),
    );
    expect(blockers.map((b) => b.code)).toEqual([
      'ISSUE_NOT_OPEN',
      'VOLUME_CLOSED',
      'MISSING_CAMERA_READY',
      'MISSING_PAGE_RANGE',
    ]);
    expect(blockers[2]).toMatchObject({ publicationId: 'p1' });
    expect(blockers[2].message).toContain('JRN-1');
  });
});

describe('page ranges', () => {
  const ranged = (label: string, startPage: number | null, endPage: number | null) => ({
    publicationId: label,
    label,
    startPage,
    endPage,
  });

  it('finds every overlapping pair, not only neighbours, and touching pages count', () => {
    const found = findOverlaps([
      ranged('a', 1, 100),
      ranged('b', 5, 9),
      ranged('c', 20, 30),
      ranged('d', 100, 101),
      ranged('e', 102, 110),
      ranged('f', null, 4),
      ranged('g', 9, 3), // backwards: reported by the gate, not as an overlap
    ]).map((o) => `${o.first.label}${o.second.label}`);
    expect(found).toEqual(['ab', 'ac', 'ad']);
    expect(findOverlaps([ranged('a', 1, 10), ranged('b', 11, 20)])).toEqual([]);
    expect(findOverlaps([ranged('b', 10, 20), ranged('a', 1, 10)])).toHaveLength(1);
    expect(describeOverlap(findOverlaps([ranged('a', 1, 10), ranged('b', 10, 20)])[0])).toBe(
      'a (pages 1–10) and b (pages 10–20) share pages.',
    );
  });

  it('lays articles out one after another from the chosen first page', () => {
    const rows = proposeRanges(
      [
        { publicationId: '1', label: 'one', pageCount: 12 },
        { publicationId: '2', label: 'two', pageCount: 1 },
        { publicationId: '3', label: 'three', pageCount: 7 },
      ],
      101,
    );
    expect(rows.map((r) => r.proposed)).toEqual([
      { startPage: 101, endPage: 112 },
      { startPage: 113, endPage: 113 },
      { startPage: 114, endPage: 120 },
    ]);
  });

  it('never guesses: after an unknown page count nothing is placed, and it says why', () => {
    const rows = proposeRanges(
      [
        { publicationId: '1', label: 'one', pageCount: 4 },
        { publicationId: '2', label: 'two', pageCount: null },
        { publicationId: '3', label: 'three', pageCount: 5 },
      ],
      1,
    );
    expect(rows.map((r) => r.proposed)).toEqual([{ startPage: 1, endPage: 4 }, null, null]);
    expect(rows[1].problem).toMatch(/page count is unknown/);
    expect(rows[2].problem).toContain('two');
  });

  it('counts the pages of a real PDF and gives null for a damaged one', async () => {
    expect(await countPdfPages(await pdfWithPages(1))).toBe(1);
    expect(await countPdfPages(await pdfWithPages(17))).toBe(17);
    expect(await countPdfPages(Buffer.from('%PDF-1.7 this is not a document'))).toBeNull();
    expect(await countPdfPages(Buffer.from('not a pdf at all'))).toBeNull();
  });
});

describe('ISSN', () => {
  it('accepts real ISSNs, including an X check digit, and refuses wrong ones', () => {
    for (const good of ['0378-5955', '2049-3630', '0317-8471', '1050-124X']) {
      expect(isValidIssn(good), good).toBe(true);
    }
    for (const bad of ['0378-5954', '1050-1240', '03785955', '0378-59555', 'abcd-efgh', '']) {
      expect(isValidIssn(bad), bad).toBe(false);
    }
    expect(issnCheckDigit('1050124')).toBe('X');
    expect(issnCheckDigit('0378595')).toBe('5');
  });
});

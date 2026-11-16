import { describe, expect, it } from 'vitest';
import {
  bibtexKey,
  formatApa,
  formatBibtex,
  type CitationInput,
} from '../src/modules/publications/citation.service.js';

const base: CitationInput = {
  authors: [
    { firstName: 'Ada', lastName: 'Lovelace' },
    { firstName: 'Charles', lastName: 'Babbage' },
  ],
  title: 'Quantum Error Correction via Topological Surface Codes',
  journal: 'Journal of Advanced Academic Research',
  year: 2026,
  volume: 12,
  issue: 4,
  startPage: 101,
  endPage: 124,
  doi: '10.1000/journal.2026.1001',
  url: 'https://journal.example.org/archive/abc',
};

describe('citation formatting', () => {
  it('produces a complete BibTeX record with a stable key', () => {
    const bib = formatBibtex(base);
    expect(bib.startsWith('@article{lovelace2026quantum,')).toBe(true);
    expect(bib).toContain('author = {Lovelace, Ada and Babbage, Charles}');
    expect(bib).toContain('title = {{Quantum Error Correction via Topological Surface Codes}}');
    expect(bib).toContain('journal = {Journal of Advanced Academic Research}');
    expect(bib).toContain('year = {2026}');
    expect(bib).toContain('volume = {12}');
    expect(bib).toContain('number = {4}');
    expect(bib).toContain('pages = {101--124}');
    expect(bib).toContain('doi = {10.1000/journal.2026.1001}');
    expect(bib.trim().endsWith('}')).toBe(true);
  });

  it('escapes LaTeX-significant characters and folds accents in keys', () => {
    const input: CitationInput = {
      ...base,
      authors: [{ firstName: 'Jürgen', lastName: 'Müller' }],
      title: 'Costs & Benefits of 100% Reliable_Systems #1',
    };
    const bib = formatBibtex(input);
    expect(bibtexKey(input)).toBe('muller2026costs');
    expect(bib).toContain('Costs \\& Benefits of 100\\% Reliable\\_Systems \\#1');
    expect(bib).toContain('author = {Müller, Jürgen}');
  });

  it('omits optional fields cleanly (no DOI, article number instead of pages)', () => {
    const bib = formatBibtex({
      ...base,
      doi: null,
      startPage: null,
      endPage: null,
      articleNumber: 'e42',
    });
    expect(bib).not.toContain('doi =');
    expect(bib).toContain('pages = {e42}');
    expect(bib).toContain('url = {https://journal.example.org/archive/abc}');
  });

  it('formats APA 7 for one, two and many authors', () => {
    expect(formatApa({ ...base, authors: [base.authors[0]] })).toBe(
      'Lovelace, A. (2026). Quantum Error Correction via Topological Surface Codes. Journal of Advanced Academic Research, 12(4), 101–124. https://doi.org/10.1000/journal.2026.1001',
    );
    expect(formatApa(base)).toContain('Lovelace, A., & Babbage, C. (2026).');
    const three = formatApa({
      ...base,
      authors: [...base.authors, { firstName: 'Grace Brewster', lastName: 'Hopper' }],
    });
    expect(three).toContain('Lovelace, A., Babbage, C., & Hopper, G. B. (2026).');
  });

  it('truncates very long author lists per APA (19 authors, ellipsis, final author)', () => {
    const authors = Array.from({ length: 25 }, (_, i) => ({
      firstName: 'Author',
      lastName: `Surname${i + 1}`,
    }));
    const text = formatApa({ ...base, authors });
    expect(text).toContain('Surname19, A., ... Surname25, A. (2026).');
    expect(text).not.toContain('Surname20');
  });

  it('falls back to the archive URL when no DOI exists and handles missing page data', () => {
    const text = formatApa({ ...base, doi: null, startPage: null, endPage: null });
    expect(text).toContain('12(4).');
    expect(text.endsWith('https://journal.example.org/archive/abc')).toBe(true);
  });
});

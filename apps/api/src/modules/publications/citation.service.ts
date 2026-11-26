/**
 * Deterministic citation formatting for published articles (BibTeX and APA 7th edition).
 * Pure functions: no I/O, fully unit-testable.
 */
export interface CitationAuthor {
  firstName: string;
  lastName: string;
}

export interface CitationInput {
  authors: CitationAuthor[];
  title: string;
  journal: string;
  year: number;
  /** Absent for an Online First article that has no released issue yet. */
  volume?: number | null;
  issue?: number | null;
  articleNumber?: string | null;
  startPage?: number | null;
  endPage?: number | null;
  doi?: string | null;
  url?: string | null;
  /** Set for an article accepted without external peer review; every citation export carries it. */
  reviewNotice?: string | null;
}

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'of',
  'on',
  'in',
  'for',
  'and',
  'to',
  'with',
  'via',
  'using',
]);

/** ASCII-folds and strips everything except letters/digits for BibTeX keys. */
export const asciiSlug = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toLowerCase();

const escapeBibtex = (value: string): string =>
  value
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([{}&%$#_])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}');

export function bibtexKey(input: CitationInput): string {
  const first = input.authors[0] ? asciiSlug(input.authors[0].lastName) || 'anon' : 'anon';
  const word =
    input.title
      .split(/\s+/)
      .map(asciiSlug)
      .find((w) => w.length > 2 && !STOP_WORDS.has(w)) ?? 'article';
  return `${first}${input.year}${word}`;
}

const pages = (input: CitationInput, separator: string): string | null => {
  if (input.startPage && input.endPage) return `${input.startPage}${separator}${input.endPage}`;
  if (input.startPage) return String(input.startPage);
  return input.articleNumber ? input.articleNumber : null;
};

export function formatBibtex(input: CitationInput): string {
  const authorField = input.authors
    .map((a) => `${escapeBibtex(a.lastName)}, ${escapeBibtex(a.firstName)}`)
    .join(' and ');
  const fields: Array<[string, string]> = [
    ['author', authorField],
    ['title', `{${escapeBibtex(input.title)}}`],
    ['journal', escapeBibtex(input.journal)],
    ['year', String(input.year)],
  ];
  if (input.volume) fields.push(['volume', String(input.volume)]);
  if (input.issue) fields.push(['number', String(input.issue)]);
  const notes = [
    input.volume ? null : 'Advance online publication',
    input.reviewNotice ? escapeBibtex(input.reviewNotice) : null,
  ].filter(Boolean);
  if (notes.length > 0) fields.push(['note', notes.join('. ')]);
  const pageField = pages(input, '--');
  if (pageField) fields.push(['pages', pageField]);
  if (input.articleNumber && input.startPage)
    fields.push(['eid', escapeBibtex(input.articleNumber)]);
  if (input.doi) fields.push(['doi', input.doi]);
  if (input.url) fields.push(['url', input.url]);

  const body = fields.map(([k, v]) => `  ${k} = {${v}}`).join(',\n');
  return `@article{${bibtexKey(input)},\n${body}\n}`;
}

const initials = (firstName: string): string =>
  firstName
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((part) => `${part[0].toUpperCase()}.`)
    .join(' ');

const apaAuthor = (a: CitationAuthor): string => `${a.lastName}, ${initials(a.firstName)}`;

export function formatApa(input: CitationInput): string {
  const notice = input.reviewNotice ? ` [${input.reviewNotice}]` : '';
  const authors = input.authors.map(apaAuthor);
  let authorText: string;
  if (authors.length === 0) authorText = '';
  else if (authors.length === 1) authorText = authors[0];
  else if (authors.length <= 20)
    authorText = `${authors.slice(0, -1).join(', ')}, & ${authors[authors.length - 1]}`;
  else authorText = `${authors.slice(0, 19).join(', ')}, ... ${authors[authors.length - 1]}`;

  const title = input.title.replace(/[.\s]+$/, '');
  const pageText = pages(input, '–');
  const link = input.doi ? ` https://doi.org/${input.doi}` : input.url ? ` ${input.url}` : '';
  const lead = authorText ? `${authorText} (${input.year}). ` : `(${input.year}). `;
  if (!input.volume) {
    return `${lead}${title}. ${input.journal}. Advance online publication.${link}${notice}`;
  }
  const issueText = input.issue ? `(${input.issue})` : '';
  const locator = `${input.volume}${issueText}${pageText ? `, ${pageText}` : ''}`;
  return `${lead}${title}. ${input.journal}, ${locator}.${link}${notice}`;
}

/** Page ranges of an issue: computed from the article order and each PDF's page count. Pure functions. */
export interface PagedArticle {
  publicationId: string;
  label: string;
  startPage: number | null;
  endPage: number | null;
}

export interface Overlap {
  first: PagedArticle;
  second: PagedArticle;
}

/** Every pair of complete, valid ranges that share a page (not just neighbours). */
export function findOverlaps(articles: PagedArticle[]): Overlap[] {
  const ranged = articles
    .filter((a) => a.startPage !== null && a.endPage !== null && a.endPage! >= a.startPage!)
    .sort((a, b) => a.startPage! - b.startPage! || a.endPage! - b.endPage!);
  const overlaps: Overlap[] = [];
  for (let i = 0; i < ranged.length; i += 1) {
    for (let j = i + 1; j < ranged.length && ranged[j].startPage! <= ranged[i].endPage!; j += 1) {
      overlaps.push({ first: ranged[i], second: ranged[j] });
    }
  }
  return overlaps;
}

export const describeOverlap = ({ first, second }: Overlap): string =>
  `${first.label} (pages ${first.startPage}–${first.endPage}) and ${second.label} (pages ${second.startPage}–${second.endPage}) share pages.`;

export interface ProposedRange {
  publicationId: string;
  proposed: { startPage: number; endPage: number } | null;
  problem: string | null;
}

/**
 * Consecutive ranges in the given order, starting at `firstPage`. Once a page count is unknown nothing after it can be
 * placed: it is reported, never guessed.
 */
export function proposeRanges(
  articles: Array<{ publicationId: string; label: string; pageCount: number | null }>,
  firstPage: number,
): ProposedRange[] {
  let next: number | null = firstPage;
  let blockedBy = '';
  return articles.map((a) => {
    if (!a.pageCount || a.pageCount < 1) {
      next = null;
      blockedBy ||= a.label;
      return {
        publicationId: a.publicationId,
        proposed: null,
        problem: 'The page count is unknown: upload a camera-ready PDF whose pages can be counted.',
      };
    }
    if (next === null) {
      return {
        publicationId: a.publicationId,
        proposed: null,
        problem: `Cannot be placed until the page count of ${blockedBy} is known.`,
      };
    }
    const range = { startPage: next, endPage: next + a.pageCount - 1 };
    next = range.endPage + 1;
    return { publicationId: a.publicationId, proposed: range, problem: null };
  });
}

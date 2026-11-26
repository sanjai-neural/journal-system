import type { IssueTocArticleDTO } from '@journal/shared-types';

type Placed = Pick<
  IssueTocArticleDTO,
  'volume' | 'issue' | 'startPage' | 'endPage' | 'articleNumber'
>;

export const pagesText = (a: Pick<Placed, 'startPage' | 'endPage' | 'articleNumber'>): string =>
  a.startPage
    ? `pp. ${a.startPage}${a.endPage ? `–${a.endPage}` : ''}`
    : a.articleNumber
      ? `Article ${a.articleNumber}`
      : '';

/** "Vol. 3, Issue 2, pp. 1–10", or "Online First" for an article that has no released issue. */
export function placementText(a: Placed): string {
  const where = a.volume === null ? 'Online First' : `Vol. ${a.volume}, Issue ${a.issue}`;
  const pages = pagesText(a);
  return pages ? `${where}, ${pages}` : where;
}

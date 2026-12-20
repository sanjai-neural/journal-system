import { prisma } from '../../db/client.js';
import { env } from '../../config/env.js';
import { publicArticleSelect, placementOf, type PublicArticleRecord } from './public-view.js';
import { liveArticleWhere, releasedIssueWhere } from './visibility.js';
import { reviewNoticeFor } from '../publications/review-notice.js';
import { publicJournalDetailsFor } from './settings.service.js';
import { DEFAULT_JOURNAL_SLUG } from '../journals/default-journal.js';
import { webBuiltAt } from '../../web-static.middleware.js';

/**
 * What search engines and feed readers see. The web app is a single-page application, so crawlers get their own small
 * server-rendered pages. Every query starts from the visibility rule; retracted articles are left out of the feed, the
 * sitemap and the citation tags. Nothing here can show unreleased work.
 *
 * Whether a search engine (Google Scholar included) indexes any of this is decided by the search engine.
 */
const SITEMAP_LIMIT = 45_000;
/** Site-wide public pages that belong to no one journal; listed in the default journal's (the bare) sitemap. */
const SITE_PAGES = [
  '/',
  '/about',
  '/contact',
  '/privacy',
  '/journals',
  '/conferences',
  '/become-an-evaluator',
] as const;
const FEED_LIMIT = 30;

const base = (): string => env.FRONTEND_URL.replace(/\/+$/, '');

/**
 * Multi-journal support (AGENTS.md §3.6, chunk 2): the default journal keeps the bare, pre-chunk-2 URLs
 * (`/articles/...`, `/api/v1/public/archive/papers/.../download`) — the alias the migration plan promised,
 * so no bookmarked or e-mailed link breaks. Any other journal gets its own `/journals/:slug/...` namespace.
 */
const journalBase = (journalSlug: string): string =>
  journalSlug === DEFAULT_JOURNAL_SLUG ? '' : `/journals/${journalSlug}`;
export const landingUrl = (publicationId: string, journalSlug = DEFAULT_JOURNAL_SLUG): string =>
  `${base()}${journalBase(journalSlug)}/articles/${publicationId}`;
export const pdfUrl = (publicationId: string, journalSlug = DEFAULT_JOURNAL_SLUG): string =>
  journalSlug === DEFAULT_JOURNAL_SLUG
    ? `${base()}/api/v1/public/archive/papers/${publicationId}/download`
    : `${base()}/api/v1/public/journals/${journalSlug}/archive/papers/${publicationId}/download`;

/** Characters XML 1.0 forbids would make the whole document unreadable. */
// eslint-disable-next-line no-control-regex
const XML_FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

export const escapeMarkup = (value: string): string =>
  value
    .replace(XML_FORBIDDEN, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const scholarDate = (date: Date): string => date.toISOString().slice(0, 10).replace(/-/g, '/');

/** The abstract as feed readers see it, led by the notice of a direct publication. */
const withNotice = (article: PublicArticleRecord): string => {
  const notice = reviewNoticeFor(article.paper.reviewPath);
  return notice ? `${notice}. ${article.paper.abstract}` : article.paper.abstract;
};

const authorNames = (article: PublicArticleRecord): string[] =>
  article.paper.authors.map((a) => `${a.firstName} ${a.lastName}`.trim());

/** The Highwire Press tags Google Scholar reads. One citation_author per author, in order. */
export function citationTags(
  article: PublicArticleRecord,
  journal: { journalName: string; onlineIssn: string | null; printIssn: string | null },
  journalSlug = DEFAULT_JOURNAL_SLUG,
): Array<[string, string]> {
  if (article.isUnpublished) return [];
  const place = placementOf(article);
  const tags: Array<[string, string]> = [['citation_title', article.paper.title]];
  for (const name of authorNames(article)) tags.push(['citation_author', name]);
  tags.push(['citation_publication_date', scholarDate(article.publishedAt!)]);
  tags.push(['citation_journal_title', journal.journalName]);
  const issn = journal.onlineIssn ?? journal.printIssn;
  if (issn) tags.push(['citation_issn', issn]);
  if (place.volume !== null) tags.push(['citation_volume', String(place.volume)]);
  if (place.issue !== null) tags.push(['citation_issue', String(place.issue)]);
  if (place.startPage !== null) tags.push(['citation_firstpage', String(place.startPage)]);
  if (place.endPage !== null) tags.push(['citation_lastpage', String(place.endPage)]);
  if (article.doi) tags.push(['citation_doi', article.doi]);
  if (article.cameraReadyFileKey) tags.push(['citation_pdf_url', pdfUrl(article.id, journalSlug)]);
  return tags;
}

export class DiscoveryService {
  /**
   * A complete small HTML page for one article, with no automatic redirect: a crawler that followed one would end on the
   * application page, which has no tags. People get a plain link to the full page.
   */
  public static async landingPage(article: PublicArticleRecord): Promise<string> {
    // The article's own journal, never the global/default one — an article always carries its own journal's
    // identity, regardless of which journal's URL (bare or /journals/:slug/...) it was reached through.
    const journalRow = await prisma.journal.findUniqueOrThrow({
      where: { id: article.paper.journalId! },
    });
    const journal = await publicJournalDetailsFor(journalRow.id);
    const slug = journalRow.slug;
    const e = escapeMarkup;
    const place = placementOf(article);
    const reading = `${base()}${journalBase(slug)}/archive/${article.id}`;
    const where =
      place.volume !== null
        ? `Volume ${place.volume}, Issue ${place.issue}${
            place.startPage !== null ? `, pages ${place.startPage}–${place.endPage}` : ''
          }`
        : 'Online First';
    const tags = citationTags(article, journal, slug)
      .map(([name, content]) => `    <meta name="${name}" content="${e(content)}" />`)
      .join('\n');
    const retraction = article.isUnpublished
      ? `<p role="alert"><strong>This article has been retracted.</strong> ${e(
          article.unpublishReason ?? '',
        )}</p>`
      : '';
    // visible text and the standard description tag; no invented citation tag
    const notice = reviewNoticeFor(article.paper.reviewPath);
    const noticeText = notice ? `<p><strong>${e(notice)}</strong></p>` : '';
    const description = notice
      ? `    <meta name="description" content="${e(`${notice}. ${article.paper.abstract}`)}" />\n`
      : '';
    const download =
      !article.isUnpublished && article.cameraReadyFileKey
        ? `<p><a href="${e(pdfUrl(article.id, slug))}">Download the full text (PDF)</a></p>`
        : '';
    return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${e(article.paper.title)} | ${e(journal.journalName)}</title>
    <link rel="canonical" href="${e(landingUrl(article.id, slug))}" />
    <link rel="alternate" type="application/rss+xml" title="${e(journal.journalName)}" href="${e(base())}${e(journalBase(slug))}/rss.xml" />
${description}${tags}
  </head>
  <body style="font-family: Georgia, serif; max-width: 44rem; margin: 2rem auto; padding: 0 1rem; line-height: 1.6;">
    <main>
      <p>${e(journal.journalName)} · ${e(where)}</p>
      <h1>${e(article.paper.title)}</h1>
      <p>${e(authorNames(article).join(', '))}</p>
      ${noticeText}
      ${retraction}
      <h2>Abstract</h2>
      <p>${e(article.paper.abstract)}</p>
      ${article.doi ? `<p>DOI: <a href="https://doi.org/${e(article.doi)}">${e(article.doi)}</a></p>` : ''}
      ${download}
      <p><a href="${e(reading)}">Read this article on the journal site</a></p>
    </main>
  </body>
</html>
`;
  }

  public static async sitemap(journal: { id: string; slug: string }): Promise<string> {
    const [articles, issues] = await Promise.all([
      prisma.publication.findMany({
        where: liveArticleWhere(journal.id),
        orderBy: { publishedAt: 'desc' },
        take: SITEMAP_LIMIT,
        select: { id: true, publishedAt: true },
      }),
      prisma.issue.findMany({
        where: releasedIssueWhere(journal.id),
        orderBy: { releasedAt: 'desc' },
        take: 4_000,
        select: { id: true, releasedAt: true },
      }),
    ]);
    const prefix = journalBase(journal.slug);
    const entry = (location: string, modified?: Date | null) =>
      `  <url><loc>${escapeMarkup(location)}</loc>${
        modified ? `<lastmod>${modified.toISOString().slice(0, 10)}</lastmod>` : ''
      }</url>`;
    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[
  ...(journal.slug === DEFAULT_JOURNAL_SLUG
    ? SITE_PAGES.map((page) => entry(`${base()}${page}`, webBuiltAt()))
    : []),
  entry(`${base()}${prefix}/archive`, articles[0]?.publishedAt),
  ...issues.map((i) => entry(`${base()}${prefix}/archive/issues/${i.id}`, i.releasedAt)),
  ...articles.map((a) => entry(landingUrl(a.id, journal.slug), a.publishedAt)),
].join('\n')}
</urlset>
`;
  }

  /** RSS 2.0 of the latest live articles of one journal. */
  public static async feed(journal: { id: string; slug: string }): Promise<string> {
    const [details, articles] = await Promise.all([
      publicJournalDetailsFor(journal.id),
      prisma.publication.findMany({
        where: liveArticleWhere(journal.id),
        orderBy: [{ publishedAt: 'desc' }, { orderInIssue: 'asc' }, { id: 'asc' }],
        take: FEED_LIMIT,
        select: publicArticleSelect,
      }),
    ]);
    const prefix = journalBase(journal.slug);
    const e = escapeMarkup;
    const items = articles
      .map(
        (a) => `    <item>
      <title>${e(a.paper.title)}</title>
      <link>${e(landingUrl(a.id, journal.slug))}</link>
      <guid isPermaLink="true">${e(landingUrl(a.id, journal.slug))}</guid>
      <pubDate>${a.publishedAt!.toUTCString()}</pubDate>
      <dc:creator>${e(authorNames(a).join(', '))}</dc:creator>
      <description>${e(withNotice(a))}</description>
    </item>`,
      )
      .join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${e(details.journalName)}</title>
    <link>${e(base())}${prefix}/archive</link>
    <atom:link href="${e(base())}${prefix}/rss.xml" rel="self" type="application/rss+xml" />
    <description>Latest articles published in ${e(details.journalName)}</description>
    <language>en</language>
${items}
  </channel>
</rss>
`;
  }

  /**
   * /llms.txt (llmstxt.org): what the site is and where its public content lives, as Markdown. Also what "/" answers
   * to a program that asks for text/markdown.
   */
  public static async llmsTxt(journal: { id: string }): Promise<string> {
    const details = await publicJournalDetailsFor(journal.id);
    const link = (label: string, path: string, about: string) =>
      `- [${label}](${base()}${path}): ${about}`;
    const facts = [
      details.publisher && `- Publisher: ${details.publisher}`,
      details.onlineIssn && `- ISSN (online): ${details.onlineIssn}`,
      details.printIssn && `- ISSN (print): ${details.printIssn}`,
      details.licenseName && `- Licence: ${details.licenseName}`,
      `- Contact: ${details.contactEmail ?? env.SUPPORT_EMAIL}`,
    ].filter(Boolean);
    return `# ${details.journalName}

> An open-access scholarly journal with double-blind peer review: two independent evaluators judge each anonymised manuscript, and the editors decide. Some papers are published on an editorial decision alone, and each of those is labelled as not externally peer reviewed.

${facts.join('\n')}

## Read

${link('Archive', '/archive', 'search and read every published article; no account needed')}
${link('Current issue', '/archive/current-issue', 'the latest released issue')}
${link('Online First', '/archive/online-first', 'accepted articles published ahead of an issue')}
${link('All journals', '/journals', 'every journal published on this site')}
${link('Conferences', '/conferences', 'conferences that take submissions here')}

## Take part

${link('Submit a manuscript', '/author/register', 'create an author account')}
${link('Become an evaluator', '/become-an-evaluator', 'apply to review manuscripts')}

## About the site

${link('About the journal', '/about', 'what it publishes, how review works and who runs it')}
${link('Contact', '/contact', 'how to reach the editorial office')}
${link('Privacy policy', '/privacy', 'what personal data is collected and why')}

## Machine-readable

${link('Sitemap', '/sitemap.xml', 'every public page, with an HTML page per article that needs no JavaScript')}
${link('RSS feed', '/rss.xml', 'the latest articles')}
${link('Archive API', '/api/v1/public/archive/papers?sort=newest&pageSize=10', 'published articles as JSON')}
`;
  }

  /** Public pages and open-access PDFs are crawlable; private areas and the rest of the API are not. */
  public static robots(): string {
    return `# Public pages (home, archive, articles, become-an-evaluator) are indexable. Private areas are not.
User-agent: *
Allow: /
Allow: /api/v1/public/archive/
Disallow: /admin
Disallow: /author/
Disallow: /evaluator/
Disallow: /notifications
Disallow: /api/

Sitemap: ${base()}/sitemap.xml
`;
  }
}

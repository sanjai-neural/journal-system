import { env } from './config/env.js';

/** Where a program reading the homepage finds its machine-readable companions. */
export const HOME_LINK_HEADER = [
  '</llms.txt>; rel="alternate"; type="text/plain"',
  '</sitemap.xml>; rel="sitemap"; type="application/xml"',
  '</rss.xml>; rel="alternate"; type="application/rss+xml"',
].join(', ');

/**
 * Tags only the homepage carries: its canonical address and schema.org data. Built from configuration, never from the
 * database, so the homepage does not depend on it. Only facts the configuration holds are stated.
 */
export function homeHead(): string {
  const base = env.FRONTEND_URL.replace(/\/+$/, '');
  const organization = { '@id': `${base}/#organization` };
  const data = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        ...organization,
        name: env.JOURNAL_NAME,
        url: `${base}/`,
        email: env.SUPPORT_EMAIL,
        logo: `${base}/favicon.svg`,
      },
      {
        '@type': 'WebSite',
        '@id': `${base}/#website`,
        name: env.JOURNAL_NAME,
        url: `${base}/`,
        inLanguage: 'en',
        publisher: organization,
        potentialAction: {
          '@type': 'SearchAction',
          target: `${base}/archive?query={search_term_string}`,
          'query-input': 'required name=search_term_string',
        },
      },
      {
        '@type': 'Periodical',
        '@id': `${base}/#journal`,
        name: env.JOURNAL_NAME,
        url: `${base}/archive`,
        isAccessibleForFree: true,
        publisher: organization,
      },
    ],
  };
  // "<" is escaped so no configured value can close the script element early
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return `  <link rel="canonical" href="${new URL('/', base).href}" />
    <script type="application/ld+json">${json}</script>
  `;
}

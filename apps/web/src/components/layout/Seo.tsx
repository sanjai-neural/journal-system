import { useEffect } from 'react';
import { BRAND_NAME } from '../../content/siteDetails.js';

interface SeoProps {
  /** Page-specific title; the journal name is appended. */
  title: string;
  /** Ask search engines not to index or follow this page. */
  noindex?: boolean;
}

/**
 * Sets the document title (announced by screen readers on navigation) and, when requested, a robots meta tag.
 * Restores the previous values on unmount so a noindex page never leaks its directive to the next route.
 */
export const Seo: React.FC<SeoProps> = ({ title, noindex = false }) => {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${title} · ${BRAND_NAME}`;

    let meta: HTMLMetaElement | null = null;
    let created = false;
    let previousContent = '';
    if (noindex) {
      meta = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
      if (!meta) {
        meta = document.createElement('meta');
        meta.name = 'robots';
        document.head.appendChild(meta);
        created = true;
      }
      previousContent = meta.content;
      meta.content = 'noindex, nofollow';
    }

    return () => {
      document.title = previousTitle;
      if (meta) {
        if (created) meta.remove();
        else meta.content = previousContent;
      }
    };
  }, [title, noindex]);

  return null;
};

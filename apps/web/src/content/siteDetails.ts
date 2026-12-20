/**
 * The journal's name, shown across the website, and the facts only its owner can state, used by the About, Contact
 * and Privacy pages.
 * A null is shown on the page as a highlighted "to be confirmed" marker: fill every one before publishing these pages.
 */
export const SITE_NAME = 'Journal of Advanced Academic Research';
export const CONTACT_EMAIL = 'support@aasans.com';
/**
 * The website's own brand — the header logo, the mobile menu, and the browser tab title. Deliberately
 * distinct from `SITE_NAME`: the site hosts several journals (and conferences), so the header carries a
 * neutral publisher name while every journal keeps its own title on its articles, citations, decision
 * letters and legal pages (AboutPage, PrivacyPage), which still use `SITE_NAME`/`SITE_DETAILS`.
 */
export const BRAND_NAME = 'Aasans Journal';

export const SITE_DETAILS = {
  /** The person or organisation legally responsible for the journal. */
  publisher: null,
  postalAddress: null,
  editorInChief: null,
  /** The fields of research the journal accepts, as one sentence. */
  scope:
    'We publish research in engineering and technology, science and mathematics, medicine and health, and business and social sciences.',
  /** What authors pay, or that there is no charge. */
  fees: 'There is currently no charge to submit or publish a paper. If we introduce a fee, we will state it here before it applies.',
  /** How long unsuccessful evaluator applications, CVs included, are kept. */
  applicationRetention: '24 months after the decision',
  /** The date the privacy policy takes effect. */
  privacyEffectiveDate: null,
} as const satisfies Record<string, string | null>;

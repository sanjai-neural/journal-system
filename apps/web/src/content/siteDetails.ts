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
  publisher: 'Aasans',
  postalAddress: 'Eachanari, Coimbatore, Tamil Nadu - 641021, India',
  editorInChief: 'Dr. Kaleeswaran. D',
  /** The fields of research the journal accepts, as one sentence. */
  scope: 'We publish multidisciplinary research across all academic disciplines.',
  /** What authors pay, or that there is no charge. */
  fees: 'Submitting a paper is free. Some journals charge a publication fee, which is due only after a paper is accepted. If a journal charges one, you see the amount when you choose that journal, before you submit.',
  /** How long unsuccessful evaluator applications, CVs included, are kept. */
  applicationRetention: 'the lifetime of the journal',
  /** The date the privacy policy takes effect. */
  privacyEffectiveDate: '1 January 2027',
} as const satisfies Record<string, string | null>;

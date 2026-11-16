/**
 * Adapter interfaces for optional third-party services. They exist so a real provider can be plugged in later WITHOUT
 * touching the workflow code, and so that, until one is, nothing can return invented data: the only implementations
 * in this build are the disabled ones, which throw instead of answering.
 */

/** Thrown by a disabled adapter. Callers must treat the feature as unavailable, never as "no result". */
export class FeatureNotConfiguredError extends Error {
  public readonly code = 'FEATURE_NOT_CONFIGURED';

  constructor(public readonly feature: 'ORCID_SIGN_IN' | 'SIMILARITY_CHECK') {
    super(`The ${feature} feature is not configured on this server.`);
    this.name = 'FeatureNotConfiguredError';
  }
}

/** Sign in with ORCID (OAuth 2.0 authorisation-code flow against the ORCID registry). */
export interface OrcidAuthProvider {
  readonly name: string;
  readonly enabled: boolean;
  /** URL the browser is sent to; `state` is the caller's anti-CSRF value. */
  authorizationUrl(state: string): string;
  /** Exchanges the returned code for the verified ORCID iD (never trusts a client-supplied iD). */
  completeSignIn(code: string): Promise<{ orcid: string; name: string | null }>;
}

export type SimilarityReportStatus = 'PENDING' | 'COMPLETE' | 'FAILED';

/** Text-similarity (plagiarism) screening of a manuscript by an external service. */
export interface SimilarityCheckProvider {
  readonly name: string;
  readonly enabled: boolean;
  submit(input: {
    paperId: string;
    versionId: string;
    fileName: string;
    file: Buffer;
  }): Promise<{ externalId: string }>;
  /** `similarityPercent` is only ever a figure reported by the provider; this system never computes or estimates one. */
  fetchReport(externalId: string): Promise<{
    status: SimilarityReportStatus;
    similarityPercent: number | null;
    reportUrl: string | null;
  }>;
}

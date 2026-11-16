import {
  FeatureNotConfiguredError,
  type OrcidAuthProvider,
  type SimilarityCheckProvider,
} from './integration.types.js';

/** The default (and, in this build, the only) ORCID adapter: every operation refuses. */
export class DisabledOrcidAuthProvider implements OrcidAuthProvider {
  public readonly name = 'disabled';
  public readonly enabled = false;

  public authorizationUrl(): string {
    throw new FeatureNotConfiguredError('ORCID_SIGN_IN');
  }

  public completeSignIn(): Promise<{ orcid: string; name: string | null }> {
    return Promise.reject(new FeatureNotConfiguredError('ORCID_SIGN_IN'));
  }
}

/** The default (and, in this build, the only) similarity adapter: every operation refuses and no score is ever produced. */
export class DisabledSimilarityCheckProvider implements SimilarityCheckProvider {
  public readonly name = 'disabled';
  public readonly enabled = false;

  public submit(): Promise<{ externalId: string }> {
    return Promise.reject(new FeatureNotConfiguredError('SIMILARITY_CHECK'));
  }

  public fetchReport(): Promise<never> {
    return Promise.reject(new FeatureNotConfiguredError('SIMILARITY_CHECK'));
  }
}

import type { FeatureFlagsDTO } from '@journal/shared-types';
import { DisabledOrcidAuthProvider, DisabledSimilarityCheckProvider } from './disabled-adapters.js';
import type { OrcidAuthProvider, SimilarityCheckProvider } from './integration.types.js';

export interface Integrations {
  orcid: OrcidAuthProvider;
  similarity: SimilarityCheckProvider;
}

/**
 * Resolves the configured adapters. Configuration is validated in config/env.ts and fails closed: credentials that are
 * partial, or that name a provider this build has no adapter for, stop the server from starting instead of silently
 * leaving a feature half-enabled. Until a verified adapter is installed, both features are the disabled ones.
 */
export function resolveIntegrations(): Integrations {
  return {
    orcid: new DisabledOrcidAuthProvider(),
    similarity: new DisabledSimilarityCheckProvider(),
  };
}

export const integrations: Integrations = resolveIntegrations();

/** What the public site and the admin console may know: which optional features are on. Never secrets. */
export function featureFlags(source: Integrations = integrations): FeatureFlagsDTO {
  return {
    orcidSignIn: { enabled: source.orcid.enabled },
    similarityCheck: { enabled: source.similarity.enabled },
  };
}

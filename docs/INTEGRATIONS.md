# Optional integrations: ORCID sign-in and similarity checking

Both features are **off**, and nothing in the product answers on their behalf. This page says what exists, what does not,
and what is needed to turn each one on.

## What exists in the code

| Piece | File | Behaviour |
|---|---|---|
| Adapter interfaces | `apps/api/src/integrations/integration.types.ts` | `OrcidAuthProvider` (authorisation URL, code exchange → verified ORCID iD) and `SimilarityCheckProvider` (submit a file, fetch the provider's report). A similarity percentage can only be a figure **reported by the provider**; this system never computes or estimates one. |
| Disabled adapters | `apps/api/src/integrations/disabled-adapters.ts` | The only implementations in this build. Every method **throws** `FeatureNotConfiguredError`; none returns an empty or placeholder result. |
| Registry | `apps/api/src/integrations/integrations.registry.ts` | Resolves the adapters and the public on/off flags. |
| Capability endpoint | `GET /api/v1/public/features` | `{ orcidSignIn: { enabled }, similarityCheck: { enabled } }`: both `false`. No configuration or secrets. |
| Admin status | Admin dashboard, "Optional integrations" card | Shows the same flags honestly ("Not configured"). |
| Start-up guard | `apps/api/src/config/env.ts` | Fails closed (see below). |

There is deliberately **no** ORCID OAuth route, no similarity route, no database column and no DTO field for a similarity
score. `tests/integrations.test.ts` fails if any of those appear without the allow-list being changed on purpose.

## Configuration rules (fail closed)

The server refuses to start, with the variable named in the message, when:

- some but not all of `ORCID_CLIENT_ID`, `ORCID_CLIENT_SECRET`, `ORCID_REDIRECT_URI` are set;
- all three are set but no verified ORCID adapter is installed in the build (so supplying credentials can never
  half-enable a feature);
- `SIMILARITY_PROVIDER` is anything other than `none`.

## What is needed to turn a feature on

**ORCID sign-in.** Real credentials from an ORCID member or public-API client registration (client id, client secret, a
registered redirect URI), then: an adapter implementing `OrcidAuthProvider` against the ORCID registry (verified against
the ORCID sandbox first), routes for the authorisation redirect and callback with a `state` check, a rule for how a
verified iD maps to an existing account (it must never create evaluator or admin accounts), a migration for the stored link,
a security review, and tests including account-takeover cases. None of that can be verified without the credentials, so
none of it has been written.

**Similarity check.** A provider choice and its API credentials (for example iThenticate, Turnitin or Copyleaks: each has
its own contract), then: an adapter implementing `SimilarityCheckProvider`, a decision on whether manuscripts may leave the
server (the original file contains author identity; send the **blinded** copy only), a migration for the stored report
reference, an admin-only view of the provider's report, and tests. Authors and evaluators must never see the report unless
the editors decide so. Again, not written until a provider and credentials exist.

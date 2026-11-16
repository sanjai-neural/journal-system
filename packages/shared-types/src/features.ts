/** Which optional integrations are switched on (GET /public/features). Never contains configuration or secrets. */
export interface FeatureFlagsDTO {
  orcidSignIn: { enabled: boolean };
  similarityCheck: { enabled: boolean };
}

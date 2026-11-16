import { Router } from 'express';
import { publicArchiveRateLimiter } from '../../middlewares/rate-limit.middleware.js';
import { asyncHandler } from '../../utils/async-handler.js';
import { sendSuccess } from '../../utils/http-response.js';
import { featureFlags } from '../../integrations/integrations.registry.js';

/** GET /api/v1/public/features: which optional integrations are switched on. Public, read-only, no secrets. */
export const publicFeaturesRouter = Router();

publicFeaturesRouter.get(
  '/',
  publicArchiveRateLimiter,
  asyncHandler(async (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=60');
    sendSuccess(res, featureFlags());
  }),
);

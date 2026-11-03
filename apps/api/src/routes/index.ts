import { Router } from 'express';
import { healthRoutes } from './health.routes.js';

const router = Router();

// Mount Health Check endpoint under /api/v1/health
router.use('/health', healthRoutes);

export const apiRouter = router;

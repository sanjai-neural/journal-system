import type { Request, Response, NextFunction } from 'express';
import type { HealthCheckResponse } from '@journal/shared-types';
import { HealthService } from '../services/health.service.js';
import { HttpStatus } from '../constants/http.constants.js';

/**
 * GET /api/v1/health — 200 when the database and storage are both usable, 503 (same body shape, success:false)
 * when anything is degraded, so infrastructure that only looks at the status code reacts correctly.
 */
export const getHealth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const healthData = await HealthService.getHealth();
    const healthy = healthData.status === 'healthy';

    const response: HealthCheckResponse = {
      success: healthy,
      message: healthy ? 'Journal API is running' : 'Journal API is degraded',
      data: healthData,
    };

    res.status(healthy ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE).json(response);
  } catch (error) {
    next(error);
  }
};

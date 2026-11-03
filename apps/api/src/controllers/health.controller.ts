import type { Request, Response, NextFunction } from 'express';
import type { HealthCheckResponse } from '@journal/shared-types';
import { HealthService } from '../services/health.service.js';
import { HttpStatus } from '../constants/http.constants.js';

export const getHealth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const healthData = await HealthService.getHealth();

    const response: HealthCheckResponse = {
      success: true,
      message: 'Journal API is running',
      data: healthData,
    };

    res.status(HttpStatus.OK).json(response);
  } catch (error) {
    next(error);
  }
};

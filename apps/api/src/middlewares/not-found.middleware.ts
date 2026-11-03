import type { Request, Response } from 'express';
import type { ApiErrorResponse } from '@journal/shared-types';
import { ErrorCode, HttpStatus } from '../constants/http.constants.js';

export const notFoundHandler = (req: Request, res: Response): void => {
  const errorResponse: ApiErrorResponse = {
    success: false,
    error: {
      code: ErrorCode.NOT_FOUND,
      message: `Cannot ${req.method} ${req.originalUrl} — route not found`,
    },
    timestamp: new Date().toISOString(),
  };

  res.status(HttpStatus.NOT_FOUND).json(errorResponse);
};

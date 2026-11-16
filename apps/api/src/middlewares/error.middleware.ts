import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import type { ApiErrorResponse } from '@journal/shared-types';
import { ErrorCode, HttpStatus } from '../constants/http.constants.js';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;

  constructor(
    message: string,
    statusCode: number = HttpStatus.BAD_REQUEST,
    code: string = ErrorCode.VALIDATION_ERROR,
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

export const errorHandler = (
  err: Error | AppError | ZodError,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  next: NextFunction,
): void => {
  const timestamp = new Date().toISOString();

  // Zod Validation Errors
  if (err instanceof ZodError) {
    const errorResponse: ApiErrorResponse = {
      success: false,
      error: {
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Request payload validation failed',
        details: err.errors.map((e) => ({
          field: e.path.join('.'),
          message: e.message,
        })),
      },
      timestamp,
    };
    res.status(HttpStatus.BAD_REQUEST).json(errorResponse);
    return;
  }

  // Known Operational App Errors
  if (err instanceof AppError) {
    const errorResponse: ApiErrorResponse = {
      success: false,
      error: {
        code: err.code,
        message: err.message,
      },
      timestamp,
    };
    res.status(err.statusCode).json(errorResponse);
    return;
  }

  // Unhandled / Internal Server Errors
  console.error('Unhandled Application Exception:', err);

  const errorResponse: ApiErrorResponse = {
    success: false,
    error: {
      code: ErrorCode.INTERNAL_SERVER_ERROR,
      message:
        process.env.NODE_ENV === 'production' ? 'An unexpected server error occurred' : err.message,
    },
    timestamp,
  };

  res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(errorResponse);
};

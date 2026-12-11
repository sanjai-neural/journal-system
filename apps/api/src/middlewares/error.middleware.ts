import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import type { ApiErrorResponse } from '@journal/shared-types';
import { ErrorCode, HttpStatus } from '../constants/http.constants.js';
import { logger } from '../logger.js';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;
  /** Several reasons at once (for example everything that blocks a release). Same shape as validation details. */
  public readonly details?: Array<{ field: string; message: string }>;

  constructor(
    message: string,
    statusCode: number = HttpStatus.BAD_REQUEST,
    code: string = ErrorCode.VALIDATION_ERROR,
    details?: Array<{ field: string; message: string }>,
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

interface HttpLikeError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
  expose?: boolean;
}

/** Maps errors raised by Express' body parsers (http-errors) to precise 4xx responses. */
function classifyParserError(err: Error): { status: number; code: string; message: string } | null {
  const e = err as HttpLikeError;
  if (e.type === 'entity.too.large') {
    return {
      status: HttpStatus.PAYLOAD_TOO_LARGE,
      code: ErrorCode.PAYLOAD_TOO_LARGE,
      message: 'The request body exceeds the maximum allowed size.',
    };
  }
  if (e.type === 'entity.parse.failed' || (err instanceof SyntaxError && e.status === 400)) {
    return {
      status: HttpStatus.BAD_REQUEST,
      code: ErrorCode.INVALID_JSON,
      message: 'The request body is not valid JSON.',
    };
  }
  const status = e.status ?? e.statusCode;
  if (typeof status === 'number' && status >= 400 && status < 500 && e.expose === true) {
    return { status, code: ErrorCode.BAD_REQUEST, message: err.message };
  }
  return null;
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

  // Request-body parser failures are the CLIENT's fault: they must never surface as 500s
  // (which would page operators and hide the real cause from the caller).
  const parserError = classifyParserError(err);
  if (parserError) {
    const errorResponse: ApiErrorResponse = {
      success: false,
      error: { code: parserError.code, message: parserError.message },
      timestamp,
    };
    res.status(parserError.status).json(errorResponse);
    return;
  }

  // Known Operational App Errors
  if (err instanceof AppError) {
    const errorResponse: ApiErrorResponse = {
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
      timestamp,
    };
    res.status(err.statusCode).json(errorResponse);
    return;
  }

  // Unhandled / Internal Server Errors
  logger.error({ err, requestId: req.id }, 'Unhandled application exception');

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

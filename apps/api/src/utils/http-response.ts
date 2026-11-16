import type { Response } from 'express';
import { HttpStatus } from '../constants/http.constants.js';

export interface PageMeta {
  page?: number;
  pageSize?: number;
  totalCount?: number;
  totalPages?: number;
}

interface SendOptions {
  status?: number;
  message?: string;
  meta?: PageMeta;
}

/** Sends the standard `{ success: true, data, message?, meta? }` envelope. */
export function sendSuccess<T>(res: Response, data: T, options: SendOptions = {}): void {
  res.status(options.status ?? HttpStatus.OK).json({
    success: true,
    ...(options.message ? { message: options.message } : {}),
    data,
    ...(options.meta ? { meta: options.meta } : {}),
  });
}

export function sendCreated<T>(res: Response, data: T, message?: string): void {
  sendSuccess(res, data, { status: HttpStatus.CREATED, message });
}

import type { ApiErrorResponse, ApiSuccessResponse } from '@journal/shared-types';
import { config } from '../config/env.js';

export class ApiClientError extends Error {
  public readonly code: string;
  public readonly status: number;
  public readonly details?: { field: string; message: string }[];

  constructor(
    message: string,
    status: number,
    code = 'API_ERROR',
    details?: { field: string; message: string }[],
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function apiRequest<T>(
  endpoint: string,
  options: RequestInit = {},
): Promise<ApiSuccessResponse<T>> {
  const url = `${config.apiBaseUrl}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

  const defaultHeaders: HeadersInit = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  const response = await fetch(url, {
    ...options,
    headers: {
      ...defaultHeaders,
      ...options.headers,
    },
  });

  const isJson = response.headers.get('content-type')?.includes('application/json');
  const body = isJson ? await response.json() : null;

  if (!response.ok) {
    if (body && typeof body === 'object' && 'error' in body) {
      const errorPayload = body as ApiErrorResponse;
      throw new ApiClientError(
        errorPayload.error.message || 'API request failed',
        response.status,
        errorPayload.error.code,
        errorPayload.error.details,
      );
    }
    throw new ApiClientError(response.statusText || 'Network request failed', response.status);
  }

  return body as ApiSuccessResponse<T>;
}

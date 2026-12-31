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

// In-memory token management
let inMemoryAccessToken: string | null = null;
let sessionGenerationId = 0;

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
  sessionGenerationId++;
}

export function getSessionGeneration(): number {
  return sessionGenerationId;
}

// Hook to invoke refresh when 401 occurs
type RefreshTokenHandler = () => Promise<string | null>;
let refreshTokenHandler: RefreshTokenHandler | null = null;

export function setRefreshTokenHandler(handler: RefreshTokenHandler | null): void {
  refreshTokenHandler = handler;
}

// Hook to prompt for a step-up code when 403 STEP_UP_REQUIRED occurs. Resolves true once verified (the
// original request is then retried once, the same ceiling the 401/refresh path uses), or false if the
// admin cancels (the original 403 then surfaces normally, the same as a refresh that returns no token).
type StepUpHandler = () => Promise<boolean>;
let stepUpHandler: StepUpHandler | null = null;

export function setStepUpHandler(handler: StepUpHandler | null): void {
  stepUpHandler = handler;
}

export interface ApiRequestOptions extends RequestInit {
  _isRetry?: boolean;
}

/**
 * Builds the request URL. Callers may pass either a base-relative path ("/papers") or a fully
 * prefixed API path ("/api/v1/auth/login"); the version prefix is never applied twice.
 */
export function buildApiUrl(endpoint: string): string {
  const base = config.apiBaseUrl.replace(/\/+$/, '');
  const path = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const relative = path.replace(/^\/api\/v1(?=\/|\?|$)/, '');
  return `${base}${relative}`;
}

const NO_REFRESH_ENDPOINTS = [
  '/auth/login',
  '/auth/admin/login',
  '/auth/refresh',
  '/auth/refresh-recovery',
  '/auth/reconcile-cookie',
  '/auth/logout',
];

/**
 * Performs an authenticated fetch with the in-memory bearer token and a single transparent
 * refresh-and-retry on 401. Returns the raw Response so JSON and binary callers can share it.
 */
async function authenticatedFetch(
  endpoint: string,
  options: ApiRequestOptions = {},
  accept = 'application/json',
): Promise<Response> {
  const url = buildApiUrl(endpoint);
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;

  const defaultHeaders: Record<string, string> = {
    Accept: accept,
    'X-Requested-With': 'XMLHttpRequest',
  };

  if (!isFormData && options.body !== undefined) {
    defaultHeaders['Content-Type'] = 'application/json';
  }

  if (inMemoryAccessToken) {
    defaultHeaders['Authorization'] = `Bearer ${inMemoryAccessToken}`;
  }

  const { _isRetry, ...fetchOptions } = options;
  const response = await fetch(url, {
    ...fetchOptions,
    credentials: 'include',
    headers: {
      ...defaultHeaders,
      ...options.headers,
    },
  });

  // Handle 401 Unauthorized with single retry ceiling
  if (
    response.status === 401 &&
    !_isRetry &&
    refreshTokenHandler &&
    !NO_REFRESH_ENDPOINTS.some((path) => endpoint.includes(path))
  ) {
    try {
      const newToken = await refreshTokenHandler();
      if (newToken) {
        return authenticatedFetch(endpoint, { ...options, _isRetry: true }, accept);
      }
    } catch {
      // Refresh failed; fall through and surface the original 401
    }
  }

  // Handle 403 STEP_UP_REQUIRED with the same single retry ceiling. Peeks the body via clone() so the
  // original response is left intact for the caller to read if this branch does not retry.
  if (
    response.status === 403 &&
    !_isRetry &&
    stepUpHandler &&
    !endpoint.includes('/auth/admin/step-up')
  ) {
    const body = await response
      .clone()
      .json()
      .catch(() => null);
    if (body?.error?.code === 'STEP_UP_REQUIRED') {
      try {
        const verified = await stepUpHandler();
        if (verified) {
          return authenticatedFetch(endpoint, { ...options, _isRetry: true }, accept);
        }
      } catch {
        // Step-up failed or was cancelled; fall through and surface the original 403
      }
    }
  }

  return response;
}

async function toApiError(response: Response): Promise<ApiClientError> {
  const isJson = response.headers.get('content-type')?.includes('application/json');
  const body = isJson ? await response.json().catch(() => null) : null;
  if (body && typeof body === 'object' && 'error' in body) {
    const errorPayload = body as ApiErrorResponse;
    return new ApiClientError(
      errorPayload.error.message || 'API request failed',
      response.status,
      errorPayload.error.code,
      errorPayload.error.details,
    );
  }
  return new ApiClientError(response.statusText || 'Network request failed', response.status);
}

/**
 * Reads every chosen file before anything is sent. A file picked from a cloud app on a phone may not be readable,
 * and the browser then drops the whole request without saying why.
 */
async function readFiles(form: FormData): Promise<FormData> {
  const copy = new FormData();
  for (const [name, value] of Array.from(form.entries())) {
    if (typeof value === 'string') {
      copy.append(name, value);
      continue;
    }
    const bytes = await value.arrayBuffer().catch(() => {
      throw new ApiClientError(
        `We could not read "${value.name}". If it is in Google Drive, iCloud or another app, save it to your device first, then choose it again.`,
        0,
        'FILE_UNREADABLE',
      );
    });
    copy.append(name, new Blob([bytes], { type: value.type }), value.name);
  }
  return copy;
}

export async function apiRequest<T>(
  endpoint: string,
  options: ApiRequestOptions = {},
): Promise<ApiSuccessResponse<T>> {
  const response = await authenticatedFetch(
    endpoint,
    options.body instanceof FormData
      ? { ...options, body: await readFiles(options.body) }
      : options,
  );

  const isJson = response.headers.get('content-type')?.includes('application/json');
  if (!response.ok) {
    throw await toApiError(response);
  }
  const body = isJson ? await response.json() : null;
  return body as ApiSuccessResponse<T>;
}

export interface DownloadedFile {
  blob: Blob;
  fileName: string;
  /** Response headers (for example the audit export's X-Export-Truncated). */
  headers?: Headers;
}

const parseFileName = (header: string | null, fallback: string): string => {
  if (!header) return fallback;
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header);
  return match ? decodeURIComponent(match[1]) : fallback;
};

/**
 * Downloads a protected binary resource. Browser navigation (`<a href>`) cannot carry the in-memory
 * bearer token, so protected files MUST be fetched through this helper and saved from a Blob.
 */
export async function apiDownload(
  endpoint: string,
  fallbackFileName = 'download',
): Promise<DownloadedFile> {
  const response = await authenticatedFetch(endpoint, { method: 'GET' }, '*/*');
  if (!response.ok) {
    throw await toApiError(response);
  }
  const blob = await response.blob();
  return {
    blob,
    fileName: parseFileName(response.headers.get('content-disposition'), fallbackFileName),
    headers: response.headers,
  };
}

/** Triggers a browser "save as" for an in-memory file. */
export function saveBlob(file: DownloadedFile): void {
  const objectUrl = URL.createObjectURL(file.blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = file.fileName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
}

export const apiClient = {
  get: <T>(endpoint: string) => apiRequest<T>(endpoint, { method: 'GET' }),
  post: <T>(endpoint: string, data?: unknown) =>
    apiRequest<T>(endpoint, {
      method: 'POST',
      body: data === undefined ? undefined : JSON.stringify(data),
    }),
  put: <T>(endpoint: string, data: unknown) =>
    apiRequest<T>(endpoint, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  patch: <T>(endpoint: string, data: unknown) =>
    apiRequest<T>(endpoint, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  delete: <T>(endpoint: string) => apiRequest<T>(endpoint, { method: 'DELETE' }),
  upload: <T>(endpoint: string, formData: FormData, method: 'POST' | 'PUT' = 'POST') =>
    apiRequest<T>(endpoint, {
      method,
      body: formData,
    }),
};

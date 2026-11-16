/**
 * Pagination metadata attached to list responses.
 */
export interface ApiPageMeta {
  page?: number;
  pageSize?: number;
  totalCount?: number;
  totalPages?: number;
}

/**
 * Standard API Success Response Envelope
 */
export interface ApiSuccessResponse<T> {
  success: true;
  message?: string;
  data: T;
  meta?: ApiPageMeta;
}

/**
 * Standard API Error Field Detail
 */
export interface ApiErrorDetail {
  field: string;
  message: string;
}

/**
 * Standard API Error Response Envelope
 */
export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetail[];
  };
  timestamp: string;
}

/**
 * Real System Telemetry for Health Check
 */
export interface HealthCheckData {
  status: 'healthy' | 'degraded';
  timestamp: string;
  uptimeSeconds: number;
  environment: string;
  version: string;
  services: {
    database: 'connected' | 'disconnected' | 'not_configured';
    storage: 'available' | 'unavailable';
  };
  system?: {
    nodeVersion: string;
    memoryUsageMb: number;
  };
}

/**
 * Complete Health Check Response Type
 */
export type HealthCheckResponse = ApiSuccessResponse<HealthCheckData>;

import type { HealthCheckData, HealthCheckResponse } from '@journal/shared-types';
import { apiRequest } from './api-client.js';

export const HealthService = {
  async check(): Promise<HealthCheckResponse> {
    return apiRequest<HealthCheckData>('/health');
  },
};

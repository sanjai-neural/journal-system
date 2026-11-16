import type { FeatureFlagsDTO } from '@journal/shared-types';
import { apiClient } from './api-client.js';

export const featuresApi = {
  async flags(): Promise<FeatureFlagsDTO> {
    return (await apiClient.get<FeatureFlagsDTO>('/public/features')).data;
  },
};

import { useQuery } from '@tanstack/react-query';
import { HealthService } from '../services/health.service.js';

export function useHealth() {
  return useQuery({
    queryKey: ['system-health'],
    queryFn: async () => {
      const start = performance.now();
      const response = await HealthService.check();
      const latencyMs = Math.round(performance.now() - start);
      return {
        ...response,
        latencyMs,
      };
    },
    refetchInterval: 15000, // Periodic telemetry refresh
    retry: 2,
  });
}

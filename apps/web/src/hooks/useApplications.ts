import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { applicationsApi, type ApplicationQueueParams } from '../services/applications.api.js';
import { useApiMutation } from './useApiMutation.js';

const KEY = ['admin', 'applications'] as const;

export function useApplicationQueue(params: ApplicationQueueParams, refetchSeconds?: number) {
  return useQuery({
    queryKey: [...KEY, 'queue', params],
    queryFn: () => applicationsApi.queue(params),
    placeholderData: keepPreviousData,
    refetchInterval: refetchSeconds ? refetchSeconds * 1000 : false,
  });
}

export function useApplication(id: string | null) {
  return useQuery({
    queryKey: [...KEY, 'detail', id],
    queryFn: () => applicationsApi.get(id as string),
    enabled: Boolean(id),
  });
}

export function useApplicationDecisions() {
  return {
    approve: useApiMutation(
      (vars: { id: string; notes?: string }) =>
        applicationsApi.approve(vars.id, { notes: vars.notes }),
      {
        invalidate: [[...KEY]],
        success: 'Application approved — the invitation has been e-mailed.',
      },
    ),
    reject: useApiMutation(
      (vars: { id: string; notes: string }) =>
        applicationsApi.reject(vars.id, { notes: vars.notes }),
      {
        invalidate: [[...KEY]],
        success: 'Application rejected — the applicant has been notified politely.',
      },
    ),
  };
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ConferenceStatus } from '@journal/shared-types';
import { useToast } from '../components/ui/Toast.js';
import { toErrorCode, toErrorMessage } from '../utils/errors.js';
import {
  conferencesAdminApi,
  type ConferencePapersQuery,
} from '../services/conferences-admin.api.js';

export const CONFERENCES_KEY = ['admin', 'conferences'];

export const useConferences = (filter: { status?: ConferenceStatus; search?: string } = {}) =>
  useQuery({
    queryKey: [...CONFERENCES_KEY, 'list', filter],
    queryFn: () => conferencesAdminApi.list(filter),
  });

export const useConference = (id: string) =>
  useQuery({
    queryKey: [...CONFERENCES_KEY, 'detail', id],
    queryFn: () => conferencesAdminApi.get(id),
    enabled: Boolean(id),
  });

export const useConferenceTracks = (id: string) =>
  useQuery({
    queryKey: [...CONFERENCES_KEY, 'tracks', id],
    queryFn: () => conferencesAdminApi.tracks(id),
    enabled: Boolean(id),
  });

export const useConferenceFiles = (id: string) =>
  useQuery({
    queryKey: [...CONFERENCES_KEY, 'files', id],
    queryFn: () => conferencesAdminApi.files(id),
    enabled: Boolean(id),
  });

export const useConferenceExtensions = (id: string) =>
  useQuery({
    queryKey: [...CONFERENCES_KEY, 'extensions', id],
    queryFn: () => conferencesAdminApi.extensions(id),
    enabled: Boolean(id),
  });

export const useConferencePapers = (id: string, query: ConferencePapersQuery) =>
  useQuery({
    queryKey: [...CONFERENCES_KEY, 'papers', id, query],
    queryFn: () => conferencesAdminApi.papers(id, query),
    enabled: Boolean(id),
  });

export const useConferenceCommittee = (id: string) =>
  useQuery({
    queryKey: [...CONFERENCES_KEY, 'committee', id],
    queryFn: () => conferencesAdminApi.committee(id),
    enabled: Boolean(id),
  });

export const useConferenceReleasePreview = (id: string) =>
  useQuery({
    queryKey: [...CONFERENCES_KEY, 'release-preview', id],
    queryFn: () => conferencesAdminApi.releasePreview(id),
    enabled: Boolean(id),
  });

export const useConferenceFailedReleaseEmails = (id: string) =>
  useQuery({
    queryKey: [...CONFERENCES_KEY, 'failed-release-emails', id],
    queryFn: () => conferencesAdminApi.failedReleaseEmails(id),
    enabled: Boolean(id),
  });

export function useRefreshConferences() {
  const queryClient = useQueryClient();
  return (id?: string) => {
    void queryClient.invalidateQueries({ queryKey: CONFERENCES_KEY });
    if (id) {
      void queryClient.invalidateQueries({ queryKey: [...CONFERENCES_KEY, 'detail', id] });
      void queryClient.invalidateQueries({ queryKey: [...CONFERENCES_KEY, 'release-preview', id] });
      void queryClient.invalidateQueries({
        queryKey: [...CONFERENCES_KEY, 'failed-release-emails', id],
      });
    }
    // conference papers are also journal papers under the hood, for admin screening
    void queryClient.invalidateQueries({ queryKey: ['admin', 'papers'] });
  };
}

export const STALE_MESSAGE =
  'This was changed by someone else since you opened it. Reload and try again.';

interface ActionOptions<T> {
  success?: string | ((result: T) => string);
  onDone?: (result: T) => void;
  onStale?: (message: string) => void;
  onError?: (error: unknown) => void;
  showsValidationErrors?: boolean;
  conferenceId?: string;
}

/** One conference change: the data is read again afterwards, and a stale view (409) gets its own message. */
export function useConferenceAction<TVars, TResult>(
  run: (vars: TVars) => Promise<TResult>,
  options: ActionOptions<TResult> = {},
) {
  const refresh = useRefreshConferences();
  const toast = useToast();
  return useMutation<TResult, Error, TVars>({
    mutationFn: run,
    onSuccess: (result) => {
      refresh(options.conferenceId);
      if (options.success) {
        toast.success(
          typeof options.success === 'function' ? options.success(result) : options.success,
        );
      }
      options.onDone?.(result);
    },
    onError: (error) => {
      refresh(options.conferenceId);
      if (toErrorCode(error) === 'STALE_VERSION') {
        options.onStale?.(STALE_MESSAGE);
        toast.error(STALE_MESSAGE);
      } else if (!(options.showsValidationErrors && toErrorCode(error) === 'VALIDATION_ERROR')) {
        toast.error(toErrorMessage(error));
      }
      options.onError?.(error);
    },
  });
}

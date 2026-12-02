import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { JournalStatus } from '@journal/shared-types';
import { useToast } from '../components/ui/Toast.js';
import { toErrorCode, toErrorMessage } from '../utils/errors.js';
import { journalsAdminApi } from '../services/journals-admin.api.js';

export const JOURNALS_KEY = ['admin', 'journals'];

export const useJournals = (filter: { status?: JournalStatus } = {}) =>
  useQuery({
    queryKey: [...JOURNALS_KEY, 'list', filter],
    queryFn: () => journalsAdminApi.list(filter),
  });

export const useJournal = (id: string) =>
  useQuery({
    queryKey: [...JOURNALS_KEY, 'detail', id],
    queryFn: () => journalsAdminApi.get(id),
    enabled: Boolean(id),
  });

export const useJournalSubjectCategories = (id: string) =>
  useQuery({
    queryKey: [...JOURNALS_KEY, 'subject-categories', id],
    queryFn: () => journalsAdminApi.subjectCategories(id),
    enabled: Boolean(id),
  });

export function useRefreshJournals() {
  const queryClient = useQueryClient();
  return (id?: string) => {
    void queryClient.invalidateQueries({ queryKey: JOURNALS_KEY });
    if (id) {
      void queryClient.invalidateQueries({ queryKey: [...JOURNALS_KEY, 'detail', id] });
      void queryClient.invalidateQueries({
        queryKey: [...JOURNALS_KEY, 'subject-categories', id],
      });
    }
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
  journalId?: string;
}

/** One journal change: the data is read again afterwards, and a stale view (409) gets its own message. */
export function useJournalAction<TVars, TResult>(
  run: (vars: TVars) => Promise<TResult>,
  options: ActionOptions<TResult> = {},
) {
  const refresh = useRefreshJournals();
  const toast = useToast();
  return useMutation<TResult, Error, TVars>({
    mutationFn: run,
    onSuccess: (result) => {
      refresh(options.journalId);
      if (options.success) {
        toast.success(
          typeof options.success === 'function' ? options.success(result) : options.success,
        );
      }
      options.onDone?.(result);
    },
    onError: (error) => {
      refresh(options.journalId);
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

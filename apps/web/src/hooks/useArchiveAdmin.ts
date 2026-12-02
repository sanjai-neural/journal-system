import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { IssueStatus } from '@journal/shared-types';
import { useToast } from '../components/ui/Toast.js';
import { toErrorCode, toErrorMessage } from '../utils/errors.js';
import { archiveAdminApi } from '../services/archive-admin.api.js';
import { STAGE_COUNTS_KEY } from './useAdmin.js';

export const ARCHIVE_KEY = ['admin', 'archive'];

export const useJournalSettings = (journalId?: string) =>
  useQuery({
    queryKey: [...ARCHIVE_KEY, 'settings', journalId],
    queryFn: () => archiveAdminApi.settings(journalId),
  });
export const useVolumes = () =>
  useQuery({ queryKey: [...ARCHIVE_KEY, 'volumes'], queryFn: () => archiveAdminApi.volumes() });
export const useIssues = (filter: { status?: IssueStatus } = {}, enabled = true) =>
  useQuery({
    queryKey: [...ARCHIVE_KEY, 'issues', filter],
    queryFn: () => archiveAdminApi.issues(filter),
    enabled,
  });
export const useIssue = (issueId: string) =>
  useQuery({
    queryKey: [...ARCHIVE_KEY, 'issue', issueId],
    queryFn: () => archiveAdminApi.issue(issueId),
    enabled: Boolean(issueId),
  });
export const useIssueCandidates = (issueId: string, enabled: boolean) =>
  useQuery({
    queryKey: [...ARCHIVE_KEY, 'candidates', issueId],
    queryFn: () => archiveAdminApi.candidates(issueId),
    enabled,
  });
export const useUnassigned = () =>
  useQuery({
    queryKey: [...ARCHIVE_KEY, 'unassigned'],
    queryFn: () => archiveAdminApi.unassigned(),
  });

/** Everything an archive change can alter, including production lists, submission counts and the public pages. */
export function useRefreshArchive() {
  const queryClient = useQueryClient();
  return () => {
    for (const key of [
      ARCHIVE_KEY,
      ['admin', 'production'],
      ['admin', 'publications'],
      ['admin', 'papers'],
      ['admin', 'paper'],
      ['admin', 'overview'],
      STAGE_COUNTS_KEY,
      ['archive'],
    ]) {
      void queryClient.invalidateQueries({ queryKey: key });
    }
  };
}

export const STALE_MESSAGE =
  'This was changed by someone else since you opened it. The latest version is now shown; make your change again.';

interface ActionOptions<T> {
  success?: string | ((result: T) => string);
  onDone?: (result: T) => void;
  /** Called when the server refused because the editor's view was out of date. */
  onStale?: (message: string) => void;
  onError?: (error: unknown) => void;
  /** The screen shows rejected input itself (next to the fields): no second announcement. */
  showsValidationErrors?: boolean;
}

/**
 * One archive change. Whatever happens, the data is read again, so the screen shows what the database holds; a stale
 * view (409 STALE_VERSION) gets its own clear message.
 */
export function useArchiveAction<TVars, TResult>(
  run: (vars: TVars) => Promise<TResult>,
  options: ActionOptions<TResult> = {},
) {
  const refresh = useRefreshArchive();
  const toast = useToast();
  return useMutation<TResult, Error, TVars>({
    mutationFn: run,
    onSuccess: (result) => {
      refresh();
      if (options.success) {
        toast.success(
          typeof options.success === 'function' ? options.success(result) : options.success,
        );
      }
      options.onDone?.(result);
    },
    onError: (error) => {
      refresh();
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

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { archiveApi, type ArchiveSearchParams } from '../services/archive.api.js';

export function useArchiveSearch(params: ArchiveSearchParams, journalSlug?: string) {
  return useQuery({
    queryKey: ['archive', journalSlug, 'search', params],
    queryFn: () => archiveApi.search(params, journalSlug),
    placeholderData: keepPreviousData,
  });
}

export function useArchiveVolumes(journalSlug?: string) {
  return useQuery({
    queryKey: ['archive', journalSlug, 'volumes'],
    queryFn: () => archiveApi.volumes(journalSlug),
    staleTime: 60_000,
  });
}

export function useArticle(identifier: string, journalSlug?: string) {
  return useQuery({
    queryKey: ['archive', journalSlug, 'article', identifier],
    queryFn: () => archiveApi.article(identifier, journalSlug),
    enabled: Boolean(identifier),
    retry: false,
  });
}

export function useCitation(
  identifier: string,
  format: 'bibtex' | 'apa',
  enabled: boolean,
  journalSlug?: string,
) {
  return useQuery({
    queryKey: ['archive', journalSlug, 'citation', identifier, format],
    queryFn: () => archiveApi.citation(identifier, format, journalSlug),
    enabled,
  });
}

export function usePublicIssues(journalSlug?: string) {
  return useQuery({
    queryKey: ['archive', journalSlug, 'issues'],
    queryFn: () => archiveApi.issues(journalSlug),
    staleTime: 60_000,
  });
}

export function usePublicIssue(issueId: string, journalSlug?: string) {
  return useQuery({
    queryKey: ['archive', journalSlug, 'issue', issueId],
    queryFn: () => archiveApi.issue(issueId, journalSlug),
    enabled: Boolean(issueId),
    retry: false,
  });
}

export function useCurrentIssue(journalSlug?: string) {
  return useQuery({
    queryKey: ['archive', journalSlug, 'current-issue'],
    queryFn: () => archiveApi.currentIssue(journalSlug),
    staleTime: 60_000,
  });
}

export function useOnlineFirst(page: number, pageSize: number, journalSlug?: string) {
  return useQuery({
    queryKey: ['archive', journalSlug, 'online-first', page, pageSize],
    queryFn: () => archiveApi.onlineFirst(page, pageSize, journalSlug),
    placeholderData: keepPreviousData,
  });
}

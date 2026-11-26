import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { archiveApi, type ArchiveSearchParams } from '../services/archive.api.js';

export function useArchiveSearch(params: ArchiveSearchParams) {
  return useQuery({
    queryKey: ['archive', 'search', params],
    queryFn: () => archiveApi.search(params),
    placeholderData: keepPreviousData,
  });
}

export function useArchiveVolumes() {
  return useQuery({
    queryKey: ['archive', 'volumes'],
    queryFn: () => archiveApi.volumes(),
    staleTime: 60_000,
  });
}

export function useArticle(identifier: string) {
  return useQuery({
    queryKey: ['archive', 'article', identifier],
    queryFn: () => archiveApi.article(identifier),
    enabled: Boolean(identifier),
    retry: false,
  });
}

export function useCitation(identifier: string, format: 'bibtex' | 'apa', enabled: boolean) {
  return useQuery({
    queryKey: ['archive', 'citation', identifier, format],
    queryFn: () => archiveApi.citation(identifier, format),
    enabled,
  });
}

export function usePublicIssues() {
  return useQuery({
    queryKey: ['archive', 'issues'],
    queryFn: () => archiveApi.issues(),
    staleTime: 60_000,
  });
}

export function usePublicIssue(issueId: string) {
  return useQuery({
    queryKey: ['archive', 'issue', issueId],
    queryFn: () => archiveApi.issue(issueId),
    enabled: Boolean(issueId),
    retry: false,
  });
}

export function useCurrentIssue() {
  return useQuery({
    queryKey: ['archive', 'current-issue'],
    queryFn: () => archiveApi.currentIssue(),
    staleTime: 60_000,
  });
}

export function useOnlineFirst(page: number, pageSize: number) {
  return useQuery({
    queryKey: ['archive', 'online-first', page, pageSize],
    queryFn: () => archiveApi.onlineFirst(page, pageSize),
    placeholderData: keepPreviousData,
  });
}

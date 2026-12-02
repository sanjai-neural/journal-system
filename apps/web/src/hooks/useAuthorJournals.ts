import { useQuery } from '@tanstack/react-query';
import { authorJournalsApi } from '../services/author-journals.api.js';

/** "Paper position" linked lists for the journal submission wizard (AGENTS.md §3.6, chunk 4). */
export function useAuthorJournals() {
  return useQuery({
    queryKey: ['author', 'journals'],
    queryFn: () => authorJournalsApi.list(),
  });
}

export function useAuthorJournalVolumes(journalId: string) {
  return useQuery({
    queryKey: ['author', 'journals', journalId, 'volumes'],
    queryFn: () => authorJournalsApi.volumes(journalId),
    enabled: Boolean(journalId),
  });
}

export function useAuthorJournalIssues(journalId: string, volumeId?: string) {
  return useQuery({
    queryKey: ['author', 'journals', journalId, 'issues', volumeId ?? ''],
    queryFn: () => authorJournalsApi.issues(journalId, volumeId),
    enabled: Boolean(journalId),
  });
}

export function useAuthorJournalSubjectCategories(journalId: string) {
  return useQuery({
    queryKey: ['author', 'journals', journalId, 'subject-categories'],
    queryFn: () => authorJournalsApi.subjectCategories(journalId),
    enabled: Boolean(journalId),
  });
}

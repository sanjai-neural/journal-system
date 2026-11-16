import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { papersApi } from '../services/papers.api.js';
import {
  CreatePaperPayload,
  UpdatePaperPayload,
  CreatePaperAuthorPayload,
  UpdatePaperAuthorPayload,
  UpdateAuthorProfilePayload,
} from '@journal/shared-types';

export function useAuthorDashboardMetrics() {
  return useQuery({
    queryKey: ['author', 'metrics'],
    queryFn: () => papersApi.getDashboardMetrics(),
    refetchInterval: 30000,
  });
}

export function useAuthorPapers(params?: { status?: string; page?: number; pageSize?: number }) {
  return useQuery({
    queryKey: ['author', 'papers', params],
    queryFn: () => papersApi.listPapers(params),
  });
}

export function usePaperDetail(paperId: string) {
  return useQuery({
    queryKey: ['paper', paperId],
    queryFn: () => papersApi.getPaper(paperId),
    enabled: Boolean(paperId),
  });
}

export function usePaperValidation(paperId: string) {
  return useQuery({
    queryKey: ['paper', paperId, 'validate'],
    queryFn: () => papersApi.validateSubmission(paperId),
    enabled: Boolean(paperId),
  });
}

export function useAuthorProfile() {
  return useQuery({
    queryKey: ['author', 'profile'],
    queryFn: () => papersApi.getProfile(),
  });
}

export function usePaperMutations(paperId?: string) {
  const queryClient = useQueryClient();

  const createDraft = useMutation({
    mutationFn: (payload: CreatePaperPayload) => papersApi.createDraft(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['author', 'papers'] });
      queryClient.invalidateQueries({ queryKey: ['author', 'metrics'] });
    },
  });

  const updateDraft = useMutation({
    mutationFn: (payload: UpdatePaperPayload) => {
      if (!paperId) throw new Error('paperId required');
      return papersApi.updateDraft(paperId, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['paper', paperId] });
      queryClient.invalidateQueries({ queryKey: ['author', 'papers'] });
    },
  });

  const deleteDraft = useMutation({
    mutationFn: (id: string) => papersApi.deleteDraft(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['author', 'papers'] });
      queryClient.invalidateQueries({ queryKey: ['author', 'metrics'] });
    },
  });

  const addAuthor = useMutation({
    mutationFn: (payload: CreatePaperAuthorPayload) => {
      if (!paperId) throw new Error('paperId required');
      return papersApi.addAuthor(paperId, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['paper', paperId] });
      queryClient.invalidateQueries({ queryKey: ['paper', paperId, 'validate'] });
    },
  });

  const updateAuthor = useMutation({
    mutationFn: ({
      authorId,
      payload,
    }: {
      authorId: string;
      payload: UpdatePaperAuthorPayload;
    }) => {
      if (!paperId) throw new Error('paperId required');
      return papersApi.updateAuthor(paperId, authorId, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['paper', paperId] });
      queryClient.invalidateQueries({ queryKey: ['paper', paperId, 'validate'] });
    },
  });

  const removeAuthor = useMutation({
    mutationFn: (authorId: string) => {
      if (!paperId) throw new Error('paperId required');
      return papersApi.removeAuthor(paperId, authorId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['paper', paperId] });
      queryClient.invalidateQueries({ queryKey: ['paper', paperId, 'validate'] });
    },
  });

  const setCorrespondingAuthor = useMutation({
    mutationFn: (authorId: string) => {
      if (!paperId) throw new Error('paperId required');
      return papersApi.setCorrespondingAuthor(paperId, authorId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['paper', paperId] });
      queryClient.invalidateQueries({ queryKey: ['paper', paperId, 'validate'] });
    },
  });

  const uploadManuscript = useMutation({
    mutationFn: ({
      file,
      blindedFile,
      blindedConfirmed,
      changeSummary,
    }: {
      file: File;
      blindedFile?: File;
      blindedConfirmed?: boolean;
      changeSummary?: string;
    }) => {
      if (!paperId) throw new Error('paperId required');
      return papersApi.uploadManuscript(
        paperId,
        file,
        blindedFile,
        blindedConfirmed,
        changeSummary,
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['paper', paperId] });
      queryClient.invalidateQueries({ queryKey: ['paper', paperId, 'validate'] });
    },
  });

  const submitPaper = useMutation({
    mutationFn: (id: string) => papersApi.submitPaper(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['paper', paperId] });
      queryClient.invalidateQueries({ queryKey: ['author', 'papers'] });
      queryClient.invalidateQueries({ queryKey: ['author', 'metrics'] });
    },
  });

  const updateProfile = useMutation({
    mutationFn: (payload: UpdateAuthorProfilePayload) => papersApi.updateProfile(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['author', 'profile'] });
    },
  });

  return {
    createDraft,
    updateDraft,
    deleteDraft,
    addAuthor,
    updateAuthor,
    removeAuthor,
    setCorrespondingAuthor,
    uploadManuscript,
    submitPaper,
    updateProfile,
  };
}

export function usePaperFeedback(paperId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['paper', paperId, 'feedback'],
    queryFn: () => papersApi.getFeedback(paperId),
    enabled: enabled && Boolean(paperId),
  });
}

export function useRevisionComparison(paperId: string, from?: number, to?: number) {
  return useQuery({
    queryKey: ['paper', paperId, 'compare', from ?? 'auto', to ?? 'auto'],
    queryFn: () => papersApi.compareRevisions(paperId, from, to),
    enabled: Boolean(paperId),
    retry: false,
  });
}

export function usePaperTimeline(paperId: string, enabled = true) {
  return useQuery({
    queryKey: ['paper', paperId, 'timeline'],
    queryFn: () => papersApi.getTimeline(paperId),
    enabled: enabled && Boolean(paperId),
  });
}

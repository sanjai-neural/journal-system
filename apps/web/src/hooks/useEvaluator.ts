import { useQuery, useQueryClient } from '@tanstack/react-query';
import { evaluatorApi } from '../services/evaluator.api.js';
import { useApiMutation } from './useApiMutation.js';

export function useEvaluatorDashboard() {
  return useQuery({
    queryKey: ['evaluator', 'dashboard'],
    queryFn: () => evaluatorApi.dashboard(),
  });
}

export function useEvaluatorProfile() {
  return useQuery({ queryKey: ['evaluator', 'profile'], queryFn: () => evaluatorApi.profile() });
}

export function useReplaceEvaluatorPhoto() {
  const queryClient = useQueryClient();
  return useApiMutation((photo: File) => evaluatorApi.replacePhoto(photo), {
    success: 'Profile photo updated.',
    silentError: true,
    onSuccess: (profile) => {
      queryClient.setQueryData(['evaluator', 'profile'], profile);
      // removed, not invalidated: the old picture must not flash up before the new one arrives
      queryClient.removeQueries({ queryKey: ['reviewer-photo'] });
    },
  });
}

export function useEvaluatorWorkload() {
  return useQuery({ queryKey: ['evaluator', 'workload'], queryFn: () => evaluatorApi.workload() });
}

export function useUpdateEvaluatorProfile() {
  return useApiMutation(
    (body: Parameters<typeof evaluatorApi.updateProfile>[0]) => evaluatorApi.updateProfile(body),
    {
      invalidate: [
        ['evaluator', 'profile'],
        ['evaluator', 'workload'],
      ],
      silentError: true,
    },
  );
}

export function useEvaluatorHistory() {
  return useQuery({ queryKey: ['evaluator', 'history'], queryFn: () => evaluatorApi.history() });
}

export function useEvaluatorAssignments() {
  return useQuery({ queryKey: ['evaluator', 'assignments'], queryFn: () => evaluatorApi.list() });
}

export function useEvaluatorAssignment(assignmentId: string) {
  return useQuery({
    queryKey: ['evaluator', 'assignment', assignmentId],
    queryFn: () => evaluatorApi.get(assignmentId),
    enabled: Boolean(assignmentId),
    retry: false,
  });
}

export function usePeerReview(assignmentId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['evaluator', 'peer', assignmentId],
    queryFn: () => evaluatorApi.peerReview(assignmentId),
    enabled,
    retry: false,
  });
}

export function useInvitation(token: string) {
  return useQuery({
    queryKey: ['invitation', token],
    queryFn: () => evaluatorApi.getInvitation(token),
    enabled: Boolean(token),
    retry: false,
  });
}

export function useInvitationResponse(token: string) {
  return useApiMutation(
    (body: Parameters<typeof evaluatorApi.respondByToken>[1]) =>
      evaluatorApi.respondByToken(token, body),
    {
      invalidate: [['invitation', token]],
      silentError: true,
    },
  );
}

export function useCommitteeInvitation(token: string) {
  return useQuery({
    queryKey: ['pc-invitation', token],
    queryFn: () => evaluatorApi.getCommitteeInvitation(token),
    enabled: Boolean(token),
    retry: false,
  });
}

export function useCommitteeInvitationResponse(token: string) {
  return useApiMutation(
    (body: Parameters<typeof evaluatorApi.respondToCommitteeInvitationByToken>[1]) =>
      evaluatorApi.respondToCommitteeInvitationByToken(token, body),
    {
      invalidate: [['pc-invitation', token]],
      silentError: true,
    },
  );
}

export function useEvaluatorMutations(assignmentId: string) {
  const invalidate = [
    ['evaluator', 'assignment', assignmentId],
    ['evaluator', 'assignments'],
    ['evaluator', 'dashboard'],
    ['evaluator', 'peer', assignmentId],
    ['notifications'],
  ];
  return {
    respond: useApiMutation(
      (body: Parameters<typeof evaluatorApi.respond>[1]) =>
        evaluatorApi.respond(assignmentId, body),
      {
        invalidate,
        success: (d, v) =>
          v.action === 'ACCEPT'
            ? d.roundStarted
              ? 'Accepted — the review round has started.'
              : 'Invitation accepted.'
            : 'Invitation declined.',
      },
    ),
    declareConflict: useApiMutation(
      (reason: string) => evaluatorApi.declareConflict(assignmentId, reason),
      { invalidate, success: (d) => d.message },
    ),
    saveDraft: useApiMutation(
      (body: Parameters<typeof evaluatorApi.saveDraft>[1]) =>
        evaluatorApi.saveDraft(assignmentId, body),
      { silentError: true },
    ),
    submit: useApiMutation(
      (body: Parameters<typeof evaluatorApi.submitReview>[1]) =>
        evaluatorApi.submitReview(assignmentId, body),
      {
        invalidate,
        success: 'Review submitted and locked. Thank you!',
      },
    ),
  };
}

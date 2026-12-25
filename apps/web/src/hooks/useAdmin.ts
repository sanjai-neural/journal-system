import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import type {
  AdminPaperListItemDTO,
  AssignSlotPayload,
  SlotAssignmentDTO,
  SlotAssignmentResultDTO,
} from '@journal/shared-types';
import type { Paged } from '../services/query.js';
import { adminApi, type AdminPapersParams, type AuditParams } from '../services/admin.api.js';
import { useApiMutation } from './useApiMutation.js';

export function useAdminOverview() {
  return useQuery({
    queryKey: ['admin', 'overview'],
    queryFn: () => adminApi.overview(),
    refetchInterval: 60_000,
  });
}

export function useAdminPapers(params: AdminPapersParams) {
  return useQuery({
    queryKey: ['admin', 'papers', params],
    queryFn: () => adminApi.listPapers(params),
    placeholderData: keepPreviousData,
  });
}

/** The Submissions menu badges. Evaluators act on their own, so the totals are also re-read while the page is open. */
export const STAGE_COUNTS_KEY = ['admin', 'stage-counts'];
export function useStageCounts(enabled = true) {
  return useQuery({
    queryKey: STAGE_COUNTS_KEY,
    queryFn: () => adminApi.stageCounts(),
    enabled,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
}

export function useRemindEvaluator() {
  return useApiMutation((assignmentId: string) => adminApi.remind(assignmentId), {
    invalidate: [['admin', 'audit']],
    success: (data) =>
      (data as { alreadySent?: boolean }).alreadySent ? 'Already reminded.' : 'Reminder sent.',
  });
}

export function useAdminPaper(paperId: string) {
  return useQuery({
    queryKey: ['admin', 'paper', paperId],
    queryFn: () => adminApi.getPaper(paperId),
    enabled: Boolean(paperId),
  });
}

export function useCandidates(paperId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['admin', 'candidates', paperId],
    queryFn: () => adminApi.candidates(paperId),
    enabled,
  });
}

export function useEvaluatorSuggestions(paperId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['admin', 'candidates', paperId, 'suggestions'],
    queryFn: () => adminApi.suggestions(paperId),
    enabled,
  });
}

export function useReviewsForDecision(paperId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['admin', 'reviews', paperId],
    queryFn: () => adminApi.reviews(paperId),
    enabled,
    retry: false,
  });
}

/** Admin-only read of a journal paper's current review panel (design §3.1, §9.1). */
export function useReviewPanel(paperId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['admin', 'review-panel', paperId],
    queryFn: () => adminApi.reviewPanel(paperId),
    enabled,
  });
}

export function useConferenceDecision(paperId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['admin', 'conference-decision', paperId],
    queryFn: () => adminApi.conferenceDecision(paperId),
    enabled,
  });
}

export function useAdminEvaluators(params: {
  discipline?: string;
  keyword?: string;
  availableOnly?: boolean;
  page?: number;
  pageSize?: number;
}) {
  return useQuery({
    queryKey: ['admin', 'evaluators', params],
    queryFn: () => adminApi.listEvaluators(params),
    placeholderData: keepPreviousData,
  });
}

export function useAdminUsers(params: {
  q?: string;
  role?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}) {
  return useQuery({
    queryKey: ['admin', 'users', params],
    queryFn: () => adminApi.listUsers(params),
    placeholderData: keepPreviousData,
  });
}

export function useAnalyticsDashboard(params: {
  from?: string;
  to?: string;
  granularity?: string;
}) {
  return useQuery({
    queryKey: ['admin', 'analytics', params],
    queryFn: () => adminApi.analyticsDashboard(params),
    placeholderData: keepPreviousData,
  });
}

export function useVacatedSlots(userId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['admin', 'vacated-slots', userId],
    queryFn: () => adminApi.vacatedSlots(userId),
    enabled,
  });
}

export function useInvitations(params: { status?: string; page?: number; limit?: number }) {
  return useQuery({
    queryKey: ['admin', 'invitations', params],
    queryFn: () => adminApi.listInvitations(params),
  });
}

export function useProductionQueue() {
  return useQuery({ queryKey: ['admin', 'production'], queryFn: () => adminApi.productionQueue() });
}

export function usePublications(params: { state?: string; page?: number; pageSize?: number }) {
  return useQuery({
    queryKey: ['admin', 'publications', params],
    queryFn: () => adminApi.listPublications(params),
    placeholderData: keepPreviousData,
  });
}

export function useAuditLogs(params: AuditParams) {
  return useQuery({
    queryKey: ['admin', 'audit', params],
    queryFn: () => adminApi.auditLogs(params),
    placeholderData: keepPreviousData,
  });
}

export function useAuditFacets() {
  return useQuery({
    queryKey: ['admin', 'audit-facets'],
    queryFn: () => adminApi.auditFacets(),
    staleTime: 60_000,
  });
}

/** Editorial direct publication. The dialog shows errors itself, next to what caused them. */
export function useDirectPublish() {
  return useApiMutation(
    (vars: { paperId: string; body: Parameters<typeof adminApi.directPublish>[1] }) =>
      adminApi.directPublish(vars.paperId, vars.body),
    {
      // it changes lists, counts, the paper, the production queue and the analytics
      invalidate: [['admin']],
      success: ({ paperStatus }) =>
        paperStatus === 'ACCEPTED'
          ? 'Accepted by editorial decision. The author has been asked to pay the publication fee.'
          : 'Accepted by editorial decision. The paper is now in production.',
      silentError: true,
    },
  );
}

/** All editorial mutations for one paper. Every success refreshes the paper, queues and dashboard. */
export function useAdminPaperMutations(paperId: string) {
  const invalidate = [
    ['admin', 'paper', paperId],
    ['admin', 'papers'],
    STAGE_COUNTS_KEY,
    ['admin', 'overview'],
    ['admin', 'reviews', paperId],
    ['admin', 'candidates', paperId],
    ['admin', 'production'],
    ['admin', 'audit'],
    ['admin', 'conference-decision', paperId],
    ['admin', 'review-panel', paperId],
  ];

  return {
    startScreening: useApiMutation(() => adminApi.startScreening(paperId), {
      invalidate,
      success: 'Screening started.',
    }),
    deskScreen: useApiMutation(
      (body: Parameters<typeof adminApi.deskScreen>[1]) => adminApi.deskScreen(paperId, body),
      {
        invalidate,
        success: (_d, v) =>
          v.action === 'DESK_REJECT'
            ? 'Manuscript desk-rejected.'
            : 'Manuscript sent to reviewer assignment.',
      },
    ),
    assign: useApiMutation(
      (body: Parameters<typeof adminApi.assign>[1]) => adminApi.assign(paperId, body),
      {
        invalidate,
        success: (d) => d.message,
      },
    ),
    replaceSlot: useApiMutation(
      (vars: { slot: number; body: Parameters<typeof adminApi.replaceSlot>[2] }) =>
        adminApi.replaceSlot(paperId, vars.slot, vars.body),
      { invalidate, success: (d) => d.message },
    ),
    continueWithPanel: useApiMutation(
      (body: Parameters<typeof adminApi.continueWithPanel>[1]) =>
        adminApi.continueWithPanel(paperId, body),
      { invalidate, success: (d) => d.message },
    ),
    cancelAssignment: useApiMutation(
      (vars: { assignmentId: string; reason: string }) =>
        adminApi.cancelAssignment(vars.assignmentId, vars.reason),
      {
        invalidate,
        success: 'Assignment cancelled.',
      },
    ),
    resendInvitation: useApiMutation(
      (assignmentId: string) => adminApi.resendInvitation(assignmentId),
      { invalidate, success: 'Invitation re-sent.' },
    ),
    remind: useApiMutation((assignmentId: string) => adminApi.remind(assignmentId), {
      invalidate,
      success: (data) =>
        (data as { alreadySent?: boolean }).alreadySent ? 'Already reminded.' : 'Reminder sent.',
    }),
    renderDecision: useApiMutation(
      (body: Parameters<typeof adminApi.renderDecision>[1]) =>
        adminApi.renderDecision(paperId, body),
      {
        invalidate,
        success: 'Editorial decision recorded and the author notified.',
      },
    ),
    overrideDecision: useApiMutation(
      (body: Parameters<typeof adminApi.overrideDecision>[1]) =>
        adminApi.overrideDecision(paperId, body),
      {
        invalidate,
        success: 'Decision overridden and recorded in the audit trail.',
      },
    ),
    recordConferenceDecision: useApiMutation(
      (body: Parameters<typeof adminApi.recordConferenceDecision>[1]) =>
        adminApi.recordConferenceDecision(paperId, body),
      {
        invalidate,
        success:
          'Decision recorded — not released. Authors see nothing until the chair releases it.',
      },
    ),
    clearConferenceDecision: useApiMutation(() => adminApi.clearConferenceDecision(paperId), {
      invalidate,
      success: 'Decision cleared.',
    }),
    editorOnlyRound: useApiMutation(() => adminApi.startEditorOnlyRound(paperId), {
      invalidate,
      success: 'Editor-only decision round started.',
    }),
    resolveWithdrawal: useApiMutation(
      (body: Parameters<typeof adminApi.resolveWithdrawal>[1]) =>
        adminApi.resolveWithdrawal(paperId, body),
      {
        invalidate,
        success: (_d, v) =>
          v.action === 'APPROVE' ? 'Withdrawal approved.' : 'Withdrawal request declined.',
      },
    ),
    endReview: useApiMutation(
      (body: Parameters<typeof adminApi.endReview>[1]) => adminApi.endReview(paperId, body),
      {
        invalidate,
        success: 'Review ended and the paper rejected.',
      },
    ),
  };
}

export function useRateReviewQuality(paperId: string) {
  return useApiMutation(
    (vars: { assignmentId: string; rating: number; note?: string }) =>
      adminApi.rateReviewQuality(vars.assignmentId, { rating: vars.rating, note: vars.note }),
    {
      invalidate: [
        ['admin', 'reviews', paperId],
        ['admin', 'reviewers'],
        ['admin', 'candidates', paperId],
        ['admin', 'audit'],
      ],
      success: 'Review quality rating saved.',
    },
  );
}

export function useEvaluatorAdminMutations() {
  const invalidate = [
    ['admin', 'invitations'],
    ['admin', 'reviewers'],
  ];
  return {
    invite: useApiMutation(
      (body: Parameters<typeof adminApi.inviteEvaluator>[0]) => adminApi.inviteEvaluator(body),
      {
        invalidate,
        success: (d) => `Invitation sent to ${d.email}.`,
      },
    ),
    revoke: useApiMutation((id: string) => adminApi.revokeInvitation(id), {
      invalidate,
      success: 'Invitation revoked.',
    }),
  };
}

export function usePublicationMutations() {
  const invalidate = [
    ['admin', 'archive'],
    ['admin', 'production'],
    ['admin', 'publications'],
    ['admin', 'papers'],
    STAGE_COUNTS_KEY,
    ['admin', 'overview'],
    ['admin', 'paper'],
  ];
  return {
    create: useApiMutation(
      (body: Parameters<typeof adminApi.createPublication>[0]) => adminApi.createPublication(body),
      {
        invalidate,
        success: 'Paper moved to production.',
      },
    ),
    update: useApiMutation(
      (vars: { id: string; body: Parameters<typeof adminApi.updatePublication>[1] }) =>
        adminApi.updatePublication(vars.id, vars.body),
      {
        invalidate,
        success: 'Publication metadata updated.',
      },
    ),
    publish: useApiMutation(
      (vars: { id: string; file: File }) => adminApi.publish(vars.id, vars.file),
      {
        invalidate: [...invalidate, ['archive']],
        success: 'Article published to the open-access archive.',
      },
    ),
    publishOnlineFirst: useApiMutation(
      (vars: { id: string; file: File | null }) => adminApi.publishOnlineFirst(vars.id, vars.file),
      {
        invalidate: [...invalidate, ['archive']],
        success: 'Published Online First in the open-access archive.',
      },
    ),
    unpublish: useApiMutation(
      (vars: { id: string; reason: string }) => adminApi.unpublish(vars.id, vars.reason),
      {
        invalidate: [...invalidate, ['archive']],
        success: 'Article retracted.',
      },
    ),
  };
}

interface AssignSlotVars {
  paperId: string;
  slot: 1 | 2;
  body: AssignSlotPayload;
  /** What the slot should look like straight away (null = emptied). Replaced by the server's data afterwards. */
  optimistic: SlotAssignmentDTO | null;
}

type PapersCache = Array<[QueryKey, Paged<AdminPaperListItemDTO> | undefined]>;

/**
 * Fill, change or clear one evaluator slot from the submissions table.
 *
 * Optimistic: the table shows the change at once; if the server refuses (conflict, stale view, network) the cached
 * pages are put back exactly as they were and the caller shows the error. Whatever happens, the lists are refetched
 * afterwards, so what stays on screen is what the database holds.
 */
export function useAssignSlot() {
  const queryClient = useQueryClient();
  return useMutation<SlotAssignmentResultDTO, Error, AssignSlotVars, { snapshot: PapersCache }>({
    mutationFn: (vars) => adminApi.assignSlot(vars.paperId, vars.slot, vars.body),
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: ['admin', 'papers'] });
      const snapshot = queryClient.getQueriesData<Paged<AdminPaperListItemDTO>>({
        queryKey: ['admin', 'papers'],
      });
      queryClient.setQueriesData<Paged<AdminPaperListItemDTO>>(
        { queryKey: ['admin', 'papers'] },
        (old) =>
          old && {
            ...old,
            items: old.items.map((item) =>
              item.id !== vars.paperId
                ? item
                : {
                    ...item,
                    slots: item.slots.map((s) =>
                      s.slotNumber === vars.slot
                        ? { ...s, assignment: vars.optimistic, vacated: null }
                        : s,
                    ),
                  },
            ),
          },
      );
      return { snapshot };
    },
    onError: (_error, _vars, context) => {
      for (const [key, data] of context?.snapshot ?? []) queryClient.setQueryData(key, data);
    },
    onSettled: (_data, _error, vars) => {
      for (const key of [
        ['admin', 'papers'],
        STAGE_COUNTS_KEY,
        ['admin', 'paper', vars.paperId],
        ['admin', 'candidates', vars.paperId],
        ['admin', 'overview'],
        ['admin', 'audit'],
      ]) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
}

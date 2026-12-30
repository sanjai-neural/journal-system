import type {
  PaymentMode,
  PaymentSettingsDTO,
  PublicationPlanDTO,
  SavePaymentKeysPayload,
  UpdatePaymentSettingsPayload,
  AdminOverviewDTO,
  AdminPaperDetailDTO,
  AdminPaperListItemDTO,
  AdminPaymentDTO,
  AdminPaymentListItemDTO,
  AssignmentResultDTO,
  AdminTwoFactorStatusDTO,
  AnalyticsDashboardDTO,
  AdminUserListItemDTO,
  TwoFactorResetResultDTO,
  UserStatusChangeResultDTO,
  VacatedSlotDTO,
  AssignEvaluatorsPayload,
  AssignSlotPayload,
  SlotAssignmentResultDTO,
  StageCountsDTO,
  RateReviewQualityPayload,
  ReviewQualityRatingDTO,
  AuditLogEntryDTO,
  ConferenceDecisionStatusDTO,
  ContinueWithPanelPayload,
  ContinuityRoundResultDTO,
  CreatePublicationPayload,
  DecisionResultDTO,
  DeskScreeningPayload,
  EndReviewPayload,
  EvaluatorCandidateDTO,
  EvaluatorDirectoryItemDTO,
  EvaluatorSuggestionsDTO,
  EvaluatorInvitationListDTO,
  OverrideDecisionPayload,
  ProductionQueueItemDTO,
  PublicationDTO,
  RenderDecisionPayload,
  RecordConferenceDecisionPayload,
  ReviewPanelDTO,
  DirectPublishPayload,
  DirectPublishResultDTO,
  ReminderSweepResultDTO,
  ReplaceSlotPayload,
  ResolveWithdrawalPayload,
  ReviewsForDecisionDTO,
  UpdatePublicationPayload,
} from '@journal/shared-types';
import { apiClient, apiDownload, type DownloadedFile } from './api-client.js';
import { qs, toPaged, type Paged } from './query.js';

export interface AdminPapersParams {
  status?: string;
  /** Multi-journal support (AGENTS.md §3.6, chunk 3). */
  journalId?: string;
  stage?: string;
  evaluatorDeclined?: 'true';
  reviewPath?: string;
  subjectCategory?: string;
  search?: string;
  submittedFrom?: string;
  submittedTo?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface AuditParams {
  entityType?: string;
  entityId?: string;
  action?: string;
  userId?: string;
  q?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  pageSize?: number;
}

export const adminApi = {
  // ---- Dashboard & maintenance ----
  async overview(): Promise<AdminOverviewDTO> {
    return (await apiClient.get<AdminOverviewDTO>('/admin/analytics/overview')).data;
  },
  async runReminders(): Promise<ReminderSweepResultDTO> {
    return (await apiClient.post<ReminderSweepResultDTO>('/admin/maintenance/run-reminders')).data;
  },

  // ---- Submission queue ----
  async listPapers(params: AdminPapersParams): Promise<Paged<AdminPaperListItemDTO>> {
    return toPaged(
      await apiClient.get<AdminPaperListItemDTO[]>(`/admin/papers${qs({ ...params })}`),
    );
  },
  async stageCounts(): Promise<StageCountsDTO> {
    return (await apiClient.get<StageCountsDTO>('/admin/papers/stage-counts')).data;
  },
  async getPaper(paperId: string): Promise<AdminPaperDetailDTO> {
    return (await apiClient.get<AdminPaperDetailDTO>(`/admin/papers/${paperId}`)).data;
  },
  async directPublish(paperId: string, body: DirectPublishPayload) {
    return (
      await apiClient.post<DirectPublishResultDTO>(`/admin/papers/${paperId}/direct-publish`, body)
    ).data;
  },
  async startScreening(paperId: string) {
    return (await apiClient.post<{ status: string }>(`/admin/papers/${paperId}/start-screening`))
      .data;
  },
  async deskScreen(paperId: string, body: DeskScreeningPayload) {
    return (
      await apiClient.post<{ status: string }>(`/admin/papers/${paperId}/desk-screening`, body)
    ).data;
  },
  downloadVersion(
    paperId: string,
    versionId: string,
    variant: 'original' | 'blinded' | 'rebuttal',
  ): Promise<DownloadedFile> {
    return apiDownload(
      `/papers/${paperId}/versions/${versionId}/download?file=${variant}`,
      `${variant}.pdf`,
    );
  },

  // ---- Reviewer orchestration ----
  async suggestions(paperId: string, limit = 6): Promise<EvaluatorSuggestionsDTO> {
    return (
      await apiClient.get<EvaluatorSuggestionsDTO>(
        `/admin/papers/${paperId}/evaluator-suggestions${qs({ limit })}`,
      )
    ).data;
  },
  async candidates(paperId: string): Promise<EvaluatorCandidateDTO[]> {
    return (
      await apiClient.get<EvaluatorCandidateDTO[]>(`/admin/papers/${paperId}/evaluator-candidates`)
    ).data;
  },
  async assign(paperId: string, body: AssignEvaluatorsPayload): Promise<AssignmentResultDTO> {
    return (await apiClient.post<AssignmentResultDTO>(`/admin/papers/${paperId}/assignments`, body))
      .data;
  },
  /** Fills, changes or clears ONE slot atomically; `expectedAssignmentId` makes a stale view fail with 409. */
  async assignSlot(
    paperId: string,
    slot: number,
    body: AssignSlotPayload,
  ): Promise<SlotAssignmentResultDTO> {
    return (
      await apiClient.put<SlotAssignmentResultDTO>(
        `/admin/papers/${paperId}/assignments/slots/${slot}`,
        body,
      )
    ).data;
  },
  async replaceSlot(paperId: string, slot: number, body: ReplaceSlotPayload) {
    return (
      await apiClient.post<{ assignmentId: string; message: string }>(
        `/admin/papers/${paperId}/assignments/slots/${slot}/replace`,
        body,
      )
    ).data;
  },
  /** Evaluator continuity (docs/EVALUATOR_CONTINUITY_DESIGN.md §9.1): re-invite the existing panel. */
  async continueWithPanel(
    paperId: string,
    body: ContinueWithPanelPayload,
  ): Promise<ContinuityRoundResultDTO> {
    return (
      await apiClient.post<ContinuityRoundResultDTO>(
        `/admin/papers/${paperId}/assignments/continue`,
        body,
      )
    ).data;
  },
  async reviewPanel(paperId: string): Promise<ReviewPanelDTO> {
    return (await apiClient.get<ReviewPanelDTO>(`/admin/papers/${paperId}/review-panel`)).data;
  },
  async cancelAssignment(assignmentId: string, reason: string) {
    return (await apiClient.post(`/admin/assignments/${assignmentId}/cancel`, { reason })).data;
  },
  async resendInvitation(assignmentId: string) {
    return (await apiClient.post(`/admin/assignments/${assignmentId}/resend-invitation`)).data;
  },
  async rateReviewQuality(assignmentId: string, body: RateReviewQualityPayload) {
    return (
      await apiClient.put<ReviewQualityRatingDTO>(
        `/admin/assignments/${assignmentId}/quality-rating`,
        body,
      )
    ).data;
  },
  async listUsers(params: {
    q?: string;
    role?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  }): Promise<Paged<AdminUserListItemDTO>> {
    return toPaged(await apiClient.get<AdminUserListItemDTO[]>(`/admin/users${qs({ ...params })}`));
  },
  async vacatedSlots(userId: string): Promise<VacatedSlotDTO[]> {
    return (await apiClient.get<VacatedSlotDTO[]>(`/admin/users/${userId}/vacated-slots`)).data;
  },
  async deactivateUser(userId: string, reason: string): Promise<UserStatusChangeResultDTO> {
    return (
      await apiClient.post<UserStatusChangeResultDTO>(`/admin/users/${userId}/deactivate`, {
        reason,
      })
    ).data;
  },
  async reactivateUser(userId: string, reason: string): Promise<UserStatusChangeResultDTO> {
    return (
      await apiClient.post<UserStatusChangeResultDTO>(`/admin/users/${userId}/reactivate`, {
        reason,
      })
    ).data;
  },
  async resetTwoFactor(userId: string, reason: string): Promise<TwoFactorResetResultDTO> {
    return (
      await apiClient.post<TwoFactorResetResultDTO>(`/admin/users/${userId}/2fa/reset`, { reason })
    ).data;
  },
  async analyticsDashboard(params: {
    from?: string;
    to?: string;
    granularity?: string;
  }): Promise<AnalyticsDashboardDTO> {
    return (
      await apiClient.get<AnalyticsDashboardDTO>(`/admin/analytics/dashboard${qs({ ...params })}`)
    ).data;
  },
  exportAuditLogs(params: AuditParams): Promise<DownloadedFile> {
    const { page: _page, pageSize: _pageSize, ...filters } = params;
    return apiDownload(`/admin/audit-logs/export${qs({ ...filters })}`, 'audit-log.csv');
  },
  async twoFactorStatus(): Promise<AdminTwoFactorStatusDTO> {
    return (await apiClient.get<AdminTwoFactorStatusDTO>('/admin/2fa')).data;
  },
  async regenerateRecoveryCodes(code: string): Promise<{ recoveryCodes: string[] }> {
    return (
      await apiClient.post<{ recoveryCodes: string[] }>('/admin/2fa/recovery-codes', { code })
    ).data;
  },
  async remind(assignmentId: string) {
    return (await apiClient.post(`/admin/assignments/${assignmentId}/remind`)).data;
  },

  // ---- Evaluator directory & account invitations ----
  async listEvaluators(params: {
    discipline?: string;
    keyword?: string;
    availableOnly?: boolean;
    page?: number;
    pageSize?: number;
  }): Promise<Paged<EvaluatorDirectoryItemDTO>> {
    return toPaged(
      await apiClient.get<EvaluatorDirectoryItemDTO[]>(`/admin/evaluators${qs({ ...params })}`),
    );
  },
  async listInvitations(params: {
    status?: string;
    page?: number;
    limit?: number;
  }): Promise<EvaluatorInvitationListDTO> {
    return (
      await apiClient.get<EvaluatorInvitationListDTO>(
        `/admin/evaluators/invitations${qs({ ...params })}`,
      )
    ).data;
  },
  async inviteEvaluator(body: { email: string; discipline?: string; message?: string }) {
    return (
      await apiClient.post<{ invitationId: string; email: string; expiresAt: string }>(
        '/admin/evaluators/invite',
        body,
      )
    ).data;
  },
  async revokeInvitation(id: string) {
    return (await apiClient.delete(`/admin/evaluators/invitations/${id}`)).data;
  },

  // ---- Decisions ----
  async reviews(paperId: string, roundNumber?: number): Promise<ReviewsForDecisionDTO> {
    return (
      await apiClient.get<ReviewsForDecisionDTO>(
        `/admin/papers/${paperId}/reviews${qs({ roundNumber })}`,
      )
    ).data;
  },
  async renderDecision(paperId: string, body: RenderDecisionPayload): Promise<DecisionResultDTO> {
    return (await apiClient.post<DecisionResultDTO>(`/admin/papers/${paperId}/decisions`, body))
      .data;
  },
  async overrideDecision(
    paperId: string,
    body: OverrideDecisionPayload,
  ): Promise<DecisionResultDTO> {
    return (
      await apiClient.post<DecisionResultDTO>(`/admin/papers/${paperId}/decisions/override`, body)
    ).data;
  },
  async startEditorOnlyRound(paperId: string) {
    return (await apiClient.post(`/admin/papers/${paperId}/editor-only-round`)).data;
  },
  /** Admin end/decline at any stage (docs/EVALUATOR_CONTINUITY_DESIGN.md §5). */
  async endReview(paperId: string, body: EndReviewPayload): Promise<DecisionResultDTO> {
    return (await apiClient.post<DecisionResultDTO>(`/admin/papers/${paperId}/decisions/end`, body))
      .data;
  },

  // ---- Conference decisions (C3b) — admin only, conference papers only ----
  async conferenceDecision(paperId: string): Promise<ConferenceDecisionStatusDTO> {
    return (
      await apiClient.get<ConferenceDecisionStatusDTO>(
        `/admin/conference-papers/${paperId}/decision`,
      )
    ).data;
  },
  async recordConferenceDecision(paperId: string, body: RecordConferenceDecisionPayload) {
    return (await apiClient.post(`/admin/conference-papers/${paperId}/decision`, body)).data;
  },
  async clearConferenceDecision(paperId: string) {
    return (await apiClient.delete(`/admin/conference-papers/${paperId}/decision`)).data;
  },
  async resolveWithdrawal(paperId: string, body: ResolveWithdrawalPayload) {
    return (await apiClient.post<{ status: string }>(`/admin/papers/${paperId}/withdrawal`, body))
      .data;
  },

  // ---- Publication fees ----
  async payments(): Promise<AdminPaymentListItemDTO[]> {
    return (await apiClient.get<AdminPaymentListItemDTO[]>('/admin/payments')).data;
  },
  async paymentSettings() {
    return (await apiClient.get<PaymentSettingsDTO>('/admin/payment-settings')).data;
  },
  async updatePaymentSettings(body: UpdatePaymentSettingsPayload) {
    return (await apiClient.put<PaymentSettingsDTO>('/admin/payment-settings', body)).data;
  },
  async savePaymentKeys(mode: PaymentMode, body: SavePaymentKeysPayload) {
    return (await apiClient.put<PaymentSettingsDTO>(`/admin/payment-settings/keys/${mode}`, body))
      .data;
  },
  async savePaymentWebhookSecret(mode: PaymentMode, webhookSecret: string) {
    return (
      await apiClient.put<PaymentSettingsDTO>(
        `/admin/payment-settings/keys/${mode}/webhook-secret`,
        { webhookSecret },
      )
    ).data;
  },
  async approveAutomaticPublication(
    paperId: string,
    input: { file: File; doi: string; articleNumber: string },
  ) {
    const form = new FormData();
    form.append('cameraReadyPdf', input.file);
    form.append('doi', input.doi);
    form.append('articleNumber', input.articleNumber);
    return (
      await apiClient.upload<PublicationPlanDTO>(
        `/admin/papers/${paperId}/automatic-publication`,
        form,
        'PUT',
      )
    ).data;
  },
  async revokeAutomaticPublication(paperId: string) {
    await apiClient.delete(`/admin/papers/${paperId}/automatic-publication`);
  },
  async removePaymentKeys(mode: PaymentMode) {
    return (await apiClient.delete<PaymentSettingsDTO>(`/admin/payment-settings/keys/${mode}`))
      .data;
  },
  async waivePayment(paperId: string, reason: string) {
    return (
      await apiClient.post<AdminPaymentDTO>(`/admin/papers/${paperId}/payment/waive`, { reason })
    ).data;
  },

  // ---- Production & publication ----
  async productionQueue(): Promise<ProductionQueueItemDTO[]> {
    return (await apiClient.get<ProductionQueueItemDTO[]>('/admin/production-queue')).data;
  },
  async listPublications(params: {
    state?: string;
    volume?: number;
    issue?: number;
    page?: number;
    pageSize?: number;
  }): Promise<Paged<PublicationDTO>> {
    return toPaged(
      await apiClient.get<PublicationDTO[]>(`/admin/publications${qs({ ...params })}`),
    );
  },
  async getPublication(id: string): Promise<PublicationDTO> {
    return (await apiClient.get<PublicationDTO>(`/admin/publications/${id}`)).data;
  },
  async createPublication(body: CreatePublicationPayload) {
    return (
      await apiClient.post<{ publicationId: string; paperStatus: string; doi: string | null }>(
        '/admin/publications',
        body,
      )
    ).data;
  },
  async updatePublication(id: string, body: UpdatePublicationPayload): Promise<PublicationDTO> {
    return (await apiClient.patch<PublicationDTO>(`/admin/publications/${id}`, body)).data;
  },
  async publish(id: string, file: File) {
    const form = new FormData();
    form.append('cameraReadyPdf', file);
    return (
      await apiClient.upload<{
        paperStatus: string;
        publishedAt: string;
        isOnlineFirst: boolean;
        doi: string | null;
      }>(`/admin/publications/${id}/publish`, form)
    ).data;
  },
  /** With a file, or reusing the camera-ready PDF already uploaded. */
  async publishOnlineFirst(id: string, file: File | null) {
    const form = new FormData();
    if (file) form.append('cameraReadyPdf', file);
    return (
      await apiClient.upload<{ paperStatus: string; publishedAt: string; isOnlineFirst: boolean }>(
        `/admin/publications/${id}/publish-online-first`,
        form,
      )
    ).data;
  },
  async uploadCameraReady(id: string, file: File): Promise<PublicationDTO> {
    const form = new FormData();
    form.append('cameraReadyPdf', file);
    return (
      await apiClient.upload<PublicationDTO>(`/admin/publications/${id}/camera-ready`, form, 'PUT')
    ).data;
  },
  async unpublish(id: string, unpublishReason: string) {
    return (await apiClient.post(`/admin/publications/${id}/unpublish`, { unpublishReason })).data;
  },

  // ---- Audit ----
  async auditLogs(params: AuditParams): Promise<Paged<AuditLogEntryDTO>> {
    return toPaged(
      await apiClient.get<AuditLogEntryDTO[]>(`/admin/audit-logs${qs({ ...params })}`),
    );
  },
  async auditFacets(): Promise<{
    actions: Array<{ value: string; count: number }>;
    entityTypes: Array<{ value: string; count: number }>;
  }> {
    return (
      await apiClient.get<{
        actions: Array<{ value: string; count: number }>;
        entityTypes: Array<{ value: string; count: number }>;
      }>('/admin/audit-logs/facets')
    ).data;
  },
};

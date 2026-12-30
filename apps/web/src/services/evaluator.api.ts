import type {
  CommitteeInvitationDetailsDTO,
  EvaluatorAssignmentDetailDTO,
  EvaluatorAssignmentListItemDTO,
  EvaluatorDashboardDTO,
  EvaluatorProfileDTO,
  EvaluatorReviewHistoryDTO,
  EvaluatorWorkloadDTO,
  InvitationDetailsDTO,
  PeerReviewDTO,
  ReviewDraftDTO,
  ReviewDraftPayload,
  RespondToInvitationPayload,
  SubmitReviewPayload,
  UpdateEvaluatorProfilePayload,
} from '@journal/shared-types';
import { apiClient, apiDownload, type DownloadedFile } from './api-client.js';

export const evaluatorApi = {
  // ---- public token flow ----
  async getInvitation(token: string): Promise<InvitationDetailsDTO> {
    return (await apiClient.get<InvitationDetailsDTO>(`/evaluator/invitations/${token}`)).data;
  },
  async respondByToken(token: string, body: RespondToInvitationPayload) {
    return (
      await apiClient.post<{ assignmentStatus: string; roundStarted: boolean }>(
        `/evaluator/invitations/${token}/respond`,
        body,
      )
    ).data;
  },
  async getCommitteeInvitation(token: string): Promise<CommitteeInvitationDetailsDTO> {
    return (
      await apiClient.get<CommitteeInvitationDetailsDTO>(`/evaluator/pc-invitations/${token}`)
    ).data;
  },
  async respondToCommitteeInvitationByToken(token: string, body: RespondToInvitationPayload) {
    return (
      await apiClient.post<{ status: string }>(`/evaluator/pc-invitations/${token}/respond`, body)
    ).data;
  },

  // ---- authenticated workspace ----
  async dashboard(): Promise<EvaluatorDashboardDTO> {
    return (await apiClient.get<EvaluatorDashboardDTO>('/evaluator/dashboard')).data;
  },
  async profile(): Promise<EvaluatorProfileDTO> {
    return (await apiClient.get<EvaluatorProfileDTO>('/evaluator/profile')).data;
  },
  async updateProfile(body: UpdateEvaluatorProfilePayload): Promise<EvaluatorProfileDTO> {
    return (await apiClient.patch<EvaluatorProfileDTO>('/evaluator/profile', body)).data;
  },
  async replacePhoto(photo: File): Promise<EvaluatorProfileDTO> {
    const form = new FormData();
    form.append('photo', photo);
    return (await apiClient.upload<EvaluatorProfileDTO>('/evaluator/profile/photo', form, 'PUT'))
      .data;
  },
  async workload(): Promise<EvaluatorWorkloadDTO> {
    return (await apiClient.get<EvaluatorWorkloadDTO>('/evaluator/workload')).data;
  },
  async history(): Promise<EvaluatorReviewHistoryDTO> {
    return (await apiClient.get<EvaluatorReviewHistoryDTO>('/evaluator/history')).data;
  },
  downloadCertificate(assignmentId: string, paperCode: string): Promise<DownloadedFile> {
    return apiDownload(
      `/evaluator/assignments/${assignmentId}/certificate`,
      `review-certificate-${paperCode}.pdf`,
    );
  },
  async list(): Promise<EvaluatorAssignmentListItemDTO[]> {
    return (await apiClient.get<EvaluatorAssignmentListItemDTO[]>('/evaluator/assignments')).data;
  },
  async get(assignmentId: string): Promise<EvaluatorAssignmentDetailDTO> {
    return (
      await apiClient.get<EvaluatorAssignmentDetailDTO>(`/evaluator/assignments/${assignmentId}`)
    ).data;
  },
  async respond(assignmentId: string, body: RespondToInvitationPayload) {
    return (
      await apiClient.post<{ assignmentStatus: string; roundStarted: boolean }>(
        `/evaluator/assignments/${assignmentId}/respond`,
        body,
      )
    ).data;
  },
  async declareConflict(assignmentId: string, reason: string) {
    return (
      await apiClient.post<{ assignmentStatus: string; message: string }>(
        `/evaluator/assignments/${assignmentId}/conflict`,
        { reason },
      )
    ).data;
  },
  downloadManuscript(assignmentId: string): Promise<DownloadedFile> {
    return apiDownload(
      `/evaluator/assignments/${assignmentId}/manuscript`,
      'manuscript-blinded.pdf',
    );
  },
  /** Evaluator continuity (docs/EVALUATOR_CONTINUITY_DESIGN.md §6.2, §9.1): own-comments-only decision
   * letter for a strictly earlier, decided round — only while an active panel member. */
  downloadDecisionLetter(assignmentId: string, round: number): Promise<DownloadedFile> {
    return apiDownload(
      `/evaluator/assignments/${assignmentId}/decision-letter?round=${round}`,
      `decision-letter-round-${round}.pdf`,
    );
  },
  async saveDraft(assignmentId: string, body: ReviewDraftPayload): Promise<ReviewDraftDTO> {
    return (
      await apiClient.put<ReviewDraftDTO>(`/evaluator/assignments/${assignmentId}/draft`, body)
    ).data;
  },
  async submitReview(assignmentId: string, body: SubmitReviewPayload) {
    return (
      await apiClient.post<{
        reviewId: string;
        submittedAt: string;
        roundCompleted: boolean;
        message: string;
      }>(`/evaluator/assignments/${assignmentId}/review`, body)
    ).data;
  },
  async peerReview(assignmentId: string): Promise<PeerReviewDTO> {
    return (
      await apiClient.get<PeerReviewDTO>(`/evaluator/assignments/${assignmentId}/peer-review`)
    ).data;
  },
};

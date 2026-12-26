import {
  ApiPageMeta,
  AuthorPaymentDTO,
  CheckoutDTO,
  VerifyPaymentPayload,
  AuthorProfileDTO,
  CreatePaperAuthorPayload,
  CreatePaperPayload,
  PaperAuthorDTO,
  PaperDashboardMetricsDTO,
  AuthorFeedbackDTO,
  PaperDTO,
  PaperListItemDTO,
  PaperTimelineEventDTO,
  RevisionComparisonDTO,
  PaperVersionDTO,
  SubmissionValidationResult,
  UpdateAuthorProfilePayload,
  UpdatePaperAuthorPayload,
  UpdatePaperPayload,
} from '@journal/shared-types';
import { apiClient, apiDownload, type DownloadedFile } from './api-client.js';

export const papersApi = {
  // ==================== Author Profile ====================
  async getProfile(): Promise<AuthorProfileDTO> {
    const res = await apiClient.get<AuthorProfileDTO>('/author/profile');
    return res.data;
  },

  async updateProfile(payload: UpdateAuthorProfilePayload): Promise<AuthorProfileDTO> {
    const res = await apiClient.patch<AuthorProfileDTO>('/author/profile', payload);
    return res.data;
  },

  // ==================== Paper Metrics & Dashboard ====================
  async getDashboardMetrics(): Promise<PaperDashboardMetricsDTO> {
    const res = await apiClient.get<PaperDashboardMetricsDTO>('/papers/metrics/dashboard');
    return res.data;
  },

  async listPapers(params?: {
    status?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{ papers: PaperListItemDTO[]; meta: ApiPageMeta | undefined }> {
    const query = new URLSearchParams();
    if (params?.status) query.set('status', params.status);
    if (params?.page) query.set('page', String(params.page));
    if (params?.pageSize) query.set('pageSize', String(params.pageSize));

    const url = `/papers${query.toString() ? `?${query.toString()}` : ''}`;
    const res = await apiClient.get<PaperListItemDTO[]>(url);
    return {
      papers: res.data,
      meta: res.meta,
    };
  },

  // ==================== Paper Core CRUD ====================
  async createDraft(payload: CreatePaperPayload): Promise<PaperDTO> {
    const res = await apiClient.post<PaperDTO>('/papers', payload);
    return res.data;
  },

  async getPaper(paperId: string): Promise<PaperDTO> {
    const res = await apiClient.get<PaperDTO>(`/papers/${paperId}`);
    return res.data;
  },

  async updateDraft(paperId: string, payload: UpdatePaperPayload): Promise<PaperDTO> {
    const res = await apiClient.patch<PaperDTO>(`/papers/${paperId}`, payload);
    return res.data;
  },

  async deleteDraft(paperId: string): Promise<void> {
    await apiClient.delete(`/papers/${paperId}`);
  },

  // ==================== Co-Authors ====================
  async getAuthors(paperId: string): Promise<PaperAuthorDTO[]> {
    const res = await apiClient.get<PaperAuthorDTO[]>(`/papers/${paperId}/authors`);
    return res.data;
  },

  async addAuthor(paperId: string, payload: CreatePaperAuthorPayload): Promise<PaperAuthorDTO> {
    const res = await apiClient.post<PaperAuthorDTO>(`/papers/${paperId}/authors`, payload);
    return res.data;
  },

  async updateAuthor(
    paperId: string,
    authorId: string,
    payload: UpdatePaperAuthorPayload,
  ): Promise<PaperAuthorDTO> {
    const res = await apiClient.patch<PaperAuthorDTO>(
      `/papers/${paperId}/authors/${authorId}`,
      payload,
    );
    return res.data;
  },

  async removeAuthor(paperId: string, authorId: string): Promise<void> {
    await apiClient.delete(`/papers/${paperId}/authors/${authorId}`);
  },

  async setCorrespondingAuthor(paperId: string, authorId: string): Promise<PaperAuthorDTO[]> {
    const res = await apiClient.patch<PaperAuthorDTO[]>(
      `/papers/${paperId}/authors/${authorId}/set-corresponding`,
      {},
    );
    return res.data;
  },

  // ==================== File Upload & Versions ====================
  async uploadManuscript(
    paperId: string,
    file: File,
    blindedFile?: File,
    blindedConfirmed?: boolean,
    changeSummary?: string,
  ): Promise<PaperVersionDTO> {
    const formData = new FormData();
    formData.append('manuscript', file);
    if (blindedFile) {
      formData.append('blindedManuscript', blindedFile);
      if (blindedConfirmed === true) {
        formData.append('blindedConfirmed', 'true');
      }
    }
    if (changeSummary) {
      formData.append('changeSummary', changeSummary);
    }

    const res = await apiClient.upload<PaperVersionDTO>(`/papers/${paperId}/files`, formData);
    return res.data;
  },

  /** Optional supplementary file (PDF or ZIP) on the current draft version. */
  async uploadSupplementary(
    paperId: string,
    file: File,
  ): Promise<{ fileName: string; sizeBytes: number }> {
    const formData = new FormData();
    formData.append('supplementary', file);
    const res = await apiClient.upload<{ fileName: string; sizeBytes: number }>(
      `/papers/${paperId}/files/supplementary`,
      formData,
    );
    return res.data;
  },

  async getVersions(paperId: string): Promise<PaperVersionDTO[]> {
    const res = await apiClient.get<PaperVersionDTO[]>(`/papers/${paperId}/versions`);
    return res.data;
  },

  /**
   * Protected files cannot be opened via plain links (the bearer token lives in memory), so they are
   * fetched with authentication and saved from a Blob.
   */
  downloadVersion(
    paperId: string,
    versionId: string,
    variant?: 'original' | 'blinded' | 'rebuttal',
  ): Promise<DownloadedFile> {
    const query = variant ? `?file=${variant}` : '';
    return apiDownload(
      `/papers/${paperId}/versions/${versionId}/download${query}`,
      'manuscript.pdf',
    );
  },

  // ==================== Submission Validation & Finalization ====================
  async validateSubmission(paperId: string): Promise<SubmissionValidationResult> {
    const res = await apiClient.get<SubmissionValidationResult>(`/papers/${paperId}/validate`);
    return res.data;
  },

  async submitPaper(
    paperId: string,
  ): Promise<{ paperCode: string; status: string; submittedAt: string }> {
    const res = await apiClient.post<{ paperCode: string; status: string; submittedAt: string }>(
      `/papers/${paperId}/submit`,
      {},
    );
    return res.data;
  },

  // ==================== Revisions, Withdrawal & Feedback ====================
  async submitRevision(
    paperId: string,
    files: { manuscript: File; blindedManuscript: File; rebuttalLetter: File },
    changeSummary: string,
  ): Promise<PaperVersionDTO & { paperStatus: string; submittedAt: string }> {
    const form = new FormData();
    form.append('manuscript', files.manuscript);
    form.append('blindedManuscript', files.blindedManuscript);
    form.append('rebuttalLetter', files.rebuttalLetter);
    form.append('changeSummary', changeSummary);
    form.append('blindedConfirmed', 'true');
    const res = await apiClient.upload<
      PaperVersionDTO & { paperStatus: string; submittedAt: string }
    >(`/papers/${paperId}/revisions`, form);
    return res.data;
  },

  async getPayment(paperId: string): Promise<AuthorPaymentDTO | null> {
    return (await apiClient.get<AuthorPaymentDTO | null>(`/papers/${paperId}/payment`)).data;
  },

  /** Creates or reuses the Razorpay order; the server decides the amount. */
  async checkout(paperId: string): Promise<CheckoutDTO> {
    return (await apiClient.post<CheckoutDTO>(`/papers/${paperId}/payment`)).data;
  },
  async verifyPayment(paperId: string, body: VerifyPaymentPayload) {
    return (
      await apiClient.post<AuthorPaymentDTO | null>(`/papers/${paperId}/payment/verify`, body)
    ).data;
  },
  async withdraw(paperId: string, reason: string): Promise<{ status: string; message: string }> {
    const res = await apiClient.post<{ status: string; message: string }>(
      `/papers/${paperId}/withdraw`,
      { reason },
    );
    return res.data;
  },

  async getFeedback(paperId: string): Promise<AuthorFeedbackDTO> {
    const res = await apiClient.get<AuthorFeedbackDTO>(`/papers/${paperId}/feedback`);
    return res.data;
  },

  async compareRevisions(
    paperId: string,
    from?: number,
    to?: number,
  ): Promise<RevisionComparisonDTO> {
    const params = new URLSearchParams();
    if (from !== undefined) params.set('from', String(from));
    if (to !== undefined) params.set('to', String(to));
    const qs = params.toString();
    const res = await apiClient.get<RevisionComparisonDTO>(
      `/papers/${paperId}/revisions/compare${qs ? `?${qs}` : ''}`,
    );
    return res.data;
  },

  downloadDecisionLetter(paperId: string, roundNumber: number): Promise<DownloadedFile> {
    return apiDownload(
      `/papers/${paperId}/decision-letter?round=${roundNumber}`,
      `decision-letter-round-${roundNumber}.pdf`,
    );
  },

  async getTimeline(paperId: string): Promise<PaperTimelineEventDTO[]> {
    const res = await apiClient.get<PaperTimelineEventDTO[]>(`/papers/${paperId}/timeline`);
    return res.data;
  },
};

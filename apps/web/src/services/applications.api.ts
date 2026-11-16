import type {
  ApplicationDecisionPayload,
  ApplicationStatus,
  ApplicationSubmissionResult,
  EvaluatorApplicationDetailDTO,
  EvaluatorApplicationQueueDTO,
} from '@journal/shared-types';
import { apiClient, apiDownload, type DownloadedFile } from './api-client.js';
import { qs, type PageMeta } from './query.js';

export interface ApplicationQueueParams {
  status?: ApplicationStatus;
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface ApplicationQueue {
  data: EvaluatorApplicationQueueDTO;
  meta: PageMeta;
}

export const applicationsApi = {
  /** Public: anyone may apply. Multipart (the CV is a file part). */
  async submit(form: FormData): Promise<ApplicationSubmissionResult> {
    const res = await apiClient.upload<ApplicationSubmissionResult>(
      '/public/evaluator-applications',
      form,
    );
    return res.data;
  },

  async queue(params: ApplicationQueueParams): Promise<ApplicationQueue> {
    const res = await apiClient.get<EvaluatorApplicationQueueDTO>(
      `/admin/evaluator-applications${qs({ ...params })}`,
    );
    return {
      data: res.data,
      meta: {
        page: res.meta?.page ?? 1,
        pageSize: res.meta?.pageSize ?? res.data.items.length,
        totalCount: res.meta?.totalCount ?? res.data.items.length,
        totalPages: res.meta?.totalPages ?? 1,
      },
    };
  },

  async get(id: string): Promise<EvaluatorApplicationDetailDTO> {
    return (
      await apiClient.get<EvaluatorApplicationDetailDTO>(`/admin/evaluator-applications/${id}`)
    ).data;
  },

  async approve(
    id: string,
    payload: ApplicationDecisionPayload,
  ): Promise<EvaluatorApplicationDetailDTO> {
    return (
      await apiClient.post<EvaluatorApplicationDetailDTO>(
        `/admin/evaluator-applications/${id}/approve`,
        payload,
      )
    ).data;
  },

  async reject(
    id: string,
    payload: Required<ApplicationDecisionPayload>,
  ): Promise<EvaluatorApplicationDetailDTO> {
    return (
      await apiClient.post<EvaluatorApplicationDetailDTO>(
        `/admin/evaluator-applications/${id}/reject`,
        payload,
      )
    ).data;
  },

  /** Protected file: fetched with the bearer token and saved from a Blob (a plain link cannot authenticate). */
  downloadCv(id: string): Promise<DownloadedFile> {
    return apiDownload(`/admin/evaluator-applications/${id}/cv`, 'application-cv');
  },
};

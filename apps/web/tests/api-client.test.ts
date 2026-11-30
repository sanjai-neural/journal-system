import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient, setAccessToken, setStepUpHandler } from '../src/services/api-client.js';

/** The 403 STEP_UP_REQUIRED retry path: a global fetch wrapper mirroring the 401/refresh one above it. */

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const STEP_UP_ERROR = {
  success: false,
  error: {
    code: 'STEP_UP_REQUIRED',
    message: 'Please confirm your authenticator code to continue.',
  },
};

describe('authenticatedFetch: retry after a 403 STEP_UP_REQUIRED', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setAccessToken('a-token');
    setStepUpHandler(null);
  });

  it('prompts once, then retries the original request and returns its result', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(403, STEP_UP_ERROR))
      .mockResolvedValueOnce(jsonResponse(200, { success: true, data: { ok: true } }));
    vi.stubGlobal('fetch', fetchMock);

    const stepUpHandler = vi.fn().mockResolvedValue(true);
    setStepUpHandler(stepUpHandler);

    const result = await apiClient.post<{ ok: boolean }>('/admin/papers/p1/direct-publish', {
      reason: 'x',
    });

    expect(stepUpHandler).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.data).toEqual({ ok: true });
  });

  it('does not retry, and surfaces the original 403, when the admin cancels the step-up', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(403, STEP_UP_ERROR));
    vi.stubGlobal('fetch', fetchMock);

    const stepUpHandler = vi.fn().mockResolvedValue(false);
    setStepUpHandler(stepUpHandler);

    await expect(apiClient.post('/admin/papers/p1/direct-publish', {})).rejects.toMatchObject({
      status: 403,
      code: 'STEP_UP_REQUIRED',
    });

    expect(stepUpHandler).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1); // never retried
  });

  it('retries at most once: a second 403 after the retry is surfaced, not prompted again', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(403, STEP_UP_ERROR)); // every call, forever
    vi.stubGlobal('fetch', fetchMock);

    const stepUpHandler = vi.fn().mockResolvedValue(true);
    setStepUpHandler(stepUpHandler);

    await expect(apiClient.post('/admin/papers/p1/direct-publish', {})).rejects.toMatchObject({
      status: 403,
      code: 'STEP_UP_REQUIRED',
    });

    expect(stepUpHandler).toHaveBeenCalledTimes(1); // not called again on the retry's own 403
    expect(fetchMock).toHaveBeenCalledTimes(2); // original + exactly one retry
  });

  it('never prompts for a 403 that is not STEP_UP_REQUIRED (an ordinary role refusal)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(403, {
        success: false,
        error: { code: 'EDITOR_CONFLICT_OF_INTEREST', message: 'nope' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const stepUpHandler = vi.fn().mockResolvedValue(true);
    setStepUpHandler(stepUpHandler);

    await expect(apiClient.post('/admin/papers/p1/direct-publish', {})).rejects.toMatchObject({
      status: 403,
      code: 'EDITOR_CONFLICT_OF_INTEREST',
    });
    expect(stepUpHandler).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never prompts for a 403 from the step-up endpoint itself (no self-recursion)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(403, STEP_UP_ERROR));
    vi.stubGlobal('fetch', fetchMock);

    const stepUpHandler = vi.fn().mockResolvedValue(true);
    setStepUpHandler(stepUpHandler);

    await expect(apiClient.post('/auth/admin/step-up', { code: '000000' })).rejects.toMatchObject({
      status: 403,
    });
    expect(stepUpHandler).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does nothing special when no step-up handler is registered: the 403 just surfaces', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(403, STEP_UP_ERROR));
    vi.stubGlobal('fetch', fetchMock);
    // setStepUpHandler(null) from beforeEach

    await expect(apiClient.post('/admin/papers/p1/direct-publish', {})).rejects.toMatchObject({
      status: 403,
      code: 'STEP_UP_REQUIRED',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

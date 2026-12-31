import { File as NodeFile } from 'node:buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../src/services/api-client.js';

afterEach(() => vi.unstubAllGlobals());

/** A chosen file, with `arrayBuffer` supplied because jsdom's own File has none. */
const chosen = (read: () => Promise<ArrayBufferLike>) => {
  const file = new File(['%PDF-1.4'], 'cv.pdf', { type: 'application/pdf' });
  Object.defineProperty(file, 'arrayBuffer', { value: read });
  const form = new FormData();
  form.append('firstName', 'Ada');
  // FormData hands back a new File object, so the stub goes on what the client will actually see
  form.append('cv', file);
  Object.defineProperty(form, 'entries', {
    value: () => [
      ['firstName', 'Ada'],
      ['cv', file],
    ],
  });
  return form;
};

describe('uploads', () => {
  it('send the bytes read from the chosen file, under its own name', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response('{"success":true}', { headers: { 'content-type': 'application/json' } }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const bytes = await new NodeFile(['%PDF-read'], 'x').arrayBuffer();

    await apiClient.upload(
      '/public/evaluator-applications',
      chosen(async () => bytes),
    );

    const sent = fetchMock.mock.calls[0][1].body as FormData;
    const cv = sent.get('cv') as File;
    expect([sent.get('firstName'), cv.name, cv.type, cv.size]).toEqual([
      'Ada',
      'cv.pdf',
      'application/pdf',
      bytes.byteLength,
    ]);
  });

  it('say which file could not be read, and send nothing', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const form = chosen(() => Promise.reject(new DOMException('gone', 'NotReadableError')));

    await expect(apiClient.upload('/public/evaluator-applications', form)).rejects.toMatchObject({
      code: 'FILE_UNREADABLE',
      message: expect.stringContaining('"cv.pdf"'),
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

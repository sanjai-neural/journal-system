import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ViewDocumentButton } from '../src/components/ui/DocumentViewer.js';
import { ToastProvider } from '../src/components/ui/Toast.js';
import type { DownloadedFile } from '../src/services/api-client.js';

vi.mock('pdfjs-dist', () => {
  class FakeTextLayer {
    constructor(_options: unknown) {
      void _options;
    }
    render() {
      return Promise.resolve();
    }
    get textDivs() {
      return [];
    }
    get textContentItemsStr() {
      return [];
    }
  }
  return {
    GlobalWorkerOptions: { workerSrc: '' },
    TextLayer: FakeTextLayer,
    getDocument: vi.fn(),
  };
});

import { getDocument } from 'pdfjs-dist';
// jsdom's own `Blob` global has no working `arrayBuffer()`; Node's real one (unlike every actual browser's)
// does, so tests build their fake PDF blobs with it instead.
import { Blob as NodeBlob } from 'node:buffer';

const getDocumentMock = vi.mocked(getDocument);

/** A fake PDFDocumentProxy: just enough surface for the viewer (canvas painting no-ops under jsdom, which
 * has no real 2D canvas context, so `getPage().render` is never actually invoked in these tests). */
const fakePdfDoc = (numPages = 2) => ({
  numPages,
  getPage: vi.fn().mockResolvedValue({
    getViewport: () => ({ width: 600, height: 800 }),
    render: () => ({ promise: Promise.resolve() }),
    getTextContent: () => Promise.resolve({ items: [], styles: {}, lang: null }),
  }),
  destroy: vi.fn(),
});

const blobFile = (fileName: string): DownloadedFile => ({
  blob: new NodeBlob(['%PDF-1.4 fake'], { type: 'application/pdf' }) as unknown as Blob,
  fileName,
});

const renderButton = (fetchFile: () => Promise<DownloadedFile>) =>
  render(
    <ToastProvider>
      <ViewDocumentButton label="View" fetchFile={fetchFile} />
    </ToastProvider>,
  );

describe('ViewDocumentButton / DocumentViewer', () => {
  afterEach(() => {
    cleanup();
    getDocumentMock.mockReset();
  });

  it('opens the viewer and shows the page toolbar once the PDF loads', async () => {
    getDocumentMock.mockReturnValue({
      promise: Promise.resolve(fakePdfDoc(2)),
      destroy: vi.fn(),
    } as unknown as ReturnType<typeof getDocument>);

    renderButton(() => Promise.resolve(blobFile('manuscript.pdf')));
    fireEvent.click(screen.getByRole('button', { name: 'View' }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(await screen.findByText('/ 2')).toBeInTheDocument();
    expect(screen.getByLabelText('Page number')).toHaveValue('1');
  });

  it('shows a Word-document fallback instead of invoking the PDF engine', async () => {
    renderButton(() => Promise.resolve(blobFile('manuscript.docx')));
    fireEvent.click(screen.getByRole('button', { name: 'View' }));

    expect(
      await screen.findByText(/Preview isn't available for Word documents/i),
    ).toBeInTheDocument();
    expect(getDocumentMock).not.toHaveBeenCalled();
  });

  it('surfaces a toast and never opens the modal when the download itself fails', async () => {
    renderButton(() => Promise.reject(new Error('Access denied.')));
    fireEvent.click(screen.getByRole('button', { name: 'View' }));

    expect(await screen.findByText('Access denied.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows an error state with Retry when the fetched bytes are not a valid PDF', async () => {
    getDocumentMock.mockReturnValue({
      promise: Promise.reject(new Error('Invalid PDF structure.')),
      destroy: vi.fn(),
    } as unknown as ReturnType<typeof getDocument>);

    renderButton(() => Promise.resolve(blobFile('manuscript.pdf')));
    fireEvent.click(screen.getByRole('button', { name: 'View' }));

    expect(await screen.findByText('Invalid PDF structure.')).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'Retry' });

    getDocumentMock.mockReturnValue({
      promise: Promise.resolve(fakePdfDoc(1)),
      destroy: vi.fn(),
    } as unknown as ReturnType<typeof getDocument>);
    fireEvent.click(retry);

    await waitFor(() => expect(getDocumentMock).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('/ 1')).toBeInTheDocument();
  });
});

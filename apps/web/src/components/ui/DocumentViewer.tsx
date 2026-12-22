import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileX,
  Info,
  Loader2,
  Maximize,
  Minimize,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import { saveBlob, type DownloadedFile } from '../../services/api-client.js';
import { Button } from './Button.js';
import { Modal } from './Modal.js';
import { useToast } from './Toast.js';

type PdfjsModule = typeof import('pdfjs-dist');
let pdfjsModulePromise: Promise<PdfjsModule> | null = null;

/**
 * pdfjs-dist (~250KB gz) and its worker/CSS are loaded only once a document is actually opened, not on
 * every page load — otherwise every visitor pays for it even if they never open a PDF.
 */
function loadPdfjs(): Promise<PdfjsModule> {
  if (!pdfjsModulePromise) {
    pdfjsModulePromise = Promise.all([
      import('pdfjs-dist'),
      // Vite resolves this to a same-origin, hashed asset URL at build time (no CSP `blob:` worker-src needed).
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      import('pdfjs-dist/web/pdf_viewer.css'),
    ]).then(([pdfjsLib, workerSrcModule]) => {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrcModule.default;
      return pdfjsLib;
    });
  }
  return pdfjsModulePromise;
}

const MIN_SCALE = 0.5;
const MAX_SCALE = 3;
const SCALE_STEP = 0.25;
const THUMBNAIL_WIDTH = 104;
/**
 * shortcut: whole-document search extracts text from every page up front, and the thumbnail rail lists
 * one entry per page — both slow down on a very long document. Capped here; upgrade to incremental/
 * background indexing (search) or virtualised scrolling (thumbnails) if manuscripts start exceeding this.
 */
const MAX_INDEXED_PAGES = 300;

interface SearchMatch {
  pageNumber: number;
}

const clampScale = (value: number): number => Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));

const isTextItem = (item: unknown): item is { str: string } =>
  typeof item === 'object' && item !== null && 'str' in item;

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(1)} ${units[unitIndex]}`;
};

/** PDF `/Info` dictionary dates look like `D:20231015120000Z`; falls back to the raw string if unparsable. */
const formatPdfDate = (value: string): string => {
  const m = /^D:(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?/.exec(value);
  if (!m) return value;
  const [, y, mo, d, h = '00', mi = '00', s = '00'] = m;
  const date = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
};

/** One lazily-rendered page thumbnail: only paints its canvas once scrolled near the sidebar's viewport. */
const Thumbnail: React.FC<{
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  isActive: boolean;
  scrollRoot: HTMLDivElement | null;
  onSelect: (page: number) => void;
}> = ({ pdfDoc, pageNumber, isActive, scrollRoot, onSelect }) => {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = buttonRef.current;
    if (!el || visible) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
      },
      { root: scrollRoot, rootMargin: '200px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [scrollRoot, visible]);

  useEffect(() => {
    if (!visible) return undefined;
    let cancelled = false;
    (async () => {
      const page = await pdfDoc.getPage(pageNumber);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: THUMBNAIL_WIDTH / base.width });
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) return;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      try {
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      } catch {
        /* a cancelled render from fast page switching — not an error */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageNumber, visible]);

  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={() => onSelect(pageNumber)}
      aria-label={`Go to page ${pageNumber}`}
      aria-current={isActive ? 'page' : undefined}
      className={`flex w-full flex-col items-center gap-1 rounded-md border p-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
        isActive ? 'border-accent-500 bg-accent-50' : 'border-transparent hover:bg-slate-100'
      }`}
    >
      <span className="flex h-[136px] w-full items-center justify-center overflow-hidden rounded bg-white shadow-sm">
        <canvas ref={canvasRef} className="max-h-full max-w-full" />
      </span>
      <span className="text-[10px] text-slate-500">{pageNumber}</span>
    </button>
  );
};

/** Collapsible left rail of page thumbnails; capped at MAX_INDEXED_PAGES for the same reason search is. */
const ThumbnailStrip: React.FC<{
  pdfDoc: PDFDocumentProxy;
  currentPage: number;
  onSelect: (page: number) => void;
}> = ({ pdfDoc, currentPage, onSelect }) => {
  const [scrollNode, setScrollNode] = useState<HTMLDivElement | null>(null);
  const total = Math.min(pdfDoc.numPages, MAX_INDEXED_PAGES);
  const pages = Array.from({ length: total }, (_, i) => i + 1);

  return (
    <div
      ref={setScrollNode}
      className="h-full w-[132px] shrink-0 space-y-1.5 overflow-y-auto border-r border-slate-200 bg-slate-50 p-2"
      aria-label="Page thumbnails"
    >
      {pages.map((page) => (
        <Thumbnail
          key={page}
          pdfDoc={pdfDoc}
          pageNumber={page}
          isActive={page === currentPage}
          scrollRoot={scrollNode}
          onSelect={onSelect}
        />
      ))}
      {pdfDoc.numPages > MAX_INDEXED_PAGES ? (
        <p className="px-1 text-center text-[10px] text-slate-400">
          Thumbnails shown for the first {MAX_INDEXED_PAGES} pages.
        </p>
      ) : null}
    </div>
  );
};

interface PdfInfoFields {
  Title?: string;
  Author?: string;
  Subject?: string;
  Creator?: string;
  Producer?: string;
  CreationDate?: string;
  ModDate?: string;
}

/** Right-side drawer: file facts the viewer already has, plus the PDF's own `/Info` dictionary. */
const MetadataPanel: React.FC<{
  file: DownloadedFile;
  pageCount: number | null;
  info: PdfInfoFields | null;
  loading: boolean;
  onClose: () => void;
}> = ({ file, pageCount, info, loading, onClose }) => {
  const rows: Array<[string, string]> = [];
  if (info?.Title) rows.push(['Title', info.Title]);
  if (info?.Author) rows.push(['Author', info.Author]);
  if (info?.Subject) rows.push(['Subject', info.Subject]);
  if (info?.Creator) rows.push(['Created with', info.Creator]);
  if (info?.Producer) rows.push(['Producer', info.Producer]);
  if (info?.CreationDate) rows.push(['Created', formatPdfDate(info.CreationDate)]);
  if (info?.ModDate) rows.push(['Modified', formatPdfDate(info.ModDate)]);

  return (
    <div
      className="h-full w-[260px] shrink-0 overflow-y-auto border-l border-slate-200 bg-slate-50 p-4"
      aria-label="Document information"
    >
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Document info
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close document info"
          className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-600"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <dl className="space-y-3 text-xs">
        <div>
          <dt className="text-slate-400">File name</dt>
          <dd className="break-words font-medium text-slate-700">{file.fileName}</dd>
        </div>
        <div>
          <dt className="text-slate-400">File size</dt>
          <dd className="text-slate-700">{formatBytes(file.blob.size)}</dd>
        </div>
        {pageCount ? (
          <div>
            <dt className="text-slate-400">Pages</dt>
            <dd className="text-slate-700">{pageCount}</dd>
          </div>
        ) : null}
        {loading ? <p className="text-slate-400">Reading document properties…</p> : null}
        {!loading && rows.length === 0 ? (
          <p className="text-slate-400">No document properties were found in this file.</p>
        ) : null}
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-slate-400">{label}</dt>
            <dd className="break-words text-slate-700">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
};

/** PDF page viewer: canvas render + selectable text layer, page nav, zoom, whole-document search, fullscreen. */
const PdfViewerBody: React.FC<{ file: DownloadedFile }> = ({ file }) => {
  const toast = useToast();
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState('');
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [scale, setScale] = useState(1.1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [searchMatches, setSearchMatches] = useState<SearchMatch[] | null>(null);
  const [searchIndex, setSearchIndex] = useState(0);
  const [searching, setSearching] = useState(false);
  const [showThumbnails, setShowThumbnails] = useState(false);
  const [showMetadata, setShowMetadata] = useState(false);
  const [pdfInfo, setPdfInfo] = useState<PdfInfoFields | null>(null);
  const [infoLoading, setInfoLoading] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageTextCache = useRef<Map<number, string>>(new Map());
  const didAutoFit = useRef(false);
  const [reloadKey, setReloadKey] = useState(0);
  const load = useCallback(() => setReloadKey((k) => k + 1), []);

  // One effect owns the whole lifecycle of one load attempt — including tearing down its own loading
  // task — so a React Strict Mode mount/cleanup/remount, or a `file`/Retry change mid-flight, can never
  // destroy a *different* attempt's document (a stale ref written out of effect-cleanup order could).
  useEffect(() => {
    let cancelled = false;
    let task: PDFDocumentLoadingTask | null = null;
    setStatus('loading');
    setErrorMessage('');
    setPdfDoc(null);
    pageTextCache.current.clear();
    setSearchMatches(null);
    setActiveSearch('');
    setSearchInput('');
    setPdfInfo(null);
    didAutoFit.current = false;
    (async () => {
      try {
        const [pdfjsLib, buffer] = await Promise.all([loadPdfjs(), file.blob.arrayBuffer()]);
        if (cancelled) return;
        task = pdfjsLib.getDocument({ data: buffer });
        const doc = await task.promise;
        if (cancelled) return;
        setPdfDoc(doc);
        setPageNumber(1);
        setPageInput('1');
        setStatus('ready');
      } catch (error) {
        if (cancelled) return;
        setErrorMessage(
          error instanceof Error ? error.message : 'This document could not be opened.',
        );
        setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
      if (task) void Promise.resolve(task.destroy()).catch(() => {});
    };
  }, [file, reloadKey]);

  const getPageText = useCallback(
    async (doc: PDFDocumentProxy, pageNum: number): Promise<string> => {
      const cached = pageTextCache.current.get(pageNum);
      if (cached !== undefined) return cached;
      const page = await doc.getPage(pageNum);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => (isTextItem(item) ? item.str : ''))
        .join(' ');
      pageTextCache.current.set(pageNum, text);
      return text;
    },
    [],
  );

  // Renders the current page to canvas, then builds a selectable text layer over it (and highlights the
  // active search term, if any — the text layer's divs line up 1:1 with its own textContentItemsStr).
  useEffect(() => {
    if (!pdfDoc) return;
    let cancelled = false;
    (async () => {
      const page = await pdfDoc.getPage(pageNumber);
      if (cancelled) return;

      // On a document's first render, shrink to fit a narrow viewport (phones) instead of always
      // starting at the 1.1 desktop default, which forced horizontal scrolling to read every line.
      if (!didAutoFit.current) {
        didAutoFit.current = true;
        const available = viewportRef.current?.clientWidth;
        if (available) {
          const naturalWidth = page.getViewport({ scale: 1 }).width;
          const fitScale = clampScale(Math.min(1.1, (available - 32) / naturalWidth));
          if (fitScale < scale) {
            setScale(fitScale);
            return;
          }
        }
      }

      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      const textLayerDiv = textLayerRef.current;
      if (!canvas || !textLayerDiv) return;

      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      try {
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      } catch {
        return; // a cancelled render (page/scale changed again mid-flight) is expected, not an error
      }
      if (cancelled) return;

      textLayerDiv.replaceChildren();
      textLayerDiv.style.width = `${viewport.width}px`;
      textLayerDiv.style.height = `${viewport.height}px`;
      const textContent = await page.getTextContent();
      if (cancelled) return;
      pageTextCache.current.set(
        pageNumber,
        textContent.items.map((item) => (isTextItem(item) ? item.str : '')).join(' '),
      );

      const pdfjsLib = await loadPdfjs(); // already cached: pdfDoc only exists once this resolved once
      if (cancelled) return;
      const textLayer = new pdfjsLib.TextLayer({
        textContentSource: textContent,
        container: textLayerDiv,
        viewport,
      });
      await textLayer.render();
      if (cancelled) return;

      if (activeSearch) {
        const query = activeSearch.toLowerCase();
        const divs = textLayer.textDivs;
        const strings = textLayer.textContentItemsStr;
        let firstMatch: HTMLElement | null = null;
        divs.forEach((div, i) => {
          if (strings[i]?.toLowerCase().includes(query)) {
            div.classList.add('bg-yellow-300/70', 'rounded-[1px]');
            if (!firstMatch) firstMatch = div;
          }
        });
        if (firstMatch) (firstMatch as HTMLElement).scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageNumber, scale, activeSearch]);

  const goToPage = useCallback(
    (target: number) => {
      if (!pdfDoc) return;
      const clamped = Math.min(pdfDoc.numPages, Math.max(1, target));
      setPageNumber(clamped);
      setPageInput(String(clamped));
    },
    [pdfDoc],
  );

  const runSearch = async () => {
    if (!pdfDoc) return;
    const query = searchInput.trim();
    if (!query) {
      setActiveSearch('');
      setSearchMatches(null);
      return;
    }
    setSearching(true);
    try {
      const lower = query.toLowerCase();
      const total = Math.min(pdfDoc.numPages, MAX_INDEXED_PAGES);
      const matches: SearchMatch[] = [];
      for (let p = 1; p <= total; p += 1) {
        const text = await getPageText(pdfDoc, p);
        if (text.toLowerCase().includes(lower)) matches.push({ pageNumber: p });
      }
      setActiveSearch(query);
      setSearchMatches(matches);
      setSearchIndex(0);
      if (matches.length > 0) {
        goToPage(matches[0].pageNumber);
      } else {
        toast.error('No matches found in this document.');
      }
    } catch {
      toast.error('Search failed for this document.');
    } finally {
      setSearching(false);
    }
  };

  const jumpMatch = (delta: number) => {
    if (!searchMatches || searchMatches.length === 0) return;
    const next = (searchIndex + delta + searchMatches.length) % searchMatches.length;
    setSearchIndex(next);
    goToPage(searchMatches[next].pageNumber);
  };

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      containerRef.current?.requestFullscreen().catch(() => {
        toast.error('Fullscreen is not available in this browser.');
      });
    }
  };

  const toggleMetadata = () => {
    setShowMetadata((open) => !open);
    if (!pdfInfo && !infoLoading && pdfDoc) {
      setInfoLoading(true);
      pdfDoc
        .getMetadata()
        .then(({ info }) => setPdfInfo((info ?? {}) as PdfInfoFields))
        .catch(() => setPdfInfo({}))
        .finally(() => setInfoLoading(false));
    }
  };

  return (
    <div ref={containerRef} className="flex h-full min-h-0 w-full flex-col bg-white">
      {status === 'ready' && pdfDoc ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/80 px-3 py-2">
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              aria-label="Previous page"
              onClick={() => goToPage(pageNumber - 1)}
              disabled={pageNumber <= 1}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </Button>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                goToPage(Number(pageInput));
              }}
              className="flex items-center gap-1"
            >
              <input
                type="text"
                inputMode="numeric"
                value={pageInput}
                onChange={(event) => setPageInput(event.target.value)}
                onBlur={() => goToPage(Number(pageInput))}
                aria-label="Page number"
                className="h-8 w-12 rounded-md border border-slate-300 text-center text-xs focus:outline-none focus:ring-2 focus:ring-accent-500"
              />
              <span className="text-xs text-slate-500">/ {pdfDoc.numPages}</span>
            </form>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Next page"
              onClick={() => goToPage(pageNumber + 1)}
              disabled={pageNumber >= pdfDoc.numPages}
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>

          <div className="flex items-center gap-1 border-l border-slate-200 pl-2">
            <Button
              size="sm"
              variant="ghost"
              aria-label="Zoom out"
              onClick={() => setScale((s) => clampScale(+(s - SCALE_STEP).toFixed(2)))}
              disabled={scale <= MIN_SCALE}
            >
              <ZoomOut className="h-4 w-4" aria-hidden="true" />
            </Button>
            <span className="w-10 text-center text-xs text-slate-500">
              {Math.round(scale * 100)}%
            </span>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Zoom in"
              onClick={() => setScale((s) => clampScale(+(s + SCALE_STEP).toFixed(2)))}
              disabled={scale >= MAX_SCALE}
            >
              <ZoomIn className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>

          <form
            onSubmit={(event) => {
              event.preventDefault();
              void runSearch();
            }}
            className="flex items-center gap-1 border-l border-slate-200 pl-2"
          >
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Search in document"
                aria-label="Search in document"
                className="h-8 w-36 rounded-md border border-slate-300 pl-7 pr-2 text-xs focus:outline-none focus:ring-2 focus:ring-accent-500 sm:w-56"
              />
            </div>
            <Button type="submit" size="sm" variant="secondary" loading={searching}>
              Search
            </Button>
            {searchMatches ? (
              <>
                <span className="whitespace-nowrap text-xs text-slate-500">
                  {searchMatches.length === 0 ? 'No matches' : `${searchIndex + 1} / ${searchMatches.length}`}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="Previous match"
                  onClick={() => jumpMatch(-1)}
                  disabled={searchMatches.length === 0}
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="Next match"
                  onClick={() => jumpMatch(1)}
                  disabled={searchMatches.length === 0}
                >
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </>
            ) : null}
          </form>

          <div className="ml-auto flex items-center gap-1">
            <Button
              size="sm"
              variant={showThumbnails ? 'secondary' : 'ghost'}
              aria-label={showThumbnails ? 'Hide thumbnails' : 'Show thumbnails'}
              aria-pressed={showThumbnails}
              onClick={() => setShowThumbnails((v) => !v)}
            >
              {showThumbnails ? (
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
            <Button
              size="sm"
              variant={showMetadata ? 'secondary' : 'ghost'}
              aria-label={showMetadata ? 'Hide document info' : 'Show document info'}
              aria-pressed={showMetadata}
              onClick={toggleMetadata}
            >
              <Info className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              onClick={toggleFullscreen}
            >
              {isFullscreen ? (
                <Minimize className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Maximize className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              icon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => saveBlob(file)}
            >
              Download
            </Button>
          </div>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1">
        {showThumbnails && status === 'ready' && pdfDoc ? (
          <ThumbnailStrip pdfDoc={pdfDoc} currentPage={pageNumber} onSelect={goToPage} />
        ) : null}

        <div ref={viewportRef} className="relative min-w-0 flex-1 overflow-hidden bg-slate-100">
          {status === 'loading' ? (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              Loading document…
            </div>
          ) : null}

          {status === 'error' ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-10 text-center">
              <AlertTriangle className="h-8 w-8 text-danger-500" aria-hidden="true" />
              <p className="max-w-sm text-sm text-slate-600">
                {errorMessage || "This document couldn't be displayed."}
              </p>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" onClick={load}>
                  Retry
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  icon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={() => saveBlob(file)}
                >
                  Download instead
                </Button>
              </div>
            </div>
          ) : null}

          {status === 'ready' ? (
            <div className="h-full overflow-auto p-4">
              <div className="relative mx-auto w-fit shadow-md">
                <canvas ref={canvasRef} className="block" />
                <div ref={textLayerRef} className="textLayer absolute left-0 top-0" />
              </div>
            </div>
          ) : null}
        </div>

        {showMetadata ? (
          <MetadataPanel
            file={file}
            pageCount={pdfDoc?.numPages ?? null}
            info={pdfInfo}
            loading={infoLoading}
            onClose={() => setShowMetadata(false)}
          />
        ) : null}
      </div>
    </div>
  );
};

const UnsupportedPreview: React.FC<{ file: DownloadedFile }> = ({ file }) => (
  <div className="flex h-full flex-col items-center justify-center gap-4 p-10 text-center">
    <FileX className="h-10 w-10 text-slate-400" aria-hidden="true" />
    <p className="max-w-sm text-sm text-slate-600">
      Preview isn&apos;t available for Word documents. Download the file to read it.
    </p>
    <Button
      variant="primary"
      icon={<Download className="h-4 w-4" aria-hidden="true" />}
      onClick={() => saveBlob(file)}
    >
      Download {file.fileName}
    </Button>
  </div>
);

interface DocumentViewerModalProps {
  open: boolean;
  onClose: () => void;
  file: DownloadedFile | null;
  title: string;
}

/** Full-screen-ish modal document reader. `file` is already-fetched bytes — this never fetches on its own. */
export const DocumentViewerModal: React.FC<DocumentViewerModalProps> = ({
  open,
  onClose,
  file,
  title,
}) => {
  const isDocx = file?.fileName.toLowerCase().endsWith('.docx') ?? false;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="full"
      bodyClassName="flex min-h-0 flex-1 flex-col"
    >
      {!file ? null : isDocx ? <UnsupportedPreview file={file} /> : <PdfViewerBody file={file} />}
    </Modal>
  );
};

interface ViewDocumentButtonProps {
  /** Same contract as `DownloadButton.fetchFile` — the identical authenticated call, reused as-is. */
  fetchFile: () => Promise<DownloadedFile>;
  label?: string;
  /** Accessible name when several identical buttons share a page (e.g. one per table row). */
  ariaLabel?: string;
  /** Modal title; defaults to the fetched file's name. */
  title?: string;
  size?: 'sm' | 'md';
  variant?: 'primary' | 'secondary' | 'ghost';
  className?: string;
}

/**
 * Opens a protected document in an in-browser viewer instead of downloading it. Fetches the exact same
 * authenticated blob a `DownloadButton` next to it would save to disk, so it can never show anything the
 * caller wasn't already allowed to download.
 */
export const ViewDocumentButton: React.FC<ViewDocumentButtonProps> = ({
  fetchFile,
  label = 'View',
  ariaLabel,
  title,
  size = 'sm',
  variant = 'secondary',
  className,
}) => {
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<DownloadedFile | null>(null);
  const toast = useToast();

  const onClick = async () => {
    setLoading(true);
    try {
      const fetched = await fetchFile();
      setFile(fetched);
      setOpen(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not open this document.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <Button
        size={size}
        variant={variant}
        loading={loading}
        onClick={onClick}
        aria-label={ariaLabel}
        icon={<Eye className="h-3.5 w-3.5" aria-hidden="true" />}
        className={className}
      >
        {label}
      </Button>
      <DocumentViewerModal
        open={open}
        onClose={() => setOpen(false)}
        file={file}
        title={title ?? file?.fileName ?? 'Document'}
      />
    </>
  );
};

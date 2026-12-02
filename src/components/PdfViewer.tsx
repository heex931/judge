import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  RotateCcw,
  FileWarning,
  FileX2,
  Loader2,
} from 'lucide-react';
import { fetchApplicantPdfBuffer } from '../lib/api';
import type { PdfDocType } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

interface PdfLinkOverlay {
  url: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

interface PdfViewerProps {
  applicantId: number;
  docType?: PdfDocType;
  hasPdf: boolean;
  pdfOriginalName: string | null;
  emptyTitle?: string;
  reloadKey?: number;
}

function isSafeExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function PdfViewer({
  applicantId,
  docType = 'intro',
  hasPdf,
  pdfOriginalName,
  emptyTitle = '제출 자료 없음',
  reloadKey = 0,
}: PdfViewerProps) {
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [scale, setScale] = useState(1.1);
  const [fitWidthMode, setFitWidthMode] = useState(true);
  const [loading, setLoading] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [links, setLinks] = useState<PdfLinkOverlay[]>([]);
  const [retryCounter, setRetryCounter] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<{ cancel: () => void } | null>(null);

  // Load PDF document whenever applicantId or reloadKey changes
  useEffect(() => {
    let cancelled = false;
    let activeLoadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;

    setPdfDoc(null);
    setNumPages(0);
    setPageNumber(1);
    setPageInput('1');
    setFitWidthMode(true);
    setLinks([]);
    setError(null);

    if (!hasPdf) {
      setLoading(false);
      return;
    }

    setLoading(true);
    fetchApplicantPdfBuffer(applicantId, docType)
      .then(async (buffer) => {
        if (cancelled) return;
        const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
        activeLoadingTask = loadingTask;
        const doc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        try {
          const firstPage = await doc.getPage(1);
          const unscaled = firstPage.getViewport({ scale: 1 });
          const containerWidth = (scrollContainerRef.current?.clientWidth ?? 0) - 40;
          if (containerWidth > 100 && unscaled.width > 0) {
            const initialFitScale = Math.max(
              0.5,
              Math.min(2.2, Number((containerWidth / unscaled.width).toFixed(2)))
            );
            setScale(initialFitScale);
          }
        } catch {
          // Keep default scale if width cannot be measured yet
        }
        if (cancelled) return;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setPageNumber(1);
        setPageInput('1');
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'PDF 문서를 불러오는 중 오류가 발생했습니다.';
        setError(msg);
        setLoading(false);
      });

    return () => {
      cancelled = true;
      if (activeLoadingTask) {
        void activeLoadingTask.destroy();
      }
    };
  }, [applicantId, docType, hasPdf, reloadKey, retryCounter]);

  // Render active page onto canvas + extract clickable PDF annotations
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;

    const renderPage = async () => {
      try {
        setRendering(true);
        if (renderTaskRef.current) {
          try {
            renderTaskRef.current.cancel();
          } catch {
            // ignore
          }
        }

        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const context = canvas.getContext('2d');
        if (!context) return;

        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        context.setTransform(dpr, 0, 0, dpr, 0, 0);

        const task = page.render({ canvasContext: context, viewport, canvas });
        renderTaskRef.current = task;
        await task.promise;
        if (cancelled) return;

        // Extract clickable URL annotations inside the PDF so links open in a new tab
        const annotations = await page.getAnnotations();
        if (cancelled) return;
        const extracted: PdfLinkOverlay[] = [];
        for (const ann of annotations) {
          const url = typeof ann.url === 'string' ? ann.url : '';
          if (ann.subtype === 'Link' && url && isSafeExternalUrl(url) && Array.isArray(ann.rect) && ann.rect.length === 4) {
            const [x1, y1] = viewport.convertToViewportPoint(ann.rect[0], ann.rect[1]);
            const [x2, y2] = viewport.convertToViewportPoint(ann.rect[2], ann.rect[3]);
            const left = Math.min(x1, x2);
            const top = Math.min(y1, y2);
            const width = Math.abs(x2 - x1);
            const height = Math.abs(y2 - y1);
            extracted.push({ url, left, top, width, height });
          }
        }
        setLinks(extracted);
        setRendering(false);
      } catch (err: unknown) {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : '';
        if (name !== 'RenderingCancelledException') {
          setError('PDF 페이지 렌더링 중 오류가 발생했습니다.');
        }
        setRendering(false);
      }
    };

    renderPage();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [pdfDoc, pageNumber, scale, isFullscreen]);

  // ESC key exits fullscreen viewer
  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);

  const goToPage = useCallback(
    (next: number) => {
      const clamped = Math.max(1, Math.min(numPages || 1, next));
      setPageNumber(clamped);
      setPageInput(String(clamped));
      scrollContainerRef.current?.scrollTo({ top: 0 });
    },
    [numPages]
  );

  const handleFitWidth = useCallback(async () => {
    setFitWidthMode(true);
    if (!pdfDoc || !scrollContainerRef.current) return;
    const page = await pdfDoc.getPage(pageNumber);
    const unscaled = page.getViewport({ scale: 1 });
    const containerWidth = scrollContainerRef.current.clientWidth - 40;
    if (containerWidth > 100 && unscaled.width > 0) {
      const nextScale = Math.max(0.5, Math.min(2.2, Number((containerWidth / unscaled.width).toFixed(2))));
      setScale(nextScale);
    }
  }, [pdfDoc, pageNumber]);

  // Keep page fitted to viewport width on resize, fullscreen toggle, or page change while fitWidthMode is active
  useEffect(() => {
    if (!fitWidthMode || !pdfDoc) return;
    let cancelled = false;

    const recalc = async () => {
      const container = scrollContainerRef.current;
      if (!container) return;
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const unscaled = page.getViewport({ scale: 1 });
        const containerWidth = container.clientWidth - 40;
        if (containerWidth > 100 && unscaled.width > 0) {
          const nextScale = Math.max(
            0.5,
            Math.min(2.2, Number((containerWidth / unscaled.width).toFixed(2)))
          );
          setScale((prev) => (Math.abs(prev - nextScale) >= 0.02 ? nextScale : prev));
        }
      } catch {
        // ignore
      }
    };

    const rafId = window.requestAnimationFrame(() => {
      void recalc();
    });

    const container = scrollContainerRef.current;
    const observer =
      container && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            void recalc();
          })
        : null;
    if (observer && container) {
      observer.observe(container);
    }

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [fitWidthMode, pdfDoc, pageNumber, isFullscreen]);

  const zoomPercent = Math.round(scale * 100);

  const viewerContent = (
    <div
      className={`flex flex-col bg-slate-100 border border-slate-200 overflow-hidden ${
        isFullscreen ? 'fixed inset-0 z-50 rounded-none border-0' : 'h-full rounded-lg'
      }`}
    >
      {/* PDF Toolbar */}
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-white border-b border-slate-200 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-slate-800 truncate" title={pdfOriginalName || '제출 PDF'}>
            {pdfOriginalName || '제출 서류 (PDF)'}
          </span>
          {numPages > 0 && (
            <span className="text-xs text-slate-400 font-mono tabular-nums shrink-0">
              · {numPages}쪽
            </span>
          )}
        </div>

        {hasPdf && numPages > 0 && (
          <div className="flex items-center gap-2 shrink-0">
            {/* Page Controls */}
            <div className="flex items-center gap-1 border border-slate-200 rounded-md px-1 py-0.5 bg-slate-50">
              <button
                type="button"
                onClick={() => goToPage(pageNumber - 1)}
                disabled={pageNumber <= 1}
                aria-label="이전 페이지"
                className="p-1 text-slate-700 hover:bg-white rounded disabled:opacity-35 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = parseInt(pageInput, 10);
                  if (!Number.isNaN(parsed)) goToPage(parsed);
                  else setPageInput(String(pageNumber));
                }}
                className="flex items-center gap-1 text-xs font-mono tabular-nums"
              >
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="현재 페이지 번호"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value.replace(/[^0-9]/g, ''))}
                  onBlur={() => {
                    const parsed = parseInt(pageInput, 10);
                    if (!Number.isNaN(parsed)) goToPage(parsed);
                    else setPageInput(String(pageNumber));
                  }}
                  className="w-9 text-center bg-white border border-slate-200 rounded py-0.5 text-xs text-slate-900 focus:outline-none focus:border-civic-900"
                />
                <span className="text-slate-500 pr-1">/ {numPages}</span>
              </form>
              <button
                type="button"
                onClick={() => goToPage(pageNumber + 1)}
                disabled={pageNumber >= numPages}
                aria-label="다음 페이지"
                className="p-1 text-slate-700 hover:bg-white rounded disabled:opacity-35 transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Zoom Controls */}
            <div className="flex items-center gap-1 border border-slate-200 rounded-md px-1 py-0.5 bg-slate-50">
              <button
                type="button"
                onClick={() => {
                  setFitWidthMode(false);
                  setScale((s) => Math.max(0.5, Number((s - 0.15).toFixed(2))));
                }}
                disabled={scale <= 0.5}
                aria-label="축소"
                className="p-1 text-slate-700 hover:bg-white rounded disabled:opacity-35 transition-colors"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono tabular-nums text-slate-700 w-11 text-center">
                {zoomPercent}%
              </span>
              <button
                type="button"
                onClick={() => {
                  setFitWidthMode(false);
                  setScale((s) => Math.min(2.2, Number((s + 0.15).toFixed(2))));
                }}
                disabled={scale >= 2.2}
                aria-label="확대"
                className="p-1 text-slate-700 hover:bg-white rounded disabled:opacity-35 transition-colors"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleFitWidth}
                aria-pressed={fitWidthMode}
                className={`px-2 py-0.5 text-xs rounded transition-colors whitespace-nowrap ${
                  fitWidthMode
                    ? 'bg-white text-civic-900 font-semibold shadow-2xs ring-1 ring-slate-200'
                    : 'font-medium text-slate-600 hover:text-slate-900 hover:bg-white'
                }`}
              >
                너비 맞춤
              </button>
            </div>

            {/* Fullscreen Toggle */}
            <button
              type="button"
              onClick={() => setIsFullscreen((f) => !f)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>닫기</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>전체 화면</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Document Viewport */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-auto p-5 flex justify-center items-start bg-slate-200/70"
      >
        {!hasPdf ? (
          <div className="my-auto text-center max-w-sm py-12 px-6 bg-white border border-slate-200 rounded-lg">
            <FileX2 className="w-9 h-9 text-slate-400 mx-auto mb-3" />
            <p className="text-sm font-semibold text-slate-800">{emptyTitle}</p>
            <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
              이 지원자에게 연결된 해당 PDF 파일이 아직 등록되지 않았습니다. 관리자에게 자료 업로드를 요청해 주세요.
            </p>
          </div>
        ) : loading ? (
          <div className="my-auto flex flex-col items-center gap-3 py-12 text-slate-600">
            <Loader2 className="w-7 h-7 animate-spin text-civic-900" />
            <p className="text-sm font-medium">PDF 원본 문서를 불러오는 중입니다...</p>
          </div>
        ) : error ? (
          <div className="my-auto text-center max-w-sm py-10 px-6 bg-white border border-red-200 rounded-lg">
            <FileWarning className="w-9 h-9 text-red-600 mx-auto mb-3" />
            <p className="text-sm font-semibold text-slate-900">PDF 열람 실패</p>
            <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{error}</p>
            <button
              type="button"
              onClick={() => setRetryCounter((c) => c + 1)}
              className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-civic-900 rounded-md hover:bg-civic-800 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>다시 시도</span>
            </button>
          </div>
        ) : (
          <div className="relative bg-white shadow-sm border border-slate-300/80">
            <canvas ref={canvasRef} className="block" />
            {links.map((link, idx) => (
              <a
                key={`${link.url}-${idx}`}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                title={`새 탭에서 열기: ${link.url}`}
                style={{
                  position: 'absolute',
                  left: `${link.left}px`,
                  top: `${link.top}px`,
                  width: `${link.width}px`,
                  height: `${link.height}px`,
                }}
                className="hover:bg-blue-500/15 transition-colors"
              />
            ))}
            {rendering && (
              <div className="absolute inset-0 bg-white/50 flex items-center justify-center">
                <Loader2 className="w-6 h-6 animate-spin text-civic-900" />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return viewerContent;
}

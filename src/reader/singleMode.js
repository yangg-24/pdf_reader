import { PixelsPerInch } from 'pdfjs-dist';
import { createPageView } from './pageView.js';

// Chế độ đọc 1 trang: chỉ đổi trang bằng nút trước/sau, hiện ngay, tắt vuốt và chạm mép
export function createSingleMode({
  viewerContainerEl,
  getAvailableWidth,
  getEntriesByPage,
  onPageChange,
  onScanNotice,
  onRenderError,
  onBeforeRender,
  onAfterRender,
}) {
  let stageEl = null;
  let pageView = null;
  let pdfDocument = null;
  let docId = null;
  let currentPage = 0;
  let totalPages = 0;
  let zoom = 1;
  let activeLoadId = 0;
  let renderSeq = 0;
  let isDestroyed = false;

  function ensureStage() {
    if (stageEl && pageView) {
      return;
    }
    stageEl = document.createElement('div');
    stageEl.className = 'reader-mode-stage reader-single-stage';
    pageView = createPageView({ className: 'single-pdf-page' });
    stageEl.append(pageView.pageEl);
    viewerContainerEl.append(stageEl);
  }

  function applyZoomAnchor(zoomAnchor) {
    if (!zoomAnchor || !pageView) {
      return;
    }
    const pageRect = pageView.pageEl.getBoundingClientRect();
    const containerRect = viewerContainerEl.getBoundingClientRect();
    const currentMidX = pageRect.left + zoomAnchor.relX * pageRect.width;
    const currentMidY = pageRect.top + zoomAnchor.relY * pageRect.height;
    const desiredMidX = containerRect.left + zoomAnchor.targetViewerX;
    const desiredMidY = containerRect.top + zoomAnchor.targetViewerY;
    viewerContainerEl.scrollLeft += currentMidX - desiredMidX;
    viewerContainerEl.scrollTop += currentMidY - desiredMidY;
  }

  async function renderCurrent({ zoomAnchor = null, resetScroll = false } = {}) {
    if (isDestroyed || !pdfDocument || currentPage < 1) {
      return false;
    }
    ensureStage();

    const mySeq = ++renderSeq;
    const myLoadId = activeLoadId;
    const targetDoc = pdfDocument;
    const targetPage = currentPage;

    onBeforeRender?.();
    try {
      const result = await pageView.render({
        pdfDocument: targetDoc,
        pageNum: targetPage,
        baseScale: PixelsPerInch.PDF_TO_CSS_UNITS,
        zoom,
        maxWidth: getAvailableWidth(),
        entries: getEntriesByPage(docId, targetPage),
        isStale: () =>
          isDestroyed || mySeq !== renderSeq || myLoadId !== activeLoadId || pdfDocument !== targetDoc,
      });

      if (result.cancelled) {
        return false;
      }

      if (resetScroll) {
        viewerContainerEl.scrollTop = 0;
        viewerContainerEl.scrollLeft = 0;
      } else if (zoomAnchor) {
        applyZoomAnchor(zoomAnchor);
      }

      onPageChange?.({
        page: targetPage,
        totalPages,
        label: `${targetPage} / ${totalPages}`,
      });

      onScanNotice?.(!result.hasSelectableText);
      onAfterRender?.();
      return true;
    } catch (error) {
      if (isDestroyed || mySeq !== renderSeq || myLoadId !== activeLoadId || pdfDocument !== targetDoc) {
        return false;
      }
      pageView?.clear();
      onScanNotice?.(false);
      onRenderError?.('Không thể hiển thị trang PDF này. File có thể bị lỗi.', error);
      onAfterRender?.();
      return false;
    }
  }

  async function open({ pdfDocument: doc, docId: nextDocId, page = 1, zoom: nextZoom = 1, loadId = 0 }) {
    isDestroyed = false;
    pdfDocument = doc;
    docId = nextDocId;
    totalPages = doc?.numPages || 0;
    currentPage = Math.min(Math.max(1, page), Math.max(1, totalPages));
    zoom = nextZoom;
    activeLoadId = loadId;

    ensureStage();
    stageEl.hidden = false;
    return renderCurrent({ resetScroll: true });
  }

  async function goToPage(page, options = {}) {
    if (!pdfDocument || totalPages < 1) {
      return false;
    }
    const clamped = Math.min(Math.max(1, page), totalPages);
    if (clamped === currentPage && !options.force) {
      return true;
    }
    currentPage = clamped;
    return renderCurrent({ resetScroll: true });
  }

  async function relayout({ zoom: nextZoom, zoomAnchor = null } = {}) {
    if (!pdfDocument) {
      return false;
    }
    if (typeof nextZoom === 'number') {
      zoom = nextZoom;
    }
    return renderCurrent({ zoomAnchor });
  }

  function refreshHighlights() {
    if (!pageView || !docId || !currentPage) {
      return;
    }
    pageView.applyHighlights(getEntriesByPage(docId, currentPage));
  }

  function getPageInfo(pageNum) {
    if (!pageView || pageView.getPageNumber() !== pageNum) {
      return null;
    }
    return pageView.getInfo();
  }

  function getPinchTarget() {
    return pageView?.pageEl ?? null;
  }

  async function destroy() {
    isDestroyed = true;
    renderSeq += 1;
    pdfDocument = null;
    docId = null;
    currentPage = 0;
    totalPages = 0;
    if (pageView) {
      await pageView.destroy();
      pageView = null;
    }
    if (stageEl) {
      stageEl.remove();
      stageEl = null;
    }
  }

  return {
    name: 'single',
    open,
    goToPage,
    relayout,
    refreshHighlights,
    destroy,
    getPageInfo,
    getPinchTarget,
    getCurrentPage: () => currentPage,
    getTotalPages: () => totalPages,
    canStepPrev: () => currentPage > 1,
    canStepNext: () => currentPage < totalPages,
    stepPage: (delta) => goToPage(currentPage + delta),
  };
}

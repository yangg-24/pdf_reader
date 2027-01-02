import { PixelsPerInch } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createPageView } from './pageView.js';

const TAP_MAX_DURATION_MS = 280;
const TAP_MAX_DISTANCE_PX = 12;

// Chế độ đọc 1 trang: chạm nửa phải để sang trang sau, nửa trái để về trang trước
export function createSingleMode({
  viewerContainerEl,
  scrollContainerEl = viewerContainerEl,
  getAvailableWidth,
  getAvailableHeight,
  fitContainer = false,
  getEntriesByPage,
  isAddWordVisible,
  isDialogOpen,
  isModeMenuOpen,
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
  const activePointerIds = new Set();
  let tap = null;

  function ensureStage() {
    if (stageEl && pageView) {
      return;
    }
    stageEl = document.createElement('div');
    stageEl.className = 'reader-mode-stage reader-single-stage';
    pageView = createPageView({ className: 'single-pdf-page' });
    stageEl.append(pageView.pageEl);
    viewerContainerEl.append(stageEl);
    attachTapListeners();
  }

  // Chụp trạng thái bị chặn ngay lúc pointerdown theo yêu cầu
  function isTapBlocked() {
    if (isDestroyed || !pdfDocument || totalPages < 2) {
      return true;
    }
    if (isAddWordVisible?.() || isDialogOpen?.() || isModeMenuOpen?.()) {
      return true;
    }
    const selection = window.getSelection();
    return Boolean(selection && !selection.isCollapsed && selection.toString().trim().length > 0);
  }

  function handlePointerDown(event) {
    activePointerIds.add(event.pointerId);
    if (activePointerIds.size > 1) {
      tap = null;
      return;
    }
    if (event.button !== undefined && event.button !== 0) {
      tap = null;
      return;
    }
    tap = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: Date.now(),
      blocked: isTapBlocked(),
      movedTooFar: false,
    };
  }

  function handlePointerMove(event) {
    if (!tap || tap.pointerId !== event.pointerId) {
      return;
    }
    if (Math.hypot(event.clientX - tap.startX, event.clientY - tap.startY) > TAP_MAX_DISTANCE_PX) {
      tap.movedTooFar = true;
    }
  }

  function handlePointerUp(event) {
    activePointerIds.delete(event.pointerId);
    if (!tap || tap.pointerId !== event.pointerId) {
      return;
    }
    const currentTap = tap;
    tap = null;
    if (currentTap.blocked || currentTap.movedTooFar || activePointerIds.size > 0) {
      return;
    }
    const elapsed = Date.now() - currentTap.startTime;
    const dx = event.clientX - currentTap.startX;
    const dy = event.clientY - currentTap.startY;
    if (elapsed > TAP_MAX_DURATION_MS || Math.hypot(dx, dy) > TAP_MAX_DISTANCE_PX) {
      return;
    }
    const rect = viewerContainerEl.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    // Trên Android (fitContainer=true): chia 3 vùng (0–30% trái, 30–70% giữa để ẩn/hiện thanh công cụ, 70–100% phải).
    // Trên web: giữ nguyên 50% / 50%.
    const relX = (event.clientX - rect.left) / rect.width;
    let targetPage = 0;
    if (fitContainer) {
      if (relX <= 0.3) {
        targetPage = currentPage - 1;
      } else if (relX >= 0.7) {
        targetPage = currentPage + 1;
      } else {
        return;
      }
    } else {
      targetPage = relX >= 0.5 ? currentPage + 1 : currentPage - 1;
    }
    if (targetPage < 1 || targetPage > totalPages) {
      return;
    }
    void goToPage(targetPage);
  }

  function handlePointerCancel(event) {
    activePointerIds.delete(event.pointerId);
    if (tap?.pointerId === event.pointerId) {
      tap = null;
    }
  }

  function attachTapListeners() {
    viewerContainerEl.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
  }

  function detachTapListeners() {
    viewerContainerEl.removeEventListener('pointerdown', handlePointerDown);
    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('pointerup', handlePointerUp);
    window.removeEventListener('pointercancel', handlePointerCancel);
  }

  function applyZoomAnchor(zoomAnchor) {
    if (!zoomAnchor || !pageView) {
      return;
    }
    const pageRect = pageView.pageEl.getBoundingClientRect();
    const containerRect = scrollContainerEl.getBoundingClientRect();
    const currentMidX = pageRect.left + zoomAnchor.relX * pageRect.width;
    const currentMidY = pageRect.top + zoomAnchor.relY * pageRect.height;
    const desiredMidX = containerRect.left + zoomAnchor.targetViewerX;
    const desiredMidY = containerRect.top + zoomAnchor.targetViewerY;
    scrollContainerEl.scrollLeft += currentMidX - desiredMidX;
    scrollContainerEl.scrollTop += currentMidY - desiredMidY;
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
        maxHeight: fitContainer && getAvailableHeight ? getAvailableHeight() : 0,
        fitContainer,
        entries: getEntriesByPage(docId, targetPage),
        isStale: () =>
          isDestroyed || mySeq !== renderSeq || myLoadId !== activeLoadId || pdfDocument !== targetDoc,
      });

      if (result.cancelled) {
        return false;
      }

      if (resetScroll) {
        scrollContainerEl.scrollTop = 0;
        scrollContainerEl.scrollLeft = 0;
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

  async function relayout({ zoom: nextZoom, zoomAnchor = null, resetScroll = false } = {}) {
    if (!pdfDocument) {
      return false;
    }
    if (typeof nextZoom === 'number') {
      zoom = nextZoom;
    }
    return renderCurrent({ zoomAnchor, resetScroll });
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
    detachTapListeners();
    activePointerIds.clear();
    tap = null;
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

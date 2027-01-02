import { PixelsPerInch } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { computePageViewport } from '../pdf/pdfPageRenderer.js';
import { getSelectedPageNumbers } from '../word/selection.js';
import { createPageView } from './pageView.js';

const WINDOW_RADIUS = 2;
const PAGE_GAP_PX = 16;
const SCROLL_RENDER_DEBOUNCE_MS = 60;

// Chế độ đọc liền mạch: xếp dọc toàn bộ trang, chỉ giữ bitmap cho trang hiện tại ± 2
export function createContinuousMode({
  viewerContainerEl,
  scrollContainerEl,
  getAvailableWidth,
  fitContainer = false,
  getEntriesByPage,
  onPageChange,
  onRenderError,
  onAfterRender,
}) {
  let stageEl = null;
  let pdfDocument = null;
  let docId = null;
  let totalPages = 0;
  let currentPage = 1;
  let zoom = 1;
  let activeLoadId = 0;
  let renderSeq = 0;
  let isDestroyed = false;
  let scrollTrackingEnabled = false;
  let scrollRafId = null;
  let renderTimerId = null;
  let isProcessingWindow = false;
  let pendingWindowUpdate = false;

  // Mảng phần tử slot theo thứ tự (chỉ số 0 ứng với trang 1)
  let slotEls = [];
  // Kích thước mặc định theo trang tham chiếu (cập nhật khi đổi zoom / bề rộng)
  let defaultWidth = 595;
  let defaultHeight = 842;
  // Lưu tỷ lệ width/height thật của từng trang đã đọc để không giật khi dàn lại
  const pageMetrics = new Map();
  // Chỉ giữ pageView đang gắn cho tối đa (2 * WINDOW_RADIUS + 1) trang + trang đang có vùng bôi đen
  const mountedViews = new Map();
  // Đánh dấu trang nào đã render đúng cấu hình layout hiện tại
  let layoutKey = '';
  const renderedLayoutByPage = new Map();

  function makeLayoutKey(maxWidth, currentZoom) {
    return `${Math.floor(maxWidth)}:${Math.round(currentZoom * 1000)}`;
  }

  function computeSlotSizeForPage(pageNum, maxWidth, currentZoom) {
    const metrics = pageMetrics.get(pageNum);
    if (metrics && metrics.width > 0 && metrics.height > 0) {
      let effectiveBase = PixelsPerInch.PDF_TO_CSS_UNITS;
      if (maxWidth > 0) {
        const fitWidthScale = maxWidth / metrics.width;
        // Phương án A: trên Android fit trọn bề ngang (phóng lớn hoặc thu nhỏ), giữ cuộn dọc tự nhiên
        effectiveBase = Math.max(0.2, fitContainer ? fitWidthScale : Math.min(effectiveBase, fitWidthScale));
      }
      const scale = effectiveBase * currentZoom;
      return {
        width: Math.max(1, Math.floor(metrics.width * scale)),
        height: Math.max(1, Math.floor(metrics.height * scale)),
      };
    }
    return {
      width: Math.max(1, Math.floor(defaultWidth)),
      height: Math.max(1, Math.floor(defaultHeight)),
    };
  }

  function updateDefaultSizeFromPage(page, maxWidth, currentZoom) {
    const vp = computePageViewport(page, PixelsPerInch.PDF_TO_CSS_UNITS, {
      zoom: currentZoom,
      maxWidth,
      fitContainer,
    });
    defaultWidth = Math.max(1, vp.cssWidth);
    defaultHeight = Math.max(1, vp.cssHeight);
  }

  function applySlotSize(pageNum, width, height, { preserveScrollAbove = false } = {}) {
    const slotEl = slotEls[pageNum - 1];
    if (!slotEl) {
      return 0;
    }

    const oldHeight = slotEl.offsetHeight || Number.parseFloat(slotEl.style.height) || 0;
    const oldTop = slotEl.offsetTop;
    const oldBottom = oldTop + oldHeight;
    const currentScrollTop = scrollContainerEl.scrollTop;

    const wPx = `${Math.max(1, Math.floor(width))}px`;
    const hPx = `${Math.max(1, Math.floor(height))}px`;
    const changed = slotEl.style.width !== wPx || slotEl.style.height !== hPx;
    if (changed) {
      slotEl.style.width = wPx;
      slotEl.style.height = hPx;
    }

    const deltaHeight = Math.max(1, Math.floor(height)) - oldHeight;
    // Bù scrollTop khi cập nhật chiều cao trang nằm phía trên vùng đang xem để không nhảy hình
    if (preserveScrollAbove && deltaHeight !== 0 && oldHeight > 0 && oldBottom <= currentScrollTop + 2) {
      scrollContainerEl.scrollTop += deltaHeight;
    }
    return deltaHeight;
  }

  function buildSlots() {
    stageEl = document.createElement('div');
    stageEl.className = 'reader-mode-stage reader-continuous-stage';
    stageEl.style.gap = `${PAGE_GAP_PX}px`;

    slotEls = [];
    const fragment = document.createDocumentFragment();
    for (let i = 1; i <= totalPages; i += 1) {
      const slotEl = document.createElement('div');
      slotEl.className = 'continuous-page-slot';
      slotEl.dataset.pageNumber = String(i);
      const { width, height } = computeSlotSizeForPage(i, getAvailableWidth(), zoom);
      slotEl.style.width = `${width}px`;
      slotEl.style.height = `${height}px`;
      slotEls.push(slotEl);
      fragment.append(slotEl);
    }
    stageEl.append(fragment);
    viewerContainerEl.append(stageEl);
  }

  function getStageOffsetInScrollContainer() {
    if (!stageEl) {
      return 0;
    }
    const stageRect = stageEl.getBoundingClientRect();
    const scrollRect = scrollContainerEl.getBoundingClientRect();
    return stageRect.top - scrollRect.top + scrollContainerEl.scrollTop;
  }

  // Tìm trang nằm gần giữa khung nhìn bằng tìm kiếm nhị phân (O(log N), mượt với sách hàng trăm trang)
  function findCenterPage() {
    if (slotEls.length === 0) {
      return 1;
    }
    const centerY = scrollContainerEl.scrollTop + scrollContainerEl.clientHeight / 2;
    let low = 0;
    let high = slotEls.length - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      const midEl = slotEls[mid];
      const midBottom = midEl.offsetTop + midEl.offsetHeight;
      if (midBottom < centerY) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    // Kiểm tra trang liền kề nếu tâm khung nhìn gần nó hơn
    let bestIndex = low;
    let bestDist = Infinity;
    for (let idx = Math.max(0, low - 1); idx <= Math.min(slotEls.length - 1, low + 1); idx += 1) {
      const el = slotEls[idx];
      const elCenter = el.offsetTop + el.offsetHeight / 2;
      const dist = Math.abs(elCenter - centerY);
      if (dist < bestDist) {
        bestDist = dist;
        bestIndex = idx;
      }
    }
    return bestIndex + 1;
  }

  function getKeepSet(centerPage) {
    const keep = new Set();
    const start = Math.max(1, centerPage - WINDOW_RADIUS);
    const end = Math.min(totalPages, centerPage + WINDOW_RADIUS);
    for (let p = start; p <= end; p += 1) {
      keep.add(p);
    }
    // Không giải phóng trang đang có vùng bôi đen
    const selectedPages = getSelectedPageNumbers(viewerContainerEl);
    for (const p of selectedPages) {
      if (p >= 1 && p <= totalPages) {
        keep.add(p);
      }
    }
    return keep;
  }

  async function evictOutsideWindow(keepSet) {
    const toEvict = [];
    for (const [pageNum, view] of mountedViews.entries()) {
      if (!keepSet.has(pageNum)) {
        toEvict.push([pageNum, view]);
      }
    }
    for (const [pageNum, view] of toEvict) {
      mountedViews.delete(pageNum);
      renderedLayoutByPage.delete(pageNum);
      await view.releaseBitmap();
      await view.destroy();
    }
  }

  function getOrderedWindowPages(centerPage) {
    const ordered = [centerPage];
    for (let offset = 1; offset <= WINDOW_RADIUS; offset += 1) {
      if (centerPage + offset <= totalPages) {
        ordered.push(centerPage + offset);
      }
      if (centerPage - offset >= 1) {
        ordered.push(centerPage - offset);
      }
    }
    return ordered;
  }

  function ensureMountedView(pageNum) {
    let view = mountedViews.get(pageNum);
    if (view) {
      return view;
    }
    const slotEl = slotEls[pageNum - 1];
    if (!slotEl) {
      return null;
    }
    view = createPageView({ className: 'continuous-pdf-page' });
    slotEl.replaceChildren(view.pageEl);
    mountedViews.set(pageNum, view);
    return view;
  }

  async function syncWindow({ force = false } = {}) {
    if (isDestroyed || !pdfDocument || totalPages < 1) {
      return;
    }
    if (isProcessingWindow) {
      pendingWindowUpdate = true;
      return;
    }

    isProcessingWindow = true;
    const mySeq = ++renderSeq;
    const myLoadId = activeLoadId;
    const targetDoc = pdfDocument;
    const maxWidth = getAvailableWidth();
    const targetLayoutKey = makeLayoutKey(maxWidth, zoom);
    layoutKey = targetLayoutKey;

    try {
      const centerPage = currentPage;
      const keepSet = getKeepSet(centerPage);
      await evictOutsideWindow(keepSet);
      if (isDestroyed || mySeq !== renderSeq || myLoadId !== activeLoadId || pdfDocument !== targetDoc) {
        return;
      }

      const pagesToRender = getOrderedWindowPages(centerPage);
      for (const pageNum of pagesToRender) {
        if (isDestroyed || mySeq !== renderSeq || myLoadId !== activeLoadId || pdfDocument !== targetDoc) {
          return;
        }
        if (!force && renderedLayoutByPage.get(pageNum) === targetLayoutKey && mountedViews.get(pageNum)?.hasBitmap()) {
          continue;
        }

        const view = ensureMountedView(pageNum);
        if (!view) {
          continue;
        }

        // Lưu kích thước thật của trang để tránh nhảy bố cục khi đổi zoom hoặc cuộn quay lại
        const pdfPage = await targetDoc.getPage(pageNum);
        if (isDestroyed || mySeq !== renderSeq || myLoadId !== activeLoadId || pdfDocument !== targetDoc) {
          return;
        }
        const unscaled = pdfPage.getViewport({ scale: 1 });
        pageMetrics.set(pageNum, { width: unscaled.width, height: unscaled.height });
        const { cssWidth, cssHeight } = computePageViewport(pdfPage, PixelsPerInch.PDF_TO_CSS_UNITS, {
          zoom,
          maxWidth,
          fitContainer,
        });
        applySlotSize(pageNum, cssWidth, cssHeight, { preserveScrollAbove: true });

        try {
          const result = await view.render({
            pdfDocument: targetDoc,
            pageNum,
            baseScale: PixelsPerInch.PDF_TO_CSS_UNITS,
            zoom,
            maxWidth,
            fitContainer,
            entries: getEntriesByPage(docId, pageNum),
            isStale: () =>
              isDestroyed ||
              mySeq !== renderSeq ||
              myLoadId !== activeLoadId ||
              pdfDocument !== targetDoc,
          });
          if (!result.cancelled) {
            renderedLayoutByPage.set(pageNum, targetLayoutKey);
          }
        } catch (error) {
          if (isDestroyed || mySeq !== renderSeq || myLoadId !== activeLoadId) {
            return;
          }
          onRenderError?.('Không thể hiển thị một trang PDF. File có thể bị lỗi.', error);
        }
      }

      // Đảm bảo chắc chắn không sót canvas bitmap ngoài vùng giữ lại (trừ trang đang bôi đen)
      await evictOutsideWindow(getKeepSet(currentPage));
      onAfterRender?.();
    } finally {
      isProcessingWindow = false;
      if (pendingWindowUpdate && !isDestroyed) {
        pendingWindowUpdate = false;
        scheduleWindowSync();
      }
    }
  }

  function scheduleWindowSync({ immediate = false, force = false } = {}) {
    if (renderTimerId !== null) {
      clearTimeout(renderTimerId);
      renderTimerId = null;
    }
    if (immediate) {
      void syncWindow({ force });
      return;
    }
    renderTimerId = setTimeout(() => {
      renderTimerId = null;
      void syncWindow({ force });
    }, SCROLL_RENDER_DEBOUNCE_MS);
  }

  function emitCurrentPage() {
    onPageChange?.({
      page: currentPage,
      totalPages,
      label: `${currentPage} / ${totalPages}`,
    });
  }

  function scrollSlotIntoTop(pageNum) {
    const slotEl = slotEls[pageNum - 1];
    if (!slotEl) {
      return;
    }
    const targetTop = Math.max(0, slotEl.offsetTop - 8);
    scrollContainerEl.scrollTop = targetTop;
  }

  function handleScroll() {
    if (!scrollTrackingEnabled || isDestroyed || totalPages < 1) {
      return;
    }
    if (scrollRafId !== null) {
      return;
    }
    scrollRafId = requestAnimationFrame(() => {
      scrollRafId = null;
      if (!scrollTrackingEnabled || isDestroyed) {
        return;
      }
      const nextCenter = findCenterPage();
      if (nextCenter !== currentPage) {
        currentPage = nextCenter;
        emitCurrentPage();
        // Hủy tác vụ render cũ ngay khi trung tâm đổi xa để ưu tiên vùng mới
        renderSeq += 1;
        scheduleWindowSync();
      }
    });
  }

  function attachScrollTracking() {
    scrollTrackingEnabled = true;
    scrollContainerEl.addEventListener('scroll', handleScroll, { passive: true });
  }

  function detachScrollTracking() {
    scrollTrackingEnabled = false;
    scrollContainerEl.removeEventListener('scroll', handleScroll);
    if (scrollRafId !== null) {
      cancelAnimationFrame(scrollRafId);
      scrollRafId = null;
    }
    if (renderTimerId !== null) {
      clearTimeout(renderTimerId);
      renderTimerId = null;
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
    pageMetrics.clear();
    renderedLayoutByPage.clear();
    detachScrollTracking();

    if (!pdfDocument || totalPages < 1) {
      return false;
    }

    const maxWidth = getAvailableWidth();
    layoutKey = makeLayoutKey(maxWidth, zoom);

    // Lấy kích thước của trang mở đầu (và trang 1 nếu khác) trước khi dựng khung
    const refPage = await pdfDocument.getPage(currentPage);
    if (isDestroyed || activeLoadId !== loadId || pdfDocument !== doc) {
      return false;
    }
    const refUnscaled = refPage.getViewport({ scale: 1 });
    pageMetrics.set(currentPage, { width: refUnscaled.width, height: refUnscaled.height });
    updateDefaultSizeFromPage(refPage, maxWidth, zoom);

    buildSlots();
    // Cuộn tới đúng trang đã lưu trước khi bật lắng nghe sự kiện cuộn
    scrollSlotIntoTop(currentPage);
    scrollContainerEl.scrollLeft = 0;

    emitCurrentPage();
    onAfterRender?.();
    await syncWindow({ force: true });
    if (isDestroyed || activeLoadId !== loadId || pdfDocument !== doc) {
      return false;
    }

    attachScrollTracking();
    return true;
  }

  async function goToPage(page) {
    if (isDestroyed || !pdfDocument || totalPages < 1) {
      return false;
    }
    const clamped = Math.min(Math.max(1, page), totalPages);
    const prevTracking = scrollTrackingEnabled;
    scrollTrackingEnabled = false;
    currentPage = clamped;
    scrollSlotIntoTop(clamped);
    emitCurrentPage();
    // Hủy render cũ để ưu tiên trang vừa nhảy tới
    renderSeq += 1;
    await syncWindow({ force: false });
    if (!isDestroyed && prevTracking) {
      scrollTrackingEnabled = true;
    }
    return true;
  }

  async function relayout({ zoom: nextZoom, zoomAnchor = null, resetScroll = false } = {}) {
    if (isDestroyed || !pdfDocument || totalPages < 1 || !stageEl) {
      return false;
    }

    const prevTracking = scrollTrackingEnabled;
    scrollTrackingEnabled = false;
    const anchorPage = currentPage;
    const anchorSlot = slotEls[anchorPage - 1];
    const oldAnchorOffsetInView = anchorSlot
      ? anchorSlot.offsetTop - scrollContainerEl.scrollTop
      : 0;
    const oldStageTop = stageEl.getBoundingClientRect().top;
    const oldStageHeight = stageEl.offsetHeight || 1;
    const oldStageWidth = stageEl.offsetWidth || 1;

    if (typeof nextZoom === 'number') {
      zoom = nextZoom;
    }
    const maxWidth = getAvailableWidth();
    layoutKey = makeLayoutKey(maxWidth, zoom);

    const refPage = await pdfDocument.getPage(anchorPage);
    if (isDestroyed) {
      return false;
    }
    const refUnscaled = refPage.getViewport({ scale: 1 });
    pageMetrics.set(anchorPage, { width: refUnscaled.width, height: refUnscaled.height });
    updateDefaultSizeFromPage(refPage, maxWidth, zoom);

    for (let i = 1; i <= totalPages; i += 1) {
      const { width, height } = computeSlotSizeForPage(i, maxWidth, zoom);
      applySlotSize(i, width, height, { preserveScrollAbove: false });
    }

    if (zoomAnchor) {
      const containerRect = scrollContainerEl.getBoundingClientRect();
      const stageOffsetY = getStageOffsetInScrollContainer();
      const desiredYInStage = zoomAnchor.relY * (stageEl.offsetHeight || oldStageHeight);
      const desiredXInStage = zoomAnchor.relX * (stageEl.offsetWidth || oldStageWidth);
      const stageRect = stageEl.getBoundingClientRect();
      const currentMidX = stageRect.left + desiredXInStage;
      const desiredMidX = containerRect.left + zoomAnchor.targetViewerX;
      scrollContainerEl.scrollTop = Math.max(0, stageOffsetY + desiredYInStage - zoomAnchor.targetViewerY);
      scrollContainerEl.scrollLeft += currentMidX - desiredMidX;
      currentPage = findCenterPage();
    } else if (resetScroll) {
      scrollSlotIntoTop(anchorPage);
      scrollContainerEl.scrollLeft = 0;
    } else if (anchorSlot) {
      scrollContainerEl.scrollTop = Math.max(0, anchorSlot.offsetTop - oldAnchorOffsetInView);
    } else {
      void oldStageTop;
    }

    renderedLayoutByPage.clear();
    emitCurrentPage();
    renderSeq += 1;
    await syncWindow({ force: true });
    if (!isDestroyed && prevTracking) {
      scrollTrackingEnabled = true;
    }
    return true;
  }

  function refreshHighlights() {
    if (!docId) {
      return;
    }
    for (const [pageNum, view] of mountedViews.entries()) {
      view.applyHighlights(getEntriesByPage(docId, pageNum));
    }
  }

  function getPageInfo(pageNum) {
    const view = mountedViews.get(pageNum);
    return view ? view.getInfo() : null;
  }

  function getPinchTarget() {
    return stageEl;
  }

  async function destroy() {
    isDestroyed = true;
    renderSeq += 1;
    detachScrollTracking();
    pdfDocument = null;
    docId = null;
    totalPages = 0;

    const viewsToDestroy = Array.from(mountedViews.values());
    mountedViews.clear();
    renderedLayoutByPage.clear();
    for (const view of viewsToDestroy) {
      await view.destroy();
    }

    slotEls = [];
    pageMetrics.clear();
    if (stageEl) {
      stageEl.remove();
      stageEl = null;
    }
  }

  return {
    name: 'continuous',
    open,
    goToPage,
    relayout,
    refreshHighlights,
    destroy,
    getPageInfo,
    getPinchTarget,
    getCurrentPage: () => currentPage,
    getTotalPages: () => totalPages,
    canStepPrev: () => false,
    canStepNext: () => false,
    // Tiện ích kiểm tra số lượng canvas đang giữ bitmap
    getBitmapCount: () => {
      let count = 0;
      for (const view of mountedViews.values()) {
        if (view.hasBitmap()) {
          count += 1;
        }
      }
      return count;
    },
  };
}

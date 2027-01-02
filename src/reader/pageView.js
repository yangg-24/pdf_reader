import { AbortException, RenderingCancelledException } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createPdfPageRenderer } from '../pdf/pdfPageRenderer.js';
import { createHighlightLayer } from '../word/highlights.js';

// Tạo khung hiển thị một trang PDF tái sử dụng được cho cả 3 chế độ đọc
export function createPageView({ className = '' } = {}) {
  const pageEl = document.createElement('div');
  pageEl.className = className ? `pdf-page ${className}` : 'pdf-page';

  const canvasEl = document.createElement('canvas');
  canvasEl.className = 'pdf-canvas';

  const highlightLayerEl = document.createElement('div');
  highlightLayerEl.className = 'highlight-layer';
  highlightLayerEl.setAttribute('aria-hidden', 'true');

  const textLayerEl = document.createElement('div');
  textLayerEl.className = 'textLayer pdf-text-layer';

  pageEl.append(canvasEl, highlightLayerEl, textLayerEl);

  const renderer = createPdfPageRenderer({
    pageContainer: pageEl,
    canvas: canvasEl,
    textLayerContainer: textLayerEl,
    highlightLayerContainer: highlightLayerEl,
  });
  const highlightLayer = createHighlightLayer(highlightLayerEl);

  let pageNumber = 0;
  let renderScale = 0;
  let pageText = '';
  let hasSelectableText = true;
  let isRendered = false;
  let isRendering = false;
  let isDestroyed = false;

  function setPlaceholderSize(width, height, nextPageNumber = pageNumber) {
    if (nextPageNumber > 0) {
      pageNumber = nextPageNumber;
      pageEl.dataset.pageNumber = String(nextPageNumber);
      textLayerEl.dataset.pageNumber = String(nextPageNumber);
    }
    if (width > 0) {
      pageEl.style.width = `${Math.floor(width)}px`;
    }
    if (height > 0) {
      pageEl.style.height = `${Math.floor(height)}px`;
    }
  }

  function applyHighlights(entries) {
    if (!isRendered || !renderScale) {
      highlightLayer.clear();
      return;
    }
    highlightLayer.render(entries, renderScale);
  }

  async function render({
    pdfDocument,
    pageNum,
    baseScale,
    zoom = 1,
    maxWidth = 0,
    maxHeight = 0,
    fitContainer = false,
    entries = [],
    isStale = () => false,
  }) {
    if (isDestroyed || !pdfDocument || pageNum < 1) {
      return { cancelled: true, hasSelectableText: true, pageText: '', renderScale: 0 };
    }

    pageNumber = pageNum;
    isRendering = true;
    highlightLayer.clear();
    pageText = '';

    try {
      const result = await renderer.renderPage(pdfDocument, pageNum, baseScale, {
        zoom,
        maxWidth,
        maxHeight,
        fitContainer,
      });

      if (isDestroyed || result.cancelled || isStale()) {
        return { cancelled: true, hasSelectableText: true, pageText: '', renderScale: 0 };
      }

      renderScale = result.renderScale;
      pageText = result.pageText;
      hasSelectableText = result.hasSelectableText;
      isRendered = true;
      highlightLayer.render(entries, renderScale);
      return result;
    } catch (error) {
      if (
        isDestroyed ||
        isStale() ||
        error instanceof RenderingCancelledException ||
        error instanceof AbortException ||
        error?.name === 'RenderingCancelledException' ||
        error?.name === 'AbortException'
      ) {
        return { cancelled: true, hasSelectableText: true, pageText: '', renderScale: 0 };
      }
      isRendered = false;
      renderScale = 0;
      pageText = '';
      throw error;
    } finally {
      isRendering = false;
    }
  }

  async function cancel() {
    await renderer.cancel();
    isRendering = false;
  }

  // Giải phóng bitmap canvas để tiết kiệm RAM nhưng vẫn giữ nguyên khung kích thước (chế độ liền mạch)
  async function releaseBitmap() {
    await renderer.cancel();
    isRendering = false;
    isRendered = false;
    renderScale = 0;
    pageText = '';
    highlightLayer.clear();
    renderer.releaseBitmap();
  }

  function clear() {
    isRendering = false;
    isRendered = false;
    renderScale = 0;
    pageText = '';
    pageNumber = 0;
    highlightLayer.clear();
    renderer.clear();
  }

  async function destroy() {
    if (isDestroyed) {
      return;
    }
    isDestroyed = true;
    isRendering = false;
    isRendered = false;
    renderScale = 0;
    pageText = '';
    highlightLayer.clear();
    await renderer.destroy();
    pageEl.remove();
  }

  function getInfo() {
    return {
      pageNumber,
      pageContainerEl: pageEl,
      canvasEl,
      textLayerEl,
      highlightLayerEl,
      renderScale,
      pageText,
      hasSelectableText,
      isRendered,
      isRendering,
      hasBitmap: canvasEl.width > 0 && canvasEl.height > 0,
    };
  }

  return {
    pageEl,
    canvasEl,
    highlightLayerEl,
    textLayerEl,
    setPlaceholderSize,
    render,
    applyHighlights,
    cancel,
    releaseBitmap,
    clear,
    destroy,
    getInfo,
    getPageNumber: () => pageNumber,
    getRenderScale: () => renderScale,
    getPageText: () => pageText,
    hasBitmap: () => canvasEl.width > 0 && canvasEl.height > 0,
    isRendered: () => isRendered,
    isRendering: () => isRendering,
  };
}

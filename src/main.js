import 'pdfjs-dist/web/pdf_viewer.css';
import './style.css';
import { AbortException, PixelsPerInch, RenderingCancelledException } from 'pdfjs-dist';
import { initPdfWorker } from './pdf/pdfWorker.js';
import { cancelActivePdfLoad, loadPdfFromFile } from './pdf/pdfLoader.js';
import { createPdfPageRenderer } from './pdf/pdfPageRenderer.js';
import { createWordStore } from './word/store.js';
import { createSelectionController } from './word/selection.js';
import { createHighlightLayer } from './word/highlights.js';
import { createWordList } from './word/wordList.js';

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3.0;
const ZOOM_STEP = 0.25;
const DEFAULT_ZOOM = 1.0;

initPdfWorker();

const fileInput = document.getElementById('pdf-file-input');
const fileNameEl = document.getElementById('file-name');
const prevPageBtn = document.getElementById('prev-page-btn');
const nextPageBtn = document.getElementById('next-page-btn');
const pageIndicatorEl = document.getElementById('page-indicator');
const zoomOutBtn = document.getElementById('zoom-out-btn');
const zoomInBtn = document.getElementById('zoom-in-btn');
const zoomIndicatorEl = document.getElementById('zoom-indicator');
const statusBannerEl = document.getElementById('status-banner');
const viewerContainerEl = document.getElementById('viewer-container');
const emptyStateEl = document.getElementById('empty-state');
const pdfPageEl = document.getElementById('pdf-page');
const pdfCanvasEl = document.getElementById('pdf-canvas');
const highlightLayerEl = document.getElementById('highlight-layer');
const textLayerEl = document.getElementById('text-layer');
const addWordBtnEl = document.getElementById('add-word-btn');
const wordListEl = document.getElementById('word-list');
const wordListEmptyEl = document.getElementById('word-list-empty');
const wordCountEl = document.getElementById('word-count');

const pageRenderer = createPdfPageRenderer({
  pageContainer: pdfPageEl,
  canvas: pdfCanvasEl,
  textLayerContainer: textLayerEl,
  highlightLayerContainer: highlightLayerEl,
});

const wordStore = createWordStore();
const highlightLayer = createHighlightLayer(highlightLayerEl);

const state = {
  pdfDocument: null,
  docId: null,
  currentPage: 0,
  totalPages: 0,
  zoom: DEFAULT_ZOOM,
  currentRenderScale: 0,
  currentPageText: '',
  isLoading: false,
  isRendering: false,
};

// Tăng mỗi khi chọn file mới để bỏ qua kết quả async đến trễ của file cũ
let activeLoadId = 0;

function showBanner(message, type = 'info') {
  statusBannerEl.textContent = message;
  statusBannerEl.className = `status-banner status-banner--${type}`;
  statusBannerEl.hidden = false;
}

function hideBanner() {
  statusBannerEl.hidden = true;
  statusBannerEl.textContent = '';
}

function updateToolbar() {
  const hasDoc = Boolean(state.pdfDocument);
  pageIndicatorEl.textContent = `Trang ${state.currentPage} / ${state.totalPages}`;
  zoomIndicatorEl.textContent = `${Math.round(state.zoom * 100)}%`;

  prevPageBtn.disabled = !hasDoc || state.currentPage <= 1;
  nextPageBtn.disabled = !hasDoc || state.currentPage >= state.totalPages;
  zoomOutBtn.disabled = !hasDoc || state.zoom <= MIN_ZOOM;
  zoomInBtn.disabled = !hasDoc || state.zoom >= MAX_ZOOM;
}

// Giải phóng tài liệu PDF cũ qua loadingTask.destroy() (PDFDocumentProxy không có hàm destroy)
async function destroyPdfDocument(doc) {
  if (!doc) {
    return;
  }
  const destroyPromise =
    typeof doc.destroy === 'function'
      ? doc.destroy()
      : typeof doc.loadingTask?.destroy === 'function'
        ? doc.loadingTask.destroy()
        : typeof doc.cleanup === 'function'
          ? doc.cleanup()
          : Promise.resolve();

  await Promise.race([
    destroyPromise,
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);
}

function renderHighlightsForCurrentPage() {
  if (!state.docId || !state.currentPage || !state.currentRenderScale) {
    highlightLayer.clear();
    return;
  }
  const pageEntries = wordStore.getEntriesByPage(state.docId, state.currentPage);
  highlightLayer.render(pageEntries, state.currentRenderScale);
}

function renderWordListForCurrentDoc() {
  const docEntries = wordStore.getEntriesByDoc(state.docId);
  wordList.render(docEntries);
}

const wordList = createWordList({
  listEl: wordListEl,
  emptyEl: wordListEmptyEl,
  countEl: wordCountEl,
  onSelectEntry: (entry) => {
    if (!state.pdfDocument || entry.docId !== state.docId) {
      return;
    }
    if (entry.page !== state.currentPage) {
      state.currentPage = entry.page;
      renderCurrentPage();
    }
  },
  onDeleteEntry: (entry) => {
    wordStore.removeEntry(entry.id);
    renderWordListForCurrentDoc();
    renderHighlightsForCurrentPage();
  },
});

const selectionController = createSelectionController({
  viewerContainerEl,
  pageContainerEl: pdfPageEl,
  textLayerEl,
  addButtonEl: addWordBtnEl,
  getState: () => ({
    docId: state.docId,
    currentPage: state.currentPage,
    renderScale: state.currentRenderScale,
    pageText: state.currentPageText,
  }),
  onAddWord: (payload) => {
    const result = wordStore.addEntry(payload);
    if (!result.added && result.reason === 'duplicate') {
      showBanner('Từ này ở vị trí tương ứng đã được đánh dấu rồi.', 'info');
      return;
    }
    hideBanner();
    renderWordListForCurrentDoc();
    renderHighlightsForCurrentPage();
  },
  onValidationError: (message) => {
    showBanner(message, 'info');
  },
});

async function renderCurrentPage(expectedLoadId = activeLoadId) {
  const targetDocument = state.pdfDocument;
  if (!targetDocument) {
    return;
  }

  selectionController.hideButton();
  window.getSelection()?.removeAllRanges();
  highlightLayer.clear();
  state.currentPageText = '';

  updateToolbar();
  const renderScale = state.zoom * PixelsPerInch.PDF_TO_CSS_UNITS;
  state.isRendering = true;

  try {
    const result = await pageRenderer.renderPage(
      targetDocument,
      state.currentPage,
      renderScale
    );

    if (
      result.cancelled ||
      expectedLoadId !== activeLoadId ||
      state.pdfDocument !== targetDocument
    ) {
      return;
    }

    state.currentRenderScale = renderScale;
    state.currentPageText = result.pageText;

    emptyStateEl.hidden = true;
    pdfPageEl.hidden = false;
    renderHighlightsForCurrentPage();

    if (!result.hasSelectableText) {
      showBanner(
        'Trang này không có chữ chọn được (có thể đây là PDF dạng ảnh/scan).',
        'info'
      );
    } else {
      hideBanner();
    }
  } catch (error) {
    // Bỏ qua lỗi hủy render chủ động
    if (
      error instanceof RenderingCancelledException ||
      error instanceof AbortException ||
      error?.name === 'RenderingCancelledException' ||
      error?.name === 'AbortException'
    ) {
      return;
    }
    if (expectedLoadId !== activeLoadId || state.pdfDocument !== targetDocument) {
      return;
    }
    pageRenderer.clear();
    highlightLayer.clear();
    pdfPageEl.hidden = true;
    showBanner('Không thể hiển thị trang PDF này. File có thể bị lỗi.', 'error');
  } finally {
    if (expectedLoadId === activeLoadId) {
      state.isRendering = false;
    }
  }
}

// Hủy các tác vụ đang chạy, xóa sạch canvas/text layer/highlight và giải phóng PDF cũ
async function resetDocument() {
  selectionController.hideButton();
  window.getSelection()?.removeAllRanges();

  try {
    await cancelActivePdfLoad();
    await pageRenderer.cancel();
    console.log('[PDF] Đã cancel render & load cũ');
  } catch (error) {
    console.warn('[PDF] Lỗi khi cancel render/load cũ:', error);
  } finally {
    pageRenderer.clear();
    highlightLayer.clear();
  }

  const docToDestroy = state.pdfDocument;
  state.pdfDocument = null;

  if (docToDestroy) {
    try {
      await destroyPdfDocument(docToDestroy);
      console.log('[PDF] Đã destroy tài liệu cũ');
    } catch (error) {
      console.warn('[PDF] Lỗi khi destroy tài liệu cũ (vẫn tiếp tục):', error);
    }
  }

  state.docId = null;
  state.currentPage = 0;
  state.totalPages = 0;
  state.zoom = DEFAULT_ZOOM;
  state.currentRenderScale = 0;
  state.currentPageText = '';
  state.isRendering = false;
  pdfPageEl.hidden = true;
  emptyStateEl.hidden = false;
  renderWordListForCurrentDoc();
  updateToolbar();
}

fileInput.addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  // Reset input.value ngay sau khi lấy file để chọn lại cùng file vẫn kích hoạt change
  fileInput.value = '';
  if (!file) {
    return;
  }

  const loadId = ++activeLoadId;
  const isStaleLoad = () => loadId !== activeLoadId;

  console.log('[PDF] Bắt đầu chọn file:', file.name);
  state.isLoading = true;
  fileNameEl.textContent = file.name;
  hideBanner();

  try {
    await resetDocument();
    if (isStaleLoad()) {
      return;
    }

    const loaded = await loadPdfFromFile(file, { isStale: isStaleLoad });
    if (!loaded || isStaleLoad()) {
      if (loaded?.pdfDocument) {
        await destroyPdfDocument(loaded.pdfDocument).catch(() => {});
      }
      return;
    }

    const { pdfDocument, docId } = loaded;
    console.log('[PDF] Đã load file mới:', file.name, `(${pdfDocument.numPages} trang)`);
    state.pdfDocument = pdfDocument;
    state.docId = docId;
    state.totalPages = pdfDocument.numPages;
    state.currentPage = 1;
    state.zoom = DEFAULT_ZOOM;

    renderWordListForCurrentDoc();
    await renderCurrentPage(loadId);
    if (!isStaleLoad() && state.pdfDocument === pdfDocument) {
      console.log('[PDF] Đã render xong trang 1 của:', file.name);
    }
  } catch (error) {
    if (isStaleLoad()) {
      return;
    }
    await resetDocument();
    if (!isStaleLoad()) {
      showBanner(error.message || 'Không thể mở file PDF.', 'error');
    }
  } finally {
    if (!isStaleLoad()) {
      state.isLoading = false;
    }
  }
});

prevPageBtn.addEventListener('click', () => {
  if (!state.pdfDocument || state.currentPage <= 1) {
    return;
  }
  state.currentPage -= 1;
  renderCurrentPage();
});

nextPageBtn.addEventListener('click', () => {
  if (!state.pdfDocument || state.currentPage >= state.totalPages) {
    return;
  }
  state.currentPage += 1;
  renderCurrentPage();
});

zoomOutBtn.addEventListener('click', () => {
  if (!state.pdfDocument || state.zoom <= MIN_ZOOM) {
    return;
  }
  state.zoom = Math.max(MIN_ZOOM, Math.round((state.zoom - ZOOM_STEP) * 100) / 100);
  renderCurrentPage();
});

zoomInBtn.addEventListener('click', () => {
  if (!state.pdfDocument || state.zoom >= MAX_ZOOM) {
    return;
  }
  state.zoom = Math.min(MAX_ZOOM, Math.round((state.zoom + ZOOM_STEP) * 100) / 100);
  renderCurrentPage();
});

renderWordListForCurrentDoc();
updateToolbar();

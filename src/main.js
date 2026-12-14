import 'pdfjs-dist/web/pdf_viewer.css';
import './style.css';
import { PixelsPerInch } from 'pdfjs-dist';
import { initPdfWorker } from './pdf/pdfWorker.js';
import { loadPdfFromFile } from './pdf/pdfLoader.js';
import { createPdfPageRenderer } from './pdf/pdfPageRenderer.js';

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
const emptyStateEl = document.getElementById('empty-state');
const pdfPageEl = document.getElementById('pdf-page');
const pdfCanvasEl = document.getElementById('pdf-canvas');
const textLayerEl = document.getElementById('text-layer');

const pageRenderer = createPdfPageRenderer({
  pageContainer: pdfPageEl,
  canvas: pdfCanvasEl,
  textLayerContainer: textLayerEl,
});

const state = {
  pdfDocument: null,
  currentPage: 0,
  totalPages: 0,
  zoom: DEFAULT_ZOOM,
};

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

async function renderCurrentPage() {
  if (!state.pdfDocument) {
    return;
  }

  updateToolbar();
  const renderScale = state.zoom * PixelsPerInch.PDF_TO_CSS_UNITS;

  try {
    const result = await pageRenderer.renderPage(
      state.pdfDocument,
      state.currentPage,
      renderScale
    );

    if (result.cancelled) {
      return;
    }

    if (!result.hasSelectableText) {
      showBanner(
        'Trang này không có chữ chọn được (có thể đây là PDF dạng ảnh/scan).',
        'info'
      );
    } else {
      hideBanner();
    }
  } catch {
    showBanner('Không thể hiển thị trang PDF này. File có thể bị lỗi.', 'error');
  }
}

async function resetDocument() {
  pageRenderer.cancel();
  if (state.pdfDocument) {
    await state.pdfDocument.destroy();
    state.pdfDocument = null;
  }
  state.currentPage = 0;
  state.totalPages = 0;
  pdfPageEl.hidden = true;
  emptyStateEl.hidden = false;
  updateToolbar();
}

fileInput.addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) {
    return;
  }

  fileNameEl.textContent = file.name;
  hideBanner();
  await resetDocument();

  try {
    const pdfDocument = await loadPdfFromFile(file);
    state.pdfDocument = pdfDocument;
    state.totalPages = pdfDocument.numPages;
    state.currentPage = 1;
    state.zoom = DEFAULT_ZOOM;

    emptyStateEl.hidden = true;
    pdfPageEl.hidden = false;
    await renderCurrentPage();
  } catch (error) {
    showBanner(error.message || 'Không thể mở file PDF.', 'error');
    updateToolbar();
  } finally {
    // Cho phép chọn lại cùng một file nếu cần thử lại
    fileInput.value = '';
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

updateToolbar();

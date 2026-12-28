import 'pdfjs-dist/web/pdf_viewer.css';
import './style.css';
import { AbortException, PixelsPerInch, RenderingCancelledException } from 'pdfjs-dist';
import { initPdfWorker } from './pdf/pdfWorker.js';
import { cancelActivePdfLoad, loadPdfFromBlob } from './pdf/pdfLoader.js';
import { createPdfPageRenderer } from './pdf/pdfPageRenderer.js';
import { createPageFlipController } from './pdf/pageFlipController.js';
import { createPinchZoomController } from './pdf/pinchZoom.js';
import { createWordStore } from './word/store.js';
import {
  addWordsIfMissing,
  deleteBook,
  getAllDocs,
  getAllWordIds,
  getAllWords,
  getBookFile,
  getDoc,
  getStorageEstimate,
  requestPersistentStorage,
  updateDocProgress,
} from './word/db.js';
import {
  exportBackupToJson,
  parseAndValidateBackupFile,
  planBackupMerge,
} from './word/backup.js';
import { exportWordsToExcel } from './word/exportExcel.js';
import { registerAndroidBackButton, registerAppPauseListener } from './platform.js';
import { createSelectionController } from './word/selection.js';
import { createHighlightLayer } from './word/highlights.js';
import { createWordList } from './word/wordList.js';
import { formatImportSummary, importPdfFiles } from './library/importBooks.js';
import { createLibraryView } from './library/libraryView.js';

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3.0;
const ZOOM_STEP = 0.25;
const DEFAULT_ZOOM = 1.0;
const SAVE_PROGRESS_DEBOUNCE_MS = 400;

initPdfWorker();

const libraryScreenEl = document.getElementById('library-screen');
const readerScreenEl = document.getElementById('reader-screen');
const libraryFileInput = document.getElementById('library-file-input');
const libraryAddBtn = document.getElementById('library-add-btn');
const storageUsageEl = document.getElementById('storage-usage');
const libraryStatusBannerEl = document.getElementById('library-status-banner');
const continueSectionEl = document.getElementById('continue-reading-section');
const continueSlotEl = document.getElementById('continue-reading-slot');
const libraryEmptyEl = document.getElementById('library-empty');
const libraryGridEl = document.getElementById('library-grid');
const deleteDialogEl = document.getElementById('delete-book-dialog');
const deleteMessageEl = document.getElementById('delete-book-message');
const deleteKeepWordsBtn = document.getElementById('delete-book-keep-words-btn');
const deleteWithWordsBtn = document.getElementById('delete-book-with-words-btn');
const deleteCancelBtn = document.getElementById('delete-book-cancel-btn');

const backToLibraryBtn = document.getElementById('back-to-library-btn');
const fileNameEl = document.getElementById('file-name');
const prevPageBtn = document.getElementById('prev-page-btn');
const nextPageBtn = document.getElementById('next-page-btn');
const pageIndicatorEl = document.getElementById('page-indicator');
const zoomOutBtn = document.getElementById('zoom-out-btn');
const zoomInBtn = document.getElementById('zoom-in-btn');
const zoomIndicatorEl = document.getElementById('zoom-indicator');
const statusBannerEl = document.getElementById('status-banner');
const toggleWordPanelBtn = document.getElementById('toggle-word-panel-btn');
const viewerContainerEl = document.getElementById('viewer-container');
const emptyStateEl = document.getElementById('empty-state');
const pdfPageEl = document.getElementById('pdf-page');
const pdfCanvasEl = document.getElementById('pdf-canvas');
const highlightLayerEl = document.getElementById('highlight-layer');
const textLayerEl = document.getElementById('text-layer');
const flipStageEl = document.getElementById('flip-stage');
const flipBookEl = document.getElementById('flip-book');
const addWordBarEl = document.getElementById('add-word-bar');
const addWordPreviewEl = document.getElementById('add-word-preview');
const addWordBtnEl = document.getElementById('add-word-btn');
const wordPanelEl = document.getElementById('word-panel');
const exportExcelBtn = document.getElementById('export-excel-btn');
const closeWordPanelBtn = document.getElementById('close-word-panel-btn');
const backupJsonBtn = document.getElementById('backup-json-btn');
const restoreJsonBtn = document.getElementById('restore-json-btn');
const restoreJsonInput = document.getElementById('restore-json-input');
const wordListEl = document.getElementById('word-list');
const wordListEmptyEl = document.getElementById('word-list-empty');
const wordCountEl = document.getElementById('word-count');
const toastMessageEl = document.getElementById('toast-message');

const pageRenderer = createPdfPageRenderer({
  pageContainer: pdfPageEl,
  canvas: pdfCanvasEl,
  textLayerContainer: textLayerEl,
  highlightLayerContainer: highlightLayerEl,
});

const wordStore = createWordStore({
  onPersistenceError: (message) => {
    state.persistenceWarning = message;
    showBanner(message, 'error');
  },
});
const highlightLayer = createHighlightLayer(highlightLayerEl);

const state = {
  screen: 'library',
  pdfDocument: null,
  docId: null,
  docName: '',
  currentPage: 0,
  totalPages: 0,
  zoom: DEFAULT_ZOOM,
  currentRenderScale: 0,
  currentPageText: '',
  isWordPanelOpen: false,
  isImporting: false,
  isLoading: false,
  isRendering: false,
  isExporting: false,
  isBackingUp: false,
  isRestoring: false,
  persistenceWarning: '',
};

// Tăng mỗi khi mở sách mới hoặc rời trình đọc để bỏ qua kết quả async đến trễ của sách cũ
let activeLoadId = 0;
let toastTimerId = null;
let lastViewerWidth = 0;
let orientationRedrawTimerId = null;
let saveProgressTimerId = null;
let lastSavedDocId = null;
let lastSavedPage = 0;
let lastSavedZoom = 0;
let isReturningToLibrary = false;
let pendingRedrawAfterBlur = false;
let focusOutTimerId = null;

function showToast(message, durationMs = 1500) {
  if (toastTimerId !== null) {
    clearTimeout(toastTimerId);
  }
  toastMessageEl.textContent = message;
  toastMessageEl.hidden = false;
  toastTimerId = setTimeout(() => {
    toastMessageEl.hidden = true;
    toastTimerId = null;
  }, durationMs);
}

function showBanner(message, type = 'info') {
  statusBannerEl.textContent = message;
  statusBannerEl.className = `status-banner status-banner--${type}`;
  statusBannerEl.hidden = false;
}

function hideBanner() {
  if (state.persistenceWarning) {
    showBanner(state.persistenceWarning, 'error');
    return;
  }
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

  // Khi zoom <= 1.01 chỉ cho cuộn dọc native để vuốt ngang lật trang mượt trên cảm ứng
  viewerContainerEl.classList.toggle('is-zoomed', state.zoom > 1.01);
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
  toggleWordPanelBtn.textContent = `Bảng từ (${docEntries.length})`;
}

// Tính chiều rộng khả dụng bên trong khung xem PDF để vẽ lại vừa khít khi đóng/mở bảng từ
function getAvailableViewerWidth() {
  const styles = window.getComputedStyle(viewerContainerEl);
  const paddingLeft = Number.parseFloat(styles.paddingLeft) || 0;
  const paddingRight = Number.parseFloat(styles.paddingRight) || 0;
  return Math.max(0, viewerContainerEl.clientWidth - paddingLeft - paddingRight);
}

// Đổi trạng thái mở/đóng bảng từ (lưu trong bộ nhớ) và vẽ lại trang cho vừa chiều rộng mới
function setWordPanelOpen(nextOpen, { skipRender = false } = {}) {
  const isOpen = Boolean(nextOpen);
  if (state.isWordPanelOpen === isOpen) {
    return;
  }

  state.isWordPanelOpen = isOpen;
  wordPanelEl.hidden = !isOpen;
  toggleWordPanelBtn.setAttribute('aria-expanded', String(isOpen));

  if (!skipRender && state.pdfDocument) {
    // Chờ trình duyệt cập nhật layout chiều rộng mới rồi mới render lại canvas, text layer và highlight
    requestAnimationFrame(() => {
      if (state.pdfDocument) {
        renderCurrentPage();
      }
    });
  }
}

function isEditableTarget(target) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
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
      scheduleSaveReadingProgress();
      renderCurrentPage();
    }
  },
  onUpdateEntry: (id, changes) => wordStore.updateEntry(id, changes),
  onDeleteEntry: async (entry) => {
    await wordStore.removeEntry(entry.id);
    renderWordListForCurrentDoc();
    renderHighlightsForCurrentPage();
  },
});

const selectionController = createSelectionController({
  viewerContainerEl,
  pageContainerEl: pdfPageEl,
  textLayerEl,
  addBarEl: addWordBarEl,
  addPreviewEl: addWordPreviewEl,
  addButtonEl: addWordBtnEl,
  getState: () => ({
    docId: state.docId,
    currentPage: state.currentPage,
    renderScale: state.currentRenderScale,
    pageText: state.currentPageText,
  }),
  onAddWord: async (payload) => {
    const result = await wordStore.addEntry({
      ...payload,
      docName: state.docName,
    });
    if (!result.added && result.reason === 'duplicate') {
      showBanner('Từ này ở vị trí tương ứng đã được đánh dấu rồi.', 'info');
      return;
    }
    hideBanner();
    renderWordListForCurrentDoc();
    renderHighlightsForCurrentPage();
    // Không tự mở bảng từ; chỉ báo nhẹ "Đã thêm" trong ~1.5 giây
    showToast('Đã thêm', 1500);
  },
  onValidationError: (message) => {
    showBanner(message, 'info');
  },
});

const pinchZoomController = createPinchZoomController({
  viewerContainerEl,
  pageContainerEl: pdfPageEl,
  minZoom: MIN_ZOOM,
  maxZoom: MAX_ZOOM,
  canPinch: () => Boolean(state.pdfDocument && !pdfPageEl.hidden),
  getZoom: () => state.zoom,
  onPinchStart: () => {
    selectionController.hideButton();
    pageFlipController?.cancelGesture();
  },
  onPinchMove: (previewZoom) => {
    zoomIndicatorEl.textContent = `${Math.round(previewZoom * 100)}%`;
  },
  onPinchEnd: ({ startZoom, finalZoom, anchor }) => {
    if (Math.abs(finalZoom - startZoom) < 0.005) {
      updateToolbar();
      return;
    }
    state.zoom = finalZoom;
    scheduleSaveReadingProgress();
    void renderCurrentPage(activeLoadId, { zoomAnchor: anchor });
  },
});

const pageFlipController = createPageFlipController({
  viewerContainerEl,
  pageContainerEl: pdfPageEl,
  canvasEl: pdfCanvasEl,
  flipStageEl,
  flipBookEl,
  baseScale: PixelsPerInch.PDF_TO_CSS_UNITS,
  getContext: () => ({
    pdfDocument: state.pdfDocument,
    docId: state.docId,
    currentPage: state.currentPage,
    totalPages: state.totalPages,
    zoom: state.zoom,
    maxWidth: getAvailableViewerWidth(),
    isRendering: () => state.isRendering,
    isBlocked: () =>
      state.screen !== 'reader' ||
      state.isLoading ||
      state.isWordPanelOpen ||
      libraryView.isDeleteDialogOpen() ||
      !addWordBarEl.hidden ||
      pinchZoomController.isPinching() ||
      isEditableTarget(document.activeElement),
  }),
  onCommitPage: (targetPage) => {
    if (!state.pdfDocument || targetPage < 1 || targetPage > state.totalPages) {
      return;
    }
    state.currentPage = targetPage;
    updateToolbar();
    scheduleSaveReadingProgress();
  },
  onRenderRealPage: (targetPage) => {
    if (!state.pdfDocument || targetPage < 1 || targetPage > state.totalPages) {
      return Promise.resolve(false);
    }
    state.currentPage = targetPage;
    return renderCurrentPage(activeLoadId, { isFromFlip: true });
  },
});

async function renderCurrentPage(
  expectedLoadId = activeLoadId,
  { zoomAnchor = null, isFromFlip = false } = {}
) {
  const targetDocument = state.pdfDocument;
  if (!targetDocument) {
    return false;
  }

  pinchZoomController?.cancelPinch();
  selectionController.hideButton();
  if (!isEditableTarget(document.activeElement)) {
    window.getSelection()?.removeAllRanges();
  }
  highlightLayer.clear();
  state.currentPageText = '';
  lastViewerWidth = getAvailableViewerWidth();

  updateToolbar();
  state.isRendering = true;

  try {
    const result = await pageRenderer.renderPage(
      targetDocument,
      state.currentPage,
      PixelsPerInch.PDF_TO_CSS_UNITS,
      {
        zoom: state.zoom,
        maxWidth: getAvailableViewerWidth(),
      }
    );

    if (
      result.cancelled ||
      expectedLoadId !== activeLoadId ||
      state.pdfDocument !== targetDocument
    ) {
      return false;
    }

    state.currentRenderScale = result.renderScale;
    state.currentPageText = result.pageText;

    emptyStateEl.hidden = true;
    pdfPageEl.hidden = false;

    // Sau khi vẽ lại kích thước mới từ pinch-to-zoom, cuộn để giữ điểm giữa hai ngón tại chỗ
    if (zoomAnchor) {
      const pageRect = pdfPageEl.getBoundingClientRect();
      const containerRect = viewerContainerEl.getBoundingClientRect();
      const currentMidX = pageRect.left + zoomAnchor.relX * pageRect.width;
      const currentMidY = pageRect.top + zoomAnchor.relY * pageRect.height;
      const desiredMidX = containerRect.left + zoomAnchor.targetViewerX;
      const desiredMidY = containerRect.top + zoomAnchor.targetViewerY;
      viewerContainerEl.scrollLeft += currentMidX - desiredMidX;
      viewerContainerEl.scrollTop += currentMidY - desiredMidY;
    }

    renderHighlightsForCurrentPage();
    state.isRendering = false;

    pageFlipController.syncCurrentPage({
      page: state.currentPage,
      totalPages: state.totalPages,
      width: pdfPageEl.clientWidth,
      height: pdfPageEl.clientHeight,
      isFromFlip,
    });

    if (!result.hasSelectableText) {
      showBanner(
        'Trang này không có chữ chọn được (có thể đây là PDF dạng ảnh/scan).',
        'info'
      );
    } else {
      hideBanner();
    }
    return true;
  } catch (error) {
    // Bỏ qua lỗi hủy render chủ động
    if (
      error instanceof RenderingCancelledException ||
      error instanceof AbortException ||
      error?.name === 'RenderingCancelledException' ||
      error?.name === 'AbortException'
    ) {
      return false;
    }
    if (expectedLoadId !== activeLoadId || state.pdfDocument !== targetDocument) {
      return false;
    }
    pageRenderer.clear();
    highlightLayer.clear();
    pdfPageEl.hidden = true;
    showBanner('Không thể hiển thị trang PDF này. File có thể bị lỗi.', 'error');
    return false;
  } finally {
    if (expectedLoadId === activeLoadId) {
      state.isRendering = false;
    }
  }
}

// Hủy các tác vụ đang chạy, xóa sạch canvas/text layer/highlight và giải phóng PDF cũ
async function resetDocument() {
  pageFlipController?.reset();
  pinchZoomController?.cancelPinch();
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
  state.docName = '';
  state.currentPage = 0;
  state.totalPages = 0;
  state.zoom = DEFAULT_ZOOM;
  state.currentRenderScale = 0;
  state.currentPageText = '';
  state.isRendering = false;
  lastSavedDocId = null;
  lastSavedPage = 0;
  lastSavedZoom = 0;
  fileNameEl.textContent = 'Chưa chọn file';
  pdfPageEl.hidden = true;
  emptyStateEl.textContent = 'Đang chuẩn bị trang sách...';
  emptyStateEl.hidden = false;
  renderWordListForCurrentDoc();
  updateToolbar();
}

const libraryView = createLibraryView({
  storageUsageEl,
  statusBannerEl: libraryStatusBannerEl,
  continueSectionEl,
  continueSlotEl,
  emptyEl: libraryEmptyEl,
  gridEl: libraryGridEl,
  deleteDialogEl,
  deleteMessageEl,
  deleteKeepWordsBtn,
  deleteWithWordsBtn,
  deleteCancelBtn,
  onOpenBook: (doc) => {
    void openBookFromLibrary(doc);
  },
  onDeleteBook: async (doc, { deleteWords }) => {
    try {
      if (state.docId === doc.docId) {
        activeLoadId += 1;
        await resetDocument();
      }
      await deleteBook(doc.docId, { deleteWords });
      await refreshLibrary();
      showToast(deleteWords ? 'Đã xóa sách và các từ' : 'Đã xóa sách (giữ các từ)', 1800);
    } catch (error) {
      console.error('[Library] Lỗi khi xóa sách:', error);
      libraryView.showStatus(error?.message || 'Không thể xóa sách. Vui lòng thử lại.', 'error');
    }
  },
});

function showLibraryScreen() {
  state.screen = 'library';
  readerScreenEl.hidden = true;
  libraryScreenEl.hidden = false;
}

function showReaderScreen() {
  state.screen = 'reader';
  libraryView.revokeCoverUrls();
  libraryScreenEl.hidden = true;
  readerScreenEl.hidden = false;
}

async function refreshLibrary() {
  try {
    const [docs, storageEstimate] = await Promise.all([getAllDocs(), getStorageEstimate()]);
    if (state.screen === 'library') {
      libraryView.render({ docs, storageEstimate });
    }
  } catch (error) {
    console.error('[Library] Lỗi khi tải danh sách sách:', error);
    libraryView.showStatus('Không thể tải danh sách sách từ IndexedDB.', 'error');
  }
}

function clearSaveProgressTimer() {
  if (saveProgressTimerId !== null) {
    clearTimeout(saveProgressTimerId);
    saveProgressTimerId = null;
  }
}

// Lưu ngay vị trí trang và mức zoom đang đọc xuống IndexedDB (dùng khi rời nền hoặc thoát sách)
async function saveReadingProgressNow() {
  clearSaveProgressTimer();

  const docId = state.docId;
  const page = state.currentPage;
  const zoom = state.zoom;
  if (!docId || !state.pdfDocument || page < 1) {
    return;
  }

  if (lastSavedDocId === docId && lastSavedPage === page && lastSavedZoom === zoom) {
    return;
  }

  lastSavedDocId = docId;
  lastSavedPage = page;
  lastSavedZoom = zoom;

  try {
    await updateDocProgress(docId, { lastPage: page, zoom });
  } catch (error) {
    // Hoàn lại mốc đã lưu để lần sau tự thử ghi lại
    if (lastSavedDocId === docId) {
      lastSavedDocId = null;
    }
    console.warn('[Progress] Không thể lưu vị trí đang đọc:', error);
  }
}

function scheduleSaveReadingProgress() {
  if (!state.docId || !state.pdfDocument) {
    return;
  }
  clearSaveProgressTimer();
  saveProgressTimerId = setTimeout(() => {
    saveProgressTimerId = null;
    void saveReadingProgressNow();
  }, SAVE_PROGRESS_DEBOUNCE_MS);
}

// Mở một cuốn sách từ Thư viện: hủy tài liệu cũ trước, khôi phục đúng trang/zoom đã lưu
async function openBookFromLibrary(doc) {
  if (!doc?.docId) {
    return;
  }

  if (!doc.hasFile) {
    libraryView.showStatus(
      `"${doc.name || 'Sách này'}" chưa có file PDF trên máy. Bấm "Thêm sách" và chọn lại đúng file PDF để tiếp tục đọc.`,
      'info'
    );
    return;
  }

  const loadId = ++activeLoadId;
  const isStaleLoad = () => loadId !== activeLoadId;

  await saveReadingProgressNow();
  if (isStaleLoad()) {
    return;
  }

  state.isLoading = true;
  showReaderScreen();
  fileNameEl.textContent = doc.name || 'Đang mở...';
  emptyStateEl.textContent = 'Đang mở sách...';
  hideBanner();

  try {
    await resetDocument();
    if (isStaleLoad()) {
      return;
    }

    const [latestDoc, blob] = await Promise.all([getDoc(doc.docId), getBookFile(doc.docId)]);
    if (isStaleLoad()) {
      return;
    }

    if (!blob) {
      showBanner(
        'Không tìm thấy file PDF trong bộ nhớ. Hãy quay lại Thư viện và thêm lại file này.',
        'error'
      );
      emptyStateEl.textContent = 'Thiếu file PDF.';
      return;
    }

    const loaded = await loadPdfFromBlob(blob, { isStale: isStaleLoad });
    if (!loaded || isStaleLoad()) {
      if (loaded?.pdfDocument) {
        await destroyPdfDocument(loaded.pdfDocument).catch(() => {});
      }
      return;
    }

    const { pdfDocument } = loaded;
    const docName = (latestDoc?.name || doc.name || 'Không tên').normalize('NFC');
    const savedPage = latestDoc?.lastPage ?? doc.lastPage ?? 1;
    const savedZoom = latestDoc?.zoom ?? doc.zoom ?? DEFAULT_ZOOM;

    state.pdfDocument = pdfDocument;
    state.docId = doc.docId;
    state.docName = docName;
    fileNameEl.textContent = docName;
    state.totalPages = pdfDocument.numPages;
    state.currentPage = Math.min(state.totalPages, Math.max(1, savedPage));
    state.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, savedZoom));

    lastSavedDocId = state.docId;
    lastSavedPage = state.currentPage;
    lastSavedZoom = state.zoom;

    updateDocProgress(state.docId, {
      lastPage: state.currentPage,
      zoom: state.zoom,
      lastOpenedAt: Date.now(),
    }).catch((error) => {
      console.warn('[Progress] Không thể cập nhật thời điểm mở sách:', error);
    });

    await wordStore.loadDoc(state.docId);
    if (isStaleLoad() || state.pdfDocument !== pdfDocument) {
      return;
    }

    renderWordListForCurrentDoc();
    await renderCurrentPage(loadId);
  } catch (error) {
    if (isStaleLoad()) {
      return;
    }
    await resetDocument();
    if (!isStaleLoad()) {
      showBanner(error?.message || 'Không thể mở file PDF.', 'error');
      emptyStateEl.textContent = 'Không thể mở sách này.';
    }
  } finally {
    if (!isStaleLoad()) {
      state.isLoading = false;
    }
  }
}

async function returnToLibrary() {
  if (state.screen !== 'reader' || isReturningToLibrary) {
    return;
  }

  isReturningToLibrary = true;
  try {
    await saveReadingProgressNow();
    activeLoadId += 1;
    setWordPanelOpen(false, { skipRender: true });
    await resetDocument();
    showLibraryScreen();
    await refreshLibrary();
  } finally {
    isReturningToLibrary = false;
  }
}

libraryFileInput.addEventListener('change', async (event) => {
  const files = Array.from(event.target.files || []);
  // Reset input.value ngay sau khi lấy file để chọn lại cùng file vẫn kích hoạt change
  libraryFileInput.value = '';
  if (files.length === 0 || state.isImporting) {
    return;
  }

  state.isImporting = true;
  libraryFileInput.disabled = true;
  libraryAddBtn.classList.add('is-disabled');

  try {
    const summary = await importPdfFiles(files, {
      onProgress: ({ current, total, fileName }) => {
        libraryView.showStatus(`Đang thêm sách (${current}/${total}): ${fileName}`, 'info');
      },
    });

    await refreshLibrary();
    const { message, type } = formatImportSummary(summary);
    if (message) {
      libraryView.showStatus(message, type);
    } else {
      libraryView.hideStatus();
    }
  } catch (error) {
    console.error('[Library] Lỗi khi thêm sách:', error);
    libraryView.showStatus(error?.message || 'Không thể thêm file PDF.', 'error');
  } finally {
    state.isImporting = false;
    libraryFileInput.disabled = false;
    libraryAddBtn.classList.remove('is-disabled');
  }
});

backToLibraryBtn.addEventListener('click', () => {
  void returnToLibrary();
});

prevPageBtn.addEventListener('click', () => {
  if (!state.pdfDocument || state.currentPage <= 1) {
    return;
  }
  if (!pageFlipController.flipBy(-1)) {
    state.currentPage -= 1;
    scheduleSaveReadingProgress();
    void renderCurrentPage();
  }
});

nextPageBtn.addEventListener('click', () => {
  if (!state.pdfDocument || state.currentPage >= state.totalPages) {
    return;
  }
  if (!pageFlipController.flipBy(1)) {
    state.currentPage += 1;
    scheduleSaveReadingProgress();
    void renderCurrentPage();
  }
});

zoomOutBtn.addEventListener('click', () => {
  if (!state.pdfDocument || state.zoom <= MIN_ZOOM) {
    return;
  }
  state.zoom = Math.max(MIN_ZOOM, Math.round((state.zoom - ZOOM_STEP) * 100) / 100);
  scheduleSaveReadingProgress();
  renderCurrentPage();
});

zoomInBtn.addEventListener('click', () => {
  if (!state.pdfDocument || state.zoom >= MAX_ZOOM) {
    return;
  }
  state.zoom = Math.min(MAX_ZOOM, Math.round((state.zoom + ZOOM_STEP) * 100) / 100);
  scheduleSaveReadingProgress();
  renderCurrentPage();
});

toggleWordPanelBtn.addEventListener('click', () => {
  setWordPanelOpen(!state.isWordPanelOpen);
});

closeWordPanelBtn.addEventListener('click', () => {
  setWordPanelOpen(false);
});

exportExcelBtn.addEventListener('click', async () => {
  if (state.isExporting) {
    return;
  }

  const entries = wordStore.getEntriesByDoc(state.docId);
  if (!state.docId || entries.length === 0) {
    showBanner('Chưa có từ nào để xuất', 'info');
    return;
  }

  state.isExporting = true;
  exportExcelBtn.disabled = true;
  exportExcelBtn.textContent = 'Đang xuất...';

  try {
    const result = await exportWordsToExcel({
      entries,
      docName: state.docName || fileNameEl.textContent,
    });
    hideBanner();
    if (result?.saved === false) {
      showBanner('Đã hủy chia sẻ file Excel.', 'info');
    } else {
      showToast('Đã xuất Excel', 1500);
    }
  } catch (error) {
    console.error('[Excel] Lỗi khi xuất file:', error);
    showBanner(error?.message || 'Không thể xuất file Excel. Vui lòng thử lại.', 'error');
  } finally {
    state.isExporting = false;
    exportExcelBtn.disabled = false;
    exportExcelBtn.textContent = 'Xuất Excel';
  }
});

backupJsonBtn.addEventListener('click', async () => {
  if (state.isBackingUp || state.isRestoring) {
    return;
  }

  state.isBackingUp = true;
  backupJsonBtn.disabled = true;
  backupJsonBtn.textContent = 'Đang sao lưu...';

  try {
    const allWords = await getAllWords();
    if (allWords.length === 0) {
      showBanner('Chưa có từ nào trong dữ liệu để sao lưu.', 'info');
      return;
    }

    const result = await exportBackupToJson(allWords);
    hideBanner();
    if (result?.saved === false) {
      showBanner('Đã hủy chia sẻ file sao lưu.', 'info');
    } else {
      showToast(`Đã sao lưu ${result.count} từ`, 1500);
    }
  } catch (error) {
    console.error('[Backup] Lỗi khi sao lưu JSON:', error);
    showBanner(error?.message || 'Không thể sao lưu dữ liệu. Vui lòng thử lại.', 'error');
  } finally {
    state.isBackingUp = false;
    backupJsonBtn.disabled = false;
    backupJsonBtn.textContent = 'Sao lưu';
  }
});

restoreJsonBtn.addEventListener('click', () => {
  if (state.isBackingUp || state.isRestoring) {
    return;
  }
  restoreJsonInput.click();
});

restoreJsonInput.addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  restoreJsonInput.value = '';
  if (!file) {
    return;
  }

  state.isRestoring = true;
  restoreJsonBtn.disabled = true;
  restoreJsonBtn.textContent = 'Đang kiểm tra...';

  try {
    const parsedBackup = await parseAndValidateBackupFile(file);
    const existingIds = await getAllWordIds();
    const { wordsToAdd, addedCount, skippedCount } = planBackupMerge(
      parsedBackup.words,
      existingIds
    );

    const confirmed = window.confirm(
      `Sẽ thêm ${addedCount} từ, bỏ qua ${skippedCount} từ đã có. Tiếp tục khôi phục?`
    );
    if (!confirmed) {
      showBanner('Đã hủy thao tác khôi phục dữ liệu.', 'info');
      return;
    }

    restoreJsonBtn.textContent = 'Đang khôi phục...';
    const result = await addWordsIfMissing(wordsToAdd);
    const totalSkipped = skippedCount + result.skippedCount;

    if (state.docId) {
      await wordStore.loadDoc(state.docId);
      renderWordListForCurrentDoc();
      renderHighlightsForCurrentPage();
    }

    hideBanner();
    showBanner(
      `Khôi phục xong: đã thêm ${result.addedCount} từ, bỏ qua ${totalSkipped} từ đã có.`,
      'info'
    );
  } catch (error) {
    console.error('[Restore] Lỗi khi khôi phục JSON:', error);
    showBanner(error?.message || 'Không thể khôi phục từ file đã chọn.', 'error');
  } finally {
    state.isRestoring = false;
    restoreJsonBtn.disabled = false;
    restoreJsonBtn.textContent = 'Khôi phục';
  }
});

// Phím tắt Escape để đóng hộp thoại xóa; phím W để đóng/mở bảng từ khi đang đọc sách
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && libraryView.isDeleteDialogOpen()) {
    event.preventDefault();
    libraryView.closeDeleteDialog();
    return;
  }
  if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) {
    return;
  }
  if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) {
    return;
  }
  if (state.screen === 'reader' && (event.key === 'w' || event.key === 'W')) {
    event.preventDefault();
    setWordPanelOpen(!state.isWordPanelOpen);
  }
});

// Lưu ngay vị trí đang đọc khi tab bị ẩn hoặc app rời nền
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    void saveReadingProgressNow();
  }
});
window.addEventListener('pagehide', () => {
  void saveReadingProgressNow();
});
void registerAppPauseListener(() => saveReadingProgressNow());

// Vẽ lại trang PDF khi xoay ngang/dọc hoặc thay đổi chiều rộng khung xem (bỏ qua khi đang mở bàn phím gõ ô nhập)
function scheduleOrientationRedraw({ force = false } = {}) {
  if (!state.pdfDocument) {
    return;
  }

  if (isEditableTarget(document.activeElement)) {
    pendingRedrawAfterBlur = true;
    return;
  }

  if (orientationRedrawTimerId !== null) {
    clearTimeout(orientationRedrawTimerId);
  }

  orientationRedrawTimerId = setTimeout(() => {
    orientationRedrawTimerId = null;
    if (!state.pdfDocument || isEditableTarget(document.activeElement)) {
      if (isEditableTarget(document.activeElement)) {
        pendingRedrawAfterBlur = true;
      }
      return;
    }

    const nextWidth = getAvailableViewerWidth();
    if (!force && Math.abs(nextWidth - lastViewerWidth) <= 1) {
      return;
    }

    requestAnimationFrame(() => {
      if (state.pdfDocument && !isEditableTarget(document.activeElement)) {
        renderCurrentPage();
      }
    });
  }, 150);
}

// Đồng bộ chiều cao hiển thị thực tế khi bàn phím ảo bật/tắt để ô đang gõ không bị che
function syncVisualViewportLayout() {
  const visualViewport = window.visualViewport;
  if (!visualViewport) {
    return;
  }

  if (visualViewport.scale <= 1.01) {
    document.documentElement.style.setProperty(
      '--visual-viewport-height',
      `${Math.round(visualViewport.height)}px`
    );
  }

  const keyboardInset = Math.max(
    0,
    window.innerHeight - visualViewport.height - visualViewport.offsetTop
  );
  const isKeyboardOpen = keyboardInset > 100 && isEditableTarget(document.activeElement);
  document.body.classList.toggle('keyboard-open', isKeyboardOpen);

  const activeEl = document.activeElement;
  if (isEditableTarget(activeEl) && wordPanelEl.contains(activeEl)) {
    requestAnimationFrame(() => {
      if (document.activeElement === activeEl) {
        activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    });
  }
}

document.addEventListener('focusin', (event) => {
  if (focusOutTimerId !== null) {
    clearTimeout(focusOutTimerId);
    focusOutTimerId = null;
  }

  const isEditingWordPanel =
    isEditableTarget(event.target) && wordPanelEl.contains(event.target);
  document.body.classList.toggle('word-panel-editing', isEditingWordPanel);
  syncVisualViewportLayout();
});

document.addEventListener('focusout', () => {
  if (focusOutTimerId !== null) {
    clearTimeout(focusOutTimerId);
  }
  // Đợi một nhịp ngắn để chuyển focus giữa hai ô nhập không làm giật layout
  focusOutTimerId = setTimeout(() => {
    focusOutTimerId = null;
    const activeEl = document.activeElement;
    const stillEditingWordPanel =
      isEditableTarget(activeEl) && wordPanelEl.contains(activeEl);
    document.body.classList.toggle('word-panel-editing', stillEditingWordPanel);
    if (!isEditableTarget(activeEl)) {
      document.body.classList.remove('keyboard-open');
      if (pendingRedrawAfterBlur) {
        pendingRedrawAfterBlur = false;
        scheduleOrientationRedraw({ force: false });
      }
    }
    syncVisualViewportLayout();
  }, 50);
});

window.visualViewport?.addEventListener('resize', syncVisualViewportLayout);
window.visualViewport?.addEventListener('scroll', syncVisualViewportLayout);
syncVisualViewportLayout();

window.addEventListener('orientationchange', () => {
  scheduleOrientationRedraw({ force: true });
});
window.screen?.orientation?.addEventListener?.('change', () => {
  scheduleOrientationRedraw({ force: true });
});
window.addEventListener('resize', () => {
  scheduleOrientationRedraw({ force: false });
});

wordPanelEl.hidden = !state.isWordPanelOpen;
toggleWordPanelBtn.setAttribute('aria-expanded', String(state.isWordPanelOpen));
renderWordListForCurrentDoc();
updateToolbar();
showLibraryScreen();
void refreshLibrary();
void requestPersistentStorage();
void registerAndroidBackButton({
  isDialogOpen: () => libraryView.isDeleteDialogOpen(),
  closeDialog: () => libraryView.closeDeleteDialog(),
  isWordPanelOpen: () => state.isWordPanelOpen,
  closeWordPanel: () => setWordPanelOpen(false),
  isReaderOpen: () => state.screen === 'reader',
  goToLibrary: () => returnToLibrary(),
});

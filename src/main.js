import 'pdfjs-dist/web/pdf_viewer.css';
import './style.css';
import { AbortException, PixelsPerInch, RenderingCancelledException } from 'pdfjs-dist';
import { initPdfWorker } from './pdf/pdfWorker.js';
import { cancelActivePdfLoad, loadPdfFromFile } from './pdf/pdfLoader.js';
import { createPdfPageRenderer } from './pdf/pdfPageRenderer.js';
import { createWordStore } from './word/store.js';
import {
  addWordsIfMissing,
  getAllWordIds,
  getAllWords,
  requestPersistentStorage,
} from './word/db.js';
import {
  exportBackupToJson,
  parseAndValidateBackupFile,
  planBackupMerge,
} from './word/backup.js';
import { exportWordsToExcel } from './word/exportExcel.js';
import { registerAndroidBackButton } from './platform.js';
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
const toggleWordPanelBtn = document.getElementById('toggle-word-panel-btn');
const viewerContainerEl = document.getElementById('viewer-container');
const emptyStateEl = document.getElementById('empty-state');
const pdfPageEl = document.getElementById('pdf-page');
const pdfCanvasEl = document.getElementById('pdf-canvas');
const highlightLayerEl = document.getElementById('highlight-layer');
const textLayerEl = document.getElementById('text-layer');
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
  pdfDocument: null,
  docId: null,
  docName: '',
  currentPage: 0,
  totalPages: 0,
  zoom: DEFAULT_ZOOM,
  currentRenderScale: 0,
  currentPageText: '',
  isWordPanelOpen: false,
  isLoading: false,
  isRendering: false,
  isExporting: false,
  isBackingUp: false,
  isRestoring: false,
  persistenceWarning: '',
};

// Tăng mỗi khi chọn file mới để bỏ qua kết quả async đến trễ của file cũ
let activeLoadId = 0;
let toastTimerId = null;
let lastViewerWidth = 0;
let orientationRedrawTimerId = null;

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
function setWordPanelOpen(nextOpen) {
  const isOpen = Boolean(nextOpen);
  if (state.isWordPanelOpen === isOpen) {
    return;
  }

  state.isWordPanelOpen = isOpen;
  wordPanelEl.hidden = !isOpen;
  toggleWordPanelBtn.setAttribute('aria-expanded', String(isOpen));

  if (state.pdfDocument) {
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

async function renderCurrentPage(expectedLoadId = activeLoadId) {
  const targetDocument = state.pdfDocument;
  if (!targetDocument) {
    return;
  }

  selectionController.hideButton();
  window.getSelection()?.removeAllRanges();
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
      return;
    }

    state.currentRenderScale = result.renderScale;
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
  state.docName = '';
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
    state.docName = file.name.normalize('NFC');
    state.totalPages = pdfDocument.numPages;
    state.currentPage = 1;
    state.zoom = DEFAULT_ZOOM;

    await wordStore.loadDoc(docId);
    if (isStaleLoad() || state.pdfDocument !== pdfDocument) {
      return;
    }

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

// Phím tắt W để đóng/mở bảng từ khi con trỏ không nằm trong ô nhập liệu
window.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) {
    return;
  }
  if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) {
    return;
  }
  if (event.key === 'w' || event.key === 'W') {
    event.preventDefault();
    setWordPanelOpen(!state.isWordPanelOpen);
  }
});

// Vẽ lại trang PDF khi xoay ngang/dọc hoặc thay đổi chiều rộng khung xem (bỏ qua khi chỉ bật bàn phím ảo)
function scheduleOrientationRedraw({ force = false } = {}) {
  if (!state.pdfDocument) {
    return;
  }

  if (orientationRedrawTimerId !== null) {
    clearTimeout(orientationRedrawTimerId);
  }

  orientationRedrawTimerId = setTimeout(() => {
    orientationRedrawTimerId = null;
    if (!state.pdfDocument) {
      return;
    }

    const nextWidth = getAvailableViewerWidth();
    if (!force && Math.abs(nextWidth - lastViewerWidth) <= 1) {
      return;
    }

    requestAnimationFrame(() => {
      if (state.pdfDocument) {
        renderCurrentPage();
      }
    });
  }, 150);
}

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
void requestPersistentStorage();
void registerAndroidBackButton({
  isWordPanelOpen: () => state.isWordPanelOpen,
  closeWordPanel: () => setWordPanelOpen(false),
});

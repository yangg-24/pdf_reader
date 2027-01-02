import 'pdfjs-dist/legacy/web/pdf_viewer.css';
import './style.css';
import { initPdfWorker } from './core/pdf/pdfWorker.js';
import { cancelActivePdfLoad, loadPdfFromBlob } from './core/pdf/pdfLoader.js';
import { createPinchZoomController } from './core/pdf/pinchZoom.js';
import { createSingleMode } from './core/reader/singleMode.js';
import { createContinuousMode } from './core/reader/continuousMode.js';
import { createSpreadMode } from './core/reader/spreadMode.js';
import { createModeMenu } from './core/reader/modeMenu.js';
import { createWordStore } from './core/word/store.js';
import {
  addWordsIfMissing,
  deleteBook,
  getAllDocs,
  getAllWordIds,
  getAllWords,
  getAppSetting,
  getBookFile,
  getDoc,
  getStorageEstimate,
  requestPersistentStorage,
  updateDocProgress,
} from './app/db.js';
import {
  exportBackupToJson,
  parseAndValidateBackupFile,
  planBackupMerge,
} from './core/word/backup.js';
import { exportWordsToExcel } from './core/word/exportExcel.js';
import { loadPlatform } from './platform/index.js';
import { createSelectionController } from './core/word/selection.js';
import { createWordList } from './core/word/wordList.js';
import { formatImportSummary, importPdfFiles } from './library/importBooks.js';
import { createLibraryView, getLatestOpenedBook } from './library/libraryView.js';
import { createGoalsView } from './goals/goalsView.js';
import { DEFAULT_GOAL_MINUTES } from './goals/goalStats.js';
import { createReadingTracker } from './goals/readingTracker.js';
import {
  DEFAULT_REMINDER_SETTINGS,
  reconcileDailyReminderOnStart,
  registerReminderTapListener,
} from './goals/readingReminder.js';
import { initThemeToggle } from './theme.js';
import { createAnimeWallpaper } from './wallpaper/animeWallpaper.js';

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3.0;
const ZOOM_STEP = 0.25;
const DEFAULT_ZOOM = 1.0;
const SAVE_PROGRESS_DEBOUNCE_MS = 400;

const MODE_STORAGE_KEY = 'pdf-reader-mode';
const VALID_MODES = new Set(['single', 'spread', 'continuous']);
function loadSavedReaderMode() {
  try {
    const raw = window.localStorage?.getItem(MODE_STORAGE_KEY);
    if (raw && VALID_MODES.has(raw)) return raw;
  } catch {}
  return 'single';
}
function saveReaderMode(mode) {
  if (!VALID_MODES.has(mode)) return;
  try {
    window.localStorage?.setItem(MODE_STORAGE_KEY, mode);
  } catch {}
}

const platform = await loadPlatform();
const isAndroid = platform.isAndroid;
platform.applyPlatformClass();
initPdfWorker();

const libraryScreenEl = document.getElementById('library-screen');
const libraryWallpaperLayerEl = document.getElementById('library-wallpaper-layer');
const libraryWallpaperCanvasEl = document.getElementById('library-wallpaper-canvas');
const libraryWallpaperFallbackEl = document.getElementById('library-wallpaper-fallback');
const libraryHeroEl = document.getElementById('library-hero');
const libraryWorkspaceEl = document.getElementById('library-workspace');
const libraryHeroScrollBtn = document.getElementById('library-hero-scroll-btn');
const wallpaperHomeBtn = document.getElementById('wallpaper-home-btn');
const wallpaperClockTimeEl = document.getElementById('wallpaper-clock-time');
const wallpaperClockDateEl = document.getElementById('wallpaper-clock-date');
const wallpaperModeBtn = document.getElementById('wallpaper-mode-btn');
const wallpaperModeLabelEl = document.getElementById('wallpaper-mode-label');
const libraryHeaderTitleEl = document.getElementById('library-header-title');
const librarySectionTabsEl = document.getElementById('library-section-tabs');
const homeTabLibraryBtn = document.getElementById('home-tab-library');
const homeTabHabitsBtn = document.getElementById('home-tab-habits');
const libraryContentEl = document.getElementById('library-content');
const libraryPanesTrackEl = document.getElementById('library-panes-track');
const libraryPaneLibraryEl = document.getElementById('library-pane-library');
const libraryPaneHabitsEl = document.getElementById('library-pane-habits');
const libraryGoalsSectionEl = document.getElementById('library-goals-section');
const themeToggleBtn = document.getElementById('theme-toggle-btn');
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
const readerToolbarEl = readerScreenEl.querySelector('.toolbar');
const fileNameEl = document.getElementById('file-name');
const zoomOutBtn = document.getElementById('zoom-out-btn');
const zoomInBtn = document.getElementById('zoom-in-btn');
const zoomIndicatorEl = document.getElementById('zoom-indicator');
const statusBannerEl = document.getElementById('status-banner');
const toggleWordPanelBtn = document.getElementById('toggle-word-panel-btn');
const viewerContainerEl = document.getElementById('viewer-container');
const emptyStateEl = document.getElementById('empty-state');
const readerStageHostEl = document.getElementById('reader-stage-host');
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

const wordStore = createWordStore({
  onPersistenceError: (message) => {
    state.persistenceWarning = message;
    showBanner(message, 'error');
  },
});

const state = {
  screen: 'library',
  homeSection: 'wallpaper', // 'wallpaper' | 'library' | 'habits'
  mode: loadSavedReaderMode(),
  pdfDocument: null,
  docId: null,
  docName: '',
  currentPage: 0,
  totalPages: 0,
  pageLabel: '',
  zoom: DEFAULT_ZOOM,
  isWordPanelOpen: false,
  isImporting: false,
  isLoading: false,
  isExporting: false,
  isBackingUp: false,
  isRestoring: false,
  persistenceWarning: '',
};

let activeModeController = null;
let readingTracker = null;
let goalsView = null;
let cachedGoalMinutes = DEFAULT_GOAL_MINUTES;
// Tăng mỗi khi mở sách mới, đổi chế độ hoặc rời trình đọc để bỏ qua kết quả async đến trễ
let activeLoadId = 0;
let toastTimerId = null;
let lastViewerWidth = 0;
let lastViewerHeight = 0;
let lastOrientationIsLandscape = window.innerWidth > window.innerHeight;
let orientationRedrawTimerId = null;
let saveProgressTimerId = null;
let lastSavedDocId = null;
let lastSavedPage = 0;
let lastSavedZoom = 0;
let isReturningToLibrary = false;
let pendingRedrawAfterBlur = false;
let pendingOrientationReset = false;
let focusOutTimerId = null;
let isReaderChromeVisible = true;
let chromeGesture = null;
const chromePointerIds = new Set();

function syncReaderToolbarHeight() {
  if (!isAndroid || !readerToolbarEl) {
    return;
  }
  const height = Math.round(readerToolbarEl.getBoundingClientRect().height);
  if (height > 0) {
    readerScreenEl.style.setProperty('--reader-toolbar-height', `${height}px`);
  }
}

// Ẩn/hiện thanh công cụ trên cùng và thanh đáy (số trang + nút chế độ đọc) trên Android
function setReaderChromeVisible(visible) {
  if (!isAndroid) {
    return;
  }
  const nextVisible = Boolean(visible);
  isReaderChromeVisible = nextVisible;
  readerScreenEl.classList.toggle('is-chrome-hidden', !nextVisible);
  document.body.classList.toggle('reader-chrome-hidden', !nextVisible && state.screen === 'reader');
  if (!nextVisible) {
    modeMenu.close();
  } else {
    syncReaderToolbarHeight();
  }
}

function isChromeToggleBlocked() {
  if (
    !isAndroid ||
    state.screen !== 'reader' ||
    !state.pdfDocument ||
    state.isWordPanelOpen ||
    !addWordBarEl.hidden ||
    libraryView.isDeleteDialogOpen() ||
    Boolean(goalsView?.isGoalDialogOpen()) ||
    isEditableTarget(document.activeElement)
  ) {
    return true;
  }
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed && selection.toString().trim().length > 0);
}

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

function isEditableTarget(target) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
}

function getAvailableViewerWidth() {
  const styles = window.getComputedStyle(viewerContainerEl);
  const paddingLeft = Number.parseFloat(styles.paddingLeft) || 0;
  const paddingRight = Number.parseFloat(styles.paddingRight) || 0;
  return Math.max(0, viewerContainerEl.clientWidth - paddingLeft - paddingRight);
}

function getAvailableViewerHeight() {
  const styles = window.getComputedStyle(viewerContainerEl);
  const paddingTop = Number.parseFloat(styles.paddingTop) || 0;
  const paddingBottom = Number.parseFloat(styles.paddingBottom) || 0;
  return Math.max(0, viewerContainerEl.clientHeight - paddingTop - paddingBottom);
}

function syncModeClasses() {
  viewerContainerEl.classList.remove('mode-single', 'mode-spread', 'mode-continuous');
  viewerContainerEl.classList.add(`mode-${state.mode}`);
}

function updateToolbar() {
  const hasDoc = Boolean(state.pdfDocument);
  syncModeClasses();
  zoomIndicatorEl.textContent = `${Math.round(state.zoom * 100)}%`;

  zoomOutBtn.disabled = !hasDoc || state.zoom <= MIN_ZOOM;
  zoomInBtn.disabled = !hasDoc || state.zoom >= MAX_ZOOM;

  viewerContainerEl.classList.toggle('is-zoomed', state.zoom > 1.01);
  if (hasDoc) {
    modeMenu.setPageLabel(state.pageLabel || `${state.currentPage} / ${state.totalPages}`);
  } else {
    modeMenu.setPageLabel('');
  }
}

const modeMenu = createModeMenu({
  containerEl: readerScreenEl,
  initialMode: state.mode,
  onSelectMode: (nextMode) => {
    void switchReaderMode(nextMode);
  },
});

function createModeController(mode) {
  const commonOptions = {
    viewerContainerEl: readerStageHostEl,
    scrollContainerEl: viewerContainerEl,
    getAvailableWidth: getAvailableViewerWidth,
    getAvailableHeight: getAvailableViewerHeight,
    fitContainer: isAndroid,
    isAndroid,
    getEntriesByPage: (docId, page) => wordStore.getEntriesByPage(docId, page),
    isBlockedByKeyboard: () => isEditableTarget(document.activeElement),
    isAddWordVisible: () => !addWordBarEl.hidden,
    isDialogOpen: () => libraryView.isDeleteDialogOpen(),
    isModeMenuOpen: () => modeMenu.isOpen(),
    isWordPanelOpen: () => state.isWordPanelOpen,
    onPageChange: ({ page, totalPages, label }) => {
      state.currentPage = page;
      state.totalPages = totalPages;
      state.pageLabel = label || `${page} / ${totalPages}`;
      updateToolbar();
      scheduleSaveReadingProgress();
    },
    onScanNotice: (isScan) => {
      if (state.mode === 'continuous') {
        return;
      }
      if (isScan) {
        showBanner(
          'Trang này không có chữ chọn được (có thể đây là PDF dạng ảnh/scan).',
          'info'
        );
      } else {
        hideBanner();
      }
    },
    onRenderError: (message) => {
      showBanner(message, 'error');
    },
    onBeforeRender: () => {
      pinchZoomController?.cancelPinch();
      selectionController.hideButton();
      if (!isEditableTarget(document.activeElement)) {
        window.getSelection()?.removeAllRanges();
      }
      lastViewerWidth = getAvailableViewerWidth();
      lastViewerHeight = getAvailableViewerHeight();
    },
    onAfterRender: () => {
      emptyStateEl.hidden = true;
      readerStageHostEl.hidden = false;
      updateToolbar();
    },
  };

  if (mode === 'continuous') {
    return createContinuousMode({
      ...commonOptions,
      viewerContainerEl: readerStageHostEl,
      scrollContainerEl: viewerContainerEl,
    });
  }

  if (mode === 'spread') {
    return createSpreadMode({
      ...commonOptions,
      viewerContainerEl: readerStageHostEl,
      scrollContainerEl: viewerContainerEl,
    });
  }

  return createSingleMode({
    ...commonOptions,
    viewerContainerEl: readerStageHostEl,
  });
}

async function destroyActiveModeController() {
  if (!activeModeController) {
    return;
  }
  const toDestroy = activeModeController;
  activeModeController = null;
  await toDestroy.destroy();
}

async function openActiveMode(loadId, { page = state.currentPage, zoom = state.zoom } = {}) {
  if (!state.pdfDocument || loadId !== activeLoadId) {
    return false;
  }
  await destroyActiveModeController();
  if (!state.pdfDocument || loadId !== activeLoadId) {
    return false;
  }

  activeModeController = createModeController(state.mode);
  syncModeClasses();
  emptyStateEl.hidden = true;
  readerStageHostEl.hidden = false;
  lastViewerWidth = getAvailableViewerWidth();
  lastViewerHeight = getAvailableViewerHeight();
  updateToolbar();

  const opened = await activeModeController.open({
    pdfDocument: state.pdfDocument,
    docId: state.docId,
    page,
    zoom,
    loadId,
  });

  if (loadId !== activeLoadId) {
    return false;
  }
  updateToolbar();
  // Trên Android, kiểm tra lại sau 1 frame nếu thanh công cụ vừa đổi chiều cao sau khi cập nhật nhãn
  if (isAndroid && opened) {
    requestAnimationFrame(() => {
      if (loadId !== activeLoadId || !state.pdfDocument || !activeModeController) {
        return;
      }
      const nextW = getAvailableViewerWidth();
      const nextH = getAvailableViewerHeight();
      if (Math.abs(nextW - lastViewerWidth) > 2 || Math.abs(nextH - lastViewerHeight) > 2) {
        lastViewerWidth = nextW;
        lastViewerHeight = nextH;
        void activeModeController.relayout({ zoom: state.zoom, resetScroll: true });
      }
    });
  }
  return opened;
}

async function switchReaderMode(nextMode) {
  if (state.mode === nextMode) {
    return;
  }
  state.mode = nextMode;
  saveReaderMode(nextMode);
  modeMenu.setMode(nextMode);
  syncModeClasses();

  if (!state.pdfDocument) {
    updateToolbar();
    return;
  }

  const preservePage = state.currentPage || 1;
  const loadId = ++activeLoadId;
  selectionController.hideButton();
  hideBanner();
  await openActiveMode(loadId, { page: preservePage, zoom: state.zoom });
  // Chọn xong chế độ đọc trên Android thì ẩn lại thanh công cụ & nút chế độ để tập trung đọc
  if (isAndroid && !state.isWordPanelOpen) {
    setReaderChromeVisible(false);
  }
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

function renderWordListForCurrentDoc() {
  const docEntries = wordStore.getEntriesByDoc(state.docId);
  wordList.render(docEntries);
  toggleWordPanelBtn.textContent = `Bảng từ (${docEntries.length})`;
}

// Đổi trạng thái mở/đóng bảng từ (lưu trong bộ nhớ) và dàn lại trang cho vừa kích thước mới
function setWordPanelOpen(nextOpen, { skipRender = false } = {}) {
  const isOpen = Boolean(nextOpen);
  if (state.isWordPanelOpen === isOpen) {
    return;
  }

  state.isWordPanelOpen = isOpen;
  wordPanelEl.hidden = !isOpen;
  toggleWordPanelBtn.setAttribute('aria-expanded', String(isOpen));
  if (isAndroid && state.screen === 'reader') {
    if (isOpen) {
      setReaderChromeVisible(true);
    } else if (!skipRender) {
      setReaderChromeVisible(false);
    }
  }

  if (!skipRender && state.pdfDocument && activeModeController) {
    requestAnimationFrame(() => {
      if (state.pdfDocument && activeModeController && !isEditableTarget(document.activeElement)) {
        lastViewerWidth = getAvailableViewerWidth();
        lastViewerHeight = getAvailableViewerHeight();
        void activeModeController.relayout({ zoom: state.zoom });
      }
    });
  }
}

const wordList = createWordList({
  listEl: wordListEl,
  emptyEl: wordListEmptyEl,
  countEl: wordCountEl,
  onSelectEntry: (entry) => {
    if (!state.pdfDocument || entry.docId !== state.docId || !activeModeController) {
      return;
    }
    void activeModeController.goToPage(entry.page, { fromWordList: true });
  },
  onUpdateEntry: (id, changes) => wordStore.updateEntry(id, changes),
  onDeleteEntry: async (entry) => {
    await wordStore.removeEntry(entry.id);
    renderWordListForCurrentDoc();
    activeModeController?.refreshHighlights();
  },
});

const selectionController = createSelectionController({
  viewerContainerEl,
  addBarEl: addWordBarEl,
  addPreviewEl: addWordPreviewEl,
  addButtonEl: addWordBtnEl,
  getDocId: () => state.docId,
  getPageInfo: (pageNum) => activeModeController?.getPageInfo?.(pageNum) ?? null,
  onBarVisibilityChange: (visible) => {
    readerScreenEl.classList.toggle('is-add-word-visible', visible);
    modeMenu.setHiddenForAddWordBar(visible);
  },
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
    activeModeController?.refreshHighlights();
    showToast('Đã thêm', 1500);
  },
  onValidationError: (message) => {
    showBanner(message, 'info');
  },
});

const pinchZoomController = createPinchZoomController({
  viewerContainerEl,
  getPageContainerEl: () => activeModeController?.getPinchTarget?.() ?? null,
  minZoom: MIN_ZOOM,
  maxZoom: MAX_ZOOM,
  canPinch: () => Boolean(state.pdfDocument && !readerStageHostEl.hidden && activeModeController),
  getZoom: () => state.zoom,
  onPinchStart: () => {
    selectionController.hideButton();
    activeModeController?.cancelGesture?.();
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
    void activeModeController?.relayout({ zoom: finalZoom, zoomAnchor: anchor });
  },
});

// Hủy các tác vụ đang chạy, xóa sạch khung trang và giải phóng tài liệu PDF cũ
async function resetDocument() {
  pinchZoomController?.cancelPinch();
  selectionController.hideButton();
  modeMenu.close();
  if (!isEditableTarget(document.activeElement)) {
    window.getSelection()?.removeAllRanges();
  }

  try {
    await cancelActivePdfLoad();
    await destroyActiveModeController();
  } catch (error) {
    console.warn('[PDF] Lỗi khi hủy render/load cũ:', error);
  }

  const docToDestroy = state.pdfDocument;
  state.pdfDocument = null;

  if (docToDestroy) {
    try {
      await destroyPdfDocument(docToDestroy);
    } catch (error) {
      console.warn('[PDF] Lỗi khi destroy tài liệu cũ (vẫn tiếp tục):', error);
    }
  }

  state.docId = null;
  state.docName = '';
  state.currentPage = 0;
  state.totalPages = 0;
  state.pageLabel = '';
  state.zoom = DEFAULT_ZOOM;
  lastSavedDocId = null;
  lastSavedPage = 0;
  lastSavedZoom = 0;
  fileNameEl.textContent = 'Chưa chọn file';
  readerStageHostEl.hidden = true;
  readerStageHostEl.replaceChildren();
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

let animeWallpaper = null;
const themeController = initThemeToggle(themeToggleBtn, {
  onChange: () => {
    animeWallpaper?.onThemeChanged();
  },
});

let lastSavedDocs = [];
let homePaneSwipe = null;

function setHomeSection(nextSection, { resetScroll = false } = {}) {
  const canUseHabits = isAndroid && Boolean(libraryGoalsSectionEl);
  let target = nextSection;
  if (target === 'habits' && !canUseHabits) {
    target = 'library';
  }
  if (target !== 'wallpaper' && target !== 'library' && target !== 'habits') {
    target = 'library';
  }

  state.homeSection = target;

  const isStandby = target === 'wallpaper';
  const isHabits = target === 'habits';

  // Đóng tooltip biểu đồ khi chuyển khỏi phần Thói quen đọc
  if (!isHabits) {
    goalsView?.hideTooltip?.();
  }

  if (libraryHeaderTitleEl) {
    libraryHeaderTitleEl.textContent = isHabits ? 'Thói quen đọc' : 'Thư viện sách';
  }
  if (storageUsageEl) {
    storageUsageEl.hidden = isHabits;
  }
  if (libraryAddBtn) {
    libraryAddBtn.hidden = isHabits;
  }

  if (homeTabLibraryBtn) {
    const active = target === 'library';
    homeTabLibraryBtn.classList.toggle('is-active', active);
    homeTabLibraryBtn.setAttribute('aria-selected', String(active));
  }
  if (homeTabHabitsBtn) {
    const active = isHabits;
    homeTabHabitsBtn.classList.toggle('is-active', active);
    homeTabHabitsBtn.setAttribute('aria-selected', String(active));
  }
  if (libraryPanesTrackEl) {
    libraryPanesTrackEl.classList.toggle('is-habits-active', isHabits);
  }
  if (libraryPaneLibraryEl) {
    libraryPaneLibraryEl.setAttribute('aria-hidden', String(isStandby || isHabits));
  }
  if (libraryPaneHabitsEl && canUseHabits) {
    libraryPaneHabitsEl.setAttribute('aria-hidden', String(isStandby || !isHabits));
  }

  if (resetScroll && target === 'library' && libraryPaneLibraryEl) {
    libraryPaneLibraryEl.scrollTop = 0;
  }
  if (resetScroll && target === 'habits' && libraryPaneHabitsEl) {
    libraryPaneHabitsEl.scrollTop = 0;
  }

  animeWallpaper?.setStandby(isStandby);

  if (isHabits && state.screen === 'library' && goalsView) {
    const latestBook = getLatestOpenedBook(lastSavedDocs);
    void goalsView.refresh({ latestOpenedBook: latestBook });
  }
}

animeWallpaper = createAnimeWallpaper({
  screenEl: libraryScreenEl,
  layerEl: libraryWallpaperLayerEl,
  canvasEl: libraryWallpaperCanvasEl,
  fallbackImgEl: libraryWallpaperFallbackEl,
  heroEl: libraryHeroEl,
  workspaceEl: libraryWorkspaceEl,
  enterBtnEl: libraryHeroScrollBtn,
  clockTimeEl: wallpaperClockTimeEl,
  clockDateEl: wallpaperClockDateEl,
  modeToggleBtn: wallpaperModeBtn,
  modeToggleLabelEl: wallpaperModeLabelEl,
  getTheme: () => themeController.getTheme(),
  onEnterWorkspace: () => {
    setHomeSection('library', { resetScroll: true });
  },
});

wallpaperHomeBtn?.addEventListener('click', () => {
  setHomeSection('wallpaper');
});

homeTabLibraryBtn?.addEventListener('click', () => {
  setHomeSection('library');
});

homeTabHabitsBtn?.addEventListener('click', () => {
  setHomeSection('habits');
});

// Vuốt ngang giữa Phần 2 (Thư viện) và Phần 3 (Thói quen đọc) trên Android
if (isAndroid && libraryContentEl) {
  libraryContentEl.addEventListener('pointerdown', (event) => {
    if (state.screen !== 'library' || state.homeSection === 'wallpaper') {
      homePaneSwipe = null;
      return;
    }
    if (event.button !== undefined && event.button !== 0) {
      homePaneSwipe = null;
      return;
    }
    // Bỏ qua vùng bản đồ nhiệt và điều khiển nhập liệu để không cản cuộn ngang biểu đồ
    if (
      event.target instanceof Element &&
      event.target.closest('.heatmap-scroll, input, button, label, select, textarea, a')
    ) {
      homePaneSwipe = null;
      return;
    }
    homePaneSwipe = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      triggered: false,
    };
  });

  libraryContentEl.addEventListener('pointermove', (event) => {
    if (!homePaneSwipe || homePaneSwipe.pointerId !== event.pointerId || homePaneSwipe.triggered) {
      return;
    }
    const dx = event.clientX - homePaneSwipe.startX;
    const dy = event.clientY - homePaneSwipe.startY;
    if (Math.abs(dx) >= 64 && Math.abs(dx) > Math.abs(dy) * 1.45) {
      homePaneSwipe.triggered = true;
      if (dx < 0 && state.homeSection === 'library') {
        setHomeSection('habits');
      } else if (dx > 0 && state.homeSection === 'habits') {
        setHomeSection('library');
      }
    }
  });

  const clearHomePaneSwipe = (event) => {
    if (homePaneSwipe && homePaneSwipe.pointerId === event.pointerId) {
      homePaneSwipe = null;
    }
  };
  libraryContentEl.addEventListener('pointerup', clearHomePaneSwipe);
  libraryContentEl.addEventListener('pointercancel', clearHomePaneSwipe);
}

function showLibraryScreen() {
  state.screen = 'library';
  modeMenu.close();
  document.body.classList.remove('reader-chrome-hidden');
  readerScreenEl.hidden = true;
  libraryScreenEl.hidden = false;
  animeWallpaper.setScreenActive(true);
  setHomeSection(state.homeSection);
}

function showReaderScreen() {
  state.screen = 'reader';
  animeWallpaper.setScreenActive(false);
  goalsView?.hideTooltip?.();
  libraryView.revokeCoverUrls();
  libraryScreenEl.hidden = true;
  readerScreenEl.hidden = false;
  syncModeClasses();
  // Trên Android: mặc định ẩn thanh công cụ và nút chế độ đọc khi mở sách để tối ưu không gian đọc
  if (isAndroid) {
    setReaderChromeVisible(false);
  }
  readingTracker?.markReaderEntered();
}

async function refreshLibrary() {
  try {
    const [docs, storageEstimate] = await Promise.all([getAllDocs(), getStorageEstimate()]);
    lastSavedDocs = docs;
    if (state.screen === 'library') {
      libraryView.render({ docs, storageEstimate });
      if (isAndroid && goalsView) {
        const latestBook = getLatestOpenedBook(docs);
        await goalsView.refresh({ latestOpenedBook: latestBook });
      }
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
  emptyStateEl.hidden = false;
  readerStageHostEl.hidden = true;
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
    state.pageLabel = `${state.currentPage} / ${state.totalPages}`;
    // Trên Android, khi mở sách luôn đưa về mức 100% (vừa khít màn hình); trên web giữ zoom đã lưu
    state.zoom = isAndroid ? DEFAULT_ZOOM : Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, savedZoom));
    lastOrientationIsLandscape = window.innerWidth > window.innerHeight;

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
    await openActiveMode(loadId, { page: state.currentPage, zoom: state.zoom });
  } catch (error) {
    if (isStaleLoad()) {
      return;
    }
    await resetDocument();
    if (!isStaleLoad()) {
      setReaderChromeVisible(true);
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
    await readingTracker?.flush();
    await saveReadingProgressNow();
    activeLoadId += 1;
    modeMenu.close();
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

zoomOutBtn.addEventListener('click', () => {
  if (!state.pdfDocument || state.zoom <= MIN_ZOOM || !activeModeController) {
    return;
  }
  state.zoom = Math.max(MIN_ZOOM, Math.round((state.zoom - ZOOM_STEP) * 100) / 100);
  scheduleSaveReadingProgress();
  void activeModeController.relayout({ zoom: state.zoom });
});

zoomInBtn.addEventListener('click', () => {
  if (!state.pdfDocument || state.zoom >= MAX_ZOOM || !activeModeController) {
    return;
  }
  state.zoom = Math.min(MAX_ZOOM, Math.round((state.zoom + ZOOM_STEP) * 100) / 100);
  scheduleSaveReadingProgress();
  void activeModeController.relayout({ zoom: state.zoom });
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
      saveFile: platform.saveFile,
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

    const result = await exportBackupToJson(allWords, { saveFile: platform.saveFile });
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
      activeModeController?.refreshHighlights();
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

// Phím tắt Escape để đóng hộp thoại/menu; phím W để đóng/mở bảng từ khi đang đọc sách
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (goalsView?.isGoalDialogOpen()) {
      event.preventDefault();
      goalsView.closeGoalDialog();
      return;
    }
    if (libraryView.isDeleteDialogOpen()) {
      event.preventDefault();
      libraryView.closeDeleteDialog();
      return;
    }
    if (modeMenu.isOpen()) {
      event.preventDefault();
      modeMenu.close();
      return;
    }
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
    return;
  }
  // Phím mũi tên trái/phải để lật trang khi đang đọc
  if (state.screen === 'reader' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    if (!state.pdfDocument || !activeModeController) {
      return;
    }
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    if (typeof activeModeController.stepPage === 'function') {
      void activeModeController.stepPage(delta);
    } else {
      activeModeController.flipBy?.(delta);
    }
  }
});

// Lưu ngay vị trí đang đọc và thời gian đọc khi tab bị ẩn hoặc app rời nền
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    animeWallpaper.setAppVisible(false);
    void saveReadingProgressNow();
    void readingTracker?.flush();
  } else {
    animeWallpaper.setAppVisible(true);
    if (isAndroid && state.screen === 'library' && goalsView) {
      void readingTracker?.flush().then(() => refreshLibrary());
    }
  }
});
window.addEventListener('pagehide', () => {
  animeWallpaper.setAppVisible(false);
  void saveReadingProgressNow();
  void readingTracker?.flush();
});
platform.onPause(() => {
  animeWallpaper.setAppVisible(false);
  readingTracker?.onAppPause();
  return saveReadingProgressNow();
});
platform.onResume(() => {
  animeWallpaper.setAppVisible(true);
  readingTracker?.onAppResume();
  if (isAndroid && state.screen === 'library' && goalsView) {
    void (readingTracker?.flush() ?? Promise.resolve()).then(() => refreshLibrary());
  }
});

// Dàn lại trang khi xoay ngang/dọc hoặc thay đổi kích thước khung xem (bỏ qua khi bàn phím ảo đang mở)
function scheduleOrientationRedraw({ force = false } = {}) {
  if (!state.pdfDocument || !activeModeController) {
    return;
  }

  const nextIsLandscape = window.innerWidth > window.innerHeight;
  const orientationChanged = isAndroid && (force || nextIsLandscape !== lastOrientationIsLandscape);

  if (isEditableTarget(document.activeElement)) {
    pendingRedrawAfterBlur = true;
    if (orientationChanged) {
      pendingOrientationReset = true;
    }
    return;
  }

  if (orientationChanged) {
    pendingOrientationReset = true;
  }

  if (orientationRedrawTimerId !== null) {
    clearTimeout(orientationRedrawTimerId);
  }

  orientationRedrawTimerId = setTimeout(() => {
    orientationRedrawTimerId = null;
    if (!state.pdfDocument || !activeModeController || isEditableTarget(document.activeElement)) {
      if (isEditableTarget(document.activeElement)) {
        pendingRedrawAfterBlur = true;
      }
      return;
    }

    const currentIsLandscape = window.innerWidth > window.innerHeight;
    const shouldResetZoom =
      isAndroid && (pendingOrientationReset || currentIsLandscape !== lastOrientationIsLandscape);
    pendingOrientationReset = false;

    const nextWidth = getAvailableViewerWidth();
    const nextHeight = getAvailableViewerHeight();
    if (
      !force &&
      !shouldResetZoom &&
      Math.abs(nextWidth - lastViewerWidth) <= 1 &&
      Math.abs(nextHeight - lastViewerHeight) <= 1
    ) {
      return;
    }

    lastOrientationIsLandscape = currentIsLandscape;
    lastViewerWidth = nextWidth;
    lastViewerHeight = nextHeight;

    if (shouldResetZoom) {
      state.zoom = DEFAULT_ZOOM;
      scheduleSaveReadingProgress();
    }

    if (isAndroid && isReaderChromeVisible) {
      syncReaderToolbarHeight();
    }

    requestAnimationFrame(() => {
      if (state.pdfDocument && activeModeController && !isEditableTarget(document.activeElement)) {
        void activeModeController.relayout({
          zoom: state.zoom,
          force,
          resetScroll: shouldResetZoom,
        });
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
  focusOutTimerId = setTimeout(() => {
    focusOutTimerId = null;
    const activeEl = document.activeElement;
    const stillEditingWordPanel =
      isEditableTarget(activeEl) && wordPanelEl.contains(activeEl);
    document.body.classList.toggle('word-panel-editing', stillEditingWordPanel);
    if (!isEditableTarget(activeEl)) {
      document.body.classList.remove('keyboard-open');
      if (pendingRedrawAfterBlur) {
        const forceReset = pendingOrientationReset;
        pendingRedrawAfterBlur = false;
        scheduleOrientationRedraw({ force: forceReset });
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

// Khởi tạo tính năng Mục tiêu đọc, bảng thống kê & nhắc giờ đọc (CHỈ chạy trên Android)
if (isAndroid && libraryGoalsSectionEl) {
  libraryGoalsSectionEl.hidden = false;
  if (libraryPaneHabitsEl) {
    libraryPaneHabitsEl.hidden = false;
  }
  if (librarySectionTabsEl) {
    librarySectionTabsEl.hidden = false;
  }
  if (libraryPanesTrackEl) {
    libraryPanesTrackEl.classList.add('has-habits-pane');
  }

  readingTracker = createReadingTracker({
    isReaderActive: () => state.screen === 'reader' && Boolean(state.pdfDocument),
    getGoalMinutes: () => cachedGoalMinutes,
  });
  readingTracker.start();

  goalsView = createGoalsView({
    arcProgressEl: document.getElementById('goals-arc-progress'),
    checkBadgeEl: document.getElementById('goals-check-badge'),
    minutesEl: document.getElementById('goals-minutes'),
    goalMetaEl: document.getElementById('goals-meta'),
    editGoalBtn: document.getElementById('goals-edit-btn'),
    continueBtn: document.getElementById('goals-continue-btn'),
    continueBookNameEl: document.getElementById('goals-continue-book-name'),
    weekRowEl: document.getElementById('goals-week-row'),
    streakTextEl: document.getElementById('goals-streak-text'),
    recordTextEl: document.getElementById('goals-record-text'),
    chartsContainerEl: document.getElementById('reading-charts-container'),
    reminderToggleBtn: document.getElementById('goals-reminder-toggle-btn'),
    reminderTimeInput: document.getElementById('goals-reminder-time-input'),
    reminderStatusEl: document.getElementById('goals-reminder-status'),
    reminderPermissionBtn: document.getElementById('goals-reminder-permission-btn'),
    reminderExactAlarmBtn: document.getElementById('goals-reminder-exact-btn'),
    goalDialogEl: document.getElementById('goal-edit-dialog'),
    goalInputEl: document.getElementById('goal-minutes-input'),
    goalPresetContainerEl: document.getElementById('goal-preset-buttons'),
    goalErrorEl: document.getElementById('goal-edit-error'),
    goalSaveBtn: document.getElementById('goal-save-btn'),
    goalCancelBtn: document.getElementById('goal-cancel-btn'),
    onContinueReading: (doc) => {
      void openBookFromLibrary(doc);
    },
    onGoalChanged: (nextGoalMinutes) => {
      cachedGoalMinutes = nextGoalMinutes;
    },
  });

  void Promise.all([
    getAppSetting('readingGoal', { goalMinutes: DEFAULT_GOAL_MINUTES }),
    getAppSetting('readingReminder', DEFAULT_REMINDER_SETTINGS),
  ])
    .then(([savedGoal, savedReminder]) => {
      if (typeof savedGoal?.goalMinutes === 'number' && savedGoal.goalMinutes >= 1) {
        cachedGoalMinutes = Math.round(savedGoal.goalMinutes);
      }
      return reconcileDailyReminderOnStart(savedReminder);
    })
    .catch((error) => {
      console.warn('[Goals] Không thể khởi tạo mục tiêu/nhắc giờ:', error);
    });

  void registerReminderTapListener(() => {
    // Chạm thông báo thì mở app (làm mới số liệu nếu đang ở trang chủ)
    if (state.screen === 'library' && goalsView) {
      void refreshLibrary();
    }
  });

  // Chạm vùng giữa màn hình (30–70% ngang) hoặc gạt xuống từ 1/3 trên để hiện thanh công cụ
  viewerContainerEl.addEventListener('pointerdown', (event) => {
    chromePointerIds.add(event.pointerId);
    if (chromePointerIds.size > 1 || (event.button !== undefined && event.button !== 0)) {
      chromeGesture = null;
      return;
    }
    const rect = viewerContainerEl.getBoundingClientRect();
    const relY = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 1;
    chromeGesture = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: Date.now(),
      blocked: isChromeToggleBlocked(),
      wasMenuOpen: modeMenu.isOpen(),
      inTopZone: relY <= 0.34,
      movedTooFarForTap: false,
      triggeredSwipe: false,
    };
  });

  window.addEventListener('pointermove', (event) => {
    if (!chromeGesture || chromeGesture.pointerId !== event.pointerId) {
      return;
    }
    if (chromePointerIds.size > 1 || chromeGesture.blocked || chromeGesture.wasMenuOpen) {
      chromeGesture = null;
      return;
    }
    const dx = event.clientX - chromeGesture.startX;
    const dy = event.clientY - chromeGesture.startY;
    if (Math.hypot(dx, dy) > 12) {
      chromeGesture.movedTooFarForTap = true;
    }
    if (
      !chromeGesture.triggeredSwipe &&
      chromeGesture.inTopZone &&
      Math.abs(dy) >= 36 &&
      Math.abs(dy) > Math.abs(dx) * 1.4
    ) {
      if (dy > 0 && !isReaderChromeVisible) {
        chromeGesture.triggeredSwipe = true;
        setReaderChromeVisible(true);
      } else if (dy < 0 && isReaderChromeVisible) {
        chromeGesture.triggeredSwipe = true;
        setReaderChromeVisible(false);
      }
    }
  });

  window.addEventListener('pointerup', (event) => {
    chromePointerIds.delete(event.pointerId);
    if (!chromeGesture || chromeGesture.pointerId !== event.pointerId) {
      return;
    }
    const current = chromeGesture;
    chromeGesture = null;
    if (
      current.blocked ||
      current.wasMenuOpen ||
      current.triggeredSwipe ||
      current.movedTooFarForTap ||
      chromePointerIds.size > 0
    ) {
      return;
    }
    const elapsed = Date.now() - current.startTime;
    const dx = event.clientX - current.startX;
    const dy = event.clientY - current.startY;
    if (elapsed > 280 || Math.hypot(dx, dy) > 12) {
      return;
    }
    const rect = viewerContainerEl.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const relX = (event.clientX - rect.left) / rect.width;
    if (relX >= 0.3 && relX <= 0.7) {
      setReaderChromeVisible(!isReaderChromeVisible);
    }
  });

  window.addEventListener('pointercancel', (event) => {
    chromePointerIds.delete(event.pointerId);
    if (chromeGesture?.pointerId === event.pointerId) {
      chromeGesture = null;
    }
  });
}

wordPanelEl.hidden = !state.isWordPanelOpen;
toggleWordPanelBtn.setAttribute('aria-expanded', String(state.isWordPanelOpen));
renderWordListForCurrentDoc();
updateToolbar();
showLibraryScreen();
void refreshLibrary();
void requestPersistentStorage();
platform.onBack({
  isDialogOpen: () => libraryView.isDeleteDialogOpen() || Boolean(goalsView?.isGoalDialogOpen()),
  closeDialog: () => {
    if (goalsView?.isGoalDialogOpen()) {
      goalsView.closeGoalDialog();
      return;
    }
    libraryView.closeDeleteDialog();
  },
  isModeMenuOpen: () => modeMenu.isOpen(),
  closeModeMenu: () => modeMenu.close(),
  isWordPanelOpen: () => state.isWordPanelOpen,
  closeWordPanel: () => setWordPanelOpen(false),
  isReaderOpen: () => state.screen === 'reader',
  goToLibrary: () => returnToLibrary(),
});

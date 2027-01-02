import './app/app.css';
import {
  createDefaultWordStorage,
  createPdfReader,
  getStorageEstimate,
  requestPersistentStorage,
} from './core/index.js';
import {
  deleteBook,
  getAllDocs,
  getBookFile,
  getDoc,
  getAppSetting,
  updateDocProgress,
} from './app/db.js';
import { loadPlatform } from './platform/index.js';
import { formatImportSummary, importPdfFiles } from './app/library/importBooks.js';
import { createLibraryView, getLatestOpenedBook } from './app/library/libraryView.js';
import { createGoalsView } from './app/goals/goalsView.js';
import { DEFAULT_GOAL_MINUTES } from './app/goals/goalStats.js';
import { createReadingTracker } from './app/goals/readingTracker.js';
import {
  DEFAULT_REMINDER_SETTINGS,
  reconcileDailyReminderOnStart,
  registerReminderTapListener,
} from './app/goals/readingReminder.js';
import { initThemeToggle } from './app/theme.js';
import { createAnimeWallpaper } from './app/wallpaper/animeWallpaper.js';

const SAVE_PROGRESS_DEBOUNCE_MS = 400;
const MODE_STORAGE_KEY = 'pdf-reader-mode';
const VALID_MODES = new Set(['single', 'spread', 'continuous']);

function loadSavedReaderMode() {
  try {
    const raw = window.localStorage?.getItem(MODE_STORAGE_KEY);
    if (raw && VALID_MODES.has(raw)) {
      return raw;
    }
  } catch {
    // Bỏ qua lỗi khi WebView/trình duyệt chặn localStorage
  }
  return 'single';
}

function saveReaderMode(mode) {
  if (!VALID_MODES.has(mode)) {
    return;
  }
  try {
    window.localStorage?.setItem(MODE_STORAGE_KEY, mode);
  } catch {
    // Bỏ qua lỗi khi không ghi được localStorage
  }
}

const platform = await loadPlatform();
const isAndroid = platform.isAndroid;
platform.applyPlatformClass();

const libraryScreenEl = document.getElementById('library-screen');
const libraryWallpaperLayerEl = document.getElementById('library-wallpaper-layer');
const libraryWallpaperCanvasEl = document.getElementById('library-wallpaper-canvas');
const libraryWallpaperFallbackEl = document.getElementById('library-wallpaper-fallback');
const libraryHeroEl = document.getElementById('library-hero');
const libraryWorkspaceEl = document.getElementById('library-workspace');
const libraryHeaderEl = document.getElementById('library-header');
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
const toastMessageEl = document.getElementById('toast-message');

const state = {
  screen: 'library',
  homeSection: 'wallpaper', // 'wallpaper' | 'library' | 'habits'
  docId: null,
  currentPage: 0,
  zoom: 1.0,
  isImporting: false,
  isLoading: false,
};

let readingTracker = null;
let goalsView = null;
let cachedGoalMinutes = DEFAULT_GOAL_MINUTES;
let toastTimerId = null;
let saveProgressTimerId = null;
let lastSavedDocId = null;
let lastSavedPage = 0;
let lastSavedZoom = 0;
let isReturningToLibrary = false;
let lastSavedDocs = [];
let homePaneSwipe = null;
let homeSectionChangedAt = 0;
let activeLoadId = 0;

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

function clearSaveProgressTimer() {
  if (saveProgressTimerId !== null) {
    clearTimeout(saveProgressTimerId);
    saveProgressTimerId = null;
  }
}

async function saveReadingProgressNow() {
  clearSaveProgressTimer();

  const docId = state.docId;
  const page = state.currentPage;
  const zoom = state.zoom;
  if (!docId || page < 1) {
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
  if (!state.docId) {
    return;
  }
  clearSaveProgressTimer();
  saveProgressTimerId = setTimeout(() => {
    saveProgressTimerId = null;
    void saveReadingProgressNow();
  }, SAVE_PROGRESS_DEBOUNCE_MS);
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
        await reader.close();
        state.docId = null;
        state.currentPage = 0;
        lastSavedDocId = null;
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

const appWorkerSrc = new URL(
  'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

// Vỏ ứng dụng chỉ giao tiếp với lõi trình đọc qua API createPdfReader()
const reader = createPdfReader(readerScreenEl, {
  platform,
  storage: createDefaultWordStorage(),
  workerSrc: appWorkerSrc,
  features: platform.features,
  initialMode: loadSavedReaderMode(),
  backButtonLabel: '← Thư viện',
  onBack: () => {
    void returnToLibrary();
  },
  onModeChange: (nextMode) => {
    saveReaderMode(nextMode);
  },
  onPageChange: ({ page, zoom }) => {
    state.currentPage = page;
    if (typeof zoom === 'number') {
      state.zoom = zoom;
    }
    scheduleSaveReadingProgress();
  },
  onZoomChange: ({ zoom, page }) => {
    state.zoom = zoom;
    if (page >= 1) {
      state.currentPage = page;
    }
    scheduleSaveReadingProgress();
  },
  onActivity: () => {
    readingTracker?.recordActivity?.();
  },
  isExternalDialogOpen: () =>
    libraryView.isDeleteDialogOpen() || Boolean(goalsView?.isGoalDialogOpen()),
});

let animeWallpaper = null;
const themeController = initThemeToggle(themeToggleBtn, {
  onChange: (nextTheme) => {
    reader.setTheme(nextTheme);
    animeWallpaper?.onThemeChanged();
  },
});
reader.setTheme(themeController.getTheme());

function setHomeSection(nextSection, { resetScroll = false } = {}) {
  const canUseHabits = platform.features.habits && Boolean(libraryGoalsSectionEl);
  let target = nextSection;
  if (target === 'habits' && !canUseHabits) {
    target = 'library';
  }
  if (target !== 'wallpaper' && target !== 'library' && target !== 'habits') {
    target = 'library';
  }

  if (state.homeSection !== target) {
    homeSectionChangedAt = performance.now();
  }
  state.homeSection = target;

  const isStandby = target === 'wallpaper';
  const isHabits = target === 'habits';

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
  clockTimeEl: wallpaperClockTimeEl,
  clockDateEl: wallpaperClockDateEl,
  modeToggleBtn: wallpaperModeBtn,
  modeToggleLabelEl: wallpaperModeLabelEl,
  getTheme: () => themeController.getTheme(),
  onEnterWorkspace: () => {
    setHomeSection('library', { resetScroll: true });
  },
});

// Quay về Màn hình chờ bằng cách kéo/vuốt xuống khi đang ở đỉnh Thư viện, Thói quen đọc hoặc trên Header
// (hỗ trợ cả cảm ứng Android, chuột web và trackpad MacBook có quán tính)
function isHomeGestureBlocked(target) {
  if (libraryView.isDeleteDialogOpen() || Boolean(goalsView?.isGoalDialogOpen())) {
    return true;
  }
  if (target instanceof Element) {
    return Boolean(target.closest('.heatmap-scroll, input, button, label, select, textarea, a'));
  }
  return false;
}

function normalizeWheelPx(event, refHeight) {
  if (event.deltaMode === 1) {
    return event.deltaY * 24;
  }
  if (event.deltaMode === 2) {
    return event.deltaY * (refHeight || window.innerHeight || 600);
  }
  return event.deltaY;
}

function bindPullDownToStandby(paneEl, sectionName, { isHeader = false } = {}) {
  if (!paneEl) {
    return;
  }

  let atTopSince = paneEl.scrollTop <= 1 ? 0 : null;
  let touchState = null;
  let wheelAccum = 0;
  let wheelResetTimer = null;

  const resetWheel = () => {
    wheelAccum = 0;
    if (wheelResetTimer !== null) {
      clearTimeout(wheelResetTimer);
      wheelResetTimer = null;
    }
  };

  if (!isHeader) {
    paneEl.addEventListener(
      'scroll',
      () => {
        if (paneEl.scrollTop <= 1) {
          if (atTopSince === null) {
            atTopSince = performance.now();
          }
        } else {
          atTopSince = null;
          resetWheel();
        }
      },
      { passive: true }
    );
  }

  const canHandle = () =>
    state.screen === 'library' &&
    state.homeSection !== 'wallpaper' &&
    (isHeader || state.homeSection === sectionName);

  paneEl.addEventListener(
    'touchstart',
    (event) => {
      if (!canHandle() || event.touches.length !== 1 || isHomeGestureBlocked(event.target)) {
        touchState = null;
        return;
      }
      if (!isHeader && paneEl.scrollTop > 1) {
        touchState = null;
        return;
      }
      const touch = event.touches[0];
      touchState = {
        startX: touch.clientX,
        startY: touch.clientY,
        triggered: false,
      };
    },
    { passive: true }
  );

  paneEl.addEventListener(
    'touchmove',
    (event) => {
      if (!touchState || touchState.triggered || event.touches.length !== 1) {
        return;
      }
      if (!isHeader && paneEl.scrollTop > 1) {
        touchState = null;
        return;
      }
      const touch = event.touches[0];
      const dx = touch.clientX - touchState.startX;
      const dy = touch.clientY - touchState.startY;
      // Chỉ quay về Màn hình chờ khi kéo xuống rõ ràng tại đỉnh; kéo lên vẫn cuộn xem nội dung bình thường
      const minPull = isHeader ? 52 : 76;
      if (dy >= minPull && dy > Math.abs(dx) * 1.45) {
        touchState.triggered = true;
        resetWheel();
        setHomeSection('wallpaper');
      }
    },
    { passive: true }
  );

  const clearTouch = () => {
    touchState = null;
  };
  paneEl.addEventListener('touchend', clearTouch, { passive: true });
  paneEl.addEventListener('touchcancel', clearTouch, { passive: true });

  paneEl.addEventListener(
    'wheel',
    (event) => {
      if (!canHandle() || event.ctrlKey || isHomeGestureBlocked(event.target)) {
        return;
      }
      // Cooldown tránh quán tính trackpad MacBook vừa vào Thư viện đã bật ngược về Màn hình chờ
      if (performance.now() - homeSectionChangedAt < 500) {
        resetWheel();
        return;
      }
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) {
        return;
      }
      const deltaY = normalizeWheelPx(event, paneEl.clientHeight);
      if (deltaY >= 0) {
        resetWheel();
        return;
      }
      if (!isHeader) {
        if (paneEl.scrollTop > 1) {
          atTopSince = null;
          resetWheel();
          return;
        }
        // Chờ 260ms sau khi cuộn từ dưới lên chạm đỉnh để bỏ qua quán tính trackpad MacBook
        if (atTopSince === null || performance.now() - atTopSince < 260) {
          resetWheel();
          return;
        }
      }

      wheelAccum += Math.abs(deltaY);
      if (wheelResetTimer !== null) {
        clearTimeout(wheelResetTimer);
      }
      wheelResetTimer = setTimeout(() => {
        wheelAccum = 0;
        wheelResetTimer = null;
      }, 220);

      const threshold = isHeader ? 80 : 120;
      if (wheelAccum >= threshold) {
        resetWheel();
        setHomeSection('wallpaper');
      }
    },
    { passive: true }
  );
}

bindPullDownToStandby(libraryHeaderEl, null, { isHeader: true });
bindPullDownToStandby(libraryPaneLibraryEl, 'library');
bindPullDownToStandby(libraryPaneHabitsEl, 'habits');

homeTabLibraryBtn?.addEventListener('click', () => {
  setHomeSection('library');
});

homeTabHabitsBtn?.addEventListener('click', () => {
  setHomeSection('habits');
});

// Vuốt ngang giữa Phần 2 (Thư viện) và Phần 3 (Thói quen đọc) trên Android
if (platform.features.habits && libraryContentEl) {
  libraryContentEl.addEventListener('pointerdown', (event) => {
    if (state.screen !== 'library' || state.homeSection === 'wallpaper') {
      homePaneSwipe = null;
      return;
    }
    if (event.button !== undefined && event.button !== 0) {
      homePaneSwipe = null;
      return;
    }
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
  readingTracker?.markReaderEntered();
}

async function refreshLibrary() {
  try {
    const [docs, storageEstimate] = await Promise.all([getAllDocs(), getStorageEstimate()]);
    lastSavedDocs = docs;
    if (state.screen === 'library') {
      libraryView.render({ docs, storageEstimate });
      if (platform.features.habits && goalsView) {
        const latestBook = getLatestOpenedBook(docs);
        await goalsView.refresh({ latestOpenedBook: latestBook });
      }
    }
  } catch (error) {
    console.error('[Library] Lỗi khi tải danh sách sách:', error);
    libraryView.showStatus('Không thể tải danh sách sách từ IndexedDB.', 'error');
  }
}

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

  try {
    const [latestDoc, blob] = await Promise.all([getDoc(doc.docId), getBookFile(doc.docId)]);
    if (isStaleLoad()) {
      return;
    }

    if (!blob) {
      await reader.open(null, { docId: doc.docId, docName: doc.name });
      return;
    }

    const docName = (latestDoc?.name || doc.name || 'Không tên').normalize('NFC');
    const savedPage = latestDoc?.lastPage ?? doc.lastPage ?? 1;
    const savedZoom = latestDoc?.zoom ?? doc.zoom ?? 1.0;

    state.docId = doc.docId;
    state.currentPage = Math.max(1, savedPage);
    state.zoom = isAndroid ? 1.0 : savedZoom;
    lastSavedDocId = doc.docId;
    lastSavedPage = state.currentPage;
    lastSavedZoom = state.zoom;

    updateDocProgress(doc.docId, {
      lastPage: state.currentPage,
      zoom: state.zoom,
      lastOpenedAt: Date.now(),
    }).catch((error) => {
      console.warn('[Progress] Không thể cập nhật thời điểm mở sách:', error);
    });

    await reader.open(blob, {
      docId: doc.docId,
      docName,
      initialPage: savedPage,
      initialZoom: savedZoom,
    });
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
    await reader.close();
    state.docId = null;
    state.currentPage = 0;
    lastSavedDocId = null;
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

// Phím tắt Escape cho hộp thoại ở vỏ ứng dụng (hộp thoại/menu/phím đọc do lõi xử lý)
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
    }
  }
});

platform.onPause(() => {
  animeWallpaper.setAppVisible(false);
  readingTracker?.onAppPause();
  void readingTracker?.flush();
  return saveReadingProgressNow();
});

platform.onResume(() => {
  animeWallpaper.setAppVisible(true);
  readingTracker?.onAppResume();
  if (platform.features.habits && state.screen === 'library' && goalsView) {
    void (readingTracker?.flush() ?? Promise.resolve()).then(() => refreshLibrary());
  }
});

// Khởi tạo tính năng Mục tiêu đọc, bảng thống kê & nhắc giờ đọc (CHỈ chạy trên Android)
if (platform.features.habits && libraryGoalsSectionEl) {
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
    isReaderActive: () => state.screen === 'reader' && Boolean(state.docId),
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
      if (platform.features.reminders) {
        return reconcileDailyReminderOnStart(savedReminder);
      }
      return undefined;
    })
    .catch((error) => {
      console.warn('[Goals] Không thể khởi tạo mục tiêu/nhắc giờ:', error);
    });

  if (platform.features.reminders) {
    void registerReminderTapListener(() => {
      if (state.screen === 'library' && goalsView) {
        void refreshLibrary();
      }
    });
  }
}

showLibraryScreen();
void refreshLibrary();
void requestPersistentStorage();

platform.onBack({
  onBack: () => {
    if (goalsView?.isGoalDialogOpen()) {
      goalsView.closeGoalDialog();
      return true;
    }
    if (libraryView.isDeleteDialogOpen()) {
      libraryView.closeDeleteDialog();
      return true;
    }
    if (reader.handleBack()) {
      return true;
    }
    if (state.screen === 'reader') {
      void returnToLibrary();
      return true;
    }
    return false;
  },
});

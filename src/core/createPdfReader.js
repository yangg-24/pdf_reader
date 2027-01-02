import { initPdfWorker } from './pdf/pdfWorker.js';
import { cancelActivePdfLoad, loadPdfFromBlob } from './pdf/pdfLoader.js';
import { disposeAllSelectionLayers } from './pdf/pdfPageRenderer.js';
import { createPinchZoomController } from './pdf/pinchZoom.js';
import { createSingleMode } from './reader/singleMode.js';
import { createContinuousMode } from './reader/continuousMode.js';
import { createSpreadMode } from './reader/spreadMode.js';
import { createModeMenu } from './reader/modeMenu.js';
import { createDefaultWordStorage } from './storage/wordDb.js';
import { createWordStore } from './word/store.js';
import {
  exportBackupToJson,
  parseAndValidateBackupFile,
  planBackupMerge,
} from './word/backup.js';
import { exportWordsToExcel } from './word/exportExcel.js';
import { createSelectionController } from './word/selection.js';
import { createWordList } from './word/wordList.js';

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3.0;
const ZOOM_STEP = 0.25;
const DEFAULT_ZOOM = 1.0;
const VALID_MODES = new Set(['single', 'spread', 'continuous']);

let activeReaderCount = 0;

function isEditableTarget(target) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
}

function createEl(tag, className, attrs = {}) {
  const el = document.createElement(tag);
  if (className) {
    el.className = className;
  }
  for (const [key, value] of Object.entries(attrs)) {
    if (value === true) {
      el.setAttribute(key, '');
    } else if (value !== false && value !== undefined && value !== null) {
      el.setAttribute(key, String(value));
    }
  }
  return el;
}

// Giải phóng tài liệu PDF cũ qua destroy()/loadingTask.destroy()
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

// Xây dựng toàn bộ DOM của trình đọc bên trong .pdfr-root (không tìm kiếm trên toàn document)
function buildReaderDom(showBackButton, backButtonLabel) {
  const rootEl = createEl('div', 'pdfr-root', {
    role: 'region',
    'aria-label': 'Trình đọc PDF',
  });

  const toolbarEl = createEl('header', 'toolbar');
  const leftGroup = createEl('div', 'toolbar-group');
  const backBtn = showBackButton
    ? createEl('button', 'back-to-library-btn', { type: 'button' })
    : null;
  if (backBtn) {
    backBtn.textContent = backButtonLabel;
    leftGroup.append(backBtn);
  }
  const fileNameEl = createEl('span', 'file-name');
  fileNameEl.textContent = 'Chưa chọn file';
  leftGroup.append(fileNameEl);

  const centerGroup = createEl('div', 'toolbar-group');
  const zoomOutBtn = createEl('button', '', {
    type: 'button',
    'aria-label': 'Thu nhỏ',
    disabled: true,
  });
  zoomOutBtn.textContent = '−';
  const zoomIndicatorEl = createEl('span', 'indicator');
  zoomIndicatorEl.textContent = '100%';
  const zoomInBtn = createEl('button', '', {
    type: 'button',
    'aria-label': 'Phóng to',
    disabled: true,
  });
  zoomInBtn.textContent = '+';
  centerGroup.append(zoomOutBtn, zoomIndicatorEl, zoomInBtn);

  const rightGroup = createEl('div', 'toolbar-group');
  const toggleWordPanelBtn = createEl('button', 'toggle-word-panel-btn', {
    type: 'button',
    'aria-expanded': 'false',
  });
  toggleWordPanelBtn.textContent = 'Bảng từ (0)';
  rightGroup.append(toggleWordPanelBtn);

  toolbarEl.append(leftGroup, centerGroup, rightGroup);

  const statusBannerEl = createEl('div', 'status-banner', { role: 'status', hidden: true });

  const workspaceEl = createEl('div', 'workspace');
  const viewerContainerEl = createEl('div', 'viewer-container');
  const emptyStateEl = createEl('p', 'empty-state');
  emptyStateEl.textContent = 'Chưa mở file PDF.';
  const readerStageHostEl = createEl('div', 'reader-stage-host', { hidden: true });
  viewerContainerEl.append(emptyStateEl, readerStageHostEl);

  const wordPanelEl = createEl('aside', 'word-panel', {
    'aria-label': 'Danh sách từ đã đánh dấu',
    hidden: true,
  });
  const wordPanelHeader = createEl('div', 'word-panel-header');
  const wordPanelTitle = createEl('h2', 'word-panel-title');
  const wordCountEl = createEl('span');
  wordCountEl.textContent = '0';
  wordPanelTitle.append('Từ đã đánh dấu (', wordCountEl, ')');

  const wordPanelHeaderActions = createEl('div', 'word-panel-header-actions');
  const exportExcelBtn = createEl('button', 'export-excel-btn', { type: 'button' });
  exportExcelBtn.textContent = 'Xuất Excel';
  const closeWordPanelBtn = createEl('button', 'word-panel-close-btn', {
    type: 'button',
    'aria-label': 'Đóng bảng từ',
    title: 'Đóng (W)',
  });
  closeWordPanelBtn.textContent = '×';
  wordPanelHeaderActions.append(exportExcelBtn, closeWordPanelBtn);
  wordPanelHeader.append(wordPanelTitle, wordPanelHeaderActions);

  const wordPanelTools = createEl('div', 'word-panel-tools');
  const backupActions = createEl('div', 'word-panel-backup-actions');
  const backupJsonBtn = createEl('button', 'word-panel-secondary-btn', { type: 'button' });
  backupJsonBtn.textContent = 'Sao lưu';
  const restoreJsonBtn = createEl('button', 'word-panel-secondary-btn', { type: 'button' });
  restoreJsonBtn.textContent = 'Khôi phục';
  const restoreJsonInput = createEl('input', '', {
    type: 'file',
    accept: '.json,application/json',
    hidden: true,
  });
  backupActions.append(backupJsonBtn, restoreJsonBtn, restoreJsonInput);
  wordPanelTools.append(backupActions);

  const wordListEmptyEl = createEl('p', 'word-list-empty');
  wordListEmptyEl.textContent = 'Bôi đen một từ trong PDF để thêm vào danh sách.';
  const wordListEl = createEl('ul', 'word-list');
  wordPanelEl.append(wordPanelHeader, wordPanelTools, wordListEmptyEl, wordListEl);

  workspaceEl.append(viewerContainerEl, wordPanelEl);

  const addWordBarEl = createEl('div', 'add-word-bar', { hidden: true });
  const addWordPreviewEl = createEl('span', 'add-word-preview');
  const addWordBtnEl = createEl('button', 'add-word-btn', { type: 'button' });
  addWordBtnEl.textContent = 'Thêm vào bảng';
  addWordBarEl.append(addWordPreviewEl, addWordBtnEl);

  const toastMessageEl = createEl('div', 'toast-message', {
    role: 'status',
    'aria-live': 'polite',
    hidden: true,
  });

  // Hộp thoại xác nhận khôi phục JSON nằm hoàn toàn trong .pdfr-root
  const confirmDialogEl = createEl('div', 'dialog-backdrop', {
    role: 'dialog',
    'aria-modal': 'true',
    hidden: true,
  });
  const confirmBoxEl = createEl('div', 'dialog-box');
  const confirmTitleEl = createEl('h2', 'dialog-title');
  confirmTitleEl.textContent = 'Khôi phục dữ liệu';
  const confirmMessageEl = createEl('p', 'dialog-message');
  const confirmActionsEl = createEl('div', 'dialog-actions');
  const confirmOkBtn = createEl('button', 'dialog-btn dialog-btn--primary', { type: 'button' });
  confirmOkBtn.textContent = 'Tiếp tục khôi phục';
  const confirmCancelBtn = createEl('button', 'dialog-btn dialog-btn--cancel', { type: 'button' });
  confirmCancelBtn.textContent = 'Hủy';
  confirmActionsEl.append(confirmOkBtn, confirmCancelBtn);
  confirmBoxEl.append(confirmTitleEl, confirmMessageEl, confirmActionsEl);
  confirmDialogEl.append(confirmBoxEl);

  rootEl.append(toolbarEl, statusBannerEl, workspaceEl, addWordBarEl, toastMessageEl, confirmDialogEl);

  return {
    rootEl,
    toolbarEl,
    backBtn,
    fileNameEl,
    zoomOutBtn,
    zoomInBtn,
    zoomIndicatorEl,
    toggleWordPanelBtn,
    statusBannerEl,
    viewerContainerEl,
    emptyStateEl,
    readerStageHostEl,
    wordPanelEl,
    exportExcelBtn,
    closeWordPanelBtn,
    backupJsonBtn,
    restoreJsonBtn,
    restoreJsonInput,
    wordListEmptyEl,
    wordListEl,
    wordCountEl,
    addWordBarEl,
    addWordPreviewEl,
    addWordBtnEl,
    toastMessageEl,
    confirmDialogEl,
    confirmMessageEl,
    confirmOkBtn,
    confirmCancelBtn,
  };
}

// Khởi tạo trình đọc PDF độc lập bên trong container; trả về API điều khiển & destroy()
export function createPdfReader(
  container,
  {
    platform = null,
    storage = null,
    assetBaseUrl = '',
    workerSrc = '',
    features = null,
    initialMode = 'single',
    showBackButton,
    backButtonLabel = '← Thư viện',
    onBack,
    onPageChange,
    onZoomChange,
    onModeChange,
    onWordAdd,
    onWordChange,
    onActivity,
    onError,
    isExternalDialogOpen,
  } = {}
) {
  if (!(container instanceof HTMLElement)) {
    throw new Error('createPdfReader yêu cầu một phần tử DOM container hợp lệ.');
  }

  const resolvedFeatures = {
    fitContainer: Boolean(features?.fitContainer ?? platform?.features?.fitContainer),
    fullscreenChrome: Boolean(features?.fullscreenChrome ?? platform?.features?.fullscreenChrome),
    spreadFastFlip: Boolean(features?.spreadFastFlip ?? platform?.features?.spreadFastFlip),
    isAndroid: Boolean(features?.isAndroid ?? platform?.isAndroid),
  };

  const resolvedShowBackButton =
    typeof onBack === 'function' ? showBackButton !== false : Boolean(showBackButton);

  const resolvedStorage = storage ?? createDefaultWordStorage();
  const saveFile = typeof platform?.saveFile === 'function' ? platform.saveFile : null;

  initPdfWorker(assetBaseUrl, workerSrc);
  activeReaderCount += 1;

  const dom = buildReaderDom(resolvedShowBackButton, backButtonLabel);
  if (resolvedFeatures.isAndroid) {
    dom.rootEl.classList.add('is-android');
  }
  if (resolvedFeatures.fullscreenChrome) {
    dom.rootEl.classList.add('is-fullscreen-chrome');
  }
  container.append(dom.rootEl);

  const state = {
    mode: VALID_MODES.has(initialMode) ? initialMode : 'single',
    pdfDocument: null,
    docId: null,
    docName: '',
    currentPage: 0,
    totalPages: 0,
    pageLabel: '',
    zoom: DEFAULT_ZOOM,
    isWordPanelOpen: false,
    isExporting: false,
    isBackingUp: false,
    isRestoring: false,
    persistenceWarning: '',
  };

  let isDestroyed = false;
  let activeModeController = null;
  let activeLoadId = 0;
  let toastTimerId = null;
  let orientationRedrawTimerId = null;
  let focusOutTimerId = null;
  let lastViewerWidth = 0;
  let lastViewerHeight = 0;
  let lastOrientationIsLandscape = typeof window !== 'undefined' ? window.innerWidth > window.innerHeight : false;
  let pendingRedrawAfterBlur = false;
  let pendingOrientationReset = false;
  let isChromeVisible = true;
  let chromeGesture = null;
  const chromePointerIds = new Set();
  let confirmResolver = null;
  let lastActivityEmitMs = 0;

  const listenerAC = new AbortController();
  const { signal } = listenerAC;

  const wordStore = createWordStore({
    storage: resolvedStorage,
    onPersistenceError: (message) => {
      state.persistenceWarning = message;
      showBanner(message, 'error');
      onError?.(new Error(message));
    },
  });

  function emitActivity() {
    if (!onActivity) {
      return;
    }
    const now = Date.now();
    if (now - lastActivityEmitMs < 250) {
      return;
    }
    lastActivityEmitMs = now;
    onActivity();
  }

  function showToast(message, durationMs = 1500) {
    if (isDestroyed) {
      return;
    }
    if (toastTimerId !== null) {
      clearTimeout(toastTimerId);
    }
    dom.toastMessageEl.textContent = message;
    dom.toastMessageEl.hidden = false;
    toastTimerId = setTimeout(() => {
      dom.toastMessageEl.hidden = true;
      toastTimerId = null;
    }, durationMs);
  }

  function showBanner(message, type = 'info') {
    if (isDestroyed) {
      return;
    }
    dom.statusBannerEl.textContent = message;
    dom.statusBannerEl.className = `status-banner status-banner--${type}`;
    dom.statusBannerEl.hidden = false;
  }

  function hideBanner() {
    if (state.persistenceWarning) {
      showBanner(state.persistenceWarning, 'error');
      return;
    }
    dom.statusBannerEl.hidden = true;
    dom.statusBannerEl.textContent = '';
  }

  function openConfirmDialog(message) {
    return new Promise((resolve) => {
      confirmResolver = resolve;
      dom.confirmMessageEl.textContent = message;
      dom.confirmDialogEl.hidden = false;
      dom.confirmCancelBtn.focus();
    });
  }

  function closeConfirmDialog(accepted = false) {
    if (dom.confirmDialogEl.hidden && !confirmResolver) {
      return;
    }
    dom.confirmDialogEl.hidden = true;
    const resolver = confirmResolver;
    confirmResolver = null;
    resolver?.(accepted);
  }

  function syncToolbarHeight() {
    if (!resolvedFeatures.fullscreenChrome) {
      return;
    }
    const height = Math.round(dom.toolbarEl.getBoundingClientRect().height);
    if (height > 0) {
      dom.rootEl.style.setProperty('--pdfr-reader-toolbar-height', `${height}px`);
    }
  }

  function setChromeVisible(visible) {
    if (!resolvedFeatures.fullscreenChrome) {
      return;
    }
    isChromeVisible = Boolean(visible);
    dom.rootEl.classList.toggle('is-chrome-hidden', !isChromeVisible);
    if (!isChromeVisible) {
      modeMenu.close();
    } else {
      syncToolbarHeight();
    }
  }

  function isAnyDialogOpen() {
    return !dom.confirmDialogEl.hidden || Boolean(isExternalDialogOpen?.());
  }

  function isChromeToggleBlocked() {
    if (
      !resolvedFeatures.fullscreenChrome ||
      !state.pdfDocument ||
      state.isWordPanelOpen ||
      !dom.addWordBarEl.hidden ||
      isAnyDialogOpen() ||
      isEditableTarget(document.activeElement)
    ) {
      return true;
    }
    const selection = window.getSelection();
    return Boolean(selection && !selection.isCollapsed && selection.toString().trim().length > 0);
  }

  function getAvailableViewerWidth() {
    const styles = window.getComputedStyle(dom.viewerContainerEl);
    const paddingLeft = Number.parseFloat(styles.paddingLeft) || 0;
    const paddingRight = Number.parseFloat(styles.paddingRight) || 0;
    return Math.max(0, dom.viewerContainerEl.clientWidth - paddingLeft - paddingRight);
  }

  function getAvailableViewerHeight() {
    const styles = window.getComputedStyle(dom.viewerContainerEl);
    const paddingTop = Number.parseFloat(styles.paddingTop) || 0;
    const paddingBottom = Number.parseFloat(styles.paddingBottom) || 0;
    return Math.max(0, dom.viewerContainerEl.clientHeight - paddingTop - paddingBottom);
  }

  function syncModeClasses() {
    dom.viewerContainerEl.classList.remove('mode-single', 'mode-spread', 'mode-continuous');
    dom.viewerContainerEl.classList.add(`mode-${state.mode}`);
  }

  function updateToolbar() {
    const hasDoc = Boolean(state.pdfDocument);
    syncModeClasses();
    dom.zoomIndicatorEl.textContent = `${Math.round(state.zoom * 100)}%`;
    dom.zoomOutBtn.disabled = !hasDoc || state.zoom <= MIN_ZOOM;
    dom.zoomInBtn.disabled = !hasDoc || state.zoom >= MAX_ZOOM;
    dom.viewerContainerEl.classList.toggle('is-zoomed', state.zoom > 1.01);
    if (hasDoc) {
      modeMenu.setPageLabel(state.pageLabel || `${state.currentPage} / ${state.totalPages}`);
    } else {
      modeMenu.setPageLabel('');
    }
  }

  const modeMenu = createModeMenu({
    containerEl: dom.rootEl,
    initialMode: state.mode,
    onSelectMode: (nextMode) => {
      void setMode(nextMode);
    },
  });

  function createModeController(mode) {
    const commonOptions = {
      viewerContainerEl: dom.readerStageHostEl,
      scrollContainerEl: dom.viewerContainerEl,
      getAvailableWidth: getAvailableViewerWidth,
      getAvailableHeight: getAvailableViewerHeight,
      fitContainer: resolvedFeatures.fitContainer,
      isAndroid: resolvedFeatures.spreadFastFlip,
      getEntriesByPage: (docId, page) => wordStore.getEntriesByPage(docId, page),
      isBlockedByKeyboard: () => isEditableTarget(document.activeElement),
      isAddWordVisible: () => !dom.addWordBarEl.hidden,
      isDialogOpen: isAnyDialogOpen,
      isModeMenuOpen: () => modeMenu.isOpen(),
      isWordPanelOpen: () => state.isWordPanelOpen,
      onPageChange: ({ page, totalPages, label }) => {
        state.currentPage = page;
        state.totalPages = totalPages;
        state.pageLabel = label || `${page} / ${totalPages}`;
        updateToolbar();
        emitActivity();
        onPageChange?.({
          docId: state.docId,
          page,
          totalPages,
          label: state.pageLabel,
          zoom: state.zoom,
        });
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
        onError?.(new Error(message));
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
        dom.emptyStateEl.hidden = true;
        dom.readerStageHostEl.hidden = false;
        updateToolbar();
      },
    };

    if (mode === 'continuous') {
      return createContinuousMode(commonOptions);
    }
    if (mode === 'spread') {
      return createSpreadMode(commonOptions);
    }
    return createSingleMode(commonOptions);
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
    if (isDestroyed || !state.pdfDocument || loadId !== activeLoadId) {
      return false;
    }
    await destroyActiveModeController();
    if (isDestroyed || !state.pdfDocument || loadId !== activeLoadId) {
      return false;
    }

    activeModeController = createModeController(state.mode);
    syncModeClasses();
    dom.emptyStateEl.hidden = true;
    dom.readerStageHostEl.hidden = false;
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

    if (isDestroyed || loadId !== activeLoadId) {
      return false;
    }
    updateToolbar();

    if (resolvedFeatures.fitContainer && opened) {
      requestAnimationFrame(() => {
        if (isDestroyed || loadId !== activeLoadId || !state.pdfDocument || !activeModeController) {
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

  function renderWordListForCurrentDoc() {
    const docEntries = wordStore.getEntriesByDoc(state.docId);
    wordList.render(docEntries);
    dom.toggleWordPanelBtn.textContent = `Bảng từ (${docEntries.length})`;
  }

  function setWordPanelOpen(nextOpen, { skipRender = false } = {}) {
    const isOpen = Boolean(nextOpen);
    if (state.isWordPanelOpen === isOpen) {
      return;
    }
    state.isWordPanelOpen = isOpen;
    dom.wordPanelEl.hidden = !isOpen;
    dom.toggleWordPanelBtn.setAttribute('aria-expanded', String(isOpen));
    if (resolvedFeatures.fullscreenChrome) {
      if (isOpen) {
        setChromeVisible(true);
      } else if (!skipRender) {
        setChromeVisible(false);
      }
    }

    if (!skipRender && state.pdfDocument && activeModeController) {
      requestAnimationFrame(() => {
        if (
          !isDestroyed &&
          state.pdfDocument &&
          activeModeController &&
          !isEditableTarget(document.activeElement)
        ) {
          lastViewerWidth = getAvailableViewerWidth();
          lastViewerHeight = getAvailableViewerHeight();
          void activeModeController.relayout({ zoom: state.zoom });
        }
      });
    }
  }

  const wordList = createWordList({
    listEl: dom.wordListEl,
    emptyEl: dom.wordListEmptyEl,
    countEl: dom.wordCountEl,
    onSelectEntry: (entry) => {
      if (!state.pdfDocument || entry.docId !== state.docId || !activeModeController) {
        return;
      }
      emitActivity();
      void activeModeController.goToPage(entry.page, { fromWordList: true });
    },
    onUpdateEntry: async (id, changes) => {
      const updated = await wordStore.updateEntry(id, changes);
      onWordChange?.(updated);
      return updated;
    },
    onDeleteEntry: async (entry) => {
      await wordStore.removeEntry(entry.id);
      renderWordListForCurrentDoc();
      activeModeController?.refreshHighlights();
      onWordChange?.({ deleted: true, entry });
    },
  });

  const selectionController = createSelectionController({
    viewerContainerEl: dom.viewerContainerEl,
    addBarEl: dom.addWordBarEl,
    addPreviewEl: dom.addWordPreviewEl,
    addButtonEl: dom.addWordBtnEl,
    getDocId: () => state.docId,
    getPageInfo: (pageNum) => activeModeController?.getPageInfo?.(pageNum) ?? null,
    onBarVisibilityChange: (visible) => {
      dom.rootEl.classList.toggle('is-add-word-visible', visible);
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
      emitActivity();
      onWordAdd?.(result.entry);
    },
    onValidationError: (message) => {
      showBanner(message, 'info');
    },
  });

  const pinchZoomController = createPinchZoomController({
    viewerContainerEl: dom.viewerContainerEl,
    getPageContainerEl: () => activeModeController?.getPinchTarget?.() ?? null,
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
    canPinch: () => Boolean(state.pdfDocument && !dom.readerStageHostEl.hidden && activeModeController),
    getZoom: () => state.zoom,
    onPinchStart: () => {
      selectionController.hideButton();
      activeModeController?.cancelGesture?.();
      emitActivity();
    },
    onPinchMove: (previewZoom) => {
      dom.zoomIndicatorEl.textContent = `${Math.round(previewZoom * 100)}%`;
    },
    onPinchEnd: ({ startZoom, finalZoom, anchor }) => {
      if (Math.abs(finalZoom - startZoom) < 0.005) {
        updateToolbar();
        return;
      }
      state.zoom = finalZoom;
      onZoomChange?.({ docId: state.docId, zoom: finalZoom, page: state.currentPage });
      void activeModeController?.relayout({ zoom: finalZoom, zoomAnchor: anchor });
    },
  });

  async function resetDocument() {
    pinchZoomController?.cancelPinch();
    selectionController.hideButton();
    modeMenu.close();
    closeConfirmDialog(false);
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
    dom.fileNameEl.textContent = 'Chưa chọn file';
    dom.readerStageHostEl.hidden = true;
    dom.readerStageHostEl.replaceChildren();
    dom.emptyStateEl.textContent = 'Đang chuẩn bị trang sách...';
    dom.emptyStateEl.hidden = false;
    renderWordListForCurrentDoc();
    updateToolbar();
  }

  async function open(blob, { docId, docName, initialPage = 1, initialZoom = DEFAULT_ZOOM } = {}) {
    if (isDestroyed) {
      return false;
    }

    const loadId = ++activeLoadId;
    const isStaleLoad = () => isDestroyed || loadId !== activeLoadId;

    dom.fileNameEl.textContent = docName || 'Đang mở...';
    dom.emptyStateEl.textContent = 'Đang mở sách...';
    dom.emptyStateEl.hidden = false;
    dom.readerStageHostEl.hidden = true;
    hideBanner();

    if (resolvedFeatures.fullscreenChrome) {
      setChromeVisible(false);
    }

    try {
      await resetDocument();
      if (isStaleLoad()) {
        return false;
      }

      if (!blob) {
        throw new Error('Không tìm thấy file PDF để mở.');
      }

      const loaded = await loadPdfFromBlob(blob, {
        isStale: isStaleLoad,
        assetBaseUrl,
      });
      if (!loaded || isStaleLoad()) {
        if (loaded?.pdfDocument) {
          await destroyPdfDocument(loaded.pdfDocument).catch(() => {});
        }
        return false;
      }

      const { pdfDocument, docId: computedDocId } = loaded;
      const resolvedDocId = docId || computedDocId;
      const resolvedDocName = String(docName || blob.name || 'Không tên').normalize('NFC');

      state.pdfDocument = pdfDocument;
      state.docId = resolvedDocId;
      state.docName = resolvedDocName;
      state.totalPages = pdfDocument.numPages;
      state.currentPage = Math.min(state.totalPages, Math.max(1, Number(initialPage) || 1));
      state.pageLabel = `${state.currentPage} / ${state.totalPages}`;
      state.zoom = resolvedFeatures.fitContainer
        ? DEFAULT_ZOOM
        : Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(initialZoom) || DEFAULT_ZOOM));

      dom.fileNameEl.textContent = resolvedDocName;
      lastOrientationIsLandscape = window.innerWidth > window.innerHeight;

      await wordStore.loadDoc(state.docId);
      if (isStaleLoad() || state.pdfDocument !== pdfDocument) {
        return false;
      }

      renderWordListForCurrentDoc();
      return await openActiveMode(loadId, { page: state.currentPage, zoom: state.zoom });
    } catch (error) {
      if (isStaleLoad()) {
        return false;
      }
      await resetDocument();
      if (!isStaleLoad()) {
        setChromeVisible(true);
        const message = error?.message || 'Không thể mở file PDF.';
        showBanner(message, 'error');
        dom.emptyStateEl.textContent = 'Không thể mở sách này.';
        onError?.(error instanceof Error ? error : new Error(message));
      }
      return false;
    }
  }

  async function close() {
    activeLoadId += 1;
    modeMenu.close();
    setWordPanelOpen(false, { skipRender: true });
    await resetDocument();
  }

  async function goToPage(page) {
    if (isDestroyed || !state.pdfDocument || !activeModeController) {
      return false;
    }
    const targetPage = Math.min(state.totalPages, Math.max(1, Math.round(Number(page) || 1)));
    emitActivity();
    return activeModeController.goToPage(targetPage);
  }

  async function setMode(nextMode) {
    if (!VALID_MODES.has(nextMode) || state.mode === nextMode) {
      return;
    }
    state.mode = nextMode;
    modeMenu.setMode(nextMode);
    syncModeClasses();
    onModeChange?.(nextMode);

    if (!state.pdfDocument) {
      updateToolbar();
      return;
    }

    const preservePage = state.currentPage || 1;
    const loadId = ++activeLoadId;
    selectionController.hideButton();
    hideBanner();
    await openActiveMode(loadId, { page: preservePage, zoom: state.zoom });
    if (resolvedFeatures.fullscreenChrome && !state.isWordPanelOpen) {
      setChromeVisible(false);
    }
  }

  async function setZoom(nextZoom) {
    if (isDestroyed || !state.pdfDocument || !activeModeController) {
      return state.zoom;
    }
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(Number(nextZoom) * 100) / 100));
    if (clamped === state.zoom) {
      return state.zoom;
    }
    state.zoom = clamped;
    onZoomChange?.({ docId: state.docId, zoom: state.zoom, page: state.currentPage });
    await activeModeController.relayout({ zoom: state.zoom });
    return state.zoom;
  }

  function scheduleOrientationRedraw({ force = false } = {}) {
    if (isDestroyed || !state.pdfDocument || !activeModeController) {
      return;
    }
    const nextIsLandscape = window.innerWidth > window.innerHeight;
    const orientationChanged =
      resolvedFeatures.fitContainer && (force || nextIsLandscape !== lastOrientationIsLandscape);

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
      if (isDestroyed || !state.pdfDocument || !activeModeController || isEditableTarget(document.activeElement)) {
        if (isEditableTarget(document.activeElement)) {
          pendingRedrawAfterBlur = true;
        }
        return;
      }

      const currentIsLandscape = window.innerWidth > window.innerHeight;
      const shouldResetZoom =
        resolvedFeatures.fitContainer && (pendingOrientationReset || currentIsLandscape !== lastOrientationIsLandscape);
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
        onZoomChange?.({ docId: state.docId, zoom: state.zoom, page: state.currentPage });
      }
      if (resolvedFeatures.fullscreenChrome && isChromeVisible) {
        syncToolbarHeight();
      }

      requestAnimationFrame(() => {
        if (!isDestroyed && state.pdfDocument && activeModeController && !isEditableTarget(document.activeElement)) {
          void activeModeController.relayout({
            zoom: state.zoom,
            force,
            resetScroll: shouldResetZoom,
          });
        }
      });
    }, 150);
  }

  function syncVisualViewportLayout() {
    if (isDestroyed) {
      return;
    }
    const visualViewport = window.visualViewport;
    if (!visualViewport) {
      return;
    }
    const keyboardInset = Math.max(
      0,
      window.innerHeight - visualViewport.height - visualViewport.offsetTop
    );
    const isKeyboardOpen =
      keyboardInset > 100 && isEditableTarget(document.activeElement) && dom.rootEl.contains(document.activeElement);
    dom.rootEl.classList.toggle('is-keyboard-open', isKeyboardOpen);

    const activeEl = document.activeElement;
    if (isEditableTarget(activeEl) && dom.wordPanelEl.contains(activeEl)) {
      requestAnimationFrame(() => {
        if (document.activeElement === activeEl) {
          activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      });
    }
  }

  // Gắn các listener của lõi qua AbortController để gỡ sạch trong destroy()
  dom.backBtn?.addEventListener('click', () => onBack?.(), { signal });
  dom.zoomOutBtn.addEventListener(
    'click',
    () => {
      if (!state.pdfDocument || state.zoom <= MIN_ZOOM) return;
      emitActivity();
      void setZoom(state.zoom - ZOOM_STEP);
    },
    { signal }
  );
  dom.zoomInBtn.addEventListener(
    'click',
    () => {
      if (!state.pdfDocument || state.zoom >= MAX_ZOOM) return;
      emitActivity();
      void setZoom(state.zoom + ZOOM_STEP);
    },
    { signal }
  );
  dom.toggleWordPanelBtn.addEventListener(
    'click',
    () => {
      emitActivity();
      setWordPanelOpen(!state.isWordPanelOpen);
    },
    { signal }
  );
  dom.closeWordPanelBtn.addEventListener(
    'click',
    () => setWordPanelOpen(false),
    { signal }
  );

  dom.confirmOkBtn.addEventListener('click', () => closeConfirmDialog(true), { signal });
  dom.confirmCancelBtn.addEventListener('click', () => closeConfirmDialog(false), { signal });

  dom.exportExcelBtn.addEventListener(
    'click',
    async () => {
      if (state.isExporting) return;
      const entries = wordStore.getEntriesByDoc(state.docId);
      if (!state.docId || entries.length === 0) {
        showBanner('Chưa có từ nào để xuất', 'info');
        return;
      }
      if (!saveFile) {
        showBanner('Chưa cấu hình chức năng lưu file (platform.saveFile).', 'error');
        return;
      }
      state.isExporting = true;
      dom.exportExcelBtn.disabled = true;
      dom.exportExcelBtn.textContent = 'Đang xuất...';
      try {
        const result = await exportWordsToExcel({
          entries,
          docName: state.docName || dom.fileNameEl.textContent,
          saveFile,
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
        onError?.(error);
      } finally {
        state.isExporting = false;
        dom.exportExcelBtn.disabled = false;
        dom.exportExcelBtn.textContent = 'Xuất Excel';
      }
    },
    { signal }
  );

  dom.backupJsonBtn.addEventListener(
    'click',
    async () => {
      if (state.isBackingUp || state.isRestoring) return;
      if (!saveFile) {
        showBanner('Chưa cấu hình chức năng lưu file (platform.saveFile).', 'error');
        return;
      }
      state.isBackingUp = true;
      dom.backupJsonBtn.disabled = true;
      dom.backupJsonBtn.textContent = 'Đang sao lưu...';
      try {
        const allWords = await resolvedStorage.getAllWords();
        if (allWords.length === 0) {
          showBanner('Chưa có từ nào trong dữ liệu để sao lưu.', 'info');
          return;
        }
        const result = await exportBackupToJson(allWords, { saveFile });
        hideBanner();
        if (result?.saved === false) {
          showBanner('Đã hủy chia sẻ file sao lưu.', 'info');
        } else {
          showToast(`Đã sao lưu ${result.count} từ`, 1500);
        }
      } catch (error) {
        console.error('[Backup] Lỗi khi sao lưu JSON:', error);
        showBanner(error?.message || 'Không thể sao lưu dữ liệu. Vui lòng thử lại.', 'error');
        onError?.(error);
      } finally {
        state.isBackingUp = false;
        dom.backupJsonBtn.disabled = false;
        dom.backupJsonBtn.textContent = 'Sao lưu';
      }
    },
    { signal }
  );

  dom.restoreJsonBtn.addEventListener(
    'click',
    () => {
      if (state.isBackingUp || state.isRestoring) return;
      dom.restoreJsonInput.click();
    },
    { signal }
  );

  dom.restoreJsonInput.addEventListener(
    'change',
    async (event) => {
      const file = event.target.files?.[0];
      dom.restoreJsonInput.value = '';
      if (!file) return;

      state.isRestoring = true;
      dom.restoreJsonBtn.disabled = true;
      dom.restoreJsonBtn.textContent = 'Đang kiểm tra...';
      try {
        const parsedBackup = await parseAndValidateBackupFile(file);
        const existingIds = await resolvedStorage.getAllWordIds();
        const { wordsToAdd, addedCount, skippedCount } = planBackupMerge(
          parsedBackup.words,
          existingIds
        );

        const confirmed = await openConfirmDialog(
          `Sẽ thêm ${addedCount} từ, bỏ qua ${skippedCount} từ đã có. Tiếp tục khôi phục?`
        );
        if (!confirmed) {
          showBanner('Đã hủy thao tác khôi phục dữ liệu.', 'info');
          return;
        }

        dom.restoreJsonBtn.textContent = 'Đang khôi phục...';
        const result = await resolvedStorage.addWordsIfMissing(wordsToAdd);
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
        onWordChange?.({ restored: true, addedCount: result.addedCount });
      } catch (error) {
        console.error('[Restore] Lỗi khi khôi phục JSON:', error);
        showBanner(error?.message || 'Không thể khôi phục từ file đã chọn.', 'error');
        onError?.(error);
      } finally {
        state.isRestoring = false;
        dom.restoreJsonBtn.disabled = false;
        dom.restoreJsonBtn.textContent = 'Khôi phục';
      }
    },
    { signal }
  );

  for (const evtName of ['pointerdown', 'wheel', 'keydown']) {
    dom.rootEl.addEventListener(evtName, emitActivity, { passive: true, signal });
  }
  dom.viewerContainerEl.addEventListener('scroll', emitActivity, { passive: true, signal });

  window.addEventListener(
    'keydown',
    (event) => {
      if (!state.pdfDocument && dom.confirmDialogEl.hidden) {
        return;
      }
      if (event.key === 'Escape') {
        if (!dom.confirmDialogEl.hidden) {
          event.preventDefault();
          closeConfirmDialog(false);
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
      if (event.key === 'w' || event.key === 'W') {
        event.preventDefault();
        setWordPanelOpen(!state.isWordPanelOpen);
        return;
      }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (!state.pdfDocument || !activeModeController) {
          return;
        }
        event.preventDefault();
        emitActivity();
        const delta = event.key === 'ArrowRight' ? 1 : -1;
        if (typeof activeModeController.stepPage === 'function') {
          void activeModeController.stepPage(delta);
        } else {
          activeModeController.flipBy?.(delta);
        }
      }
    },
    { signal }
  );

  dom.rootEl.addEventListener(
    'focusin',
    (event) => {
      if (focusOutTimerId !== null) {
        clearTimeout(focusOutTimerId);
        focusOutTimerId = null;
      }
      const isEditingWordPanel =
        isEditableTarget(event.target) && dom.wordPanelEl.contains(event.target);
      dom.rootEl.classList.toggle('is-word-panel-editing', isEditingWordPanel);
      syncVisualViewportLayout();
    },
    { signal }
  );

  dom.rootEl.addEventListener(
    'focusout',
    () => {
      if (focusOutTimerId !== null) {
        clearTimeout(focusOutTimerId);
      }
      focusOutTimerId = setTimeout(() => {
        focusOutTimerId = null;
        const activeEl = document.activeElement;
        const stillEditingWordPanel =
          isEditableTarget(activeEl) && dom.wordPanelEl.contains(activeEl);
        dom.rootEl.classList.toggle('is-word-panel-editing', stillEditingWordPanel);
        if (!isEditableTarget(activeEl)) {
          dom.rootEl.classList.remove('is-keyboard-open');
          if (pendingRedrawAfterBlur) {
            const forceReset = pendingOrientationReset;
            pendingRedrawAfterBlur = false;
            scheduleOrientationRedraw({ force: forceReset });
          }
        }
        syncVisualViewportLayout();
      }, 50);
    },
    { signal }
  );

  window.visualViewport?.addEventListener('resize', syncVisualViewportLayout, { signal });
  window.visualViewport?.addEventListener('scroll', syncVisualViewportLayout, { signal });
  window.addEventListener('orientationchange', () => scheduleOrientationRedraw({ force: true }), { signal });
  window.screen?.orientation?.addEventListener?.('change', () => scheduleOrientationRedraw({ force: true }), { signal });
  window.addEventListener('resize', () => scheduleOrientationRedraw({ force: false }), { signal });

  // Cử chỉ chạm giữa (30–70%) hoặc gạt từ 1/3 trên để ẩn/hiện thanh công cụ toàn màn hình (Android)
  if (resolvedFeatures.fullscreenChrome) {
    dom.viewerContainerEl.addEventListener(
      'pointerdown',
      (event) => {
        chromePointerIds.add(event.pointerId);
        if (chromePointerIds.size > 1 || (event.button !== undefined && event.button !== 0)) {
          chromeGesture = null;
          return;
        }
        const rect = dom.viewerContainerEl.getBoundingClientRect();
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
      },
      { signal }
    );

    window.addEventListener(
      'pointermove',
      (event) => {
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
          if (dy > 0 && !isChromeVisible) {
            chromeGesture.triggeredSwipe = true;
            setChromeVisible(true);
          } else if (dy < 0 && isChromeVisible) {
            chromeGesture.triggeredSwipe = true;
            setChromeVisible(false);
          }
        }
      },
      { signal }
    );

    window.addEventListener(
      'pointerup',
      (event) => {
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
        const rect = dom.viewerContainerEl.getBoundingClientRect();
        if (rect.width <= 0) {
          return;
        }
        const relX = (event.clientX - rect.left) / rect.width;
        if (relX >= 0.3 && relX <= 0.7) {
          setChromeVisible(!isChromeVisible);
        }
      },
      { signal }
    );

    window.addEventListener(
      'pointercancel',
      (event) => {
        chromePointerIds.delete(event.pointerId);
        if (chromeGesture?.pointerId === event.pointerId) {
          chromeGesture = null;
        }
      },
      { signal }
    );
  }

  function handleBack() {
    if (!dom.confirmDialogEl.hidden) {
      closeConfirmDialog(false);
      return true;
    }
    if (modeMenu.isOpen()) {
      modeMenu.close();
      return true;
    }
    if (state.isWordPanelOpen) {
      setWordPanelOpen(false);
      return true;
    }
    return false;
  }

  function setTheme(theme) {
    if (theme === 'dark' || theme === 'light') {
      dom.rootEl.setAttribute('data-theme', theme);
    } else {
      dom.rootEl.removeAttribute('data-theme');
    }
  }

  async function destroy() {
    if (isDestroyed) {
      return;
    }
    isDestroyed = true;
    activeLoadId += 1;

    if (toastTimerId !== null) {
      clearTimeout(toastTimerId);
      toastTimerId = null;
    }
    if (orientationRedrawTimerId !== null) {
      clearTimeout(orientationRedrawTimerId);
      orientationRedrawTimerId = null;
    }
    if (focusOutTimerId !== null) {
      clearTimeout(focusOutTimerId);
      focusOutTimerId = null;
    }

    closeConfirmDialog(false);
    listenerAC.abort();
    pinchZoomController.destroy();
    selectionController.destroy();
    modeMenu.destroy();

    await resetDocument();
    dom.rootEl.remove();

    activeReaderCount = Math.max(0, activeReaderCount - 1);
    if (activeReaderCount === 0) {
      disposeAllSelectionLayers();
    }
  }

  updateToolbar();

  return {
    open,
    close,
    goToPage,
    setMode,
    setZoom,
    getZoom: () => state.zoom,
    getPageCount: () => state.totalPages,
    getCurrentPage: () => state.currentPage,
    getMode: () => state.mode,
    handleBack,
    refreshLayout: (options = {}) => scheduleOrientationRedraw(options),
    setTheme,
    destroy,
  };
}

import { PageFlip } from 'page-flip';
import { PixelsPerInch } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { computePageViewport } from '../pdf/pdfPageRenderer.js';
import { createPageView } from './pageView.js';

// Tham số hiệu ứng lật trang (Android giảm thời gian để vuốt liên tiếp nhạy hơn)
const FLIP_DURATION_MS = 650;
const FLIP_DURATION_ANDROID_MS = 420;
const MAX_SHADOW_OPACITY = 0.3;

// Tham số cử chỉ chạm/vuốt
const EDGE_ZONE_RATIO = 0.15;
const TAP_MAX_DURATION_MS = 280;
const TAP_MAX_DISTANCE_PX = 12;
const SWIPE_START_DISTANCE_PX = 14;
const SWIPE_START_DISTANCE_ANDROID_PX = 8;
const SWIPE_HORIZONTAL_RATIO = 1.15;
const FAST_SWIPE_MAX_DURATION_MS = 260;
const FAST_SWIPE_MIN_DISTANCE_PX = 28;
const LONG_PRESS_CANCEL_MS = 380;
const MAX_SNAPSHOT_WIDTH_PX = 1400;
const SETTLE_REMOUNT_DELAY_MS = 80;

// Giữ riêng 2 instance PageFlip bền vững (1 trang dọc và 2 trang ngang) — KHÔNG gọi pageFlip.destroy()
// vì destroy() xóa gốc khỏi DOM và không gỡ listener resize khi useMouseEvents = false.
const flipPool = {
  single: null, // { stageEl, bookEl, instance, width, height, suppressEvents, onChangeState, onFlip }
  spread: null,
};

function getMaxSpreadIndex(totalPages) {
  if (totalPages <= 1) {
    return 0;
  }
  return Math.floor(totalPages / 2);
}

// Ghép cặp kiểu sách thật: trang 1 đứng riêng bên phải ([null, 1]), sau đó 2–3, 4–5...,
// trang cuối lẻ cặp đứng bên trái ([N, null]).
export function getSpreadForPage(pageNum, totalPages) {
  if (totalPages < 1) {
    return { spreadIndex: 0, left: null, right: null, anchorPage: 1, label: '0 / 0' };
  }
  const p = Math.min(Math.max(1, pageNum), totalPages);
  if (p === 1) {
    return {
      spreadIndex: 0,
      left: null,
      right: 1,
      anchorPage: 1,
      label: `1 / ${totalPages}`,
    };
  }
  const left = p % 2 === 0 ? p : p - 1;
  const right = left + 1 <= totalPages ? left + 1 : null;
  const spreadIndex = Math.floor(left / 2);
  return {
    spreadIndex,
    left,
    right,
    anchorPage: left,
    label: right ? `${left}–${right} / ${totalPages}` : `${left} / ${totalPages}`,
  };
}

export function getSpreadByIndex(spreadIndex, totalPages) {
  if (totalPages < 1) {
    return { spreadIndex: 0, left: null, right: null, anchorPage: 1, label: '0 / 0' };
  }
  const maxSpread = getMaxSpreadIndex(totalPages);
  const s = Math.min(Math.max(0, spreadIndex), maxSpread);
  if (s === 0) {
    return getSpreadForPage(1, totalPages);
  }
  return getSpreadForPage(s * 2, totalPages);
}

async function decodeImageUrl(url) {
  const img = new Image();
  img.decoding = 'sync';
  img.src = url;
  if (typeof img.decode === 'function') {
    try {
      await img.decode();
      return img;
    } catch {
      // Fallback nếu WebView không hỗ trợ decode promise
    }
  }
  await new Promise((resolve) => {
    if (img.complete) {
      resolve();
      return;
    }
    img.onload = resolve;
    img.onerror = resolve;
  });
  return img;
}

function canvasToImageEntry(canvas, width, height, scaleKey) {
  return new Promise((resolve) => {
    const finishWithUrl = async (url, isObjectUrl) => {
      try {
        const decodedImg = await decodeImageUrl(url);
        resolve({ url, width, height, scaleKey, isObjectUrl, decodedImg });
      } catch {
        if (isObjectUrl) {
          try {
            URL.revokeObjectURL(url);
          } catch {
            // Bỏ qua nếu đã thu hồi
          }
        }
        resolve(null);
      }
    };

    const fallbackDataUrl = () => {
      try {
        void finishWithUrl(canvas.toDataURL('image/jpeg', 0.9), false);
      } catch {
        resolve(null);
      }
    };

    if (typeof canvas.toBlob !== 'function') {
      fallbackDataUrl();
      return;
    }

    canvas.toBlob(
      (blob) => {
        if (!blob) {
          fallbackDataUrl();
          return;
        }
        void finishWithUrl(URL.createObjectURL(blob), true);
      },
      'image/jpeg',
      0.9
    );
  });
}

function revokeImageEntry(entry) {
  if (entry?.decodedImg) {
    entry.decodedImg.src = '';
    entry.decodedImg = null;
  }
  if (entry?.isObjectUrl && entry.url) {
    try {
      URL.revokeObjectURL(entry.url);
    } catch {
      // Bỏ qua
    }
  }
}

function getOrCreateFlipEntry(kind) {
  if (flipPool[kind]) {
    return flipPool[kind];
  }
  const stageEl = document.createElement('div');
  stageEl.className = `flip-stage flip-stage--${kind}`;
  stageEl.setAttribute('aria-hidden', 'true');

  const bookEl = document.createElement('div');
  bookEl.className = 'flip-book';
  stageEl.append(bookEl);

  const entry = {
    kind,
    stageEl,
    bookEl,
    instance: null,
    width: 0,
    height: 0,
    suppressEvents: false,
    onChangeState: null,
    onFlip: null,
  };
  flipPool[kind] = entry;
  return entry;
}

function syncPoolDimensions(poolEntry, slotWidth, slotHeight) {
  const isSpread = poolEntry.kind === 'spread';
  const bookTotalWidth = isSpread ? slotWidth * 2 : slotWidth;

  poolEntry.bookEl.style.width = `${bookTotalWidth}px`;
  poolEntry.bookEl.style.height = `${slotHeight}px`;
  poolEntry.bookEl.style.minWidth = `${bookTotalWidth}px`;
  poolEntry.bookEl.style.minHeight = `${slotHeight}px`;

  // Ép kích thước trực tiếp cho wrapper/block nội bộ của StPageFlip để boundsRect không bị lệch âm
  const wrapperEl = poolEntry.bookEl.querySelector('.stf__wrapper');
  if (wrapperEl) {
    wrapperEl.style.width = `${bookTotalWidth}px`;
    wrapperEl.style.height = `${slotHeight}px`;
  }
  const blockEl = poolEntry.bookEl.querySelector('.stf__block');
  if (blockEl) {
    blockEl.style.width = `${bookTotalWidth}px`;
    blockEl.style.height = `${slotHeight}px`;
  }
}

function forceValidBoundsRect(poolEntry, slotWidth, slotHeight) {
  const render = poolEntry.instance?.getRender?.();
  if (!render) {
    return;
  }
  const isSpread = poolEntry.kind === 'spread';
  render.update?.();
  const rect = render.boundsRect;
  if (isSpread) {
    if (
      !rect ||
      Math.abs(rect.left) > 1 ||
      Math.abs(rect.top) > 1 ||
      Math.abs(rect.pageWidth - slotWidth) > 1 ||
      Math.abs(rect.height - slotHeight) > 1
    ) {
      render.orientation = 'landscape';
      render.boundsRect = {
        left: 0,
        top: 0,
        width: slotWidth * 2,
        height: slotHeight,
        pageWidth: slotWidth,
      };
    }
  } else if (
    !rect ||
    Math.abs(rect.top) > 1 ||
    Math.abs(rect.pageWidth - slotWidth) > 1 ||
    Math.abs(rect.height - slotHeight) > 1
  ) {
    render.orientation = 'portrait';
    render.boundsRect = {
      left: -slotWidth,
      top: 0,
      width: slotWidth * 2,
      height: slotHeight,
      pageWidth: slotWidth,
    };
  }
}

function ensureFlipInstance(
  poolEntry,
  slotWidth,
  slotHeight,
  elements,
  startIndex,
  flipDurationMs = FLIP_DURATION_MS
) {
  const isSpread = poolEntry.kind === 'spread';
  syncPoolDimensions(poolEntry, slotWidth, slotHeight);

  const sizeChanged = poolEntry.width !== slotWidth || poolEntry.height !== slotHeight;
  poolEntry.width = slotWidth;
  poolEntry.height = slotHeight;

  poolEntry.suppressEvents = true;
  try {
    if (!poolEntry.instance) {
      const instance = new PageFlip(poolEntry.bookEl, {
        width: slotWidth,
        height: slotHeight,
        size: 'fixed',
        minWidth: slotWidth,
        maxWidth: slotWidth,
        minHeight: slotHeight,
        maxHeight: slotHeight,
        startPage: startIndex,
        usePortrait: !isSpread,
        showCover: false,
        autoSize: false,
        drawShadow: true,
        maxShadowOpacity: MAX_SHADOW_OPACITY,
        flippingTime: flipDurationMs,
        useMouseEvents: false,
        disableFlipByClick: false,
        showPageCorners: false,
        mobileScrollSupport: false,
      });

      instance.on('changeState', (event) => {
        if (!poolEntry.suppressEvents) {
          poolEntry.onChangeState?.(event);
        }
      });

      instance.on('flip', (event) => {
        if (!poolEntry.suppressEvents) {
          poolEntry.onFlip?.(event);
        }
      });

      poolEntry.instance = instance;
      instance.loadFromHTML(elements);
      syncPoolDimensions(poolEntry, slotWidth, slotHeight);
      forceValidBoundsRect(poolEntry, slotWidth, slotHeight);
    } else {
      const settings = poolEntry.instance.getSettings();
      if (sizeChanged) {
        settings.width = slotWidth;
        settings.height = slotHeight;
        settings.minWidth = slotWidth;
        settings.maxWidth = slotWidth;
        settings.minHeight = slotHeight;
        settings.maxHeight = slotHeight;
      }
      settings.flippingTime = flipDurationMs;
      poolEntry.instance.updateFromHtml(elements);
      syncPoolDimensions(poolEntry, slotWidth, slotHeight);
      forceValidBoundsRect(poolEntry, slotWidth, slotHeight);
      poolEntry.instance.turnToPage(startIndex);
    }
  } finally {
    poolEntry.suppressEvents = false;
  }
}

// Chế độ đọc 2 trang (luôn hiện 2 trang, kể cả khi cầm dọc màn hình)
export function createSpreadMode({
  viewerContainerEl,
  scrollContainerEl,
  getAvailableWidth,
  getAvailableHeight,
  fitContainer = false,
  isAndroid = false,
  getEntriesByPage,
  isBlockedByKeyboard,
  isAddWordVisible,
  isDialogOpen,
  onPageChange,
  onScanNotice,
  onRenderError,
  onBeforeRender,
  onAfterRender,
}) {
  let stageEl = null;
  let bookFrameEl = null;
  let leftHostEl = null;
  let rightHostEl = null;
  let leftView = null;
  let rightView = null;

  let pdfDocument = null;
  let docId = null;
  let totalPages = 0;
  let currentPage = 1; // Ở chế độ 2 trang, lưu theo trang nhỏ hơn của cặp
  let currentSpreadIndex = 0;
  let zoom = 1;
  let activeLoadId = 0;
  let renderSeq = 0;
  let isDestroyed = false;

  let useTwoPage = false;
  let baseSlotWidth = 0;
  let baseSlotHeight = 0;
  let slotWidth = 0;
  let slotHeight = 0;
  let currentScaleKey = '';

  let activePool = null;
  let currentWindowSlots = []; // mảng số trang (hoặc null cho ô trống)
  let mountedSlotIndex = -1;
  let mountedScaleKey = '';
  const mountedSlotImgs = new Map(); // pageNum -> HTMLImageElement đang gắn trong bookEl
  let settleRemountTimerId = null;
  let visualAnchorPage = 1;
  let lastRenderedAnchorPage = 1;
  let desiredAnchorPage = 1;
  let animTargetAnchorPage = null;
  let pendingRealAnchorPage = null;
  let isAnimating = false;
  let isRealRendering = false;
  let isPreparingFlip = false;
  let flipToken = 0;
  let preRenderSeq = 0;
  let preRenderTimerId = null;

  const flipDurationMs = isAndroid ? FLIP_DURATION_ANDROID_MS : FLIP_DURATION_MS;
  const swipeStartDistancePx = isAndroid ? SWIPE_START_DISTANCE_ANDROID_PX : SWIPE_START_DISTANCE_PX;
  const cacheSpreadRadius = isAndroid ? 2 : 1;

  // Lưu thống kê đo nhanh qua Chrome DevTools Console (window.__spreadFlipPerf)
  const perfStats = isAndroid
    ? (window.__spreadFlipPerf = window.__spreadFlipPerf || {
        flips: 0,
        lastDragStartMs: 0,
        lastRealRenderMs: 0,
        lastUpdateHtmlMs: 0,
        maxFrameGapMs: 0,
        swallowedPointers: 0,
        instantDrags: 0,
      })
    : null;
  let lastPerfRafId = null;

  function clearSettleRemountTimer() {
    if (settleRemountTimerId !== null) {
      clearTimeout(settleRemountTimerId);
      settleRemountTimerId = null;
    }
  }

  function startFrameGapProbe() {
    if (!perfStats || lastPerfRafId !== null) {
      return;
    }
    let lastTs = performance.now();
    const tick = (now) => {
      const gap = now - lastTs;
      lastTs = now;
      if (gap > perfStats.maxFrameGapMs) {
        perfStats.maxFrameGapMs = Math.round(gap * 10) / 10;
      }
      if (isAnimating && !isDestroyed) {
        lastPerfRafId = requestAnimationFrame(tick);
      } else {
        lastPerfRafId = null;
      }
    };
    lastPerfRafId = requestAnimationFrame(tick);
  }

  function updateMountedSlotImage(pageNum) {
    const imgEl = mountedSlotImgs.get(pageNum);
    if (!imgEl) {
      return;
    }
    const entry = imageCache.get(pageNum);
    if (entry && entry.scaleKey === currentScaleKey && imgEl.src !== entry.url) {
      imgEl.src = entry.url;
    }
  }

  const imageCache = new Map();
  const pendingImagePromises = new Map();
  const activePointerIds = new Set();
  let gesture = null;

  // Chế độ 2 trang luôn hiện 2 trang, kể cả khi cầm dọc
  function shouldUseTwoPage() {
    return true;
  }

  function makeScaleKey(w, h, twoPage) {
    return `${twoPage ? '2p' : '1p'}:${w}x${h}`;
  }

  function ensureStageDom() {
    if (stageEl) {
      return;
    }
    stageEl = document.createElement('div');
    stageEl.className = 'reader-mode-stage reader-spread-stage';

    bookFrameEl = document.createElement('div');
    bookFrameEl.className = 'spread-book-frame';

    leftHostEl = document.createElement('div');
    leftHostEl.className = 'spread-page-host spread-page-host--left';

    rightHostEl = document.createElement('div');
    rightHostEl.className = 'spread-page-host spread-page-host--right';

    leftView = createPageView({ className: 'spread-pdf-page' });
    rightView = createPageView({ className: 'spread-pdf-page' });

    leftHostEl.append(leftView.pageEl);
    rightHostEl.append(rightView.pageEl);
    bookFrameEl.append(leftHostEl, rightHostEl);
    stageEl.append(bookFrameEl);
    viewerContainerEl.append(stageEl);

    // Gắn cả 2 stage bền vững vào bookFrameEl (giữ ẩn bằng visibility thay vì display:none
    // để listener resize nội bộ của StPageFlip không đo offsetWidth/offsetHeight bằng 0)
    const singlePool = getOrCreateFlipEntry('single');
    const spreadPool = getOrCreateFlipEntry('spread');
    bookFrameEl.append(singlePool.stageEl, spreadPool.stageEl);
    singlePool.stageEl.classList.remove('is-active');
    spreadPool.stageEl.classList.remove('is-active');
    singlePool.stageEl.hidden = false;
    spreadPool.stageEl.hidden = false;
  }

  function bindPoolCallbacks(poolEntry) {
    poolEntry.onChangeState = (event) => {
      if (isDestroyed || activePool !== poolEntry) {
        return;
      }
      const stateVal = event?.data;
      if (stateVal === 'flipping' || stateVal === 'user_fold') {
        isAnimating = true;
      } else if (stateVal === 'read') {
        isAnimating = false;
        void handleAnimationSettled();
      }
    };

    poolEntry.onFlip = (event) => {
      if (isDestroyed || activePool !== poolEntry) {
        return;
      }
      const idx = event?.data;
      if (!Number.isInteger(idx) || idx < 0 || idx >= currentWindowSlots.length) {
        return;
      }
      let landedAnchor = null;
      if (useTwoPage) {
        const leftPage = currentWindowSlots[idx];
        const rightPage = currentWindowSlots[idx + 1] ?? null;
        const candidate = leftPage ?? rightPage;
        if (Number.isInteger(candidate) && candidate >= 1 && candidate <= totalPages) {
          landedAnchor = getSpreadForPage(candidate, totalPages).anchorPage;
        }
      } else {
        const pageNum = currentWindowSlots[idx];
        if (Number.isInteger(pageNum) && pageNum >= 1 && pageNum <= totalPages) {
          landedAnchor = pageNum;
        }
      }
      if (landedAnchor) {
        visualAnchorPage = landedAnchor;
        if (animTargetAnchorPage === null && landedAnchor !== lastRenderedAnchorPage) {
          desiredAnchorPage = landedAnchor;
          pendingRealAnchorPage = landedAnchor;
          commitAnchorPage(landedAnchor);
        }
      }
    };
  }

  function unbindPoolCallbacks() {
    if (flipPool.single) {
      flipPool.single.onChangeState = null;
      flipPool.single.onFlip = null;
    }
    if (flipPool.spread) {
      flipPool.spread.onChangeState = null;
      flipPool.spread.onFlip = null;
    }
  }

  function evictImagesOutside(keepPages) {
    for (const [pageNum, entry] of imageCache.entries()) {
      if (!keepPages.has(pageNum)) {
        imageCache.delete(pageNum);
        revokeImageEntry(entry);
      }
    }
  }

  function clearImageCache() {
    if (preRenderTimerId !== null) {
      clearTimeout(preRenderTimerId);
      preRenderTimerId = null;
    }
    preRenderSeq += 1;
    pendingImagePromises.clear();
    for (const entry of imageCache.values()) {
      revokeImageEntry(entry);
    }
    imageCache.clear();
  }

  function getNeighborPagesToKeep(anchorPage, extraPages = []) {
    const keep = new Set(extraPages.filter((p) => Number.isInteger(p) && p >= 1));
    if (useTwoPage) {
      const s = getSpreadForPage(anchorPage, totalPages).spreadIndex;
      const maxS = getMaxSpreadIndex(totalPages);
      for (
        let i = Math.max(0, s - cacheSpreadRadius);
        i <= Math.min(maxS, s + cacheSpreadRadius);
        i += 1
      ) {
        const sp = getSpreadByIndex(i, totalPages);
        if (sp.left) keep.add(sp.left);
        if (sp.right) keep.add(sp.right);
      }
    } else {
      if (anchorPage - 1 >= 1) keep.add(anchorPage - 1);
      keep.add(anchorPage);
      if (anchorPage + 1 <= totalPages) keep.add(anchorPage + 1);
    }
    return keep;
  }

  function hasReadyImage(pageNum) {
    if (pageNum === null) {
      return true;
    }
    const entry = imageCache.get(pageNum);
    return Boolean(entry && entry.scaleKey === currentScaleKey);
  }

  function createFlipSlotElement(pageNum) {
    const slot = document.createElement('div');
    slot.className = 'flip-page';
    if (pageNum === null) {
      slot.classList.add('flip-page--blank');
      return slot;
    }
    slot.dataset.flipPage = String(pageNum);
    const imgEl = document.createElement('img');
    imgEl.className = 'flip-page-img';
    imgEl.alt = '';
    imgEl.draggable = false;
    const entry = imageCache.get(pageNum);
    if (entry && entry.scaleKey === currentScaleKey) {
      imgEl.src = entry.url;
    }
    mountedSlotImgs.set(pageNum, imgEl);
    slot.append(imgEl);
    return slot;
  }

  function getFlipSlotWidth() {
    return isAndroid && baseSlotWidth > 0 ? baseSlotWidth : slotWidth;
  }

  function getFlipSlotHeight() {
    return isAndroid && baseSlotHeight > 0 ? baseSlotHeight : slotHeight;
  }

  // Giữ kích thước ảnh lật ổn định ở baseSlotWidth x baseSlotHeight trên Android
  // rồi scale CSS overlay theo zoom để lật trang luôn mượt kể cả khi đang phóng to.
  function syncFlipStageScale() {
    if (!activePool) {
      return;
    }
    const flipW = getFlipSlotWidth();
    const flipH = getFlipSlotHeight();
    if (!isAndroid || flipW <= 0 || flipH <= 0 || slotWidth <= 0 || slotHeight <= 0) {
      activePool.stageEl.style.width = '';
      activePool.stageEl.style.height = '';
      activePool.stageEl.style.transformOrigin = '';
      activePool.stageEl.style.transform = '';
      return;
    }
    const totalFlipW = useTwoPage ? flipW * 2 : flipW;
    const scaleX = slotWidth / flipW;
    const scaleY = slotHeight / flipH;
    activePool.stageEl.style.width = `${totalFlipW}px`;
    activePool.stageEl.style.height = `${flipH}px`;
    activePool.stageEl.style.transformOrigin = '0 0';
    activePool.stageEl.style.transform =
      Math.abs(scaleX - 1) > 0.001 || Math.abs(scaleY - 1) > 0.001
        ? `scale(${scaleX}, ${scaleY})`
        : '';
  }

  // Chụp nhanh canvas đang hiển thị (đặt giữa ô nền trắng đúng tỉ lệ, không kéo méo trang khác khổ)
  async function captureViewSnapshot(view, pageNum, scaleKey) {
    const flipW = getFlipSlotWidth();
    const flipH = getFlipSlotHeight();
    if (
      !view ||
      view.getPageNumber() !== pageNum ||
      !view.hasBitmap() ||
      view.isRendering() ||
      flipW <= 0 ||
      flipH <= 0
    ) {
      return null;
    }
    const existing = imageCache.get(pageNum);
    if (existing && existing.scaleKey === scaleKey) {
      return existing;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(1, Math.min(MAX_SNAPSHOT_WIDTH_PX, Math.round(flipW * dpr)));
    const targetH = Math.max(1, Math.round((targetW * flipH) / flipW));

    const offscreen = document.createElement('canvas');
    offscreen.width = targetW;
    offscreen.height = targetH;
    const ctx = offscreen.getContext('2d');
    if (!ctx) {
      return null;
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);

    // Vẽ canvas theo kiểu object-fit: contain ở chính giữa ô
    const srcW = view.canvasEl.width;
    const srcH = view.canvasEl.height;
    const ratio = Math.min(targetW / srcW, targetH / srcH);
    const drawW = srcW * ratio;
    const drawH = srcH * ratio;
    const drawX = (targetW - drawW) / 2;
    const drawY = (targetH - drawH) / 2;
    ctx.drawImage(view.canvasEl, drawX, drawY, drawW, drawH);

    const entry = await canvasToImageEntry(offscreen, flipW, flipH, scaleKey);
    offscreen.width = 0;
    offscreen.height = 0;
    if (!entry) {
      return null;
    }
    if (scaleKey !== currentScaleKey || isDestroyed) {
      revokeImageEntry(entry);
      return null;
    }
    const prev = imageCache.get(pageNum);
    if (prev && prev !== entry) {
      revokeImageEntry(prev);
    }
    imageCache.set(pageNum, entry);
    updateMountedSlotImage(pageNum);
    return entry;
  }

  // Dựng ảnh trang PDF ở nền vừa khít ô (slotWidth x slotHeight), giữ đúng tỉ lệ gốc
  async function ensurePageImage(
    pageNum,
    { expectedScaleKey = currentScaleKey, expectedSeq = preRenderSeq, allowWhenAnimating = false } = {}
  ) {
    if (pageNum === null || !pdfDocument || pageNum < 1 || pageNum > totalPages) {
      return null;
    }
    const existing = imageCache.get(pageNum);
    if (existing && existing.scaleKey === expectedScaleKey) {
      return existing;
    }
    const inFlightKey = `${pageNum}:${expectedScaleKey}`;
    if (pendingImagePromises.has(inFlightKey)) {
      return pendingImagePromises.get(inFlightKey);
    }

    const task = (async () => {
      try {
        const page = await pdfDocument.getPage(pageNum);
        if (
          isDestroyed ||
          (!allowWhenAnimating && isAnimating) ||
          expectedSeq !== preRenderSeq ||
          expectedScaleKey !== currentScaleKey ||
          pdfDocument.loadingTask?.destroyed
        ) {
          return null;
        }

        const flipW = getFlipSlotWidth();
        const flipH = getFlipSlotHeight();
        const vp = computePageViewport(page, PixelsPerInch.PDF_TO_CSS_UNITS, {
          zoom: 1,
          maxWidth: flipW,
          maxHeight: flipH,
          fitContainer,
        });
        if (vp.cssWidth <= 0 || vp.cssHeight <= 0) {
          return null;
        }

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const outW = Math.max(1, Math.min(MAX_SNAPSHOT_WIDTH_PX, Math.round(flipW * dpr)));
        const outH = Math.max(1, Math.round((outW * flipH) / flipW));
        const scaleFactor = outW / flipW;

        const offscreen = document.createElement('canvas');
        offscreen.width = outW;
        offscreen.height = outH;
        const ctx = offscreen.getContext('2d');
        if (!ctx) {
          return null;
        }

        const drawScale = vp.renderScale * scaleFactor;
        const fitVp = page.getViewport({ scale: drawScale });
        const offsetX = Math.round((outW - fitVp.width) / 2);
        const offsetY = Math.round((outH - fitVp.height) / 2);

        try {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, outW, outH);
          // Vẽ trực tiếp 1 canvas duy nhất với transform căn giữa (giảm 50% RAM & bỏ copy thừa)
          await page.render({
            canvasContext: ctx,
            viewport: fitVp,
            transform: offsetX !== 0 || offsetY !== 0 ? [1, 0, 0, 1, offsetX, offsetY] : null,
          }).promise;

          if (
            isDestroyed ||
            expectedSeq !== preRenderSeq ||
            expectedScaleKey !== currentScaleKey ||
            pdfDocument.loadingTask?.destroyed
          ) {
            return null;
          }

          const entry = await canvasToImageEntry(offscreen, flipW, flipH, expectedScaleKey);
          if (!entry) {
            return null;
          }
          if (isDestroyed || expectedSeq !== preRenderSeq || expectedScaleKey !== currentScaleKey) {
            revokeImageEntry(entry);
            return null;
          }
          const prev = imageCache.get(pageNum);
          if (prev && prev !== entry) {
            revokeImageEntry(prev);
          }
          imageCache.set(pageNum, entry);
          updateMountedSlotImage(pageNum);
          return entry;
        } finally {
          ctx.clearRect(0, 0, offscreen.width, offscreen.height);
          offscreen.width = 0;
          offscreen.height = 0;
        }
      } catch {
        return null;
      } finally {
        pendingImagePromises.delete(inFlightKey);
      }
    })();

    pendingImagePromises.set(inFlightKey, task);
    return task;
  }

  function schedulePreRenderNeighbors(anchorPage) {
    if (preRenderTimerId !== null) {
      clearTimeout(preRenderTimerId);
      preRenderTimerId = null;
    }
    if (isDestroyed || !pdfDocument || totalPages <= 1 || (!isAndroid && zoom > 1.01)) {
      return;
    }
    const seq = ++preRenderSeq;
    const scaleKey = currentScaleKey;
    const targets = [];

    if (useTwoPage) {
      const s = getSpreadForPage(anchorPage, totalPages).spreadIndex;
      const maxS = getMaxSpreadIndex(totalPages);
      for (let dist = 1; dist <= cacheSpreadRadius; dist += 1) {
        if (s + dist <= maxS) {
          const next = getSpreadByIndex(s + dist, totalPages);
          if (next.left) targets.push(next.left);
          if (next.right) targets.push(next.right);
        }
        if (s - dist >= 0) {
          const prev = getSpreadByIndex(s - dist, totalPages);
          if (prev.left) targets.push(prev.left);
          if (prev.right) targets.push(prev.right);
        }
      }
      const cur = getSpreadByIndex(s, totalPages);
      if (cur.right) targets.unshift(cur.right);
      if (cur.left) targets.unshift(cur.left);
    } else {
      targets.push(anchorPage);
      if (anchorPage + 1 <= totalPages) targets.push(anchorPage + 1);
      if (anchorPage - 1 >= 1) targets.push(anchorPage - 1);
    }

    preRenderTimerId = setTimeout(async () => {
      preRenderTimerId = null;
      for (const pageNum of targets) {
        if (
          isDestroyed ||
          seq !== preRenderSeq ||
          scaleKey !== currentScaleKey ||
          isAnimating ||
          isRealRendering ||
          isPreparingFlip
        ) {
          break;
        }
        await ensurePageImage(pageNum, { expectedScaleKey: scaleKey, expectedSeq: seq });
      }
    }, isAndroid ? 20 : 60);
  }

  function computeWindow(anchorPage) {
    if (useTwoPage) {
      const cur = getSpreadForPage(anchorPage, totalPages);
      const maxS = getMaxSpreadIndex(totalPages);
      const slots = [];
      if (cur.spreadIndex > 0) {
        const prev = getSpreadByIndex(cur.spreadIndex - 1, totalPages);
        slots.push(prev.left, prev.right);
      }
      const activeIndex = slots.length;
      slots.push(cur.left, cur.right);
      if (cur.spreadIndex < maxS) {
        const next = getSpreadByIndex(cur.spreadIndex + 1, totalPages);
        slots.push(next.left, next.right);
      }
      return { slots, activeIndex };
    }

    const slots = [];
    if (anchorPage > 1) slots.push(anchorPage - 1);
    const activeIndex = slots.length;
    slots.push(anchorPage);
    if (anchorPage < totalPages) slots.push(anchorPage + 1);
    return { slots, activeIndex };
  }

  function slotsMatch(a, b) {
    if (a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) {
        return false;
      }
    }
    return true;
  }

  function mountSlots(slots, activeIndex, { forceRebuild = false } = {}) {
    const flipW = getFlipSlotWidth();
    const flipH = getFlipSlotHeight();
    if (!activePool || flipW <= 0 || flipH <= 0 || slots.length < 2) {
      return;
    }
    syncFlipStageScale();
    // Trên Android, nếu các slot và kích thước đang khớp thì chỉ cập nhật ảnh tại chỗ và turnToPage
    // để tránh gọi updateFromHtml() rebuild lại toàn bộ DOM của PageFlip
    if (
      isAndroid &&
      !forceRebuild &&
      activePool.instance &&
      mountedScaleKey === currentScaleKey &&
      slotsMatch(currentWindowSlots, slots)
    ) {
      for (const p of slots) {
        if (p !== null) {
          updateMountedSlotImage(p);
        }
      }
      if (mountedSlotIndex !== activeIndex) {
        activePool.suppressEvents = true;
        try {
          activePool.instance.turnToPage(activeIndex);
        } finally {
          activePool.suppressEvents = false;
        }
        mountedSlotIndex = activeIndex;
      }
      return;
    }

    const t0 = perfStats ? performance.now() : 0;
    currentWindowSlots = slots;
    mountedSlotIndex = activeIndex;
    mountedScaleKey = currentScaleKey;
    mountedSlotImgs.clear();
    const elements = slots.map((p) => createFlipSlotElement(p));
    ensureFlipInstance(activePool, flipW, flipH, elements, activeIndex, flipDurationMs);
    if (perfStats) {
      perfStats.lastUpdateHtmlMs = Math.round((performance.now() - t0) * 10) / 10;
    }
  }

  function finishAnimationQuietly() {
    if (!activePool?.instance) {
      isAnimating = false;
      return;
    }
    activePool.suppressEvents = true;
    try {
      activePool.instance.getRender()?.finishAnimation();
    } catch {
      // Bỏ qua nếu không có animation đang chạy
    } finally {
      activePool.suppressEvents = false;
      isAnimating = false;
    }
  }

  function commitAnchorPage(anchorPage) {
    if (useTwoPage) {
      const spread = getSpreadForPage(anchorPage, totalPages);
      currentPage = spread.anchorPage;
      currentSpreadIndex = spread.spreadIndex;
      onPageChange?.({
        page: spread.anchorPage,
        totalPages,
        label: spread.label,
      });
    } else {
      currentPage = Math.min(Math.max(1, anchorPage), totalPages);
      currentSpreadIndex = getSpreadForPage(currentPage, totalPages).spreadIndex;
      onPageChange?.({
        page: currentPage,
        totalPages,
        label: `${currentPage} / ${totalPages}`,
      });
    }
  }

  function updateFlipOverlayVisibility(show) {
    if (!activePool) {
      return;
    }
    activePool.stageEl.classList.toggle('is-active', Boolean(show));
  }

  function switchActivePool(twoPage) {
    const targetPool = getOrCreateFlipEntry(twoPage ? 'spread' : 'single');
    const otherPool = getOrCreateFlipEntry(twoPage ? 'single' : 'spread');

    otherPool.stageEl.classList.remove('is-active');
    otherPool.stageEl.hidden = false;
    targetPool.stageEl.hidden = false;

    activePool = targetPool;
    bindPoolCallbacks(targetPool);
  }

  // Tính kích thước ô trang đồng nhất dựa trên trang hiện tại, vừa cả rộng lẫn cao khi zoom 100%
  async function computeSlotDimensions(anchorPage, twoPage, targetDoc) {
    const refPage = await targetDoc.getPage(anchorPage);
    const minDim = fitContainer ? 1 : 200;
    const availW = Math.max(minDim, getAvailableWidth());
    const availH = Math.max(minDim, getAvailableHeight());
    const maxW = twoPage ? Math.floor(availW / 2) : availW;
    const baseVp = computePageViewport(refPage, PixelsPerInch.PDF_TO_CSS_UNITS, {
      zoom: 1,
      maxWidth: maxW,
      maxHeight: availH,
      fitContainer,
    });
    const bw = Math.max(1, baseVp.cssWidth);
    const bh = Math.max(1, baseVp.cssHeight);
    return {
      baseWidth: bw,
      baseHeight: bh,
      width: Math.max(1, Math.floor(bw * zoom)),
      height: Math.max(1, Math.floor(bh * zoom)),
    };
  }

  async function renderVisiblePages({
    anchorPage,
    zoomAnchor = null,
    isFromFlip = false,
    resetScroll = false,
  } = {}) {
    if (isDestroyed || !pdfDocument || totalPages < 1) {
      return false;
    }
    ensureStageDom();

    const mySeq = ++renderSeq;
    const myLoadId = activeLoadId;
    const targetDoc = pdfDocument;

    const nextTwoPage = shouldUseTwoPage();
    const layoutChanged = nextTwoPage !== useTwoPage;
    useTwoPage = nextTwoPage;

    const spreadInfo = getSpreadForPage(anchorPage, totalPages);
    const resolvedAnchor = useTwoPage ? spreadInfo.anchorPage : Math.min(Math.max(1, anchorPage), totalPages);
    currentPage = resolvedAnchor;
    currentSpreadIndex = spreadInfo.spreadIndex;

    const dims = await computeSlotDimensions(resolvedAnchor, useTwoPage, targetDoc);
    if (isDestroyed || mySeq !== renderSeq || myLoadId !== activeLoadId || pdfDocument !== targetDoc) {
      return false;
    }

    const nextScaleKey = isAndroid
      ? makeScaleKey(dims.baseWidth, dims.baseHeight, useTwoPage)
      : makeScaleKey(dims.width, dims.height, useTwoPage);
    const scaleChanged = nextScaleKey !== currentScaleKey || layoutChanged;
    baseSlotWidth = dims.baseWidth;
    baseSlotHeight = dims.baseHeight;
    slotWidth = dims.width;
    slotHeight = dims.height;
    currentScaleKey = nextScaleKey;

    if (scaleChanged) {
      clearImageCache();
    }

    switchActivePool(useTwoPage);
    bookFrameEl.classList.toggle('is-two-page', useTwoPage);
    bookFrameEl.style.width = `${useTwoPage ? slotWidth * 2 : slotWidth}px`;
    bookFrameEl.style.height = `${slotHeight}px`;
    syncFlipStageScale();

    leftHostEl.style.width = `${slotWidth}px`;
    leftHostEl.style.height = `${slotHeight}px`;
    rightHostEl.style.width = `${slotWidth}px`;
    rightHostEl.style.height = `${slotHeight}px`;

    if (!isFromFlip) {
      onBeforeRender?.();
    }

    const renderSingleSlot = async (view, hostEl, pageNum) => {
      if (pageNum === null) {
        hostEl.classList.add('is-blank');
        hostEl.hidden = false;
        await view.cancel();
        view.clear();
        return { cancelled: false, hasSelectableText: true };
      }
      hostEl.classList.remove('is-blank');
      hostEl.hidden = false;
      // Dùng đúng kích thước ô cơ sở (baseSlotWidth x baseSlotHeight) để trang ngang/khác khổ
      // luôn co vừa ô, không tràn hay bị cắt bởi trang kế bên.
      const result = await view.render({
        pdfDocument: targetDoc,
        pageNum,
        baseScale: PixelsPerInch.PDF_TO_CSS_UNITS,
        zoom,
        maxWidth: baseSlotWidth,
        maxHeight: baseSlotHeight,
        fitContainer,
        entries: getEntriesByPage(docId, pageNum),
        isStale: () =>
          isDestroyed || mySeq !== renderSeq || myLoadId !== activeLoadId || pdfDocument !== targetDoc,
      });
      return result;
    };

    try {
      let allScan = true;
      if (useTwoPage) {
        const [leftRes, rightRes] = await Promise.all([
          renderSingleSlot(leftView, leftHostEl, spreadInfo.left),
          renderSingleSlot(rightView, rightHostEl, spreadInfo.right),
        ]);
        if (
          leftRes.cancelled ||
          rightRes.cancelled ||
          isDestroyed ||
          mySeq !== renderSeq ||
          myLoadId !== activeLoadId
        ) {
          return false;
        }
        allScan =
          (spreadInfo.left === null || !leftRes.hasSelectableText) &&
          (spreadInfo.right === null || !rightRes.hasSelectableText);
      } else {
        leftHostEl.hidden = true;
        await leftView.cancel();
        leftView.clear();
        const singleRes = await renderSingleSlot(rightView, rightHostEl, resolvedAnchor);
        if (singleRes.cancelled || isDestroyed || mySeq !== renderSeq || myLoadId !== activeLoadId) {
          return false;
        }
        allScan = !singleRes.hasSelectableText;
      }

      if (resetScroll) {
        scrollContainerEl.scrollTop = 0;
        scrollContainerEl.scrollLeft = 0;
      } else if (zoomAnchor) {
        const frameRect = bookFrameEl.getBoundingClientRect();
        const containerRect = scrollContainerEl.getBoundingClientRect();
        const currentMidX = frameRect.left + zoomAnchor.relX * frameRect.width;
        const currentMidY = frameRect.top + zoomAnchor.relY * frameRect.height;
        const desiredMidX = containerRect.left + zoomAnchor.targetViewerX;
        const desiredMidY = containerRect.top + zoomAnchor.targetViewerY;
        scrollContainerEl.scrollLeft += currentMidX - desiredMidX;
        scrollContainerEl.scrollTop += currentMidY - desiredMidY;
      }

      commitAnchorPage(resolvedAnchor);
      onScanNotice?.(allScan);
      onAfterRender?.();

      if (!isFromFlip) {
        flipToken += 1;
        isPreparingFlip = false;
        isRealRendering = false;
        animTargetAnchorPage = null;
        pendingRealAnchorPage = null;
        finishAnimationQuietly();
        updateFlipOverlayVisibility(false);

        visualAnchorPage = resolvedAnchor;
        lastRenderedAnchorPage = resolvedAnchor;
        desiredAnchorPage = resolvedAnchor;

        if ((isAndroid || zoom <= 1.01) && totalPages >= 2) {
          evictImagesOutside(getNeighborPagesToKeep(resolvedAnchor));
          const captures = [];
          if (useTwoPage) {
            if (spreadInfo.left) captures.push(captureViewSnapshot(leftView, spreadInfo.left, currentScaleKey));
            if (spreadInfo.right) captures.push(captureViewSnapshot(rightView, spreadInfo.right, currentScaleKey));
          } else {
            captures.push(captureViewSnapshot(rightView, resolvedAnchor, currentScaleKey));
          }
          void Promise.all(captures).then(() => {
            if (
              !isDestroyed &&
              !isAnimating &&
              !isPreparingFlip &&
              !isRealRendering &&
              visualAnchorPage === resolvedAnchor &&
              (isAndroid || zoom <= 1.01)
            ) {
              const { slots, activeIndex } = computeWindow(resolvedAnchor);
              mountSlots(slots, activeIndex);
              schedulePreRenderNeighbors(resolvedAnchor);
            }
          });
          const { slots, activeIndex } = computeWindow(resolvedAnchor);
          mountSlots(slots, activeIndex);
          schedulePreRenderNeighbors(resolvedAnchor);
        } else {
          evictImagesOutside(new Set());
        }
      }
      return true;
    } catch (error) {
      if (isDestroyed || mySeq !== renderSeq || myLoadId !== activeLoadId || pdfDocument !== targetDoc) {
        return false;
      }
      onScanNotice?.(false);
      onRenderError?.('Không thể hiển thị trang PDF này. File có thể bị lỗi.', error);
      onAfterRender?.();
      return false;
    }
  }

  function settleIdleOverlay(anchorPage) {
    clearSettleRemountTimer();
    updateFlipOverlayVisibility(false);
    if (isDestroyed || !pdfDocument || totalPages < 2 || (!isAndroid && zoom > 1.01)) {
      return;
    }
    visualAnchorPage = anchorPage;
    evictImagesOutside(getNeighborPagesToKeep(anchorPage));
    const remount = () => {
      if (isDestroyed || isAnimating || isPreparingFlip || isRealRendering || gesture) {
        return;
      }
      const { slots, activeIndex } = computeWindow(anchorPage);
      mountSlots(slots, activeIndex);
      schedulePreRenderNeighbors(anchorPage);
    };
    if (isAndroid) {
      // Hoãn mountSlots sau khi lật xong để không tranh CPU nếu người dùng vuốt liên tiếp
      settleRemountTimerId = setTimeout(() => {
        settleRemountTimerId = null;
        remount();
      }, SETTLE_REMOUNT_DELAY_MS);
    } else {
      remount();
    }
  }

  async function handleAnimationSettled() {
    if (isDestroyed || isAnimating || isPreparingFlip) {
      return;
    }
    const myToken = flipToken;
    const targetAnchor = pendingRealAnchorPage ?? animTargetAnchorPage;
    animTargetAnchorPage = null;

    if (targetAnchor === null || targetAnchor === lastRenderedAnchorPage) {
      pendingRealAnchorPage = null;
      settleIdleOverlay(targetAnchor ?? lastRenderedAnchorPage);
      return;
    }

    updateFlipOverlayVisibility(true);
    isRealRendering = true;
    const renderStart = perfStats ? performance.now() : 0;
    let renderedOk = false;
    try {
      renderedOk = await renderVisiblePages({
        anchorPage: targetAnchor,
        isFromFlip: true,
        resetScroll: isAndroid && zoom > 1.01,
      });
      if (perfStats) {
        perfStats.lastRealRenderMs = Math.round((performance.now() - renderStart) * 10) / 10;
      }
      // Chờ 1 frame composite trên Android trước khi gỡ lớp ảnh che để tránh chớp trắng
      if (isAndroid && renderedOk && myToken === flipToken && !isAnimating) {
        await new Promise((resolve) => requestAnimationFrame(() => resolve()));
      }
    } finally {
      if (myToken === flipToken) {
        isRealRendering = false;
        if (renderedOk) {
          lastRenderedAnchorPage = targetAnchor;
          pendingRealAnchorPage = null;
        }
        if (!isAnimating && !isPreparingFlip) {
          settleIdleOverlay(lastRenderedAnchorPage || targetAnchor);
        }
      }
    }
  }

  function getAdjacentAnchor(fromAnchor, delta) {
    if (useTwoPage) {
      const fromSpread = getSpreadForPage(fromAnchor, totalPages).spreadIndex;
      const targetSpread = fromSpread + delta;
      if (targetSpread < 0 || targetSpread > getMaxSpreadIndex(totalPages)) {
        return null;
      }
      return getSpreadByIndex(targetSpread, totalPages).anchorPage;
    }
    const targetPage = fromAnchor + delta;
    if (targetPage < 1 || targetPage > totalPages) {
      return null;
    }
    return targetPage;
  }

  function getPairPages(anchorPage) {
    if (useTwoPage) {
      const s = getSpreadForPage(anchorPage, totalPages);
      return [s.left, s.right].filter((p) => p !== null);
    }
    return [anchorPage];
  }

  function arePagesReady(pages) {
    return pages.every((p) => hasReadyImage(p));
  }

  async function ensurePagesReady(pages, myToken) {
    const loadOne = (pageNum) => {
      if (hasReadyImage(pageNum)) {
        return Promise.resolve(imageCache.get(pageNum));
      }
      if (useTwoPage) {
        if (leftView?.getPageNumber() === pageNum && !leftView.isRendering()) {
          return captureViewSnapshot(leftView, pageNum, currentScaleKey).then(
            (e) =>
              e ||
              ensurePageImage(pageNum, {
                expectedScaleKey: currentScaleKey,
                expectedSeq: preRenderSeq,
                allowWhenAnimating: true,
              })
          );
        }
        if (rightView?.getPageNumber() === pageNum && !rightView.isRendering()) {
          return captureViewSnapshot(rightView, pageNum, currentScaleKey).then(
            (e) =>
              e ||
              ensurePageImage(pageNum, {
                expectedScaleKey: currentScaleKey,
                expectedSeq: preRenderSeq,
                allowWhenAnimating: true,
              })
          );
        }
      } else if (rightView?.getPageNumber() === pageNum && !rightView.isRendering()) {
        return captureViewSnapshot(rightView, pageNum, currentScaleKey).then(
          (e) =>
            e ||
            ensurePageImage(pageNum, {
              expectedScaleKey: currentScaleKey,
              expectedSeq: preRenderSeq,
              allowWhenAnimating: true,
            })
        );
      }
      return ensurePageImage(pageNum, {
        expectedScaleKey: currentScaleKey,
        expectedSeq: preRenderSeq,
        allowWhenAnimating: true,
      });
    };

    const results = await Promise.all(pages.map((p) => loadOne(p)));
    if (isDestroyed || myToken !== flipToken) {
      return false;
    }
    return results.every(Boolean);
  }

  function mountTransition(fromAnchor, targetAnchor) {
    if (useTwoPage) {
      const fromS = getSpreadForPage(fromAnchor, totalPages);
      const targetS = getSpreadForPage(targetAnchor, totalPages);
      if (targetS.spreadIndex > fromS.spreadIndex) {
        mountSlots([fromS.left, fromS.right, targetS.left, targetS.right], 0);
      } else {
        mountSlots([targetS.left, targetS.right, fromS.left, fromS.right], 2);
      }
      return;
    }
    if (targetAnchor > fromAnchor) {
      mountSlots([fromAnchor, targetAnchor], 0);
    } else {
      mountSlots([targetAnchor, fromAnchor], 1);
    }
  }

  function flipBy(delta, corner = 'top') {
    if (isDestroyed || !pdfDocument || totalPages < 2 || !activePool) {
      return false;
    }
    const baseAnchor =
      isAnimating || isPreparingFlip || isRealRendering
        ? desiredAnchorPage || currentPage
        : currentPage;
    const targetAnchor = getAdjacentAnchor(baseAnchor, delta);
    if (!targetAnchor) {
      return false;
    }

    // Trên web khi zoom > 1.01: đổi trang tức thì không hiệu ứng.
    // Trên Android: vẫn chạy hiệu ứng lật PageFlip mượt ở mọi mức zoom.
    if (!isAndroid && zoom > 1.01) {
      void renderVisiblePages({ anchorPage: targetAnchor, resetScroll: true });
      return true;
    }

    const myToken = ++flipToken;
    desiredAnchorPage = targetAnchor;
    commitAnchorPage(targetAnchor);

    const fromAnchor = arePagesReady(getPairPages(visualAnchorPage))
      ? visualAnchorPage
      : lastRenderedAnchorPage || currentPage;

    if (isAnimating) {
      finishAnimationQuietly();
    }
    isRealRendering = false;
    pendingRealAnchorPage = targetAnchor;
    animTargetAnchorPage = targetAnchor;

    if (fromAnchor === targetAnchor) {
      void handleAnimationSettled();
      return true;
    }

    const requiredPages = Array.from(new Set([...getPairPages(fromAnchor), ...getPairPages(targetAnchor)]));
    const goingForward = targetAnchor > fromAnchor;

    clearSettleRemountTimer();
    if (perfStats) {
      perfStats.flips += 1;
    }

    const flipW = getFlipSlotWidth();
    const flipH = getFlipSlotHeight();
    if (arePagesReady(requiredPages)) {
      isPreparingFlip = false;
      evictImagesOutside(getNeighborPagesToKeep(targetAnchor, requiredPages));
      mountTransition(fromAnchor, targetAnchor);
      syncPoolDimensions(activePool, flipW, flipH);
      forceValidBoundsRect(activePool, flipW, flipH);
      syncFlipStageScale();
      updateFlipOverlayVisibility(true);
      isAnimating = true;
      startFrameGapProbe();
      if (goingForward) {
        activePool.instance.flipNext(corner);
      } else {
        activePool.instance.flipPrev(corner);
      }
      return true;
    }

    // Trên Android: nếu ảnh trang xuất phát đã có, lật ngay không chờ ảnh đích xong (ảnh tự điền tại chỗ khi decode xong)
    if (isAndroid && arePagesReady(getPairPages(fromAnchor))) {
      isPreparingFlip = false;
      evictImagesOutside(getNeighborPagesToKeep(targetAnchor, requiredPages));
      mountTransition(fromAnchor, targetAnchor);
      syncPoolDimensions(activePool, flipW, flipH);
      forceValidBoundsRect(activePool, flipW, flipH);
      syncFlipStageScale();
      updateFlipOverlayVisibility(true);
      isAnimating = true;
      startFrameGapProbe();
      void ensurePagesReady(requiredPages, myToken);
      if (goingForward) {
        activePool.instance.flipNext(corner);
      } else {
        activePool.instance.flipPrev(corner);
      }
      return true;
    }

    isPreparingFlip = true;
    if (arePagesReady(getPairPages(fromAnchor))) {
      updateFlipOverlayVisibility(true);
    }

    void ensurePagesReady(requiredPages, myToken).then((ready) => {
      if (isDestroyed || myToken !== flipToken) {
        return;
      }
      isPreparingFlip = false;
      if (!ready) {
        animTargetAnchorPage = null;
        void handleAnimationSettled();
        return;
      }
      evictImagesOutside(getNeighborPagesToKeep(targetAnchor, requiredPages));
      mountTransition(fromAnchor, targetAnchor);
      syncPoolDimensions(activePool, flipW, flipH);
      forceValidBoundsRect(activePool, flipW, flipH);
      syncFlipStageScale();
      updateFlipOverlayVisibility(true);
      isAnimating = true;
      startFrameGapProbe();
      if (goingForward) {
        activePool.instance.flipNext(corner);
      } else {
        activePool.instance.flipPrev(corner);
      }
    });

    return true;
  }

  // Cho phép lật kể cả khi đang mở bảng từ; chỉ chặn khi đang hiện thanh chọn từ / hộp thoại / bàn phím ảo / có vùng bôi đen
  function isBaseGestureBlocked() {
    if (isDestroyed || !pdfDocument || totalPages < 2) {
      return true;
    }
    if (isAddWordVisible?.() || isDialogOpen?.() || isBlockedByKeyboard?.()) {
      return true;
    }
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) {
      return true;
    }
    return false;
  }

  function getEdgeDirection(clientX) {
    const rect = scrollContainerEl.getBoundingClientRect();
    if (rect.width <= 0) {
      return null;
    }
    const edgeWidth = rect.width * EDGE_ZONE_RATIO;
    if (clientX <= rect.left + edgeWidth) {
      return 'prev';
    }
    if (clientX >= rect.right - edgeWidth) {
      return 'next';
    }
    return null;
  }

  function toBookPoint(clientX, clientY, directionHint = null) {
    const flipW = getFlipSlotWidth();
    const flipH = getFlipSlotHeight();
    const bookTotalW = useTwoPage ? flipW * 2 : flipW;
    const rect = bookFrameEl.getBoundingClientRect();
    const scaleX = rect.width > 0 && bookTotalW > 0 ? rect.width / bookTotalW : 1;
    const scaleY = rect.height > 0 && flipH > 0 ? rect.height / flipH : 1;
    let x = (clientX - rect.left) / scaleX;
    const y = Math.min(Math.max(1, (clientY - rect.top) / scaleY), Math.max(1, flipH - 2));
    if (directionHint === 'prev') {
      x = Math.min(Math.max(1, x), bookTotalW * 0.15);
    } else if (directionHint === 'next') {
      x = Math.max(Math.min(bookTotalW - 1, x), bookTotalW * 0.85);
    }
    return { x, y };
  }

  // Khi đang zoom > 1.01 trên Android, chỉ cho phép vuốt lật khi chạm ở mép 15%
  // hoặc đã cuộn sát biên theo hướng vuốt để không xung đột với thao tác kéo xem chữ.
  function canSwipeFlipWhenZoomed(edgeDir, dir) {
    if (edgeDir) {
      return edgeDir === dir;
    }
    const maxScrollLeft = Math.max(0, scrollContainerEl.scrollWidth - scrollContainerEl.clientWidth);
    if (maxScrollLeft <= 4) {
      return true;
    }
    if (dir === 'prev' && scrollContainerEl.scrollLeft <= 4) {
      return true;
    }
    if (dir === 'next' && scrollContainerEl.scrollLeft >= maxScrollLeft - 4) {
      return true;
    }
    return false;
  }

  function beginDrag(activeGesture, clientX, clientY) {
    const dragT0 = perfStats ? performance.now() : 0;
    clearSettleRemountTimer();
    const { slots, activeIndex } = computeWindow(activeGesture.fromAnchor);
    if (slots.length < 2) {
      return false;
    }
    mountSlots(slots, activeIndex);
    activeGesture.mode = 'dragging';
    // Hủy animation lật cũ hoặc render trang thật cũ nếu người dùng kéo tiếp ngay lập tức
    if (isAnimating) {
      finishAnimationQuietly();
    }
    if (isRealRendering) {
      flipToken += 1;
      isRealRendering = false;
    }
    updateFlipOverlayVisibility(true);
    isAnimating = true;
    animTargetAnchorPage = null;
    pendingRealAnchorPage = null;
    visualAnchorPage = activeGesture.fromAnchor;
    startFrameGapProbe();

    activePool.instance.startUserTouch(toBookPoint(activeGesture.startX, activeGesture.startY, activeGesture.dir));
    activePool.instance.userMove(toBookPoint(clientX, clientY), true);
    if (perfStats) {
      perfStats.lastDragStartMs = Math.round((performance.now() - dragT0) * 10) / 10;
      perfStats.instantDrags += 1;
    }
    return true;
  }

  function cancelGesture() {
    if (!gesture) {
      return;
    }
    const prev = gesture;
    gesture = null;
    if (prev.mode === 'preparing') {
      isPreparingFlip = false;
      flipToken += 1;
    }
    if (prev.mode === 'dragging' && activePool?.instance) {
      finishAnimationQuietly();
      if (!isRealRendering) {
        updateFlipOverlayVisibility(false);
      }
    }
  }

  function handleSelectionChange() {
    if (!gesture || (gesture.mode !== 'pending' && gesture.mode !== 'preparing')) {
      return;
    }
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) {
      cancelGesture();
    }
  }

  function handlePointerDown(event) {
    activePointerIds.add(event.pointerId);
    if (activePointerIds.size > 1) {
      cancelGesture();
      return;
    }
    if (event.button !== undefined && event.button !== 0) {
      return;
    }
    if (isBaseGestureBlocked()) {
      return;
    }
    // Trên web giữ nguyên chặn khi đang bận; trên Android nhận cử chỉ ngay để không nuốt vuốt liên tiếp
    if (!isAndroid && (isPreparingFlip || isAnimating)) {
      return;
    }
    // Trên chuột, kéo trên vùng chữ (.textLayer) ưu tiên bôi đen văn bản thay vì kéo lật trang
    const isMouseOnText =
      event.pointerType === 'mouse' &&
      Boolean(event.target instanceof Element && event.target.closest('.textLayer'));
    const startAnchor =
      isAndroid && (isAnimating || isPreparingFlip || isRealRendering)
        ? desiredAnchorPage || visualAnchorPage || lastRenderedAnchorPage || currentPage
        : visualAnchorPage || lastRenderedAnchorPage || currentPage;
    gesture = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      startTime: Date.now(),
      edgeDir: getEdgeDirection(event.clientX),
      isMouseOnText,
      dir: null,
      fromAnchor: startAnchor,
      mode: 'pending',
    };
  }

  function handlePointerMove(event) {
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    if (activePointerIds.size > 1 || isBaseGestureBlocked()) {
      cancelGesture();
      return;
    }
    // Trên web khi đang zoom > 1.01, vuốt chỉ dùng để kéo xem trang
    if (!isAndroid && zoom > 1.01) {
      return;
    }

    gesture.lastX = event.clientX;
    gesture.lastY = event.clientY;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;

    if (gesture.mode === 'pending') {
      // Để trình duyệt xử lý bôi đen bằng chuột trên vùng chữ
      if (gesture.isMouseOnText) {
        return;
      }
      const elapsed = Date.now() - gesture.startTime;
      const cancelDyThreshold = isAndroid && zoom <= 1.01 ? 20 : swipeStartDistancePx;
      const cancelDyRatio = isAndroid && zoom <= 1.01 ? 1.4 : 1;
      if (Math.abs(dy) > cancelDyThreshold && Math.abs(dy) > Math.abs(dx) * cancelDyRatio) {
        gesture = null;
        return;
      }
      if (elapsed > LONG_PRESS_CANCEL_MS && Math.hypot(dx, dy) < swipeStartDistancePx) {
        gesture = null;
        return;
      }
      const isHorizontalDrag =
        Math.abs(dx) > swipeStartDistancePx && Math.abs(dx) > Math.abs(dy) * SWIPE_HORIZONTAL_RATIO;
      if (!isHorizontalDrag || elapsed > LONG_PRESS_CANCEL_MS) {
        return;
      }

      const dir = dx < 0 ? 'next' : 'prev';
      if (isAndroid && zoom > 1.01 && !canSwipeFlipWhenZoomed(gesture.edgeDir, dir)) {
        gesture = null;
        return;
      }
      const targetAnchor = getAdjacentAnchor(gesture.fromAnchor, dir === 'next' ? 1 : -1);
      if (!targetAnchor) {
        gesture = null;
        return;
      }
      gesture.dir = dir;

      const requiredPages = Array.from(
        new Set([...getPairPages(gesture.fromAnchor), ...getPairPages(targetAnchor)])
      );
      if (arePagesReady(requiredPages)) {
        beginDrag(gesture, event.clientX, event.clientY);
        return;
      }

      // Trên Android: kéo ngay theo ngón tay kể cả khi ảnh trang đích chưa xong; ảnh tự điền tại chỗ khi decode xong
      if (isAndroid) {
        isPreparingFlip = false;
        const myToken = ++flipToken;
        beginDrag(gesture, event.clientX, event.clientY);
        void ensurePagesReady(requiredPages, myToken);
        return;
      }

      const activeGesture = gesture;
      activeGesture.mode = 'preparing';
      isPreparingFlip = true;
      const myToken = ++flipToken;
      void ensurePagesReady(requiredPages, myToken).then((ready) => {
        if (isDestroyed || myToken !== flipToken) {
          return;
        }
        isPreparingFlip = false;
        if (!ready) {
          if (gesture === activeGesture) gesture = null;
          return;
        }
        if (gesture === activeGesture && activeGesture.mode === 'preparing') {
          if (isBaseGestureBlocked() || activePointerIds.size > 1 || zoom > 1.01) {
            gesture = null;
            return;
          }
          beginDrag(activeGesture, activeGesture.lastX, activeGesture.lastY);
        } else if (activeGesture.releasedWhilePreparing) {
          const rect = bookFrameEl.getBoundingClientRect();
          const corner = activeGesture.startY - rect.top < rect.height / 2 ? 'top' : 'bottom';
          flipBy(dir === 'next' ? 1 : -1, corner);
        }
      });
      return;
    }

    if (gesture.mode === 'dragging' && activePool?.instance) {
      activePool.instance.userMove(toBookPoint(event.clientX, event.clientY), true);
    }
  }

  function handlePointerUp(event) {
    activePointerIds.delete(event.pointerId);
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    const activeGesture = gesture;
    gesture = null;

    if (isBaseGestureBlocked()) {
      if (activeGesture.mode === 'preparing') {
        isPreparingFlip = false;
        flipToken += 1;
      } else if (activeGesture.mode === 'dragging') {
        finishAnimationQuietly();
        if (!isRealRendering) updateFlipOverlayVisibility(false);
      }
      return;
    }

    const dx = event.clientX - activeGesture.startX;
    const dy = event.clientY - activeGesture.startY;
    const elapsed = Date.now() - activeGesture.startTime;
    const rect = bookFrameEl.getBoundingClientRect();
    const corner = activeGesture.startY - rect.top < rect.height / 2 ? 'top' : 'bottom';

    if (activeGesture.mode === 'pending') {
      if (
        activeGesture.edgeDir &&
        elapsed <= TAP_MAX_DURATION_MS &&
        Math.hypot(dx, dy) <= TAP_MAX_DISTANCE_PX
      ) {
        // Khi zoom > 1.01, flipBy tự đổi trang tức thì không hiệu ứng
        flipBy(activeGesture.edgeDir === 'next' ? 1 : -1, corner);
      }
      return;
    }

    if (activeGesture.mode === 'preparing') {
      const shouldCommit =
        (elapsed <= FAST_SWIPE_MAX_DURATION_MS &&
          ((activeGesture.dir === 'next' && dx < -FAST_SWIPE_MIN_DISTANCE_PX) ||
            (activeGesture.dir === 'prev' && dx > FAST_SWIPE_MIN_DISTANCE_PX))) ||
        (rect.width > 0 && Math.abs(dx) >= rect.width * 0.5);
      if (shouldCommit) {
        activeGesture.releasedWhilePreparing = true;
      } else {
        isPreparingFlip = false;
        flipToken += 1;
      }
      return;
    }

    if (activeGesture.mode === 'dragging' && activePool?.instance) {
      const delta = activeGesture.dir === 'next' ? 1 : -1;
      const isFastSwipe =
        elapsed <= FAST_SWIPE_MAX_DURATION_MS &&
        ((activeGesture.dir === 'next' && dx < -FAST_SWIPE_MIN_DISTANCE_PX) ||
          (activeGesture.dir === 'prev' && dx > FAST_SWIPE_MIN_DISTANCE_PX));
      if (isFastSwipe) {
        flipBy(delta, corner);
      } else {
        activePool.instance.userStop(toBookPoint(event.clientX, event.clientY), false);
      }
    }
  }

  function handlePointerCancel(event) {
    activePointerIds.delete(event.pointerId);
    if (gesture?.pointerId === event.pointerId) {
      cancelGesture();
    }
  }

  function handleTouchMovePreventScroll(event) {
    if (!gesture || !event.cancelable) {
      return;
    }
    if (gesture.mode === 'dragging') {
      event.preventDefault();
      return;
    }
    // Khi zoom > 1.01 trên Android và kéo từ vùng mép 15%, ngăn WebView cướp cử chỉ sang scroll ngang
    if (isAndroid && zoom > 1.01 && gesture.mode === 'pending' && gesture.edgeDir && event.touches?.[0]) {
      const dx = event.touches[0].clientX - gesture.startX;
      const dy = event.touches[0].clientY - gesture.startY;
      if (Math.abs(dx) > 4 && Math.abs(dx) >= Math.abs(dy)) {
        event.preventDefault();
      }
    }
  }

  function attachGestureListeners() {
    document.addEventListener('selectionchange', handleSelectionChange);
    scrollContainerEl.addEventListener('pointerdown', handlePointerDown);
    scrollContainerEl.addEventListener('touchmove', handleTouchMovePreventScroll, { passive: false });
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
  }

  function detachGestureListeners() {
    document.removeEventListener('selectionchange', handleSelectionChange);
    scrollContainerEl.removeEventListener('pointerdown', handlePointerDown);
    scrollContainerEl.removeEventListener('touchmove', handleTouchMovePreventScroll);
    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('pointerup', handlePointerUp);
    window.removeEventListener('pointercancel', handlePointerCancel);
  }

  async function open({ pdfDocument: doc, docId: nextDocId, page = 1, zoom: nextZoom = 1, loadId = 0 }) {
    isDestroyed = false;
    pdfDocument = doc;
    docId = nextDocId;
    totalPages = doc?.numPages || 0;
    currentPage = Math.min(Math.max(1, page), Math.max(1, totalPages));
    zoom = nextZoom;
    activeLoadId = loadId;

    ensureStageDom();
    attachGestureListeners();
    return renderVisiblePages({ anchorPage: currentPage, resetScroll: true });
  }

  async function goToPage(page) {
    if (isDestroyed || !pdfDocument || totalPages < 1) {
      return false;
    }
    const clamped = Math.min(Math.max(1, page), totalPages);
    const targetAnchor = useTwoPage ? getSpreadForPage(clamped, totalPages).anchorPage : clamped;
    return renderVisiblePages({ anchorPage: targetAnchor, resetScroll: true });
  }

  async function relayout({ zoom: nextZoom, zoomAnchor = null, resetScroll = false } = {}) {
    if (isDestroyed || !pdfDocument || totalPages < 1) {
      return false;
    }
    if (typeof nextZoom === 'number') {
      zoom = nextZoom;
    }
    return renderVisiblePages({ anchorPage: currentPage, zoomAnchor, resetScroll });
  }

  function refreshHighlights() {
    if (!docId) {
      return;
    }
    if (leftView && leftView.getPageNumber() > 0) {
      leftView.applyHighlights(getEntriesByPage(docId, leftView.getPageNumber()));
    }
    if (rightView && rightView.getPageNumber() > 0) {
      rightView.applyHighlights(getEntriesByPage(docId, rightView.getPageNumber()));
    }
  }

  function getPageInfo(pageNum) {
    if (useTwoPage && leftView && leftView.getPageNumber() === pageNum) {
      return leftView.getInfo();
    }
    if (rightView && rightView.getPageNumber() === pageNum) {
      return rightView.getInfo();
    }
    return null;
  }

  function getPinchTarget() {
    return bookFrameEl;
  }

  async function destroy() {
    isDestroyed = true;
    renderSeq += 1;
    flipToken += 1;
    clearSettleRemountTimer();
    if (lastPerfRafId !== null) {
      cancelAnimationFrame(lastPerfRafId);
      lastPerfRafId = null;
    }
    cancelGesture();
    detachGestureListeners();
    activePointerIds.clear();
    finishAnimationQuietly();
    unbindPoolCallbacks();
    clearImageCache();
    mountedSlotImgs.clear();
    mountedSlotIndex = -1;
    mountedScaleKey = '';

    // Tách stage bền vững khỏi bookFrameEl trước khi gỡ stageEl — TUYỆT ĐỐI không gọi pageFlip.destroy()
    if (flipPool.single) {
      flipPool.single.stageEl.classList.remove('is-active');
      flipPool.single.stageEl.style.transform = '';
      flipPool.single.stageEl.style.width = '';
      flipPool.single.stageEl.style.height = '';
      flipPool.single.stageEl.remove();
    }
    if (flipPool.spread) {
      flipPool.spread.stageEl.classList.remove('is-active');
      flipPool.spread.stageEl.style.transform = '';
      flipPool.spread.stageEl.style.width = '';
      flipPool.spread.stageEl.style.height = '';
      flipPool.spread.stageEl.remove();
    }
    activePool = null;
    currentWindowSlots = [];

    pdfDocument = null;
    docId = null;
    totalPages = 0;

    if (leftView) {
      await leftView.destroy();
      leftView = null;
    }
    if (rightView) {
      await rightView.destroy();
      rightView = null;
    }
    if (stageEl) {
      stageEl.remove();
      stageEl = null;
    }
    bookFrameEl = null;
    leftHostEl = null;
    rightHostEl = null;
  }

  return {
    name: 'spread',
    open,
    goToPage,
    relayout,
    refreshHighlights,
    destroy,
    getPageInfo,
    getPinchTarget,
    cancelGesture,
    flipBy,
    isTwoPageActive: () => useTwoPage,
    getCurrentPage: () => currentPage,
    getCurrentSpreadIndex: () => currentSpreadIndex,
    getTotalPages: () => totalPages,
    canStepPrev: () => false,
    canStepNext: () => false,
  };
}

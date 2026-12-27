import { PageFlip } from 'page-flip';
import { computePageViewport } from './pdfPageRenderer.js';

const EDGE_ZONE_RATIO = 0.15;
const TAP_MAX_DURATION_MS = 280;
const TAP_MAX_DISTANCE_PX = 12;
const SWIPE_START_DISTANCE_PX = 14;
const FAST_SWIPE_MAX_DURATION_MS = 260;
const FAST_SWIPE_MIN_DISTANCE_PX = 28;
const LONG_PRESS_CANCEL_MS = 380;
const MAX_SNAPSHOT_WIDTH_PX = 1400;
const FLIP_DURATION_MS = 480;

// Chuyển canvas thành ObjectURL (JPEG) để nhẹ bộ nhớ hơn chuỗi base64
function canvasToImageEntry(canvas, width, height, scaleKey) {
  return new Promise((resolve) => {
    const fallbackDataUrl = () => {
      try {
        resolve({
          url: canvas.toDataURL('image/jpeg', 0.9),
          width,
          height,
          scaleKey,
          isObjectUrl: false,
        });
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
        resolve({
          url: URL.createObjectURL(blob),
          width,
          height,
          scaleKey,
          isObjectUrl: true,
        });
      },
      'image/jpeg',
      0.9
    );
  });
}

function revokeImageEntry(entry) {
  if (entry?.isObjectUrl && entry.url) {
    try {
      URL.revokeObjectURL(entry.url);
    } catch {
      // Bỏ qua nếu URL đã được thu hồi trước đó
    }
  }
}

// Quản lý lật trang bằng StPageFlip (chỉ 1 trang, cache ảnh [trước, hiện tại, sau], chạm/vuốt mép 15%)
export function createPageFlipController({
  viewerContainerEl,
  pageContainerEl,
  canvasEl,
  flipStageEl,
  flipBookEl,
  baseScale,
  getContext,
  onFlipToPage,
}) {
  let pageFlip = null;
  let suppressFlipEvents = false;
  let isAnimating = false;
  let isRealRendering = false;
  let flipSeq = 0;
  let preRenderSeq = 0;
  let currentWindowPages = [];
  let currentCenterPage = 0;
  let bookWidth = 0;
  let bookHeight = 0;
  let currentScaleKey = '';

  // Chỉ giữ ảnh của tối đa 3 trang [current - 1, current, current + 1]
  const imageCache = new Map();
  const pendingImagePromises = new Map();
  const pageElementsByNumber = new Map();
  let preRenderTimerId = null;

  // Theo dõi con trỏ cho cử chỉ chạm/vuốt mép 15%
  const activePointerIds = new Set();
  let gesture = null;

  function makeScaleKey(width, height) {
    return `${width}x${height}`;
  }

  function evictOutsideWindow(centerPage) {
    const keep = new Set([centerPage - 1, centerPage, centerPage + 1]);
    for (const [pageNum, entry] of imageCache.entries()) {
      if (!keep.has(pageNum)) {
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

  function updateSlotElement(pageNum) {
    const slot = pageElementsByNumber.get(pageNum);
    if (!slot) {
      return;
    }
    const entry = imageCache.get(pageNum);
    const imgEl = slot.querySelector('.flip-page-img');
    const placeholderEl = slot.querySelector('.flip-page-placeholder');
    if (entry && entry.scaleKey === currentScaleKey && imgEl) {
      if (imgEl.src !== entry.url) {
        imgEl.src = entry.url;
      }
      imgEl.hidden = false;
      if (placeholderEl) {
        placeholderEl.hidden = true;
      }
    } else if (imgEl && placeholderEl) {
      imgEl.hidden = true;
      placeholderEl.hidden = false;
    }
  }

  function createPageSlotElement(pageNum) {
    const pageEl = document.createElement('div');
    pageEl.className = 'flip-page';
    pageEl.dataset.flipPage = String(pageNum);

    const imgEl = document.createElement('img');
    imgEl.className = 'flip-page-img';
    imgEl.alt = '';
    imgEl.draggable = false;
    imgEl.hidden = true;

    const placeholderEl = document.createElement('div');
    placeholderEl.className = 'flip-page-placeholder';
    placeholderEl.textContent = `Trang ${pageNum}`;

    pageEl.append(imgEl, placeholderEl);
    pageElementsByNumber.set(pageNum, pageEl);
    updateSlotElement(pageNum);
    return pageEl;
  }

  // Chụp nhanh canvas đang hiển thị sang ảnh nền trắng để bắt đầu lật không bị chậm
  async function captureCurrentCanvasSnapshot(pageNum, width, height, scaleKey) {
    if (
      !canvasEl ||
      canvasEl.width === 0 ||
      canvasEl.height === 0 ||
      width <= 0 ||
      height <= 0 ||
      pageContainerEl.dataset.pageNumber !== String(pageNum) ||
      getContext().isRendering?.()
    ) {
      return null;
    }
    const existing = imageCache.get(pageNum);
    if (existing && existing.scaleKey === scaleKey) {
      return existing;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetWidth = Math.max(1, Math.min(MAX_SNAPSHOT_WIDTH_PX, Math.round(width * dpr)));
    const targetHeight = Math.max(1, Math.round((targetWidth * height) / width));

    const offscreen = document.createElement('canvas');
    offscreen.width = targetWidth;
    offscreen.height = targetHeight;
    const ctx = offscreen.getContext('2d');
    if (!ctx) {
      return null;
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(canvasEl, 0, 0, targetWidth, targetHeight);

    const entry = await canvasToImageEntry(offscreen, width, height, scaleKey);
    offscreen.width = 0;
    offscreen.height = 0;
    if (!entry) {
      return null;
    }

    const prev = imageCache.get(pageNum);
    if (prev && prev !== entry) {
      revokeImageEntry(prev);
    }
    imageCache.set(pageNum, entry);
    updateSlotElement(pageNum);
    return entry;
  }

  // Dựng ảnh trang PDF ở nền (chỉ dùng cho trang trước/sau hoặc trang đích khi lật nhanh)
  async function ensurePageImage(pageNum, { expectedScaleKey = currentScaleKey, expectedSeq = preRenderSeq } = {}) {
    const ctxInfo = getContext();
    const { pdfDocument, totalPages, zoom, maxWidth } = ctxInfo;
    if (!pdfDocument || pageNum < 1 || pageNum > totalPages) {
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
        if (expectedSeq !== preRenderSeq || expectedScaleKey !== currentScaleKey || pdfDocument.loadingTask?.destroyed) {
          return null;
        }

        const { cssWidth, cssHeight, renderScale } = computePageViewport(page, baseScale, {
          zoom,
          maxWidth,
        });
        if (cssWidth <= 0 || cssHeight <= 0) {
          return null;
        }

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const bitmapWidth = Math.max(1, Math.min(MAX_SNAPSHOT_WIDTH_PX, Math.round(cssWidth * dpr)));
        const bitmapScale = (bitmapWidth / cssWidth) * renderScale;
        const bitmapViewport = page.getViewport({ scale: bitmapScale });

        const offscreen = document.createElement('canvas');
        offscreen.width = Math.max(1, Math.floor(bitmapViewport.width));
        offscreen.height = Math.max(1, Math.floor(bitmapViewport.height));
        const ctx = offscreen.getContext('2d');
        if (!ctx) {
          return null;
        }

        try {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, offscreen.width, offscreen.height);
          await page.render({ canvasContext: ctx, viewport: bitmapViewport }).promise;

          if (expectedSeq !== preRenderSeq || expectedScaleKey !== currentScaleKey || pdfDocument.loadingTask?.destroyed) {
            return null;
          }

          const entry = await canvasToImageEntry(offscreen, cssWidth, cssHeight, expectedScaleKey);
          if (!entry) {
            return null;
          }
          if (expectedSeq !== preRenderSeq || expectedScaleKey !== currentScaleKey) {
            revokeImageEntry(entry);
            return null;
          }

          const prev = imageCache.get(pageNum);
          if (prev && prev !== entry) {
            revokeImageEntry(prev);
          }
          imageCache.set(pageNum, entry);
          updateSlotElement(pageNum);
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

  function schedulePreRenderNeighbors(centerPage) {
    if (preRenderTimerId !== null) {
      clearTimeout(preRenderTimerId);
      preRenderTimerId = null;
    }
    const { pdfDocument, totalPages } = getContext();
    if (!pdfDocument || totalPages <= 1 || !currentScaleKey) {
      return;
    }

    const seq = ++preRenderSeq;
    const scaleKey = currentScaleKey;
    const neighbors = [];
    if (centerPage + 1 <= totalPages) {
      neighbors.push(centerPage + 1);
    }
    if (centerPage - 1 >= 1) {
      neighbors.push(centerPage - 1);
    }

    // Dựng tuần tự từng trang lân cận để không tranh CPU với thao tác đọc hiện tại
    preRenderTimerId = setTimeout(async () => {
      preRenderTimerId = null;
      for (const pageNum of neighbors) {
        if (seq !== preRenderSeq || scaleKey !== currentScaleKey || isAnimating) {
          break;
        }
        await ensurePageImage(pageNum, { expectedScaleKey: scaleKey, expectedSeq: seq });
      }
    }, 60);
  }

  function computeWindow(centerPage, totalPages) {
    const pages = [];
    if (centerPage > 1) {
      pages.push(centerPage - 1);
    }
    pages.push(centerPage);
    if (centerPage < totalPages) {
      pages.push(centerPage + 1);
    }
    return {
      pages,
      activeIndex: pages.indexOf(centerPage),
    };
  }

  function applyBookDimensions(width, height) {
    const changed = bookWidth !== width || bookHeight !== height;
    bookWidth = width;
    bookHeight = height;
    currentScaleKey = makeScaleKey(width, height);

    flipBookEl.style.width = `${width}px`;
    flipBookEl.style.height = `${height}px`;
    flipBookEl.style.minWidth = `${width}px`;
    flipBookEl.style.minHeight = `${height}px`;

    if (pageFlip && changed) {
      const settings = pageFlip.getSettings();
      settings.width = width;
      settings.height = height;
      settings.minWidth = width;
      settings.maxWidth = width;
      settings.minHeight = height;
      settings.maxHeight = height;
      pageFlip.update();
    }
  }

  function mountWindow(centerPage, totalPages, width, height) {
    if (width <= 0 || height <= 0 || totalPages < 2) {
      return;
    }

    const { pages, activeIndex } = computeWindow(centerPage, totalPages);
    currentWindowPages = pages;
    currentCenterPage = centerPage;

    pageElementsByNumber.clear();
    const elements = pages.map((pageNum) => createPageSlotElement(pageNum));

    suppressFlipEvents = true;
    try {
      applyBookDimensions(width, height);

      if (!pageFlip) {
        pageFlip = new PageFlip(flipBookEl, {
          width,
          height,
          size: 'fixed',
          minWidth: width,
          maxWidth: width,
          minHeight: height,
          maxHeight: height,
          startPage: activeIndex,
          usePortrait: true,
          showCover: false,
          autoSize: false,
          drawShadow: true,
          maxShadowOpacity: 0.45,
          flippingTime: FLIP_DURATION_MS,
          useMouseEvents: false,
          disableFlipByClick: false,
          showPageCorners: false,
          mobileScrollSupport: false,
        });

        pageFlip.on('changeState', (event) => {
          if (suppressFlipEvents) {
            return;
          }
          const stateValue = event?.data;
          if (stateValue === 'flipping' || stateValue === 'user_fold') {
            isAnimating = true;
          } else if (stateValue === 'read') {
            isAnimating = false;
            maybeFinishFlip();
          }
        });

        pageFlip.on('flip', (event) => {
          if (suppressFlipEvents) {
            return;
          }
          const newIndex = event?.data;
          const flippedPage = currentWindowPages[newIndex];
          const ctxInfo = getContext();
          // Trường hợp kéo tay quá 50% rồi thả: cập nhật trang mới và render trang thật bên dưới
          if (
            Number.isInteger(flippedPage) &&
            flippedPage >= 1 &&
            flippedPage <= ctxInfo.totalPages &&
            flippedPage !== ctxInfo.currentPage
          ) {
            const mySeq = ++flipSeq;
            isRealRendering = true;
            Promise.resolve(onFlipToPage(flippedPage)).finally(() => {
              if (mySeq === flipSeq) {
                isRealRendering = false;
                maybeFinishFlip();
              }
            });
          }
        });

        pageFlip.loadFromHTML(elements);
      } else {
        pageFlip.updateFromHtml(elements);
        pageFlip.turnToPage(activeIndex);
      }
    } finally {
      suppressFlipEvents = false;
    }
  }

  function finishAnimationQuietly() {
    if (!pageFlip) {
      return;
    }
    suppressFlipEvents = true;
    try {
      pageFlip.getRender()?.finishAnimation();
    } catch {
      // Bỏ qua nếu không có animation đang chạy
    } finally {
      suppressFlipEvents = false;
      isAnimating = false;
    }
  }

  function maybeFinishFlip() {
    if (isAnimating || isRealRendering) {
      return;
    }

    flipStageEl.classList.remove('is-active');

    const { pdfDocument, currentPage, totalPages } = getContext();
    if (!pdfDocument || totalPages < 2 || currentPage < 1) {
      return;
    }

    evictOutsideWindow(currentPage);
    if (bookWidth > 0 && bookHeight > 0 && currentCenterPage !== currentPage) {
      mountWindow(currentPage, totalPages, bookWidth, bookHeight);
    }
    schedulePreRenderNeighbors(currentPage);
  }

  // Gọi sau khi render trang thật xong ở main.js (lần mở sách, zoom, xoay màn hình, nhảy trang)
  function syncCurrentPage({ page, totalPages, width, height, isFromFlip = false }) {
    if (isFromFlip) {
      return;
    }
    if (width <= 0 || height <= 0) {
      return;
    }

    const scaleChanged = makeScaleKey(width, height) !== currentScaleKey;
    if (scaleChanged) {
      clearImageCache();
    }

    finishAnimationQuietly();
    isRealRendering = false;
    flipStageEl.classList.remove('is-active');

    if (totalPages < 2) {
      evictOutsideWindow(page);
      return;
    }

    applyBookDimensions(width, height);
    evictOutsideWindow(page);
    void captureCurrentCanvasSnapshot(page, width, height, currentScaleKey);
    mountWindow(page, totalPages, width, height);
    schedulePreRenderNeighbors(page);
  }

  function prepareBeforeFlip(fromPage, totalPages) {
    const width = pageContainerEl.clientWidth || bookWidth;
    const height = pageContainerEl.clientHeight || bookHeight;
    if (width <= 0 || height <= 0) {
      return false;
    }

    const scaleChanged = makeScaleKey(width, height) !== currentScaleKey;
    if (scaleChanged) {
      clearImageCache();
      applyBookDimensions(width, height);
    }

    // Dừng animation cũ nếu người dùng lật liên tiếp trước khi hiệu ứng trước kịp kết thúc
    if (isAnimating) {
      finishAnimationQuietly();
    }

    // Chụp ngay canvas trang hiện tại nếu khớp trang thật, nếu không thì dựng ảnh trang
    if (!imageCache.has(fromPage)) {
      if (pageContainerEl.dataset.pageNumber === String(fromPage) && !getContext().isRendering?.()) {
        void captureCurrentCanvasSnapshot(fromPage, width, height, currentScaleKey);
      } else {
        void ensurePageImage(fromPage, { expectedScaleKey: currentScaleKey, expectedSeq: preRenderSeq });
      }
    }

    // Luôn đặt window đúng quanh trang xuất phát fromPage trước khi flipNext/flipPrev
    if (
      !pageFlip ||
      currentCenterPage !== fromPage ||
      pageFlip.getCurrentPageIndex() !== currentWindowPages.indexOf(fromPage)
    ) {
      mountWindow(fromPage, totalPages, width, height);
    }

    return true;
  }

  function flipBy(delta, corner = 'top') {
    const ctxInfo = getContext();
    const { pdfDocument, currentPage, totalPages } = ctxInfo;
    if (!pdfDocument || totalPages < 2) {
      return false;
    }

    const targetPage = currentPage + delta;
    if (targetPage < 1 || targetPage > totalPages) {
      return false;
    }

    if (!prepareBeforeFlip(currentPage, totalPages)) {
      return false;
    }

    const mySeq = ++flipSeq;
    const scaleKey = currentScaleKey;
    if (!imageCache.has(targetPage)) {
      void ensurePageImage(targetPage, { expectedScaleKey: scaleKey, expectedSeq: preRenderSeq });
    }

    flipStageEl.classList.add('is-active');
    isAnimating = true;
    isRealRendering = true;

    Promise.resolve(onFlipToPage(targetPage)).finally(() => {
      if (mySeq === flipSeq) {
        isRealRendering = false;
        maybeFinishFlip();
      }
    });

    if (delta > 0) {
      pageFlip.flipNext(corner);
    } else {
      pageFlip.flipPrev(corner);
    }
    return true;
  }

  // Kiểm tra các điều kiện KHÔNG được lật bằng chạm/vuốt mép
  function isEdgeGestureBlocked() {
    const ctxInfo = getContext();
    if (!ctxInfo.pdfDocument || ctxInfo.totalPages < 2 || ctxInfo.isBlocked?.()) {
      return true;
    }
    if (ctxInfo.zoom > 1.01) {
      return true;
    }
    if (viewerContainerEl.scrollWidth > viewerContainerEl.clientWidth + 2) {
      return true;
    }
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) {
      return true;
    }
    return false;
  }

  function getEdgeDirection(clientX) {
    const rect = viewerContainerEl.getBoundingClientRect();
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
    const rect = pageContainerEl.getBoundingClientRect();
    const width = rect.width || bookWidth;
    const height = rect.height || bookHeight;
    let x = clientX - rect.left;
    const y = Math.min(Math.max(1, clientY - rect.top), Math.max(1, height - 2));

    // Ép tọa độ xuất phát về đúng phía trái/phải của trang để PageFlip chọn đúng hướng lật
    if (directionHint === 'prev') {
      x = Math.min(Math.max(1, x), width * 0.15);
    } else if (directionHint === 'next') {
      x = Math.max(Math.min(width - 1, x), width * 0.85);
    }
    return { x, y };
  }

  function cancelGesture() {
    if (!gesture) {
      return;
    }
    if (gesture.mode === 'dragging' && pageFlip) {
      finishAnimationQuietly();
      flipStageEl.classList.remove('is-active');
    }
    gesture = null;
  }

  function handlePointerDown(event) {
    activePointerIds.add(event.pointerId);

    // Chụm 2 ngón hoặc nhiều hơn -> hủy ngay cử chỉ lật
    if (activePointerIds.size > 1) {
      cancelGesture();
      return;
    }

    if (event.button !== undefined && event.button !== 0) {
      return;
    }

    if (isEdgeGestureBlocked()) {
      return;
    }

    const dir = getEdgeDirection(event.clientX);
    if (!dir) {
      return;
    }

    const { currentPage, totalPages } = getContext();
    if ((dir === 'prev' && currentPage <= 1) || (dir === 'next' && currentPage >= totalPages)) {
      return;
    }

    gesture = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: Date.now(),
      dir,
      mode: 'pending',
    };
  }

  function handlePointerMove(event) {
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }

    if (activePointerIds.size > 1 || isEdgeGestureBlocked()) {
      cancelGesture();
      return;
    }

    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;

    if (gesture.mode === 'pending') {
      const elapsed = Date.now() - gesture.startTime;

      // Cuộn dọc hoặc nhấn giữ để chọn chữ -> nhường lại cho trình duyệt
      if (Math.abs(dy) > SWIPE_START_DISTANCE_PX && Math.abs(dy) > Math.abs(dx)) {
        gesture = null;
        return;
      }
      if (elapsed > LONG_PRESS_CANCEL_MS && Math.hypot(dx, dy) < TAP_MAX_DISTANCE_PX) {
        gesture = null;
        return;
      }

      const isSwipingInward =
        (gesture.dir === 'next' && dx < -SWIPE_START_DISTANCE_PX) ||
        (gesture.dir === 'prev' && dx > SWIPE_START_DISTANCE_PX);

      if (isSwipingInward && Math.abs(dx) > Math.abs(dy) * 1.15) {
        const { currentPage, totalPages } = getContext();
        if (!prepareBeforeFlip(currentPage, totalPages)) {
          gesture = null;
          return;
        }
        const targetPage = gesture.dir === 'next' ? currentPage + 1 : currentPage - 1;
        if (!imageCache.has(targetPage)) {
          void ensurePageImage(targetPage, { expectedScaleKey: currentScaleKey, expectedSeq: preRenderSeq });
        }

        gesture.mode = 'dragging';
        flipStageEl.classList.add('is-active');
        isAnimating = true;
        pageFlip.startUserTouch(toBookPoint(gesture.startX, gesture.startY, gesture.dir));
        pageFlip.userMove(toBookPoint(event.clientX, event.clientY), true);
      }
      return;
    }

    if (gesture.mode === 'dragging' && pageFlip) {
      pageFlip.userMove(toBookPoint(event.clientX, event.clientY), true);
    }
  }

  function handlePointerUp(event) {
    activePointerIds.delete(event.pointerId);
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }

    const activeGesture = gesture;
    gesture = null;

    if (isEdgeGestureBlocked()) {
      if (activeGesture.mode === 'dragging') {
        finishAnimationQuietly();
        flipStageEl.classList.remove('is-active');
      }
      return;
    }

    const dx = event.clientX - activeGesture.startX;
    const dy = event.clientY - activeGesture.startY;
    const elapsed = Date.now() - activeGesture.startTime;
    const pageRect = pageContainerEl.getBoundingClientRect();
    const corner = activeGesture.startY - pageRect.top < pageRect.height / 2 ? 'top' : 'bottom';
    const delta = activeGesture.dir === 'next' ? 1 : -1;

    if (activeGesture.mode === 'pending') {
      if (elapsed <= TAP_MAX_DURATION_MS && Math.hypot(dx, dy) <= TAP_MAX_DISTANCE_PX) {
        flipBy(delta, corner);
      }
      return;
    }

    if (activeGesture.mode === 'dragging' && pageFlip) {
      const endPoint = toBookPoint(event.clientX, event.clientY);
      const isFastSwipe =
        elapsed <= FAST_SWIPE_MAX_DURATION_MS &&
        ((activeGesture.dir === 'next' && dx < -FAST_SWIPE_MIN_DISTANCE_PX) ||
          (activeGesture.dir === 'prev' && dx > FAST_SWIPE_MIN_DISTANCE_PX));

      if (isFastSwipe) {
        pageFlip.userStop(endPoint, true);
        flipBy(delta, corner);
      } else {
        pageFlip.userStop(endPoint, false);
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
    if (gesture?.mode === 'dragging' && event.cancelable) {
      event.preventDefault();
    }
  }

  viewerContainerEl.addEventListener('pointerdown', handlePointerDown);
  viewerContainerEl.addEventListener('touchmove', handleTouchMovePreventScroll, { passive: false });
  window.addEventListener('pointermove', handlePointerMove);
  window.addEventListener('pointerup', handlePointerUp);
  window.addEventListener('pointercancel', handlePointerCancel);

  function reset() {
    gesture = null;
    activePointerIds.clear();
    flipSeq += 1;
    isRealRendering = false;
    finishAnimationQuietly();
    flipStageEl.classList.remove('is-active');
    clearImageCache();
    currentWindowPages = [];
    currentCenterPage = 0;
  }

  return {
    flipBy,
    syncCurrentPage,
    cancelGesture,
    reset,
  };
}

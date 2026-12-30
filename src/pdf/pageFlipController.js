import { PageFlip } from 'page-flip';
import { computePageViewport } from './pdfPageRenderer.js';

// Tham số hiệu ứng lật trang (có thể tự chỉnh tại đây)
const FLIP_DURATION_MS = 650;
const MAX_SHADOW_OPACITY = 0.3;

// Tham số cử chỉ chạm/vuốt
const EDGE_ZONE_RATIO = 0.15;
const TAP_MAX_DURATION_MS = 280;
const TAP_MAX_DISTANCE_PX = 12;
const SWIPE_START_DISTANCE_PX = 14;
const SWIPE_HORIZONTAL_RATIO = 1.15;
const FAST_SWIPE_MAX_DURATION_MS = 260;
const FAST_SWIPE_MIN_DISTANCE_PX = 28;
const LONG_PRESS_CANCEL_MS = 380;
const MAX_SNAPSHOT_WIDTH_PX = 1400;

// Giải mã sẵn ảnh để khi đưa vào hiệu ứng lật không bị khựng hoặc chớp trắng
async function decodeImageUrl(url) {
  const img = new Image();
  img.decoding = 'sync';
  img.src = url;
  if (typeof img.decode === 'function') {
    try {
      await img.decode();
      return img;
    } catch {
      // Fallback sang sự kiện load/error nếu WebView không decode được promise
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

// Chuyển canvas thành ObjectURL (JPEG) và decode sẵn trước khi lưu cache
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
            // Bỏ qua nếu URL đã thu hồi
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
      // Bỏ qua nếu URL đã được thu hồi trước đó
    }
  }
}

// Quản lý lật trang bằng StPageFlip (chỉ 1 trang, cache ảnh [trước, hiện tại, sau])
export function createPageFlipController({
  viewerContainerEl,
  pageContainerEl,
  canvasEl,
  flipStageEl,
  flipBookEl,
  baseScale,
  getContext,
  onCommitPage,
  onRenderRealPage,
}) {
  let pageFlip = null;
  let suppressFlipEvents = false;
  let isAnimating = false;
  let isRealRendering = false;
  let isPreparingFlip = false;
  let flipToken = 0;
  let preRenderSeq = 0;

  let currentWindowPages = [];
  let visualStagePage = 0;
  let lastRenderedRealPage = 0;
  let desiredPage = 0;
  let animTargetPage = null;
  let pendingRealPage = null;

  let bookWidth = 0;
  let bookHeight = 0;
  let currentScaleKey = '';

  // Chỉ giữ ảnh đã decode của tối đa 3 trang [current - 1, current, current + 1]
  const imageCache = new Map();
  const pendingImagePromises = new Map();
  const pageElementsByNumber = new Map();
  let preRenderTimerId = null;

  // Theo dõi con trỏ cho cử chỉ vuốt toàn trang và chạm mép 15%
  const activePointerIds = new Set();
  let gesture = null;

  function makeScaleKey(width, height) {
    return `${width}x${height}`;
  }

  function evictOutsideWindow(centerPage, extraKeep = []) {
    const keep = new Set([centerPage - 1, centerPage, centerPage + 1, ...extraKeep]);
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

  function hasReadyImage(pageNum) {
    const entry = imageCache.get(pageNum);
    return Boolean(entry && entry.scaleKey === currentScaleKey);
  }

  function updateSlotElement(pageNum) {
    const slot = pageElementsByNumber.get(pageNum);
    if (!slot) {
      return;
    }
    const entry = imageCache.get(pageNum);
    const imgEl = slot.querySelector('.flip-page-img');
    if (entry && entry.scaleKey === currentScaleKey && imgEl) {
      if (imgEl.src !== entry.url) {
        imgEl.src = entry.url;
      }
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

    pageEl.append(imgEl);
    pageElementsByNumber.set(pageNum, pageEl);
    updateSlotElement(pageNum);
    return pageEl;
  }

  // Chụp nhanh canvas đang hiển thị sang ảnh nền trắng (chỉ khi đúng trang thật và không đang vẽ)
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
    if (scaleKey !== currentScaleKey) {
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
  }

  // Dựng ảnh trang PDF ở nền và decode sẵn trước khi dùng
  async function ensurePageImage(
    pageNum,
    { expectedScaleKey = currentScaleKey, expectedSeq = preRenderSeq, allowWhenAnimating = false } = {}
  ) {
    const ctxInfo = getContext();
    const { pdfDocument, totalPages, zoom, maxWidth, maxHeight = 0, fitContainer = false } = ctxInfo;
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
        if (
          (!allowWhenAnimating && isAnimating) ||
          expectedSeq !== preRenderSeq ||
          expectedScaleKey !== currentScaleKey ||
          pdfDocument.loadingTask?.destroyed
        ) {
          return null;
        }

        const { cssWidth, cssHeight, renderScale } = computePageViewport(page, baseScale, {
          zoom,
          maxWidth,
          maxHeight,
          fitContainer,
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

          if (
            expectedSeq !== preRenderSeq ||
            expectedScaleKey !== currentScaleKey ||
            pdfDocument.loadingTask?.destroyed
          ) {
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

    // Chỉ dựng sẵn khi trang đang đứng yên để không tranh tài nguyên với hiệu ứng lật
    preRenderTimerId = setTimeout(async () => {
      preRenderTimerId = null;
      for (const pageNum of neighbors) {
        if (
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
    }, 50);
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

  function mountPages(pages, activeIndex, width, height) {
    if (width <= 0 || height <= 0 || pages.length < 2) {
      return;
    }

    currentWindowPages = pages;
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
          maxShadowOpacity: MAX_SHADOW_OPACITY,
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
            void handleAnimationSettled();
          }
        });

        pageFlip.on('flip', (event) => {
          if (suppressFlipEvents) {
            return;
          }
          const newIndex = event?.data;
          const flippedPage = currentWindowPages[newIndex];
          const ctxInfo = getContext();
          if (
            Number.isInteger(flippedPage) &&
            flippedPage >= 1 &&
            flippedPage <= ctxInfo.totalPages
          ) {
            visualStagePage = flippedPage;
            // Khi kéo tay quá nửa rồi thả: chỉ ghi nhận trang mới ở đây, chờ dừng hẳn mới vẽ trang thật
            if (animTargetPage === null && flippedPage !== lastRenderedRealPage) {
              desiredPage = flippedPage;
              pendingRealPage = flippedPage;
              onCommitPage?.(flippedPage);
            }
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

  function settleIdleOverlay(pageToShow) {
    const { pdfDocument, totalPages } = getContext();
    flipStageEl.classList.remove('is-active');
    if (!pdfDocument || totalPages < 2 || pageToShow < 1) {
      return;
    }
    visualStagePage = pageToShow;
    evictOutsideWindow(pageToShow);
    if (bookWidth > 0 && bookHeight > 0) {
      const { pages, activeIndex } = computeWindow(pageToShow, totalPages);
      mountPages(pages, activeIndex, bookWidth, bookHeight);
    }
    schedulePreRenderNeighbors(pageToShow);
  }

  // Chỉ gọi sau khi hiệu ứng lật bằng ảnh đã dừng hẳn: vẽ trang thật rồi mới ẩn ảnh che
  async function handleAnimationSettled() {
    if (isAnimating || isPreparingFlip) {
      return;
    }

    const myToken = flipToken;
    const targetToRender = pendingRealPage ?? animTargetPage;
    animTargetPage = null;

    if (targetToRender === null || targetToRender === lastRenderedRealPage) {
      pendingRealPage = null;
      const settledPage = targetToRender ?? lastRenderedRealPage;
      settleIdleOverlay(settledPage);
      return;
    }

    // Giữ nguyên ảnh trang đích che phía trên cho tới khi trang thật vẽ xong
    flipStageEl.classList.add('is-active');
    isRealRendering = true;

    let renderedOk = false;
    try {
      const result = await onRenderRealPage?.(targetToRender);
      renderedOk = result !== false;
    } finally {
      if (myToken === flipToken) {
        isRealRendering = false;
        if (renderedOk) {
          lastRenderedRealPage = targetToRender;
          pendingRealPage = null;
        }
        if (!isAnimating && !isPreparingFlip) {
          settleIdleOverlay(lastRenderedRealPage || targetToRender);
        }
      }
    }
  }

  // Gọi sau khi render trang thật xong từ main.js (mở sách, zoom, xoay màn hình, nhảy trang)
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

    flipToken += 1;
    isPreparingFlip = false;
    isRealRendering = false;
    animTargetPage = null;
    pendingRealPage = null;
    finishAnimationQuietly();
    flipStageEl.classList.remove('is-active');

    visualStagePage = page;
    lastRenderedRealPage = page;
    desiredPage = page;

    if (totalPages < 2) {
      evictOutsideWindow(page);
      return;
    }

    applyBookDimensions(width, height);
    evictOutsideWindow(page);

    const { pages, activeIndex } = computeWindow(page, totalPages);
    const scaleKey = currentScaleKey;
    void captureCurrentCanvasSnapshot(page, width, height, scaleKey).then(() => {
      if (!isAnimating && !isPreparingFlip && !isRealRendering && visualStagePage === page) {
        mountPages(pages, activeIndex, width, height);
        schedulePreRenderNeighbors(page);
      }
    });
    mountPages(pages, activeIndex, width, height);
    schedulePreRenderNeighbors(page);
  }

  // Đợi đủ ảnh đã decode cho cả trang xuất phát và trang đích trước khi bắt đầu lật
  async function ensurePairReady(fromPage, targetPage, width, height, myToken) {
    const scaleKey = makeScaleKey(width, height);
    if (scaleKey !== currentScaleKey) {
      clearImageCache();
      applyBookDimensions(width, height);
    }

    const loadSingle = (pageNum) => {
      if (hasReadyImage(pageNum)) {
        return Promise.resolve(imageCache.get(pageNum));
      }
      if (
        pageContainerEl.dataset.pageNumber === String(pageNum) &&
        !getContext().isRendering?.()
      ) {
        return captureCurrentCanvasSnapshot(pageNum, width, height, currentScaleKey).then(
          (entry) =>
            entry ||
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

    const [fromEntry, targetEntry] = await Promise.all([
      loadSingle(fromPage),
      loadSingle(targetPage),
    ]);

    if (myToken !== flipToken) {
      return false;
    }
    return Boolean(fromEntry && targetEntry);
  }

  function mountForFlip(fromPage, targetPage, totalPages, width, height) {
    if (Math.abs(targetPage - fromPage) === 1) {
      const { pages, activeIndex } = computeWindow(fromPage, totalPages);
      mountPages(pages, activeIndex, width, height);
      return;
    }
    // Lật liên tiếp nhảy nhiều trang: ghép trực tiếp [trang đang hiện, trang đích]
    if (targetPage > fromPage) {
      mountPages([fromPage, targetPage], 0, width, height);
    } else {
      mountPages([targetPage, fromPage], 1, width, height);
    }
  }

  function flipBy(delta, corner = 'top') {
    const ctxInfo = getContext();
    const { pdfDocument, currentPage, totalPages } = ctxInfo;
    if (!pdfDocument || totalPages < 2) {
      return false;
    }

    const basePage = isAnimating || isPreparingFlip || isRealRendering ? desiredPage || currentPage : currentPage;
    const targetPage = basePage + delta;
    if (targetPage < 1 || targetPage > totalPages) {
      return false;
    }

    const width = pageContainerEl.clientWidth || bookWidth;
    const height = pageContainerEl.clientHeight || bookHeight;
    if (width <= 0 || height <= 0) {
      return false;
    }

    const myToken = ++flipToken;
    desiredPage = targetPage;
    onCommitPage?.(targetPage);

    // Hủy animation đang chạy để lật tiếp về đúng trang đích mới nhất
    const fromPage =
      hasReadyImage(visualStagePage) ? visualStagePage : lastRenderedRealPage || currentPage;

    if (isAnimating) {
      finishAnimationQuietly();
    }
    isRealRendering = false;
    pendingRealPage = targetPage;
    animTargetPage = targetPage;

    if (fromPage === targetPage) {
      void handleAnimationSettled();
      return true;
    }

    // Nếu ảnh nguồn và ảnh đích đã decode sẵn thì lật ngay, không chờ microtask
    if (
      makeScaleKey(width, height) === currentScaleKey &&
      hasReadyImage(fromPage) &&
      hasReadyImage(targetPage)
    ) {
      isPreparingFlip = false;
      evictOutsideWindow(targetPage, [fromPage]);
      mountForFlip(fromPage, targetPage, totalPages, width, height);
      flipStageEl.classList.add('is-active');
      isAnimating = true;
      if (targetPage > fromPage) {
        pageFlip.flipNext(corner);
      } else {
        pageFlip.flipPrev(corner);
      }
      return true;
    }

    // Ảnh đích chưa sẵn sàng: đợi dựng + decode xong rồi mới lật, không hiện ô "Trang N"
    isPreparingFlip = true;
    if (hasReadyImage(fromPage)) {
      flipStageEl.classList.add('is-active');
    }

    void ensurePairReady(fromPage, targetPage, width, height, myToken).then((ready) => {
      if (myToken !== flipToken) {
        return;
      }
      isPreparingFlip = false;
      if (!ready) {
        // Fallback nếu không dựng được ảnh trang: vẽ thẳng trang thật, không kẹt UI
        animTargetPage = null;
        void handleAnimationSettled();
        return;
      }

      evictOutsideWindow(targetPage, [fromPage]);
      mountForFlip(fromPage, targetPage, totalPages, width, height);
      flipStageEl.classList.add('is-active');
      isAnimating = true;
      if (targetPage > fromPage) {
        pageFlip.flipNext(corner);
      } else {
        pageFlip.flipPrev(corner);
      }
    });

    return true;
  }

  // Kiểm tra các điều kiện KHÔNG được lật bằng chạm/vuốt
  function isGestureBlocked() {
    const ctxInfo = getContext();
    if (!ctxInfo.pdfDocument || ctxInfo.totalPages < 2 || ctxInfo.isBlocked?.()) {
      return true;
    }
    if (ctxInfo.zoom > 1.01) {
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

  function beginDrag(activeGesture, clientX, clientY) {
    const { totalPages } = getContext();
    const width = pageContainerEl.clientWidth || bookWidth;
    const height = pageContainerEl.clientHeight || bookHeight;
    if (width <= 0 || height <= 0) {
      return false;
    }

    const fromPage = activeGesture.fromPage;
    const { pages, activeIndex } = computeWindow(fromPage, totalPages);
    mountPages(pages, activeIndex, width, height);

    activeGesture.mode = 'dragging';
    // Hủy kết quả render trang thật cũ nếu người dùng bắt đầu kéo trang tiếp ngay lập tức
    if (isRealRendering) {
      flipToken += 1;
      isRealRendering = false;
    }
    flipStageEl.classList.add('is-active');
    isAnimating = true;
    animTargetPage = null;
    pendingRealPage = null;
    visualStagePage = fromPage;

    pageFlip.startUserTouch(toBookPoint(activeGesture.startX, activeGesture.startY, activeGesture.dir));
    pageFlip.userMove(toBookPoint(clientX, clientY), true);
    return true;
  }

  function cancelGesture() {
    if (!gesture) {
      return;
    }
    const prevGesture = gesture;
    gesture = null;
    if (prevGesture.mode === 'preparing') {
      isPreparingFlip = false;
      flipToken += 1;
    }
    if (prevGesture.mode === 'dragging' && pageFlip) {
      finishAnimationQuietly();
      if (!isRealRendering) {
        flipStageEl.classList.remove('is-active');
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

    // Chụm 2 ngón hoặc nhiều hơn -> hủy ngay cử chỉ lật
    if (activePointerIds.size > 1) {
      cancelGesture();
      return;
    }

    if (event.button !== undefined && event.button !== 0) {
      return;
    }

    if (isGestureBlocked() || isPreparingFlip || isAnimating) {
      return;
    }

    gesture = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      startTime: Date.now(),
      edgeDir: getEdgeDirection(event.clientX),
      dir: null,
      fromPage: visualStagePage || lastRenderedRealPage || getContext().currentPage,
      mode: 'pending',
    };
  }

  function handlePointerMove(event) {
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }

    if (activePointerIds.size > 1 || isGestureBlocked()) {
      cancelGesture();
      return;
    }

    gesture.lastX = event.clientX;
    gesture.lastY = event.clientY;

    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;

    if (gesture.mode === 'pending') {
      const elapsed = Date.now() - gesture.startTime;

      // Cuộn dọc hoặc đã qua thời gian nhấn giữ để chọn chữ -> nhường cho trình duyệt
      if (Math.abs(dy) > SWIPE_START_DISTANCE_PX && Math.abs(dy) > Math.abs(dx)) {
        gesture = null;
        return;
      }
      if (elapsed > LONG_PRESS_CANCEL_MS && Math.hypot(dx, dy) < SWIPE_START_DISTANCE_PX) {
        gesture = null;
        return;
      }

      const isHorizontalDrag =
        Math.abs(dx) > SWIPE_START_DISTANCE_PX && Math.abs(dx) > Math.abs(dy) * SWIPE_HORIZONTAL_RATIO;

      if (!isHorizontalDrag || elapsed > LONG_PRESS_CANCEL_MS) {
        return;
      }

      const dir = dx < 0 ? 'next' : 'prev';
      const { totalPages } = getContext();
      const fromPage = gesture.fromPage;
      const targetPage = dir === 'next' ? fromPage + 1 : fromPage - 1;
      if (targetPage < 1 || targetPage > totalPages) {
        gesture = null;
        return;
      }

      const width = pageContainerEl.clientWidth || bookWidth;
      const height = pageContainerEl.clientHeight || bookHeight;
      if (width <= 0 || height <= 0) {
        gesture = null;
        return;
      }

      gesture.dir = dir;

      if (
        makeScaleKey(width, height) === currentScaleKey &&
        hasReadyImage(fromPage) &&
        hasReadyImage(targetPage)
      ) {
        beginDrag(gesture, event.clientX, event.clientY);
        return;
      }

      // Chưa có ảnh đích đã decode: đợi sẵn sàng rồi mới kéo, không hiện ô "Trang N"
      const activeGesture = gesture;
      activeGesture.mode = 'preparing';
      isPreparingFlip = true;
      const myToken = ++flipToken;
      activeGesture.prepareToken = myToken;

      void ensurePairReady(fromPage, targetPage, width, height, myToken).then((ready) => {
        if (myToken !== flipToken) {
          return;
        }
        isPreparingFlip = false;
        if (!ready) {
          if (gesture === activeGesture) {
            gesture = null;
          }
          return;
        }
        if (gesture === activeGesture && activeGesture.mode === 'preparing') {
          if (isGestureBlocked() || activePointerIds.size > 1) {
            gesture = null;
            return;
          }
          beginDrag(activeGesture, activeGesture.lastX, activeGesture.lastY);
        } else if (activeGesture.releasedWhilePreparing) {
          const pageRect = pageContainerEl.getBoundingClientRect();
          const corner = activeGesture.startY - pageRect.top < pageRect.height / 2 ? 'top' : 'bottom';
          flipBy(dir === 'next' ? 1 : -1, corner);
        }
      });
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

    if (isGestureBlocked()) {
      if (activeGesture.mode === 'preparing') {
        isPreparingFlip = false;
        flipToken += 1;
      } else if (activeGesture.mode === 'dragging') {
        finishAnimationQuietly();
        if (!isRealRendering) {
          flipStageEl.classList.remove('is-active');
        }
      }
      return;
    }

    const dx = event.clientX - activeGesture.startX;
    const dy = event.clientY - activeGesture.startY;
    const elapsed = Date.now() - activeGesture.startTime;
    const pageRect = pageContainerEl.getBoundingClientRect();
    const corner = activeGesture.startY - pageRect.top < pageRect.height / 2 ? 'top' : 'bottom';

    if (activeGesture.mode === 'pending') {
      // Vẫn giữ chạm mép trái/phải 15% để lật (chạm giữa trang không lật)
      if (
        activeGesture.edgeDir &&
        elapsed <= TAP_MAX_DURATION_MS &&
        Math.hypot(dx, dy) <= TAP_MAX_DISTANCE_PX
      ) {
        flipBy(activeGesture.edgeDir === 'next' ? 1 : -1, corner);
      }
      return;
    }

    if (activeGesture.mode === 'preparing') {
      const shouldCommit =
        (elapsed <= FAST_SWIPE_MAX_DURATION_MS &&
          ((activeGesture.dir === 'next' && dx < -FAST_SWIPE_MIN_DISTANCE_PX) ||
            (activeGesture.dir === 'prev' && dx > FAST_SWIPE_MIN_DISTANCE_PX))) ||
        (pageRect.width > 0 && Math.abs(dx) >= pageRect.width * 0.5);
      if (shouldCommit) {
        activeGesture.releasedWhilePreparing = true;
      } else {
        isPreparingFlip = false;
        flipToken += 1;
      }
      return;
    }

    if (activeGesture.mode === 'dragging' && pageFlip) {
      const delta = activeGesture.dir === 'next' ? 1 : -1;
      const isFastSwipe =
        elapsed <= FAST_SWIPE_MAX_DURATION_MS &&
        ((activeGesture.dir === 'next' && dx < -FAST_SWIPE_MIN_DISTANCE_PX) ||
          (activeGesture.dir === 'prev' && dx > FAST_SWIPE_MIN_DISTANCE_PX));

      if (isFastSwipe) {
        flipBy(delta, corner);
      } else {
        pageFlip.userStop(toBookPoint(event.clientX, event.clientY), false);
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

  document.addEventListener('selectionchange', handleSelectionChange);
  viewerContainerEl.addEventListener('pointerdown', handlePointerDown);
  viewerContainerEl.addEventListener('touchmove', handleTouchMovePreventScroll, { passive: false });
  window.addEventListener('pointermove', handlePointerMove);
  window.addEventListener('pointerup', handlePointerUp);
  window.addEventListener('pointercancel', handlePointerCancel);

  function reset() {
    gesture = null;
    activePointerIds.clear();
    flipToken += 1;
    isPreparingFlip = false;
    isRealRendering = false;
    animTargetPage = null;
    pendingRealPage = null;
    visualStagePage = 0;
    lastRenderedRealPage = 0;
    desiredPage = 0;
    finishAnimationQuietly();
    flipStageEl.classList.remove('is-active');
    clearImageCache();
    currentWindowPages = [];
  }

  return {
    flipBy,
    syncCurrentPage,
    cancelGesture,
    reset,
  };
}

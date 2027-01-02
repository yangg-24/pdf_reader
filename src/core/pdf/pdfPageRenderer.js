import { AbortException, RenderingCancelledException, TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs';

// Một listener chọn chữ dùng chung cho mọi text layer (giống TextLayerBuilder của pdf.js)
const selectionLayers = new Map(); // textLayerContainer -> endOfContent
let selectionListenerAC = null;

// Trả .endOfContent về cuối và bỏ trạng thái đang chọn của một text layer
function resetSelectionLayer(textLayerContainer) {
  const endOfContent = selectionLayers.get(textLayerContainer);
  if (endOfContent) {
    textLayerContainer.append(endOfContent);
    endOfContent.style.width = '';
    endOfContent.style.height = '';
    endOfContent.style.userSelect = '';
  }
  textLayerContainer.classList.remove('selecting');
}

function resetAllSelectionLayers() {
  for (const textLayerContainer of selectionLayers.keys()) {
    resetSelectionLayer(textLayerContainer);
  }
}

function enableGlobalSelectionListener() {
  if (selectionListenerAC) {
    return;
  }
  selectionListenerAC = new AbortController();
  const { signal } = selectionListenerAC;
  let isPointerDown = false;

  document.addEventListener(
    'pointerdown',
    () => {
      isPointerDown = true;
    },
    { signal }
  );
  document.addEventListener(
    'pointerup',
    () => {
      isPointerDown = false;
      resetAllSelectionLayers();
    },
    { signal }
  );
  window.addEventListener(
    'blur',
    () => {
      isPointerDown = false;
      resetAllSelectionLayers();
    },
    { signal }
  );
  document.addEventListener(
    'keyup',
    () => {
      if (!isPointerDown) {
        resetAllSelectionLayers();
      }
    },
    { signal }
  );

  let isFirefoxOrModernChromium;
  let prevRange;

  document.addEventListener(
    'selectionchange',
    () => {
      if (selectionLayers.size === 0) {
        return;
      }
      const selection = document.getSelection();
      if (!selection || selection.rangeCount === 0) {
        resetAllSelectionLayers();
        return;
      }

      const activeTextLayers = new Set();
      for (let i = 0; i < selection.rangeCount; i += 1) {
        const range = selection.getRangeAt(i);
        if (range.collapsed && !isPointerDown) {
          continue;
        }
        for (const textLayerContainer of selectionLayers.keys()) {
          if (!activeTextLayers.has(textLayerContainer) && range.intersectsNode(textLayerContainer)) {
            activeTextLayers.add(textLayerContainer);
          }
        }
      }

      for (const textLayerContainer of selectionLayers.keys()) {
        if (activeTextLayers.has(textLayerContainer)) {
          textLayerContainer.classList.add('selecting');
        } else {
          resetSelectionLayer(textLayerContainer);
        }
      }

      if (isFirefoxOrModernChromium === undefined) {
        const firstLayer = selectionLayers.keys().next().value;
        isFirefoxOrModernChromium =
          getComputedStyle(firstLayer).getPropertyValue('-moz-user-select') === 'none';
        if (!isFirefoxOrModernChromium) {
          const chromiumVersion = navigator.userAgentData
            ? navigator.userAgentData.brands.find(({ brand }) => brand === 'Chromium')?.version
            : /\bChrome\/(\d+)\b/.exec(navigator.userAgent)?.[1];
          isFirefoxOrModernChromium = !!chromiumVersion && parseInt(chromiumVersion, 10) >= 148;
        }
      }
      if (isFirefoxOrModernChromium) {
        return;
      }

      // Chromium cũ: dời .endOfContent tới đúng vị trí đầu/cuối vùng chọn để kéo chọn mượt
      const range = selection.getRangeAt(0);
      const modifyStart =
        prevRange &&
        (range.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 ||
          range.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0);
      let anchor = modifyStart ? range.startContainer : range.endContainer;
      if (anchor.nodeType === Node.TEXT_NODE) {
        anchor = anchor.parentNode;
      }
      if (anchor.classList?.contains('highlight')) {
        anchor = anchor.parentNode;
      }
      if (!modifyStart && range.endOffset === 0) {
        do {
          while (!anchor.previousSibling) {
            anchor = anchor.parentNode;
          }
          anchor = anchor.previousSibling;
        } while (!anchor.childNodes.length);
      }
      const parentTextLayer = anchor.parentElement?.closest('.textLayer');
      const endDiv = selectionLayers.get(parentTextLayer);
      if (endDiv) {
        endDiv.style.width = parentTextLayer.style.width;
        endDiv.style.height = parentTextLayer.style.height;
        endDiv.style.userSelect = 'text';
        anchor.parentElement.insertBefore(endDiv, modifyStart ? anchor : anchor.nextSibling);
      }
      prevRange = range.cloneRange();
    },
    { signal }
  );
}

function registerSelectionLayer(textLayerContainer, endOfContent) {
  selectionLayers.set(textLayerContainer, endOfContent);
  enableGlobalSelectionListener();
}

function unregisterSelectionLayer(textLayerContainer) {
  if (!selectionLayers.delete(textLayerContainer)) {
    return;
  }
  if (selectionLayers.size === 0 && selectionListenerAC) {
    selectionListenerAC.abort();
    selectionListenerAC = null;
  }
}

// Gỡ toàn bộ listener chọn chữ cấp module khi hủy hết trình đọc
export function disposeAllSelectionLayers() {
  selectionLayers.clear();
  if (selectionListenerAC) {
    selectionListenerAC.abort();
    selectionListenerAC = null;
  }
}

// Ghép văn bản của một trang từ TextContent, giữ dấu xuống dòng (hasEOL) để tách câu gần đúng
function buildPageText(textContent) {
  let result = '';
  for (const item of textContent.items) {
    if (typeof item.str !== 'string') {
      continue;
    }
    if (item.str.length > 0) {
      if (
        result.length > 0 &&
        !result.endsWith('\n') &&
        !result.endsWith(' ') &&
        !item.str.startsWith(' ')
      ) {
        result += ' ';
      }
      result += item.str;
    }
    if (item.hasEOL) {
      result += '\n';
    }
  }
  return result.normalize('NFC');
}

// Tính kích thước hiển thị và tỷ lệ render vừa vùng xem (fitContainer=true cho phép phóng lớn hơn kích thước gốc)
export function computePageViewport(
  page,
  baseScale,
  { zoom = 1, maxWidth = 0, maxHeight = 0, fitContainer = false } = {}
) {
  const unscaledViewport = page.getViewport({ scale: 1 });
  let effectiveBaseScale = baseScale;
  if (fitContainer) {
    const fitScales = [];
    if (maxWidth > 0 && unscaledViewport.width > 0) {
      fitScales.push(maxWidth / unscaledViewport.width);
    }
    if (maxHeight > 0 && unscaledViewport.height > 0) {
      fitScales.push(maxHeight / unscaledViewport.height);
    }
    if (fitScales.length > 0) {
      effectiveBaseScale = Math.max(0.2, Math.min(...fitScales));
    }
  } else {
    if (maxWidth > 0 && unscaledViewport.width > 0) {
      const fitWidthScale = maxWidth / unscaledViewport.width;
      effectiveBaseScale = Math.min(effectiveBaseScale, fitWidthScale);
    }
    if (maxHeight > 0 && unscaledViewport.height > 0) {
      const fitHeightScale = maxHeight / unscaledViewport.height;
      effectiveBaseScale = Math.min(effectiveBaseScale, fitHeightScale);
    }
    if (maxWidth > 0 || maxHeight > 0) {
      effectiveBaseScale = Math.max(0.2, effectiveBaseScale);
    }
  }
  const renderScale = effectiveBaseScale * zoom;
  const viewport = page.getViewport({ scale: renderScale });
  return {
    viewport,
    renderScale,
    cssWidth: Math.floor(viewport.width),
    cssHeight: Math.floor(viewport.height),
  };
}

// Tạo bộ vẽ trang PDF quản lý đồng bộ cả canvas (HiDPI) lẫn text layer
export function createPdfPageRenderer({
  pageContainer,
  canvas,
  textLayerContainer,
  highlightLayerContainer,
}) {
  const context = canvas.getContext('2d');
  let activeRenderTask = null;
  let activeTextLayer = null;
  let currentRenderId = 0;

  let isDestroyed = false;

  // Chờ promise trong giới hạn thời gian ngắn để tránh treo luồng dọn dẹp
  function settleWithin(promise, timeoutMs = 1000) {
    return Promise.race([
      promise.catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  // Hủy tác vụ render/textLayer hiện tại và chờ canvas được giải phóng hoàn toàn
  async function cancelActiveTasks() {
    if (activeTextLayer) {
      try {
        activeTextLayer.cancel();
      } catch {
        // Bỏ qua lỗi khi hủy text layer
      }
      activeTextLayer = null;
    }

    if (activeRenderTask) {
      const taskToCancel = activeRenderTask;
      activeRenderTask = null;
      try {
        taskToCancel.cancel();
      } catch {
        // Bỏ qua lỗi khi gọi cancel
      }
      await settleWithin(taskToCancel.promise);
    }
  }

  async function cancel() {
    currentRenderId += 1;
    await cancelActiveTasks();
  }

  // Giải phóng bitmap canvas và lớp chữ/highlight nhưng giữ nguyên kích thước khung trang (dùng cho chế độ liền mạch)
  function releaseBitmap() {
    context.clearRect(0, 0, canvas.width, canvas.height);
    canvas.width = 0;
    canvas.height = 0;
    canvas.style.width = '';
    canvas.style.height = '';
    highlightLayerContainer?.replaceChildren();
    unregisterSelectionLayer(textLayerContainer);
    textLayerContainer.classList.remove('selecting');
    textLayerContainer.replaceChildren();
  }

  // Xóa sạch bitmap trên canvas, lớp highlight và text layer cũ để tránh sót trang trước
  function clear() {
    releaseBitmap();
    pageContainer.style.width = '';
    pageContainer.style.height = '';
    pageContainer.style.removeProperty('--total-scale-factor');
    delete pageContainer.dataset.pageNumber;
    delete textLayerContainer.dataset.pageNumber;
  }

  async function renderPage(
    pdfDocument,
    pageNumber,
    baseScale,
    { zoom = 1, maxWidth = 0, maxHeight = 0, fitContainer = false } = {}
  ) {
    if (isDestroyed) {
      return { cancelled: true, hasSelectableText: true, pageText: '', renderScale: 0 };
    }
    const renderId = ++currentRenderId;
    await cancelActiveTasks();

    if (isDestroyed || renderId !== currentRenderId || pdfDocument.loadingTask?.destroyed) {
      return { cancelled: true, hasSelectableText: true, pageText: '', renderScale: 0 };
    }

    const page = await pdfDocument.getPage(pageNumber);
    if (isDestroyed || renderId !== currentRenderId || pdfDocument.loadingTask?.destroyed) {
      return { cancelled: true, hasSelectableText: true, pageText: '', renderScale: 0 };
    }

    // Tính viewport theo vùng xem (trên Android tự phóng/thu vừa khít ở mức 100%)
    const { viewport, renderScale, cssWidth, cssHeight } = computePageViewport(
      page,
      baseScale,
      { zoom, maxWidth, maxHeight, fitContainer }
    );
    const outputScale = window.devicePixelRatio || 1;

    // Đồng bộ kích thước khung trang, số trang và biến --total-scale-factor cho CSS của TextLayer
    pageContainer.dataset.pageNumber = String(pageNumber);
    textLayerContainer.dataset.pageNumber = String(pageNumber);
    pageContainer.style.width = `${cssWidth}px`;
    pageContainer.style.height = `${cssHeight}px`;
    const totalScaleFactor = viewport.scale * (viewport.userUnit || 1);
    pageContainer.style.setProperty('--total-scale-factor', String(totalScaleFactor));

    // Tăng độ phân giải bitmap của canvas theo devicePixelRatio để chữ sắc nét
    canvas.width = Math.floor(viewport.width * outputScale);
    canvas.height = Math.floor(viewport.height * outputScale);
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;

    const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null;

    unregisterSelectionLayer(textLayerContainer);
    textLayerContainer.classList.remove('selecting');
    textLayerContainer.replaceChildren();

    try {
      activeRenderTask = page.render({
        canvasContext: context,
        transform,
        viewport,
      });
      await activeRenderTask.promise;
      activeRenderTask = null;

      if (renderId !== currentRenderId || pdfDocument.loadingTask?.destroyed) {
        return { cancelled: true, hasSelectableText: true, pageText: '', renderScale: 0 };
      }

      // Dựng TextLayer dùng đúng viewport của canvas để vùng bôi đen trùng khít chữ
      activeTextLayer = new TextLayer({
        textContentSource: page.streamTextContent({
          includeMarkedContent: true,
          disableNormalization: true,
        }),
        container: textLayerContainer,
        viewport,
      });

      await activeTextLayer.render();

      if (renderId !== currentRenderId || pdfDocument.loadingTask?.destroyed) {
        return { cancelled: true, hasSelectableText: true, pageText: '', renderScale: 0 };
      }

      const endOfContent = document.createElement('div');
      endOfContent.className = 'endOfContent';
      textLayerContainer.append(endOfContent);
      registerSelectionLayer(textLayerContainer, endOfContent);

      const hasSelectableText = activeTextLayer.textContentItemsStr.some(
        (text) => text.trim().length > 0
      );
      activeTextLayer = null;

      let pageText = '';
      if (hasSelectableText) {
        const textContent = await page.getTextContent();
        if (renderId !== currentRenderId || pdfDocument.loadingTask?.destroyed) {
          return { cancelled: true, hasSelectableText: true, pageText: '', renderScale: 0 };
        }
        pageText = buildPageText(textContent);
      }

      return { cancelled: false, hasSelectableText, pageText, renderScale };
    } catch (error) {
      if (
        renderId !== currentRenderId ||
        error instanceof RenderingCancelledException ||
        error instanceof AbortException ||
        error?.name === 'RenderingCancelledException' ||
        error?.name === 'AbortException'
      ) {
        return { cancelled: true, hasSelectableText: true, pageText: '', renderScale: 0 };
      }
      throw error;
    }
  }

  async function destroy() {
    if (isDestroyed) {
      return;
    }
    isDestroyed = true;
    currentRenderId += 1;
    await cancelActiveTasks();
    clear();
  }

  return {
    renderPage,
    cancel,
    releaseBitmap,
    clear,
    destroy,
  };
}

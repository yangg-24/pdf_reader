import { AbortException, RenderingCancelledException, TextLayer } from 'pdfjs-dist';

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

// Tính kích thước hiển thị và tỷ lệ render vừa chiều rộng (và tùy chọn vừa chiều cao) vùng xem
export function computePageViewport(
  page,
  baseScale,
  { zoom = 1, maxWidth = 0, maxHeight = 0 } = {}
) {
  const unscaledViewport = page.getViewport({ scale: 1 });
  let effectiveBaseScale = baseScale;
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

  // Hỗ trợ giới hạn vùng chọn chữ gọn bên trong .textLayer khi kéo chuột
  function handleMouseDown() {
    textLayerContainer.classList.add('selecting');
  }
  function handleMouseUp() {
    textLayerContainer.classList.remove('selecting');
  }
  textLayerContainer.addEventListener('mousedown', handleMouseDown);
  window.addEventListener('mouseup', handleMouseUp);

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
    { zoom = 1, maxWidth = 0, maxHeight = 0 } = {}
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

    // Nếu vùng xem hẹp hơn kích thước 100%, tự co scale cơ sở cho vừa khung xem
    const { viewport, renderScale, cssWidth, cssHeight } = computePageViewport(
      page,
      baseScale,
      { zoom, maxWidth, maxHeight }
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
    textLayerContainer.removeEventListener('mousedown', handleMouseDown);
    window.removeEventListener('mouseup', handleMouseUp);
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

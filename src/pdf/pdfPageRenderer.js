import { AbortException, RenderingCancelledException, TextLayer } from 'pdfjs-dist';

// Tạo bộ vẽ trang PDF quản lý đồng bộ cả canvas (HiDPI) lẫn text layer
export function createPdfPageRenderer({ pageContainer, canvas, textLayerContainer }) {
  const context = canvas.getContext('2d');
  let activeRenderTask = null;
  let activeTextLayer = null;
  let currentRenderId = 0;

  // Hỗ trợ giới hạn vùng chọn chữ gọn bên trong .textLayer khi kéo chuột
  textLayerContainer.addEventListener('mousedown', () => {
    textLayerContainer.classList.add('selecting');
  });
  window.addEventListener('mouseup', () => {
    textLayerContainer.classList.remove('selecting');
  });

  function cancelActiveRender() {
    if (activeRenderTask) {
      activeRenderTask.cancel();
      activeRenderTask = null;
    }
    if (activeTextLayer) {
      activeTextLayer.cancel();
      activeTextLayer = null;
    }
  }

  async function renderPage(pdfDocument, pageNumber, scale) {
    const renderId = ++currentRenderId;
    cancelActiveRender();

    const page = await pdfDocument.getPage(pageNumber);
    if (renderId !== currentRenderId) {
      return { cancelled: true, hasSelectableText: true };
    }

    const viewport = page.getViewport({ scale });
    const outputScale = window.devicePixelRatio || 1;
    const cssWidth = Math.floor(viewport.width);
    const cssHeight = Math.floor(viewport.height);

    // Đồng bộ kích thước khung trang và biến --total-scale-factor cho CSS của TextLayer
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

      if (renderId !== currentRenderId) {
        return { cancelled: true, hasSelectableText: true };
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

      if (renderId !== currentRenderId) {
        return { cancelled: true, hasSelectableText: true };
      }

      const endOfContent = document.createElement('div');
      endOfContent.className = 'endOfContent';
      textLayerContainer.append(endOfContent);

      const hasSelectableText = activeTextLayer.textContentItemsStr.some(
        (text) => text.trim().length > 0
      );
      activeTextLayer = null;

      return { cancelled: false, hasSelectableText };
    } catch (error) {
      if (
        error instanceof RenderingCancelledException ||
        error instanceof AbortException ||
        error?.name === 'RenderingCancelledException' ||
        error?.name === 'AbortException'
      ) {
        return { cancelled: true, hasSelectableText: true };
      }
      throw error;
    }
  }

  return {
    renderPage,
    cancel: cancelActiveRender,
  };
}

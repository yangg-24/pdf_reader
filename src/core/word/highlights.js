// Lớp vẽ các hình chữ nhật highlight vàng nhạt bán trong suốt trên trang PDF hiện tại
export function createHighlightLayer(highlightLayerEl) {
  function clear() {
    highlightLayerEl.replaceChildren();
  }

  function render(entries, renderScale) {
    clear();

    if (!entries?.length || !renderScale) {
      return;
    }

    const fragment = document.createDocumentFragment();

    for (const entry of entries) {
      for (const rect of entry.rects) {
        const rectEl = document.createElement('div');
        rectEl.className = 'highlight-rect';
        rectEl.dataset.entryId = entry.id;
        // Nhân lại tọa độ gốc với renderScale hiện tại để khớp khi phóng to/thu nhỏ
        rectEl.style.left = `${rect.x * renderScale}px`;
        rectEl.style.top = `${rect.y * renderScale}px`;
        rectEl.style.width = `${rect.width * renderScale}px`;
        rectEl.style.height = `${rect.height * renderScale}px`;
        fragment.append(rectEl);
      }
    }

    highlightLayerEl.append(fragment);
  }

  return {
    render,
    clear,
  };
}

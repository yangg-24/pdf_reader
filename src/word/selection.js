const MAX_SELECTION_LENGTH = 100;
const MIN_RECT_SIZE = 0.5;
const BUTTON_GAP = 8;
const VIEWPORT_PADDING = 8;
const SENTENCE_END_CHARS = new Set(['.', '!', '?']);

// Trích câu chứa từ đã chọn từ văn bản của trang hiện tại.
// Ghi chú: Đây là cách làm gần đúng khi từ xuất hiện nhiều lần trên cùng trang (chỉ lấy lần khớp đầu tiên).
function extractContextSentence(pageText, selectedText) {
  if (!pageText || !selectedText) {
    return '';
  }

  let matchIndex = pageText.indexOf(selectedText);
  if (matchIndex === -1) {
    matchIndex = pageText.toLowerCase().indexOf(selectedText.toLowerCase());
  }
  if (matchIndex === -1) {
    return '';
  }

  let startIndex = matchIndex;
  while (startIndex > 0) {
    const prevChar = pageText[startIndex - 1];
    if (prevChar === '\n' || SENTENCE_END_CHARS.has(prevChar)) {
      break;
    }
    startIndex -= 1;
  }

  let endIndex = matchIndex + selectedText.length;
  while (endIndex < pageText.length) {
    const currentChar = pageText[endIndex];
    if (currentChar === '\n') {
      break;
    }
    if (SENTENCE_END_CHARS.has(currentChar)) {
      endIndex += 1;
      break;
    }
    endIndex += 1;
  }

  return pageText.slice(startIndex, endIndex).replace(/\s+/g, ' ').trim().normalize('NFC');
}

function getPageNumberFromNode(node) {
  const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  return element?.closest('[data-page-number]')?.dataset?.pageNumber ?? null;
}

// Quản lý vùng bôi đen trong text layer, kiểm tra hợp lệ và hiển thị nút nổi "Thêm vào bảng"
export function createSelectionController({
  viewerContainerEl,
  pageContainerEl,
  textLayerEl,
  addButtonEl,
  getState,
  onAddWord,
  onValidationError,
}) {
  let rafId = null;

  function hideButton() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    addButtonEl.hidden = true;
  }

  function positionButton(boundingRect) {
    addButtonEl.hidden = false;

    const buttonWidth = addButtonEl.offsetWidth;
    const buttonHeight = addButtonEl.offsetHeight;

    // Ưu tiên đặt nút phía trên vùng chọn; nếu sát mép trên thì đặt xuống dưới
    let top = boundingRect.top - buttonHeight - BUTTON_GAP;
    if (top < VIEWPORT_PADDING) {
      top = boundingRect.bottom + BUTTON_GAP;
    }
    top = Math.min(top, window.innerHeight - buttonHeight - VIEWPORT_PADDING);
    top = Math.max(VIEWPORT_PADDING, top);

    const maxLeft = Math.max(VIEWPORT_PADDING, window.innerWidth - buttonWidth - VIEWPORT_PADDING);
    const left = Math.min(Math.max(VIEWPORT_PADDING, boundingRect.left), maxLeft);

    addButtonEl.style.top = `${Math.round(top)}px`;
    addButtonEl.style.left = `${Math.round(left)}px`;
  }

  function analyzeSelection() {
    const { docId, currentPage, renderScale } = getState();
    if (!docId || !currentPage || !renderScale) {
      return { status: 'empty' };
    }

    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      return { status: 'empty' };
    }

    const range = selection.getRangeAt(0);
    const startInside = textLayerEl.contains(range.startContainer);
    const endInside = textLayerEl.contains(range.endContainer);

    // Bỏ qua nếu người dùng đang bôi đen ở phần giao diện khác ngoài text layer
    if (!startInside && !endInside) {
      return { status: 'outside' };
    }

    const startPage = getPageNumberFromNode(range.startContainer);
    const endPage = getPageNumberFromNode(range.endContainer);
    if (
      !startInside ||
      !endInside ||
      !startPage ||
      startPage !== endPage ||
      startPage !== String(currentPage)
    ) {
      return {
        status: 'error',
        message: 'Chỉ được đánh dấu từ nằm trong một trang PDF, chưa hỗ trợ chọn trải nhiều trang.',
      };
    }

    const normalizedText = range.toString().replace(/\s+/g, ' ').trim().normalize('NFC');
    if (!normalizedText) {
      return { status: 'empty' };
    }

    if (normalizedText.length > MAX_SELECTION_LENGTH) {
      return {
        status: 'error',
        message: `Vùng chọn vượt quá giới hạn ${MAX_SELECTION_LENGTH} ký tự.`,
      };
    }

    const pageRect = pageContainerEl.getBoundingClientRect();
    const baseRects = Array.from(range.getClientRects())
      .filter((rect) => rect.width > MIN_RECT_SIZE && rect.height > MIN_RECT_SIZE)
      .map((rect) => ({
        x: (rect.left - pageRect.left) / renderScale,
        y: (rect.top - pageRect.top) / renderScale,
        width: rect.width / renderScale,
        height: rect.height / renderScale,
      }));

    if (baseRects.length === 0) {
      return { status: 'empty' };
    }

    return {
      status: 'valid',
      text: normalizedText,
      rects: baseRects,
      boundingRect: range.getBoundingClientRect(),
    };
  }

  function evaluateSelection({ notifyOnError = false } = {}) {
    const result = analyzeSelection();
    if (result.status === 'valid') {
      positionButton(result.boundingRect);
      return;
    }

    hideButton();
    if (notifyOnError && result.status === 'error') {
      onValidationError?.(result.message);
    }
  }

  function scheduleEvaluation(event) {
    if (event?.target && addButtonEl.contains(event.target)) {
      return;
    }
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
    }
    rafId = requestAnimationFrame(() => {
      rafId = null;
      evaluateSelection({ notifyOnError: true });
    });
  }

  // Chặn mousedown để giữ nguyên vùng chọn khi người dùng bấm nút "Thêm vào bảng"
  addButtonEl.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });

  addButtonEl.addEventListener('click', () => {
    const result = analyzeSelection();
    if (result.status !== 'valid') {
      hideButton();
      if (result.status === 'error') {
        onValidationError?.(result.message);
      }
      return;
    }

    const { docId, currentPage, pageText } = getState();
    const context = extractContextSentence(pageText, result.text);

    onAddWord?.({
      docId,
      text: result.text,
      page: currentPage,
      context,
      rects: result.rects,
    });

    window.getSelection()?.removeAllRanges();
    hideButton();
  });

  document.addEventListener('mouseup', scheduleEvaluation);
  document.addEventListener('keyup', scheduleEvaluation);
  document.addEventListener('selectionchange', () => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      hideButton();
    }
  });

  viewerContainerEl.addEventListener('scroll', hideButton, { passive: true });
  window.addEventListener('scroll', hideButton, { passive: true });
  window.addEventListener('resize', hideButton);

  return {
    hideButton,
  };
}

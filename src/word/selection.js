const MAX_SELECTION_LENGTH = 100;
const MIN_RECT_SIZE = 0.5;
const BUTTON_GAP = 8;
const VIEWPORT_PADDING = 8;
const SELECTION_SETTLE_MS = 300;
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

function isEditableElement(element) {
  if (!(element instanceof HTMLElement)) {
    return false;
  }
  if (element.isContentEditable) {
    return true;
  }
  return element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT';
}

// Quản lý vùng bôi đen trong text layer, kiểm tra hợp lệ và hiển thị nút/thanh "Thêm vào bảng"
export function createSelectionController({
  viewerContainerEl,
  pageContainerEl,
  textLayerEl,
  addBarEl,
  addPreviewEl,
  addButtonEl,
  getState,
  onAddWord,
  onValidationError,
}) {
  const coarsePointerQuery = window.matchMedia?.('(pointer: coarse)') ?? null;
  let settleTimerId = null;
  let savedSelection = null;
  let lastErrorSignature = '';
  let isPressingAdd = false;
  let pressResetTimerId = null;

  function isCoarsePointer() {
    return Boolean(coarsePointerQuery?.matches);
  }

  function clearSettleTimer() {
    if (settleTimerId !== null) {
      clearTimeout(settleTimerId);
      settleTimerId = null;
    }
  }

  function clearPressGuard() {
    isPressingAdd = false;
    if (pressResetTimerId !== null) {
      clearTimeout(pressResetTimerId);
      pressResetTimerId = null;
    }
  }

  function hideButton() {
    clearSettleTimer();
    savedSelection = null;
    addBarEl.hidden = true;
    addBarEl.style.top = '';
    addBarEl.style.left = '';
    if (addPreviewEl) {
      addPreviewEl.textContent = '';
    }
  }

  function positionButton(boundingRect, selectedText) {
    if (addPreviewEl) {
      addPreviewEl.textContent = selectedText;
    }
    addBarEl.hidden = false;

    // Trên màn cảm ứng dùng thanh cố định ở đáy màn hình qua CSS, không đặt tọa độ nổi
    if (isCoarsePointer()) {
      addBarEl.style.top = '';
      addBarEl.style.left = '';
      return;
    }

    const barWidth = addBarEl.offsetWidth;
    const barHeight = addBarEl.offsetHeight;

    // Ưu tiên đặt nút phía trên vùng chọn; nếu sát mép trên thì đặt xuống dưới
    let top = boundingRect.top - barHeight - BUTTON_GAP;
    if (top < VIEWPORT_PADDING) {
      top = boundingRect.bottom + BUTTON_GAP;
    }
    top = Math.min(top, window.innerHeight - barHeight - VIEWPORT_PADDING);
    top = Math.max(VIEWPORT_PADDING, top);

    const maxLeft = Math.max(VIEWPORT_PADDING, window.innerWidth - barWidth - VIEWPORT_PADDING);
    const left = Math.min(Math.max(VIEWPORT_PADDING, boundingRect.left), maxLeft);

    addBarEl.style.top = `${Math.round(top)}px`;
    addBarEl.style.left = `${Math.round(left)}px`;
  }

  function analyzeSelection() {
    const { docId, currentPage, renderScale, pageText } = getState();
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
      docId,
      page: currentPage,
      text: normalizedText,
      context: extractContextSentence(pageText, normalizedText),
      rects: baseRects,
      boundingRect: range.getBoundingClientRect(),
    };
  }

  function evaluateSelection({ notifyOnError = false } = {}) {
    const result = analyzeSelection();
    if (result.status === 'valid') {
      lastErrorSignature = '';
      // Lưu sẵn kết quả chọn hợp lệ lúc hiện nút để thêm từ kể cả khi vùng chọn bị xóa
      savedSelection = {
        docId: result.docId,
        text: result.text,
        page: result.page,
        context: result.context,
        rects: result.rects,
      };
      positionButton(result.boundingRect, result.text);
      return;
    }

    hideButton();
    if (result.status === 'error') {
      if (notifyOnError && result.message !== lastErrorSignature) {
        lastErrorSignature = result.message;
        onValidationError?.(result.message);
      }
      return;
    }
    lastErrorSignature = '';
  }

  function handleSelectionChange() {
    if (isPressingAdd) {
      return;
    }

    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      lastErrorSignature = '';
      hideButton();
      return;
    }

    const range = selection.getRangeAt(0);
    const startInside = textLayerEl.contains(range.startContainer);
    const endInside = textLayerEl.contains(range.endContainer);
    if (!startInside && !endInside) {
      lastErrorSignature = '';
      hideButton();
      return;
    }

    // Ẩn nút/kết quả cũ và chờ vùng chọn đứng yên ~300ms (kể cả khi kéo tay cầm chọn)
    hideButton();
    settleTimerId = setTimeout(() => {
      settleTimerId = null;
      if (isPressingAdd) {
        return;
      }
      evaluateSelection({ notifyOnError: true });
    }, SELECTION_SETTLE_MS);
  }

  // Chặn pointerdown/mousedown trên nút và thanh để giữ vùng chọn và bảo toàn kết quả đã lưu
  function handlePressStart(event) {
    event.preventDefault();
    isPressingAdd = true;
    if (pressResetTimerId !== null) {
      clearTimeout(pressResetTimerId);
    }
    pressResetTimerId = setTimeout(() => {
      isPressingAdd = false;
      pressResetTimerId = null;
      if (!addBarEl.hidden && !savedSelection) {
        hideButton();
      }
    }, 600);
  }

  addBarEl.addEventListener('pointerdown', handlePressStart);
  addBarEl.addEventListener('mousedown', handlePressStart);
  addBarEl.addEventListener('pointercancel', clearPressGuard);

  addButtonEl.addEventListener('click', () => {
    clearPressGuard();

    let payload = savedSelection;
    if (!payload) {
      const result = analyzeSelection();
      if (result.status !== 'valid') {
        hideButton();
        if (result.status === 'error') {
          onValidationError?.(result.message);
        }
        return;
      }
      payload = {
        docId: result.docId,
        text: result.text,
        page: result.page,
        context: result.context,
        rects: result.rects,
      };
    }

    hideButton();
    if (!isEditableElement(document.activeElement)) {
      window.getSelection()?.removeAllRanges();
    }

    onAddWord?.(payload);
  });

  document.addEventListener('selectionchange', handleSelectionChange);

  function handleViewportChange() {
    // Trên cảm ứng thanh cố định ở đáy màn hình nên không ẩn khi cuộn nhẹ
    if (!isCoarsePointer()) {
      hideButton();
    }
  }

  viewerContainerEl.addEventListener('scroll', handleViewportChange, { passive: true });
  window.addEventListener('scroll', handleViewportChange, { passive: true });
  window.addEventListener('resize', () => {
    if (!isCoarsePointer()) {
      hideButton();
    }
  });

  return {
    hideButton,
  };
}

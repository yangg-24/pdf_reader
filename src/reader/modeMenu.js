const MODE_STORAGE_KEY = 'pdf-reader-mode';
const VALID_MODES = new Set(['single', 'spread', 'continuous']);

// SVG inline (không dùng tài nguyên ngoài) cho nút menu và 3 dòng chọn chế độ
function createSvgIcon(pathsMarkup) {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  for (const spec of pathsMarkup) {
    const el = document.createElementNS(svgNS, spec.tag);
    for (const [key, value] of Object.entries(spec.attrs)) {
      el.setAttribute(key, String(value));
    }
    svg.append(el);
  }
  return svg;
}

const ICON_SPECS = {
  menu: [
    { tag: 'rect', attrs: { x: 4, y: 5, width: 16, height: 14, rx: 2 } },
    { tag: 'line', attrs: { x1: 8, y1: 10, x2: 16, y2: 10 } },
    { tag: 'line', attrs: { x1: 8, y1: 14, x2: 13, y2: 14 } },
  ],
  single: [
    { tag: 'rect', attrs: { x: 6, y: 3, width: 12, height: 18, rx: 2 } },
    { tag: 'line', attrs: { x1: 9, y1: 8, x2: 15, y2: 8 } },
    { tag: 'line', attrs: { x1: 9, y1: 12, x2: 15, y2: 12 } },
    { tag: 'line', attrs: { x1: 9, y1: 16, x2: 13, y2: 16 } },
  ],
  spread: [
    { tag: 'rect', attrs: { x: 2, y: 4, width: 9, height: 16, rx: 1.5 } },
    { tag: 'rect', attrs: { x: 13, y: 4, width: 9, height: 16, rx: 1.5 } },
  ],
  continuous: [
    { tag: 'rect', attrs: { x: 6, y: 2.5, width: 12, height: 7.5, rx: 1.5 } },
    { tag: 'rect', attrs: { x: 6, y: 14, width: 12, height: 7.5, rx: 1.5 } },
  ],
};

const MODE_OPTIONS = [
  { id: 'single', label: '1 trang' },
  { id: 'spread', label: '2 trang' },
  { id: 'continuous', label: 'Liền mạch' },
];

export function loadSavedReaderMode() {
  try {
    const raw = window.localStorage?.getItem(MODE_STORAGE_KEY);
    if (raw && VALID_MODES.has(raw)) {
      return raw;
    }
  } catch {
    // Bỏ qua lỗi khi WebView/trình duyệt chặn localStorage
  }
  return 'single';
}

export function saveReaderMode(mode) {
  if (!VALID_MODES.has(mode)) {
    return;
  }
  try {
    window.localStorage?.setItem(MODE_STORAGE_KEY, mode);
  } catch {
    // Bỏ qua lỗi khi không ghi được localStorage
  }
}

// Tạo menu chọn chế độ đọc kiểu Apple Books và nhãn số trang ở đáy màn hình đọc
export function createModeMenu({
  containerEl,
  initialMode = 'single',
  onSelectMode,
}) {
  let currentMode = VALID_MODES.has(initialMode) ? initialMode : 'single';
  let isOpen = false;
  let isHiddenByAddBar = false;

  const footerEl = document.createElement('div');
  footerEl.className = 'reader-bottom-bar';

  const pageLabelEl = document.createElement('div');
  pageLabelEl.className = 'reader-page-footer-indicator';
  pageLabelEl.setAttribute('aria-live', 'polite');
  pageLabelEl.textContent = '';

  const menuAnchorEl = document.createElement('div');
  menuAnchorEl.className = 'mode-menu-anchor';

  const popoverEl = document.createElement('div');
  popoverEl.className = 'mode-menu-popover';
  popoverEl.setAttribute('role', 'group');
  popoverEl.setAttribute('aria-label', 'Chọn chế độ đọc');
  popoverEl.hidden = true;

  const optionButtons = new Map();
  for (const option of MODE_OPTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mode-menu-item';
    btn.dataset.mode = option.id;
    btn.setAttribute('aria-pressed', String(option.id === currentMode));

    const iconWrap = document.createElement('span');
    iconWrap.className = 'mode-menu-item-icon';
    iconWrap.append(createSvgIcon(ICON_SPECS[option.id]));

    const labelEl = document.createElement('span');
    labelEl.className = 'mode-menu-item-label';
    labelEl.textContent = option.label;

    const checkEl = document.createElement('span');
    checkEl.className = 'mode-menu-item-check';
    checkEl.setAttribute('aria-hidden', 'true');
    checkEl.textContent = option.id === currentMode ? '✓' : '';

    btn.append(iconWrap, labelEl, checkEl);
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      const nextMode = option.id;
      close();
      if (nextMode !== currentMode) {
        setMode(nextMode);
        onSelectMode?.(nextMode);
      }
    });

    optionButtons.set(option.id, { btn, checkEl });
    popoverEl.append(btn);
  }

  const triggerBtn = document.createElement('button');
  triggerBtn.type = 'button';
  triggerBtn.className = 'mode-menu-trigger';
  triggerBtn.setAttribute('aria-label', 'Chế độ đọc');
  triggerBtn.setAttribute('aria-expanded', 'false');
  triggerBtn.setAttribute('aria-haspopup', 'true');
  triggerBtn.append(createSvgIcon(ICON_SPECS.menu));

  triggerBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    if (isOpen) {
      close();
    } else {
      open();
    }
  });

  // Chặn toàn bộ sự kiện chạm/chuột trên nút và bảng nổi để không kích hoạt lật trang ở vùng mép 15%
  function stopGesturePropagation(event) {
    event.stopPropagation();
  }
  for (const eventName of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend']) {
    menuAnchorEl.addEventListener(eventName, stopGesturePropagation);
  }

  menuAnchorEl.append(popoverEl, triggerBtn);
  footerEl.append(pageLabelEl, menuAnchorEl);
  containerEl.append(footerEl);

  function syncOptionsUI() {
    for (const [id, { btn, checkEl }] of optionButtons.entries()) {
      const selected = id === currentMode;
      btn.setAttribute('aria-pressed', String(selected));
      btn.classList.toggle('is-active', selected);
      checkEl.textContent = selected ? '✓' : '';
    }
  }

  function open() {
    if (isOpen || isHiddenByAddBar) {
      return;
    }
    isOpen = true;
    popoverEl.hidden = false;
    triggerBtn.setAttribute('aria-expanded', 'true');
    syncOptionsUI();
  }

  function close() {
    if (!isOpen) {
      return;
    }
    isOpen = false;
    popoverEl.hidden = true;
    triggerBtn.setAttribute('aria-expanded', 'false');
  }

  function setMode(mode) {
    if (!VALID_MODES.has(mode)) {
      return;
    }
    currentMode = mode;
    syncOptionsUI();
  }

  function setPageLabel(text) {
    pageLabelEl.textContent = text || '';
  }

  function setHiddenForAddWordBar(hidden) {
    isHiddenByAddBar = Boolean(hidden);
    menuAnchorEl.classList.toggle('is-suppressed', isHiddenByAddBar);
    if (isHiddenByAddBar) {
      close();
    }
  }

  function handleDocumentPointerDown(event) {
    if (!isOpen) {
      return;
    }
    if (!menuAnchorEl.contains(event.target)) {
      close();
    }
  }

  document.addEventListener('pointerdown', handleDocumentPointerDown, true);

  function destroy() {
    close();
    document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
    footerEl.remove();
  }

  syncOptionsUI();

  return {
    open,
    close,
    isOpen: () => isOpen,
    getMode: () => currentMode,
    setMode,
    setPageLabel,
    setHiddenForAddWordBar,
    destroy,
  };
}

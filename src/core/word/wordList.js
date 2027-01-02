const MAX_CONTEXT_PREVIEW_LENGTH = 120;

function truncateContext(context) {
  if (!context) {
    return '';
  }
  if (context.length <= MAX_CONTEXT_PREVIEW_LENGTH) {
    return context;
  }
  return `${context.slice(0, MAX_CONTEXT_PREVIEW_LENGTH - 1).trimEnd()}…`;
}

// Tạo ô nhập chỉnh sửa tại chỗ, chỉ lưu khi blur hoặc nhấn Enter (không lưu mỗi phím gõ)
function createInlineInput({
  className,
  initialValue,
  placeholder = '',
  ariaLabel,
  allowEmpty = true,
  onCommit,
}) {
  const inputEl = document.createElement('input');
  inputEl.type = 'text';
  inputEl.className = className;
  inputEl.value = initialValue;
  if (placeholder) {
    inputEl.placeholder = placeholder;
  }
  inputEl.setAttribute('aria-label', ariaLabel);

  let lastSavedValue = initialValue;
  let isCommitting = false;

  async function commitIfChanged() {
    if (isCommitting) {
      return;
    }

    const normalized = inputEl.value.trim().normalize('NFC');
    if (!allowEmpty && !normalized) {
      // Không cho xóa trắng ô "Từ"; khôi phục lại giá trị đã lưu
      inputEl.value = lastSavedValue;
      return;
    }

    inputEl.value = normalized;
    if (normalized === lastSavedValue) {
      return;
    }

    isCommitting = true;
    try {
      const savedValue = await onCommit(normalized);
      lastSavedValue = typeof savedValue === 'string' ? savedValue : normalized;
      inputEl.value = lastSavedValue;
    } finally {
      isCommitting = false;
    }
  }

  inputEl.addEventListener('click', (event) => {
    event.stopPropagation();
  });

  // Khi bàn phím ảo hiện lên, đợi layout ổn định rồi cuộn ô đang gõ vào vùng nhìn thấy
  inputEl.addEventListener('focus', () => {
    requestAnimationFrame(() => {
      if (document.activeElement === inputEl) {
        inputEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    });
    setTimeout(() => {
      if (document.activeElement === inputEl) {
        inputEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }, 220);
  });

  inputEl.addEventListener('keydown', (event) => {
    // Chặn nổi bọt để gõ chữ (nhất là phím W) trong ô nhập không bật/tắt bảng từ
    event.stopPropagation();

    if (event.isComposing || event.keyCode === 229) {
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      commitIfChanged();
      inputEl.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      inputEl.value = lastSavedValue;
      inputEl.blur();
    }
  });

  inputEl.addEventListener('blur', () => {
    commitIfChanged();
  });

  return inputEl;
}

// Hiển thị danh sách từ đã đánh dấu, cho phép sửa Từ/Nghĩa, nhảy trang và xóa từ
export function createWordList({
  listEl,
  emptyEl,
  countEl,
  onSelectEntry,
  onUpdateEntry,
  onDeleteEntry,
}) {
  function render(entries) {
    countEl.textContent = String(entries.length);
    emptyEl.hidden = entries.length > 0;
    listEl.replaceChildren();

    if (entries.length === 0) {
      return;
    }

    const fragment = document.createDocumentFragment();

    for (const entry of entries) {
      const itemEl = document.createElement('li');
      itemEl.className = 'word-item';
      itemEl.dataset.entryId = entry.id;

      const headerEl = document.createElement('div');
      headerEl.className = 'word-item-header';

      const textInputEl = createInlineInput({
        className: 'word-item-text-input',
        initialValue: entry.text,
        ariaLabel: 'Sửa từ',
        allowEmpty: false,
        onCommit: async (nextText) => {
          const updated = await onUpdateEntry?.(entry.id, { text: nextText });
          return updated?.text ?? nextText;
        },
      });

      const actionsEl = document.createElement('div');
      actionsEl.className = 'word-item-actions';

      const pageEl = document.createElement('span');
      pageEl.className = 'word-item-page';
      pageEl.textContent = `Trang ${entry.page}`;

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'word-delete-btn';
      deleteBtn.textContent = 'Xóa';
      deleteBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        onDeleteEntry?.(entry);
      });

      actionsEl.append(pageEl, deleteBtn);
      headerEl.append(textInputEl, actionsEl);

      const meaningRowEl = document.createElement('div');
      meaningRowEl.className = 'word-item-meaning-row';

      const meaningLabelEl = document.createElement('span');
      meaningLabelEl.className = 'word-item-meaning-label';
      meaningLabelEl.textContent = 'Nghĩa:';

      const meaningInputEl = createInlineInput({
        className: 'word-item-meaning-input',
        initialValue: entry.meaning ?? '',
        placeholder: 'Nhập nghĩa...',
        ariaLabel: 'Nghĩa của từ',
        allowEmpty: true,
        onCommit: async (nextMeaning) => {
          const updated = await onUpdateEntry?.(entry.id, { meaning: nextMeaning });
          return updated?.meaning ?? nextMeaning;
        },
      });

      meaningRowEl.append(meaningLabelEl, meaningInputEl);

      const contextEl = document.createElement('p');
      const previewText = truncateContext(entry.context);
      if (previewText) {
        contextEl.className = 'word-item-context';
        contextEl.textContent = previewText;
      } else {
        contextEl.className = 'word-item-context word-item-context--empty';
        contextEl.textContent = 'Không tìm thấy câu ngữ cảnh.';
      }

      itemEl.addEventListener('click', () => {
        onSelectEntry?.(entry);
      });

      itemEl.append(headerEl, meaningRowEl, contextEl);
      fragment.append(itemEl);
    }

    listEl.append(fragment);
  }

  return {
    render,
  };
}

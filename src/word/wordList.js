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

// Hiển thị danh sách từ đã đánh dấu bên cạnh trang PDF và xử lý nhảy trang / xóa từ
export function createWordList({ listEl, emptyEl, countEl, onSelectEntry, onDeleteEntry }) {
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

      const textEl = document.createElement('span');
      textEl.className = 'word-item-text';
      textEl.textContent = entry.text;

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
      headerEl.append(textEl, actionsEl);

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

      itemEl.append(headerEl, contextEl);
      fragment.append(itemEl);
    }

    listEl.append(fragment);
  }

  return {
    render,
  };
}

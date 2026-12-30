// Giao diện màn hình Thư viện sách: thẻ Tiếp tục đọc, lưới sách, dung lượng và hộp thoại xóa

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatProgressText(doc) {
  const page = doc.lastPage || 1;
  if (doc.pageCount > 0) {
    return `Trang ${page} / ${doc.pageCount}`;
  }
  return `Trang ${page}`;
}

// Dùng chung logic chọn sách mở gần nhất cho cả "Tiếp tục đọc" (Thư viện) và "Đọc tiếp" (Mục tiêu đọc)
export function getLatestOpenedBook(docs = []) {
  return docs.find((doc) => doc.lastOpenedAt > 0 && doc.hasFile) || null;
}

export function createLibraryView({
  storageUsageEl,
  statusBannerEl,
  continueSectionEl,
  continueSlotEl,
  emptyEl,
  gridEl,
  deleteDialogEl,
  deleteMessageEl,
  deleteKeepWordsBtn,
  deleteWithWordsBtn,
  deleteCancelBtn,
  onOpenBook,
  onDeleteBook,
}) {
  // Theo dõi các URL ảnh bìa đang tạo để thu hồi bộ nhớ khi vẽ lại hoặc rời Thư viện
  const activeCoverUrls = [];
  let pendingDeleteDoc = null;
  let isDeleting = false;

  function revokeCoverUrls() {
    while (activeCoverUrls.length > 0) {
      const url = activeCoverUrls.pop();
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Bỏ qua nếu trình duyệt đã thu hồi trước đó
      }
    }
  }

  function showStatus(message, type = 'info') {
    if (!message) {
      hideStatus();
      return;
    }
    statusBannerEl.textContent = message;
    statusBannerEl.className = `status-banner status-banner--${type}`;
    statusBannerEl.hidden = false;
  }

  function hideStatus() {
    statusBannerEl.hidden = true;
    statusBannerEl.textContent = '';
  }

  function renderStorageUsage(estimate) {
    if (!estimate) {
      storageUsageEl.textContent = 'Dung lượng: không xác định';
      return;
    }
    const usedText = formatBytes(estimate.usage);
    if (estimate.quota > 0) {
      storageUsageEl.textContent = `Đã dùng: ${usedText} / ${formatBytes(estimate.quota)}`;
    } else {
      storageUsageEl.textContent = `Đã dùng: ${usedText}`;
    }
  }

  function createCoverElement(doc, className) {
    const wrapper = document.createElement('div');
    wrapper.className = className;

    if (doc.cover instanceof Blob) {
      const objectUrl = URL.createObjectURL(doc.cover);
      activeCoverUrls.push(objectUrl);

      const img = document.createElement('img');
      img.className = 'book-cover-img';
      img.src = objectUrl;
      img.alt = '';
      img.loading = 'lazy';
      wrapper.append(img);
    } else {
      const placeholder = document.createElement('div');
      placeholder.className = 'book-cover-placeholder';
      placeholder.textContent = 'PDF';
      wrapper.append(placeholder);
    }

    return wrapper;
  }

  function createContinueReadingCard(doc) {
    const card = document.createElement('div');
    card.className = 'continue-card';
    card.tabIndex = 0;
    card.setAttribute('role', 'button');

    const coverEl = createCoverElement(doc, 'continue-card-cover');

    const infoEl = document.createElement('div');
    infoEl.className = 'continue-card-info';

    const titleEl = document.createElement('h3');
    titleEl.className = 'continue-card-title';
    titleEl.textContent = doc.name || 'Không tên';

    const metaEl = document.createElement('p');
    metaEl.className = 'continue-card-meta';
    metaEl.textContent = formatProgressText(doc);

    const actionEl = document.createElement('span');
    actionEl.className = 'continue-card-cta';
    actionEl.textContent = 'Đọc tiếp';

    infoEl.append(titleEl, metaEl, actionEl);
    card.append(coverEl, infoEl);

    const openHandler = () => {
      onOpenBook?.(doc);
    };
    card.addEventListener('click', openHandler);
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openHandler();
      }
    });

    return card;
  }

  function createBookCard(doc) {
    const card = document.createElement('article');
    card.className = doc.hasFile ? 'book-card' : 'book-card book-card--missing';

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'book-card-main';
    mainBtn.addEventListener('click', () => {
      onOpenBook?.(doc);
    });

    const coverEl = createCoverElement(doc, 'book-card-cover');

    const titleEl = document.createElement('h3');
    titleEl.className = 'book-card-title';
    titleEl.textContent = doc.name || 'Không tên';

    const metaEl = document.createElement('p');
    metaEl.className = 'book-card-meta';
    metaEl.textContent = formatProgressText(doc);

    mainBtn.append(coverEl, titleEl, metaEl);

    if (!doc.hasFile) {
      const missingBadge = document.createElement('p');
      missingBadge.className = 'book-card-missing-note';
      missingBadge.textContent = 'Thiếu file PDF (thêm lại để đọc)';
      mainBtn.append(missingBadge);
    }

    const footerEl = document.createElement('div');
    footerEl.className = 'book-card-footer';

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'book-delete-btn';
    deleteBtn.textContent = 'Xóa';
    deleteBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      openDeleteDialog(doc);
    });

    footerEl.append(deleteBtn);
    card.append(mainBtn, footerEl);
    return card;
  }

  function openDeleteDialog(doc) {
    pendingDeleteDoc = doc;
    deleteMessageEl.textContent = `Bạn muốn xóa "${doc.name || 'cuốn sách này'}" như thế nào?`;
    deleteKeepWordsBtn.disabled = false;
    deleteWithWordsBtn.disabled = false;
    deleteCancelBtn.disabled = false;
    deleteDialogEl.hidden = false;
    deleteCancelBtn.focus();
  }

  function closeDeleteDialog() {
    if (isDeleting) {
      return;
    }
    pendingDeleteDoc = null;
    deleteDialogEl.hidden = true;
  }

  function isDeleteDialogOpen() {
    return !deleteDialogEl.hidden;
  }

  async function handleDeleteConfirm(deleteWords) {
    if (!pendingDeleteDoc || isDeleting) {
      return;
    }
    const targetDoc = pendingDeleteDoc;
    isDeleting = true;
    deleteKeepWordsBtn.disabled = true;
    deleteWithWordsBtn.disabled = true;
    deleteCancelBtn.disabled = true;

    try {
      await onDeleteBook?.(targetDoc, { deleteWords });
      pendingDeleteDoc = null;
      deleteDialogEl.hidden = true;
    } finally {
      isDeleting = false;
      deleteKeepWordsBtn.disabled = false;
      deleteWithWordsBtn.disabled = false;
      deleteCancelBtn.disabled = false;
    }
  }

  deleteKeepWordsBtn.addEventListener('click', () => {
    void handleDeleteConfirm(false);
  });
  deleteWithWordsBtn.addEventListener('click', () => {
    void handleDeleteConfirm(true);
  });
  deleteCancelBtn.addEventListener('click', () => {
    closeDeleteDialog();
  });
  deleteDialogEl.addEventListener('click', (event) => {
    if (event.target === deleteDialogEl) {
      closeDeleteDialog();
    }
  });

  // Vẽ lại toàn bộ danh sách sách trong Thư viện (thu hồi ObjectURL cũ trước khi tạo mới)
  function render({ docs = [], storageEstimate = null } = {}) {
    revokeCoverUrls();
    renderStorageUsage(storageEstimate);

    const latestOpened = getLatestOpenedBook(docs);
    continueSlotEl.replaceChildren();
    if (latestOpened) {
      continueSlotEl.append(createContinueReadingCard(latestOpened));
      continueSectionEl.hidden = false;
    } else {
      continueSectionEl.hidden = true;
    }

    gridEl.replaceChildren();
    if (docs.length === 0) {
      emptyEl.hidden = false;
    } else {
      emptyEl.hidden = true;
      const fragment = document.createDocumentFragment();
      for (const doc of docs) {
        fragment.append(createBookCard(doc));
      }
      gridEl.append(fragment);
    }
  }

  return {
    render,
    showStatus,
    hideStatus,
    revokeCoverUrls,
    isDeleteDialogOpen,
    closeDeleteDialog,
  };
}

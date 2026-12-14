const RECT_TOLERANCE = 1.5;

function createEntryId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `word-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// So sánh danh sách hình chữ nhật trong tọa độ gốc với sai số nhỏ để tránh trùng lặp
function areRectsEqual(rectsA, rectsB) {
  if (rectsA.length !== rectsB.length) {
    return false;
  }

  for (let i = 0; i < rectsA.length; i += 1) {
    const a = rectsA[i];
    const b = rectsB[i];
    if (
      Math.abs(a.x - b.x) > RECT_TOLERANCE ||
      Math.abs(a.y - b.y) > RECT_TOLERANCE ||
      Math.abs(a.width - b.width) > RECT_TOLERANCE ||
      Math.abs(a.height - b.height) > RECT_TOLERANCE
    ) {
      return false;
    }
  }

  return true;
}

// Kho lưu trữ tạm trong bộ nhớ (RAM) cho danh sách từ đã đánh dấu trong phiên làm việc
export function createWordStore() {
  const entries = [];

  function isDuplicate({ docId, page, text, rects }) {
    return entries.some(
      (entry) =>
        entry.docId === docId &&
        entry.page === page &&
        entry.text === text &&
        areRectsEqual(entry.rects, rects)
    );
  }

  function addEntry({ docId, text, page, context, rects }) {
    if (isDuplicate({ docId, page, text, rects })) {
      return { added: false, reason: 'duplicate', entry: null };
    }

    const entry = {
      id: createEntryId(),
      docId,
      text,
      page,
      context,
      rects,
      createdAt: Date.now(),
    };

    entries.push(entry);
    return { added: true, reason: null, entry };
  }

  function removeEntry(id) {
    const index = entries.findIndex((entry) => entry.id === id);
    if (index === -1) {
      return null;
    }
    const [removed] = entries.splice(index, 1);
    return removed;
  }

  function getEntriesByDoc(docId) {
    if (!docId) {
      return [];
    }
    return entries.filter((entry) => entry.docId === docId);
  }

  function getEntriesByPage(docId, page) {
    if (!docId || !page) {
      return [];
    }
    return entries.filter((entry) => entry.docId === docId && entry.page === page);
  }

  return {
    addEntry,
    removeEntry,
    getEntriesByDoc,
    getEntriesByPage,
  };
}

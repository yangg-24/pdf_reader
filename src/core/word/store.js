import {
  deleteWord as defaultDeleteWord,
  getWordsByDoc as defaultGetWordsByDoc,
  putWord as defaultPutWord,
} from '../storage/wordDb.js';

const RECT_TOLERANCE = 1.5;
const STORAGE_WARNING_MESSAGE = 'Không lưu được, dữ liệu sẽ mất khi đóng trang';

function createEntryId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `word-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizeText(value) {
  return typeof value === 'string' ? value.normalize('NFC') : '';
}

// Chuẩn hóa cấu trúc bản ghi đọc từ IndexedDB để tương thích cả dữ liệu thiếu trường mới
function normalizeEntry(raw) {
  const createdAt = typeof raw.createdAt === 'number' ? raw.createdAt : Date.now();
  const updatedAt = typeof raw.updatedAt === 'number' ? raw.updatedAt : createdAt;

  return {
    id: String(raw.id),
    docId: String(raw.docId),
    docName: normalizeText(raw.docName ?? ''),
    text: normalizeText(raw.text ?? ''),
    meaning: normalizeText(raw.meaning ?? ''),
    page: Number(raw.page) || 1,
    context: normalizeText(raw.context ?? ''),
    rects: Array.isArray(raw.rects) ? raw.rects : [],
    createdAt,
    updatedAt,
  };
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

// Quản lý bản sao danh sách từ trong RAM cho PDF đang mở và đồng bộ xuống IndexedDB
export function createWordStore({ onPersistenceError, storage } = {}) {
  const getWordsByDoc = storage?.getWordsByDoc ?? defaultGetWordsByDoc;
  const putWord = storage?.putWord ?? defaultPutWord;
  const deleteWord = storage?.deleteWord ?? defaultDeleteWord;
  const entries = [];
  let hasReportedDbError = false;

  function notifyDbError(error) {
    console.warn('[DB] Không thể lưu xuống IndexedDB:', error);
    if (!hasReportedDbError) {
      hasReportedDbError = true;
      onPersistenceError?.(STORAGE_WARNING_MESSAGE);
    }
  }

  function replaceDocEntries(docId, nextEntries) {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      if (entries[i].docId === docId) {
        entries.splice(i, 1);
      }
    }
    entries.push(...nextEntries);
  }

  function isDuplicate({ docId, page, text, rects }) {
    return entries.some(
      (entry) =>
        entry.docId === docId &&
        entry.page === page &&
        entry.text === text &&
        areRectsEqual(entry.rects, rects)
    );
  }

  // Nạp danh sách từ của tài liệu PDF từ IndexedDB vào bộ nhớ
  async function loadDoc(docId) {
    if (!docId) {
      return [];
    }

    try {
      const dbEntries = await getWordsByDoc(docId);
      const normalized = dbEntries
        .map(normalizeEntry)
        .sort((a, b) => a.createdAt - b.createdAt);
      replaceDocEntries(docId, normalized);
      return normalized;
    } catch (error) {
      notifyDbError(error);
      return getEntriesByDoc(docId);
    }
  }

  async function addEntry({ docId, docName = '', text, page, context, rects }) {
    const normalizedText = normalizeText(text).trim();
    if (isDuplicate({ docId, page, text: normalizedText, rects })) {
      return { added: false, reason: 'duplicate', entry: null };
    }

    const now = Date.now();
    const entry = {
      id: createEntryId(),
      docId,
      docName: normalizeText(docName),
      text: normalizedText,
      meaning: '',
      page,
      context: normalizeText(context),
      rects,
      createdAt: now,
      updatedAt: now,
    };

    entries.push(entry);

    try {
      await putWord(entry);
    } catch (error) {
      notifyDbError(error);
    }

    return { added: true, reason: null, entry };
  }

  // Cập nhật Từ hoặc Nghĩa của một dòng; giữ nguyên tọa độ rects để không đổi highlight
  async function updateEntry(id, changes) {
    const index = entries.findIndex((entry) => entry.id === id);
    if (index === -1) {
      return null;
    }

    const current = entries[index];
    const nextText =
      changes.text !== undefined
        ? normalizeText(changes.text).trim() || current.text
        : current.text;
    const nextMeaning =
      changes.meaning !== undefined
        ? normalizeText(changes.meaning).trim()
        : current.meaning;

    if (nextText === current.text && nextMeaning === current.meaning) {
      return current;
    }

    const updated = {
      ...current,
      text: nextText,
      meaning: nextMeaning,
      updatedAt: Date.now(),
    };

    entries[index] = updated;

    try {
      await putWord(updated);
    } catch (error) {
      notifyDbError(error);
    }

    return updated;
  }

  async function removeEntry(id) {
    const index = entries.findIndex((entry) => entry.id === id);
    if (index === -1) {
      return null;
    }

    const [removed] = entries.splice(index, 1);

    try {
      await deleteWord(id);
    } catch (error) {
      notifyDbError(error);
    }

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
    loadDoc,
    addEntry,
    updateEntry,
    removeEntry,
    getEntriesByDoc,
    getEntriesByPage,
  };
}

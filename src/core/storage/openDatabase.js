export const DB_NAME = 'pdf-reader';
export const DB_VERSION = 5;
export const WORDS_STORE_NAME = 'words';
export const DOCS_STORE_NAME = 'docs';
export const BOOK_FILES_STORE_NAME = 'bookFiles';
export const READING_DAILY_STORE_NAME = 'readingDaily';
export const READING_HOURLY_STORE_NAME = 'readingHourly';
export const APP_SETTINGS_STORE_NAME = 'appSettings';
export const DOC_ID_INDEX = 'docId';

let dbPromise = null;
let hasRequestedPersist = false;

export function normalizeDbText(value) {
  return typeof value === 'string' ? value.normalize('NFC') : '';
}

function isQuotaExceededError(error) {
  if (!error) {
    return false;
  }
  return error.name === 'QuotaExceededError' || error.code === 22 || error.code === 1014;
}

// Chuyển lỗi IndexedDB sang thông báo tiếng Việt, giữ tên QuotaExceededError khi đầy bộ nhớ
export function createDbError(error, fallbackMessage) {
  if (isQuotaExceededError(error)) {
    const quotaError = new Error('Bộ nhớ lưu trữ đã đầy, không thể lưu thêm dữ liệu sách.');
    quotaError.name = 'QuotaExceededError';
    return quotaError;
  }
  return error instanceof Error ? error : new Error(fallbackMessage);
}

// Chuẩn hóa bản ghi sách đọc từ IndexedDB để tương thích bản ghi cũ thiếu trường mới
export function normalizeDocRecord(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const docId = normalizeDbText(String(raw.docId ?? '')).trim();
  if (!docId) {
    return null;
  }

  const lastPage =
    typeof raw.lastPage === 'number' && Number.isInteger(raw.lastPage) && raw.lastPage >= 1
      ? raw.lastPage
      : 1;
  const zoom =
    typeof raw.zoom === 'number' && Number.isFinite(raw.zoom) && raw.zoom > 0 ? raw.zoom : 1.0;

  return {
    docId,
    name: normalizeDbText(raw.name ?? ''),
    size: typeof raw.size === 'number' && Number.isFinite(raw.size) && raw.size >= 0 ? raw.size : 0,
    pageCount:
      typeof raw.pageCount === 'number' && Number.isInteger(raw.pageCount) && raw.pageCount > 0
        ? raw.pageCount
        : 0,
    cover: raw.cover instanceof Blob ? raw.cover : null,
    lastPage,
    zoom,
    addedAt:
      typeof raw.addedAt === 'number' && Number.isFinite(raw.addedAt) && raw.addedAt >= 0
        ? raw.addedAt
        : 0,
    lastOpenedAt:
      typeof raw.lastOpenedAt === 'number' &&
      Number.isFinite(raw.lastOpenedAt) &&
      raw.lastOpenedAt >= 0
        ? raw.lastOpenedAt
        : 0,
  };
}

// Yêu cầu trình duyệt giữ dữ liệu bền vững (chỉ gọi một lần, bỏ qua nếu bị từ chối)
export async function requestPersistentStorage() {
  if (hasRequestedPersist) {
    return false;
  }
  hasRequestedPersist = true;

  if (typeof navigator === 'undefined' || typeof navigator.storage?.persist !== 'function') {
    return false;
  }

  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

// Ước lượng dung lượng đã dùng và hạn mức bộ nhớ trình duyệt/WebView
export async function getStorageEstimate() {
  if (typeof navigator === 'undefined' || typeof navigator.storage?.estimate !== 'function') {
    return null;
  }

  try {
    const estimate = await navigator.storage.estimate();
    return {
      usage:
        typeof estimate?.usage === 'number' && Number.isFinite(estimate.usage) ? estimate.usage : 0,
      quota:
        typeof estimate?.quota === 'number' && Number.isFinite(estimate.quota) ? estimate.quota : 0,
    };
  } catch {
    return null;
  }
}

// Hàm duy nhất mở kết nối IndexedDB "pdf-reader" (version 5); tạo an toàn đủ 6 store khi nâng cấp
export function openDatabase() {
  if (dbPromise) {
    return dbPromise;
  }

  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('Trình duyệt không hỗ trợ IndexedDB.'));
  }

  dbPromise = new Promise((resolve, reject) => {
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      dbPromise = null;
      reject(error);
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      let wordsStore;

      // Giữ nguyên dữ liệu "words", "docs", "bookFiles" cũ: chỉ tạo store/index khi chưa có
      if (!db.objectStoreNames.contains(WORDS_STORE_NAME)) {
        wordsStore = db.createObjectStore(WORDS_STORE_NAME, { keyPath: 'id' });
      } else {
        wordsStore = request.transaction.objectStore(WORDS_STORE_NAME);
      }

      if (!wordsStore.indexNames.contains(DOC_ID_INDEX)) {
        wordsStore.createIndex(DOC_ID_INDEX, DOC_ID_INDEX, { unique: false });
      }

      if (!db.objectStoreNames.contains(DOCS_STORE_NAME)) {
        db.createObjectStore(DOCS_STORE_NAME, { keyPath: 'docId' });
      }

      if (!db.objectStoreNames.contains(BOOK_FILES_STORE_NAME)) {
        db.createObjectStore(BOOK_FILES_STORE_NAME, { keyPath: 'docId' });
      }

      // Version 4: thêm store lưu lịch sử đọc theo ngày và cài đặt mục tiêu/nhắc giờ
      if (!db.objectStoreNames.contains(READING_DAILY_STORE_NAME)) {
        db.createObjectStore(READING_DAILY_STORE_NAME, { keyPath: 'dateKey' });
      }

      if (!db.objectStoreNames.contains(APP_SETTINGS_STORE_NAME)) {
        db.createObjectStore(APP_SETTINGS_STORE_NAME, { keyPath: 'key' });
      }

      // Version 5: thêm store lưu thời gian đọc theo từng khung giờ địa phương (0–23)
      if (!db.objectStoreNames.contains(READING_HOURLY_STORE_NAME)) {
        db.createObjectStore(READING_HOURLY_STORE_NAME, { keyPath: 'dateKey' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;

      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };

      db.onclose = () => {
        dbPromise = null;
      };

      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Không thể mở IndexedDB.'));
    };

    request.onblocked = () => {
      dbPromise = null;
      reject(new Error('IndexedDB đang bị chặn bởi tab khác.'));
    };
  });

  return dbPromise;
}

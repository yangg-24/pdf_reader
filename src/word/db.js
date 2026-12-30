const DB_NAME = 'pdf-reader';
const DB_VERSION = 5;
const STORE_NAME = 'words';
const DOCS_STORE_NAME = 'docs';
const BOOK_FILES_STORE_NAME = 'bookFiles';
const READING_DAILY_STORE_NAME = 'readingDaily';
const READING_HOURLY_STORE_NAME = 'readingHourly';
const APP_SETTINGS_STORE_NAME = 'appSettings';
const DOC_ID_INDEX = 'docId';

let dbPromise = null;
let hasRequestedPersist = false;

function normalizeText(value) {
  return typeof value === 'string' ? value.normalize('NFC') : '';
}

function isQuotaExceededError(error) {
  if (!error) {
    return false;
  }
  return (
    error.name === 'QuotaExceededError' ||
    error.code === 22 ||
    error.code === 1014
  );
}

// Chuyển lỗi IndexedDB sang thông báo tiếng Việt, giữ tên QuotaExceededError khi đầy bộ nhớ
function createDbError(error, fallbackMessage) {
  if (isQuotaExceededError(error)) {
    const quotaError = new Error(
      'Bộ nhớ lưu trữ đã đầy, không thể lưu thêm dữ liệu sách.'
    );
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

  const docId = normalizeText(String(raw.docId ?? '')).trim();
  if (!docId) {
    return null;
  }

  const lastPage =
    typeof raw.lastPage === 'number' && Number.isInteger(raw.lastPage) && raw.lastPage >= 1
      ? raw.lastPage
      : 1;
  const zoom =
    typeof raw.zoom === 'number' && Number.isFinite(raw.zoom) && raw.zoom > 0
      ? raw.zoom
      : 1.0;

  return {
    docId,
    name: normalizeText(raw.name ?? ''),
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
      usage: typeof estimate?.usage === 'number' && Number.isFinite(estimate.usage) ? estimate.usage : 0,
      quota: typeof estimate?.quota === 'number' && Number.isFinite(estimate.quota) ? estimate.quota : 0,
    };
  } catch {
    return null;
  }
}

// Mở kết nối IndexedDB "pdf-reader" (version 5); tạo an toàn từng store nếu chưa tồn tại
function openDatabase() {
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
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        wordsStore = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      } else {
        wordsStore = request.transaction.objectStore(STORE_NAME);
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
      // Giữ nguyên toàn bộ store cũ và dữ liệu hiện có; ngày cũ chưa có bản ghi sẽ tính 0 giờ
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

// Lấy toàn bộ từ thuộc một docId qua index "docId"
export async function getWordsByDoc(docId) {
  if (!docId) {
    return [];
  }

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const store = transaction.objectStore(STORE_NAME);
    const index = store.index(DOC_ID_INDEX);
    const request = index.getAll(IDBKeyRange.only(docId));

    request.onsuccess = () => {
      resolve(Array.isArray(request.result) ? request.result : []);
    };

    request.onerror = () => {
      reject(request.error ?? new Error('Không thể đọc danh sách từ từ IndexedDB.'));
    };

    transaction.onabort = () => {
      reject(transaction.error ?? new Error('Giao dịch đọc IndexedDB bị hủy.'));
    };
  });
}

// Thêm mới hoặc cập nhật một bản ghi từ trong store "words"
export async function putWord(word) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.put(word);

    request.onerror = () => {
      reject(request.error ?? new Error('Không thể ghi từ vào IndexedDB.'));
    };

    transaction.oncomplete = () => {
      resolve(word);
    };

    transaction.onerror = () => {
      reject(transaction.error ?? new Error('Lỗi giao dịch ghi IndexedDB.'));
    };

    transaction.onabort = () => {
      reject(transaction.error ?? new Error('Giao dịch ghi IndexedDB bị hủy.'));
    };
  });
}

// Xóa một bản ghi từ theo id khỏi store "words"
export async function deleteWord(id) {
  if (!id) {
    return;
  }

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.delete(id);

    request.onerror = () => {
      reject(request.error ?? new Error('Không thể xóa từ khỏi IndexedDB.'));
    };

    transaction.oncomplete = () => {
      resolve();
    };

    transaction.onerror = () => {
      reject(transaction.error ?? new Error('Lỗi giao dịch xóa IndexedDB.'));
    };

    transaction.onabort = () => {
      reject(transaction.error ?? new Error('Giao dịch xóa IndexedDB bị hủy.'));
    };
  });
}

// Lấy toàn bộ từ của mọi PDF trong store "words"
export async function getAllWords() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.getAll();

    request.onsuccess = () => {
      resolve(Array.isArray(request.result) ? request.result : []);
    };

    request.onerror = () => {
      reject(request.error ?? new Error('Không thể đọc toàn bộ từ từ IndexedDB.'));
    };

    transaction.onabort = () => {
      reject(transaction.error ?? new Error('Giao dịch đọc IndexedDB bị hủy.'));
    };
  });
}

// Lấy danh sách id hiện có trong store "words" để kiểm tra trùng lặp trước khi khôi phục
export async function getAllWordIds() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.getAllKeys();

    request.onsuccess = () => {
      resolve(Array.isArray(request.result) ? request.result.map(String) : []);
    };

    request.onerror = () => {
      reject(request.error ?? new Error('Không thể đọc danh sách khóa từ IndexedDB.'));
    };

    transaction.onabort = () => {
      reject(transaction.error ?? new Error('Giao dịch đọc IndexedDB bị hủy.'));
    };
  });
}

// Thêm hàng loạt từ mới vào store "words", tự động bỏ qua các id đã tồn tại (không ghi đè)
export async function addWordsIfMissing(words) {
  if (!Array.isArray(words) || words.length === 0) {
    return { addedCount: 0, skippedCount: 0 };
  }

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const keysRequest = store.getAllKeys();

    let addedCount = 0;
    let skippedCount = 0;

    keysRequest.onsuccess = () => {
      const existingIds = new Set(
        Array.isArray(keysRequest.result) ? keysRequest.result.map(String) : []
      );

      for (const word of words) {
        if (!word || typeof word.id !== 'string' || existingIds.has(word.id)) {
          skippedCount += 1;
          continue;
        }
        existingIds.add(word.id);
        store.add(word);
        addedCount += 1;
      }
    };

    keysRequest.onerror = () => {
      reject(keysRequest.error ?? new Error('Không thể kiểm tra dữ liệu hiện có trong IndexedDB.'));
    };

    transaction.oncomplete = () => {
      resolve({ addedCount, skippedCount });
    };

    transaction.onerror = () => {
      reject(transaction.error ?? new Error('Lỗi giao dịch ghi dữ liệu khôi phục vào IndexedDB.'));
    };

    transaction.onabort = () => {
      reject(transaction.error ?? new Error('Giao dịch khôi phục IndexedDB bị hủy.'));
    };
  });
}

// Đọc toàn bộ danh sách sách trong "docs" kèm trạng thái có file trong "bookFiles" hay chưa
export async function getAllDocs() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([DOCS_STORE_NAME, BOOK_FILES_STORE_NAME], 'readonly');
    const docsStore = transaction.objectStore(DOCS_STORE_NAME);
    const bookFilesStore = transaction.objectStore(BOOK_FILES_STORE_NAME);

    const docsRequest = docsStore.getAll();
    const keysRequest = bookFilesStore.getAllKeys();
    let docsResult = [];
    let fileKeySet = new Set();

    docsRequest.onsuccess = () => {
      docsResult = Array.isArray(docsRequest.result) ? docsRequest.result : [];
    };

    keysRequest.onsuccess = () => {
      const keys = Array.isArray(keysRequest.result) ? keysRequest.result : [];
      fileKeySet = new Set(keys.map((key) => normalizeText(String(key)).trim()));
    };

    docsRequest.onerror = () => {
      reject(createDbError(docsRequest.error, 'Không thể đọc danh sách sách từ IndexedDB.'));
    };

    keysRequest.onerror = () => {
      reject(createDbError(keysRequest.error, 'Không thể kiểm tra file sách trong IndexedDB.'));
    };

    transaction.oncomplete = () => {
      const docs = docsResult
        .map(normalizeDocRecord)
        .filter(Boolean)
        .map((doc) => ({
          ...doc,
          hasFile: fileKeySet.has(doc.docId),
        }))
        .sort((a, b) => {
          if (b.lastOpenedAt !== a.lastOpenedAt) {
            return b.lastOpenedAt - a.lastOpenedAt;
          }
          return b.addedAt - a.addedAt;
        });
      resolve(docs);
    };

    transaction.onerror = () => {
      reject(createDbError(transaction.error, 'Lỗi giao dịch đọc danh sách sách.'));
    };

    transaction.onabort = () => {
      reject(createDbError(transaction.error, 'Giao dịch đọc danh sách sách bị hủy.'));
    };
  });
}

// Đọc thông tin một cuốn sách theo docId (chuẩn hóa các trường còn thiếu)
export async function getDoc(docId) {
  const normalizedId = normalizeText(String(docId ?? '')).trim();
  if (!normalizedId) {
    return null;
  }

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(DOCS_STORE_NAME, 'readonly');
    const store = transaction.objectStore(DOCS_STORE_NAME);
    const request = store.get(normalizedId);

    request.onsuccess = () => {
      resolve(normalizeDocRecord(request.result));
    };

    request.onerror = () => {
      reject(createDbError(request.error, 'Không thể đọc thông tin sách từ IndexedDB.'));
    };

    transaction.onabort = () => {
      reject(createDbError(transaction.error, 'Giao dịch đọc thông tin sách bị hủy.'));
    };
  });
}

// Lấy Blob file PDF gốc từ store "bookFiles" theo docId
export async function getBookFile(docId) {
  const normalizedId = normalizeText(String(docId ?? '')).trim();
  if (!normalizedId) {
    return null;
  }

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(BOOK_FILES_STORE_NAME, 'readonly');
    const store = transaction.objectStore(BOOK_FILES_STORE_NAME);
    const request = store.get(normalizedId);

    request.onsuccess = () => {
      const record = request.result;
      resolve(record?.blob instanceof Blob ? record.blob : null);
    };

    request.onerror = () => {
      reject(createDbError(request.error, 'Không thể đọc file sách từ IndexedDB.'));
    };

    transaction.onabort = () => {
      reject(createDbError(transaction.error, 'Giao dịch đọc file sách bị hủy.'));
    };
  });
}

// Lưu metadata vào "docs" và file gốc vào "bookFiles" trong CÙNG MỘT transaction
// (Mọi bước bất đồng bộ như hash, đếm trang, vẽ bìa phải hoàn tất trước khi gọi hàm này)
export async function saveBook({
  docId,
  name,
  size,
  pageCount,
  cover = null,
  blob,
  now = Date.now(),
}) {
  const normalizedId = normalizeText(String(docId ?? '')).trim();
  if (!normalizedId) {
    throw new Error('Thiếu mã docId hợp lệ để lưu sách.');
  }
  if (!(blob instanceof Blob)) {
    throw new Error('Thiếu dữ liệu file PDF để lưu sách.');
  }

  const normalizedName = normalizeText(name ?? '');
  const safeSize = typeof size === 'number' && Number.isFinite(size) && size >= 0 ? size : blob.size;
  const safePageCount =
    typeof pageCount === 'number' && Number.isInteger(pageCount) && pageCount > 0 ? pageCount : 0;
  const safeCover = cover instanceof Blob ? cover : null;

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([DOCS_STORE_NAME, BOOK_FILES_STORE_NAME], 'readwrite');
    const docsStore = transaction.objectStore(DOCS_STORE_NAME);
    const bookFilesStore = transaction.objectStore(BOOK_FILES_STORE_NAME);

    let settled = false;
    let outcome = null;

    function fail(error, fallbackMessage) {
      if (settled) {
        return;
      }
      settled = true;
      reject(createDbError(error, fallbackMessage));
    }

    const fileReq = bookFilesStore.get(normalizedId);
    const docReq = docsStore.get(normalizedId);
    let hasFileResult = false;
    let hasDocResult = false;
    let existingFile = null;
    let existingDoc = null;

    function tryWriteWhenReady() {
      if (!hasFileResult || !hasDocResult) {
        return;
      }

      if (existingFile?.blob instanceof Blob) {
        outcome = {
          status: 'duplicate',
          doc: normalizeDocRecord(
            existingDoc || {
              docId: normalizedId,
              name: normalizedName,
              size: safeSize,
              pageCount: safePageCount,
              cover: safeCover,
              lastPage: 1,
              zoom: 1.0,
              addedAt: now,
              lastOpenedAt: 0,
            }
          ),
        };
        return;
      }

      const baseDoc = normalizeDocRecord(existingDoc);
      const docRecord = baseDoc
        ? {
            ...baseDoc,
            name: normalizedName || baseDoc.name,
            size: safeSize,
            pageCount: safePageCount || baseDoc.pageCount,
            cover: safeCover ?? baseDoc.cover,
            addedAt: baseDoc.addedAt || now,
          }
        : {
            docId: normalizedId,
            name: normalizedName,
            size: safeSize,
            pageCount: safePageCount,
            cover: safeCover,
            lastPage: 1,
            zoom: 1.0,
            addedAt: now,
            lastOpenedAt: 0,
          };

      outcome = {
        status: baseDoc ? 'attached' : 'added',
        doc: docRecord,
      };

      const putDocReq = docsStore.put(docRecord);
      const putFileReq = bookFilesStore.put({ docId: normalizedId, blob });

      putDocReq.onerror = () => {
        fail(putDocReq.error, 'Không thể lưu thông tin sách vào IndexedDB.');
      };
      putFileReq.onerror = () => {
        fail(putFileReq.error, 'Không thể lưu file sách vào IndexedDB.');
      };
    }

    fileReq.onsuccess = () => {
      existingFile = fileReq.result ?? null;
      hasFileResult = true;
      tryWriteWhenReady();
    };

    docReq.onsuccess = () => {
      existingDoc = docReq.result ?? null;
      hasDocResult = true;
      tryWriteWhenReady();
    };

    fileReq.onerror = () => {
      fail(fileReq.error, 'Không thể kiểm tra file sách đã tồn tại.');
    };

    docReq.onerror = () => {
      fail(docReq.error, 'Không thể kiểm tra thông tin sách đã tồn tại.');
    };

    transaction.oncomplete = () => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(outcome);
    };

    transaction.onerror = () => {
      fail(transaction.error, 'Lỗi giao dịch lưu sách vào IndexedDB.');
    };

    transaction.onabort = () => {
      fail(transaction.error, 'Giao dịch lưu sách vào IndexedDB bị hủy.');
    };
  });
}

// Cập nhật vị trí trang đang đọc, mức zoom và thời điểm mở gần nhất vào store "docs"
export async function updateDocProgress(docId, { lastPage, zoom, lastOpenedAt } = {}) {
  const normalizedId = normalizeText(String(docId ?? '')).trim();
  if (!normalizedId) {
    return null;
  }

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(DOCS_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(DOCS_STORE_NAME);
    const getRequest = store.get(normalizedId);
    let updatedRecord = null;
    let settled = false;

    function fail(error, fallbackMessage) {
      if (settled) {
        return;
      }
      settled = true;
      reject(createDbError(error, fallbackMessage));
    }

    getRequest.onsuccess = () => {
      const existing = normalizeDocRecord(getRequest.result);
      if (!existing) {
        return;
      }

      updatedRecord = {
        ...existing,
        lastPage:
          typeof lastPage === 'number' && Number.isInteger(lastPage) && lastPage >= 1
            ? lastPage
            : existing.lastPage,
        zoom:
          typeof zoom === 'number' && Number.isFinite(zoom) && zoom > 0
            ? zoom
            : existing.zoom,
        lastOpenedAt:
          typeof lastOpenedAt === 'number' && Number.isFinite(lastOpenedAt) && lastOpenedAt >= 0
            ? lastOpenedAt
            : existing.lastOpenedAt,
      };

      const putRequest = store.put(updatedRecord);
      putRequest.onerror = () => {
        fail(putRequest.error, 'Không thể lưu tiến độ đọc sách vào IndexedDB.');
      };
    };

    getRequest.onerror = () => {
      fail(getRequest.error, 'Không thể đọc thông tin sách để cập nhật tiến độ.');
    };

    transaction.oncomplete = () => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(updatedRecord);
    };

    transaction.onerror = () => {
      fail(transaction.error, 'Lỗi giao dịch cập nhật tiến độ đọc.');
    };

    transaction.onabort = () => {
      fail(transaction.error, 'Giao dịch cập nhật tiến độ đọc bị hủy.');
    };
  });
}

// Xóa sách khỏi "docs" và "bookFiles"; tùy chọn xóa kèm toàn bộ từ thuộc docId trong "words"
export async function deleteBook(docId, { deleteWords = false } = {}) {
  const normalizedId = normalizeText(String(docId ?? '')).trim();
  if (!normalizedId) {
    return { deletedWordsCount: 0 };
  }

  const db = await openDatabase();
  const storeNames = deleteWords
    ? [DOCS_STORE_NAME, BOOK_FILES_STORE_NAME, STORE_NAME]
    : [DOCS_STORE_NAME, BOOK_FILES_STORE_NAME];

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeNames, 'readwrite');
    const docsStore = transaction.objectStore(DOCS_STORE_NAME);
    const bookFilesStore = transaction.objectStore(BOOK_FILES_STORE_NAME);

    let deletedWordsCount = 0;
    let settled = false;

    function fail(error, fallbackMessage) {
      if (settled) {
        return;
      }
      settled = true;
      reject(createDbError(error, fallbackMessage));
    }

    const delDocReq = docsStore.delete(normalizedId);
    const delFileReq = bookFilesStore.delete(normalizedId);

    delDocReq.onerror = () => {
      fail(delDocReq.error, 'Không thể xóa thông tin sách khỏi IndexedDB.');
    };
    delFileReq.onerror = () => {
      fail(delFileReq.error, 'Không thể xóa file sách khỏi IndexedDB.');
    };

    if (deleteWords) {
      const wordsStore = transaction.objectStore(STORE_NAME);
      const docIndex = wordsStore.index(DOC_ID_INDEX);
      const cursorReq = docIndex.openKeyCursor(IDBKeyRange.only(normalizedId));

      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) {
          return;
        }
        const delWordReq = wordsStore.delete(cursor.primaryKey);
        delWordReq.onerror = () => {
          fail(delWordReq.error, 'Không thể xóa từ vựng của sách khỏi IndexedDB.');
        };
        deletedWordsCount += 1;
        cursor.continue();
      };

      cursorReq.onerror = () => {
        fail(cursorReq.error, 'Không thể duyệt danh sách từ để xóa.');
      };
    }

    transaction.oncomplete = () => {
      if (settled) {
        return;
      }
      settled = true;
      resolve({ deletedWordsCount });
    };

    transaction.onerror = () => {
      fail(transaction.error, 'Lỗi giao dịch xóa sách.');
    };

    transaction.onabort = () => {
      fail(transaction.error, 'Giao dịch xóa sách bị hủy.');
    };
  });
}

// Đọc một giá trị cài đặt từ store "appSettings"
export async function getAppSetting(key, fallbackValue = null) {
  if (!key) {
    return fallbackValue;
  }
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(APP_SETTINGS_STORE_NAME, 'readonly');
    const store = transaction.objectStore(APP_SETTINGS_STORE_NAME);
    const request = store.get(key);

    request.onsuccess = () => {
      const record = request.result;
      resolve(record && 'value' in record ? record.value : fallbackValue);
    };
    request.onerror = () => {
      reject(createDbError(request.error, 'Không thể đọc cài đặt từ IndexedDB.'));
    };
    transaction.onabort = () => {
      reject(createDbError(transaction.error, 'Giao dịch đọc cài đặt bị hủy.'));
    };
  });
}

// Lưu một giá trị cài đặt vào store "appSettings"
export async function setAppSetting(key, value) {
  if (!key) {
    return null;
  }
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(APP_SETTINGS_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(APP_SETTINGS_STORE_NAME);
    const request = store.put({ key, value });

    request.onerror = () => {
      reject(createDbError(request.error, 'Không thể lưu cài đặt vào IndexedDB.'));
    };
    transaction.oncomplete = () => {
      resolve(value);
    };
    transaction.onerror = () => {
      reject(createDbError(transaction.error, 'Lỗi giao dịch lưu cài đặt.'));
    };
    transaction.onabort = () => {
      reject(createDbError(transaction.error, 'Giao dịch lưu cài đặt bị hủy.'));
    };
  });
}

// Đọc toàn bộ lịch sử đọc theo ngày từ store "readingDaily"
export async function getAllReadingDaily() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(READING_DAILY_STORE_NAME, 'readonly');
    const store = transaction.objectStore(READING_DAILY_STORE_NAME);
    const request = store.getAll();

    request.onsuccess = () => {
      resolve(Array.isArray(request.result) ? request.result : []);
    };
    request.onerror = () => {
      reject(createDbError(request.error, 'Không thể đọc lịch sử đọc từ IndexedDB.'));
    };
    transaction.onabort = () => {
      reject(createDbError(transaction.error, 'Giao dịch đọc lịch sử đọc bị hủy.'));
    };
  });
}

// Cộng thêm số giây đọc cho từng ngày (dùng khi lưu định kỳ hoặc đọc qua nửa đêm)
export async function addReadingSecondsBatch(entries, goalMinutes) {
  const validEntries = Array.isArray(entries)
    ? entries.filter((e) => e && typeof e.dateKey === 'string' && e.seconds > 0)
    : [];
  if (validEntries.length === 0) {
    return [];
  }
  const safeGoal =
    typeof goalMinutes === 'number' && Number.isFinite(goalMinutes) && goalMinutes >= 1
      ? Math.round(goalMinutes)
      : 10;

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(READING_DAILY_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(READING_DAILY_STORE_NAME);
    const updatedRecords = [];
    let settled = false;

    function fail(error, fallbackMessage) {
      if (settled) {
        return;
      }
      settled = true;
      reject(createDbError(error, fallbackMessage));
    }

    for (const entry of validEntries) {
      const getReq = store.get(entry.dateKey);
      getReq.onsuccess = () => {
        const existing = getReq.result;
        const prevSeconds =
          typeof existing?.seconds === 'number' && Number.isFinite(existing.seconds) && existing.seconds >= 0
            ? existing.seconds
            : 0;
        // Giữ nguyên goalMinutes đã ghi của ngày nếu đã tồn tại để không làm đổi kết quả ngày cũ
        const recordGoal =
          typeof existing?.goalMinutes === 'number' && existing.goalMinutes >= 1
            ? existing.goalMinutes
            : safeGoal;
        const nextSeconds = prevSeconds + Math.round(entry.seconds);
        const achieved = Boolean(existing?.achieved) || nextSeconds >= recordGoal * 60;
        const record = {
          dateKey: entry.dateKey,
          seconds: nextSeconds,
          goalMinutes: recordGoal,
          achieved,
        };
        updatedRecords.push(record);
        const putReq = store.put(record);
        putReq.onerror = () => {
          fail(putReq.error, 'Không thể lưu thời gian đọc vào IndexedDB.');
        };
      };
      getReq.onerror = () => {
        fail(getReq.error, 'Không thể đọc bản ghi thời gian đọc.');
      };
    }

    transaction.oncomplete = () => {
      if (!settled) {
        settled = true;
        resolve(updatedRecords);
      }
    };
    transaction.onerror = () => {
      fail(transaction.error, 'Lỗi giao dịch lưu thời gian đọc.');
    };
    transaction.onabort = () => {
      fail(transaction.error, 'Giao dịch lưu thời gian đọc bị hủy.');
    };
  });
}

// Chuẩn hóa mảng 24 giờ địa phương (đơn vị: giây, số nguyên >= 0)
function normalizeHourlyArray(rawHours) {
  const result = new Array(24).fill(0);
  if (Array.isArray(rawHours)) {
    for (let h = 0; h < 24; h += 1) {
      const value = rawHours[h];
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        result[h] = Math.round(value);
      }
    }
  }
  return result;
}

// Đọc toàn bộ lịch sử đọc theo khung giờ từ store "readingHourly"
export async function getAllReadingHourly() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(READING_HOURLY_STORE_NAME, 'readonly');
    const store = transaction.objectStore(READING_HOURLY_STORE_NAME);
    const request = store.getAll();

    request.onsuccess = () => {
      const rows = Array.isArray(request.result) ? request.result : [];
      resolve(
        rows
          .filter((row) => row && typeof row.dateKey === 'string')
          .map((row) => ({
            dateKey: row.dateKey,
            hours: normalizeHourlyArray(row.hours),
          }))
      );
    };
    request.onerror = () => {
      reject(createDbError(request.error, 'Không thể đọc lịch sử đọc theo giờ từ IndexedDB.'));
    };
    transaction.onabort = () => {
      reject(createDbError(transaction.error, 'Giao dịch đọc lịch sử đọc theo giờ bị hủy.'));
    };
  });
}

// Ghi đồng bộ thời gian đọc vào cả "readingDaily" và "readingHourly" trong cùng một transaction
export async function addReadingStatsBatch(dailyEntries, hourlyEntries, goalMinutes) {
  const validDaily = Array.isArray(dailyEntries)
    ? dailyEntries.filter((e) => e && typeof e.dateKey === 'string' && e.seconds > 0)
    : [];
  const validHourly = Array.isArray(hourlyEntries)
    ? hourlyEntries.filter(
        (e) =>
          e &&
          typeof e.dateKey === 'string' &&
          Number.isInteger(e.hour) &&
          e.hour >= 0 &&
          e.hour <= 23 &&
          e.seconds > 0
      )
    : [];

  if (validDaily.length === 0 && validHourly.length === 0) {
    return { dailyRecords: [], hourlyRecords: [] };
  }

  const safeGoal =
    typeof goalMinutes === 'number' && Number.isFinite(goalMinutes) && goalMinutes >= 1
      ? Math.round(goalMinutes)
      : 10;

  // Gom nhóm các phần tử theo dateKey để chỉ đọc/ghi 1 lần cho mỗi ngày
  const hourlyByDate = new Map();
  for (const item of validHourly) {
    let bucket = hourlyByDate.get(item.dateKey);
    if (!bucket) {
      bucket = new Array(24).fill(0);
      hourlyByDate.set(item.dateKey, bucket);
    }
    bucket[item.hour] += Math.round(item.seconds);
  }

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(
      [READING_DAILY_STORE_NAME, READING_HOURLY_STORE_NAME],
      'readwrite'
    );
    const dailyStore = transaction.objectStore(READING_DAILY_STORE_NAME);
    const hourlyStore = transaction.objectStore(READING_HOURLY_STORE_NAME);
    const updatedDaily = [];
    const updatedHourly = [];
    let settled = false;

    function fail(error, fallbackMessage) {
      if (settled) {
        return;
      }
      settled = true;
      reject(createDbError(error, fallbackMessage));
    }

    for (const entry of validDaily) {
      const getReq = dailyStore.get(entry.dateKey);
      getReq.onsuccess = () => {
        const existing = getReq.result;
        const prevSeconds =
          typeof existing?.seconds === 'number' &&
          Number.isFinite(existing.seconds) &&
          existing.seconds >= 0
            ? existing.seconds
            : 0;
        const recordGoal =
          typeof existing?.goalMinutes === 'number' && existing.goalMinutes >= 1
            ? existing.goalMinutes
            : safeGoal;
        const nextSeconds = prevSeconds + Math.round(entry.seconds);
        const achieved = Boolean(existing?.achieved) || nextSeconds >= recordGoal * 60;
        const record = {
          dateKey: entry.dateKey,
          seconds: nextSeconds,
          goalMinutes: recordGoal,
          achieved,
        };
        updatedDaily.push(record);
        const putReq = dailyStore.put(record);
        putReq.onerror = () => {
          fail(putReq.error, 'Không thể lưu thời gian đọc vào IndexedDB.');
        };
      };
      getReq.onerror = () => {
        fail(getReq.error, 'Không thể đọc bản ghi thời gian đọc.');
      };
    }

    for (const [dateKey, deltaHours] of hourlyByDate.entries()) {
      const getReq = hourlyStore.get(dateKey);
      getReq.onsuccess = () => {
        const existing = getReq.result;
        const nextHours = normalizeHourlyArray(existing?.hours);
        for (let h = 0; h < 24; h += 1) {
          nextHours[h] += deltaHours[h];
        }
        const record = { dateKey, hours: nextHours };
        updatedHourly.push(record);
        const putReq = hourlyStore.put(record);
        putReq.onerror = () => {
          fail(putReq.error, 'Không thể lưu thời gian đọc theo giờ vào IndexedDB.');
        };
      };
      getReq.onerror = () => {
        fail(getReq.error, 'Không thể đọc bản ghi thời gian đọc theo giờ.');
      };
    }

    transaction.oncomplete = () => {
      if (!settled) {
        settled = true;
        resolve({ dailyRecords: updatedDaily, hourlyRecords: updatedHourly });
      }
    };
    transaction.onerror = () => {
      fail(transaction.error, 'Lỗi giao dịch lưu thời gian đọc.');
    };
    transaction.onabort = () => {
      fail(transaction.error, 'Giao dịch lưu thời gian đọc bị hủy.');
    };
  });
}

// Cập nhật mục tiêu phút/ngày chỉ cho ngày hôm nay (không làm thay đổi kết quả các ngày đã qua)
export async function updateTodayReadingGoal(todayKey, newGoalMinutes) {
  const safeGoal = Math.max(1, Math.min(600, Math.round(newGoalMinutes)));
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([APP_SETTINGS_STORE_NAME, READING_DAILY_STORE_NAME], 'readwrite');
    const settingsStore = transaction.objectStore(APP_SETTINGS_STORE_NAME);
    const dailyStore = transaction.objectStore(READING_DAILY_STORE_NAME);
    let updatedToday = null;
    let settled = false;

    function fail(error, fallbackMessage) {
      if (settled) {
        return;
      }
      settled = true;
      reject(createDbError(error, fallbackMessage));
    }

    const putSettingReq = settingsStore.put({ key: 'readingGoal', value: { goalMinutes: safeGoal } });
    putSettingReq.onerror = () => {
      fail(putSettingReq.error, 'Không thể lưu mục tiêu đọc.');
    };

    const getTodayReq = dailyStore.get(todayKey);
    getTodayReq.onsuccess = () => {
      const existing = getTodayReq.result;
      const seconds =
        typeof existing?.seconds === 'number' && Number.isFinite(existing.seconds) && existing.seconds >= 0
          ? existing.seconds
          : 0;
      updatedToday = {
        dateKey: todayKey,
        seconds,
        goalMinutes: safeGoal,
        achieved: seconds >= safeGoal * 60,
      };
      const putDailyReq = dailyStore.put(updatedToday);
      putDailyReq.onerror = () => {
        fail(putDailyReq.error, 'Không thể cập nhật mục tiêu ngày hôm nay.');
      };
    };
    getTodayReq.onerror = () => {
      fail(getTodayReq.error, 'Không thể đọc tiến độ ngày hôm nay.');
    };

    transaction.oncomplete = () => {
      if (!settled) {
        settled = true;
        resolve({ goalMinutes: safeGoal, todayRecord: updatedToday });
      }
    };
    transaction.onerror = () => {
      fail(transaction.error, 'Lỗi giao dịch cập nhật mục tiêu đọc.');
    };
    transaction.onabort = () => {
      fail(transaction.error, 'Giao dịch cập nhật mục tiêu đọc bị hủy.');
    };
  });
}

import {
  DOCS_STORE_NAME,
  DOC_ID_INDEX,
  WORDS_STORE_NAME,
  createDbError,
  normalizeDbText,
  normalizeDocRecord,
  openDatabase,
} from './openDatabase.js';

// Lấy toàn bộ từ thuộc một docId qua index "docId"
export async function getWordsByDoc(docId) {
  if (!docId) {
    return [];
  }

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(WORDS_STORE_NAME, 'readonly');
    const store = transaction.objectStore(WORDS_STORE_NAME);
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
    const transaction = db.transaction(WORDS_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(WORDS_STORE_NAME);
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
    const transaction = db.transaction(WORDS_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(WORDS_STORE_NAME);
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
    const transaction = db.transaction(WORDS_STORE_NAME, 'readonly');
    const store = transaction.objectStore(WORDS_STORE_NAME);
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
    const transaction = db.transaction(WORDS_STORE_NAME, 'readonly');
    const store = transaction.objectStore(WORDS_STORE_NAME);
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
    const transaction = db.transaction(WORDS_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(WORDS_STORE_NAME);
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

// Đọc thông tin một cuốn sách theo docId (chuẩn hóa các trường còn thiếu)
export async function getDoc(docId) {
  const normalizedId = normalizeDbText(String(docId ?? '')).trim();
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

// Cập nhật vị trí trang đang đọc, mức zoom và thời điểm mở gần nhất vào store "docs"
export async function updateDocProgress(docId, { lastPage, zoom, lastOpenedAt } = {}) {
  const normalizedId = normalizeDbText(String(docId ?? '')).trim();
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
          typeof zoom === 'number' && Number.isFinite(zoom) && zoom > 0 ? zoom : existing.zoom,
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

// Adapter storage mặc định dùng IndexedDB pdf-reader v5 cho lõi
export function createDefaultWordStorage() {
  return {
    getWordsByDoc,
    putWord,
    deleteWord,
    getAllWords,
    getAllWordIds,
    addWordsIfMissing,
    getDoc,
    updateDocProgress,
  };
}

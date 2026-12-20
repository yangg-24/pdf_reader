const DB_NAME = 'pdf-reader';
const DB_VERSION = 1;
const STORE_NAME = 'words';
const DOC_ID_INDEX = 'docId';

let dbPromise = null;
let hasRequestedPersist = false;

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

// Mở kết nối IndexedDB "pdf-reader" (version 1) và tạo store "words" nếu chưa có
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
      let store;

      if (!db.objectStoreNames.contains(STORE_NAME)) {
        store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      } else {
        store = request.transaction.objectStore(STORE_NAME);
      }

      if (!store.indexNames.contains(DOC_ID_INDEX)) {
        store.createIndex(DOC_ID_INDEX, DOC_ID_INDEX, { unique: false });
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

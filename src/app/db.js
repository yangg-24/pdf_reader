import {
  APP_SETTINGS_STORE_NAME,
  BOOK_FILES_STORE_NAME,
  DOCS_STORE_NAME,
  DOC_ID_INDEX,
  READING_DAILY_STORE_NAME,
  READING_HOURLY_STORE_NAME,
  WORDS_STORE_NAME,
  createDbError,
  getStorageEstimate,
  normalizeDbText,
  normalizeDocRecord,
  openDatabase,
  requestPersistentStorage,
} from '../core/storage/openDatabase.js';
import {
  addWordsIfMissing,
  deleteWord,
  getAllWordIds,
  getAllWords,
  getDoc,
  getWordsByDoc,
  putWord,
  updateDocProgress,
} from '../core/storage/wordDb.js';

export {
  addWordsIfMissing,
  deleteWord,
  getAllWordIds,
  getAllWords,
  getDoc,
  getStorageEstimate,
  getWordsByDoc,
  normalizeDocRecord,
  putWord,
  requestPersistentStorage,
  updateDocProgress,
};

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
      fileKeySet = new Set(keys.map((key) => normalizeDbText(String(key)).trim()));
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

// Lấy Blob file PDF gốc từ store "bookFiles" theo docId
export async function getBookFile(docId) {
  const normalizedId = normalizeDbText(String(docId ?? '')).trim();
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
export async function saveBook({
  docId,
  name,
  size,
  pageCount,
  cover = null,
  blob,
  now = Date.now(),
}) {
  const normalizedId = normalizeDbText(String(docId ?? '')).trim();
  if (!normalizedId) {
    throw new Error('Thiếu mã docId hợp lệ để lưu sách.');
  }
  if (!(blob instanceof Blob)) {
    throw new Error('Thiếu dữ liệu file PDF để lưu sách.');
  }

  const normalizedName = normalizeDbText(name ?? '');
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

// Xóa sách khỏi "docs" và "bookFiles"; tùy chọn xóa kèm toàn bộ từ thuộc docId trong "words"
export async function deleteBook(docId, { deleteWords = false } = {}) {
  const normalizedId = normalizeDbText(String(docId ?? '')).trim();
  if (!normalizedId) {
    return { deletedWordsCount: 0 };
  }

  const db = await openDatabase();
  const storeNames = deleteWords
    ? [DOCS_STORE_NAME, BOOK_FILES_STORE_NAME, WORDS_STORE_NAME]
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
      const wordsStore = transaction.objectStore(WORDS_STORE_NAME);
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
    const transaction = db.transaction(
      [APP_SETTINGS_STORE_NAME, READING_DAILY_STORE_NAME],
      'readwrite'
    );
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

    const putSettingReq = settingsStore.put({
      key: 'readingGoal',
      value: { goalMinutes: safeGoal },
    });
    putSettingReq.onerror = () => {
      fail(putSettingReq.error, 'Không thể lưu mục tiêu đọc.');
    };

    const getTodayReq = dailyStore.get(todayKey);
    getTodayReq.onsuccess = () => {
      const existing = getTodayReq.result;
      const seconds =
        typeof existing?.seconds === 'number' &&
        Number.isFinite(existing.seconds) &&
        existing.seconds >= 0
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

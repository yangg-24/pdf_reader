const BACKUP_APP_NAME = 'pdf-reader';
const BACKUP_SCHEMA_VERSION = 1;
const MAX_BACKUP_FILE_SIZE = 20 * 1024 * 1024; // 20 MB

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeString(value) {
  return typeof value === 'string' ? value.normalize('NFC') : '';
}

function formatDateYyyyMmDd(date = new Date()) {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

function triggerJsonDownload(jsonText, fileName) {
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const linkEl = document.createElement('a');
  linkEl.href = objectUrl;
  linkEl.download = fileName;
  linkEl.hidden = true;

  document.body.append(linkEl);
  linkEl.click();
  linkEl.remove();

  setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1000);
}

// Chuẩn hóa bản ghi từ đang có trong IndexedDB trước khi ghi ra file sao lưu
function sanitizeWordForExport(raw) {
  if (!isPlainObject(raw)) {
    return null;
  }

  const id = normalizeString(raw.id).trim();
  const docId = normalizeString(raw.docId).trim();
  const text = normalizeString(raw.text).trim();
  const page = Number(raw.page);

  if (!id || !docId || !text || !Number.isInteger(page) || page < 1) {
    return null;
  }

  const rects = Array.isArray(raw.rects)
    ? raw.rects
        .filter(
          (rect) =>
            isPlainObject(rect) &&
            Number.isFinite(rect.x) &&
            Number.isFinite(rect.y) &&
            Number.isFinite(rect.width) &&
            Number.isFinite(rect.height)
        )
        .map((rect) => ({
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        }))
    : [];

  const createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now();
  const updatedAt = Number.isFinite(raw.updatedAt) ? raw.updatedAt : createdAt;

  return {
    id,
    docId,
    docName: normalizeString(raw.docName ?? ''),
    text,
    meaning: normalizeString(raw.meaning ?? ''),
    page,
    context: normalizeString(raw.context ?? ''),
    rects,
    createdAt,
    updatedAt,
  };
}

// Kiểm tra nghiêm ngặt một phần tử trong mảng words khi khôi phục và bỏ qua trường lạ
function validateAndPickImportedWord(raw, index) {
  const position = index + 1;
  if (!isPlainObject(raw)) {
    throw new Error(`Bản ghi thứ ${position} trong file sao lưu không phải đối tượng hợp lệ.`);
  }

  if (typeof raw.id !== 'string' || !raw.id.trim()) {
    throw new Error(`Bản ghi thứ ${position} thiếu trường "id" hợp lệ.`);
  }
  if (typeof raw.docId !== 'string' || !raw.docId.trim()) {
    throw new Error(`Bản ghi thứ ${position} thiếu trường "docId" hợp lệ.`);
  }
  if (typeof raw.text !== 'string' || !raw.text.trim()) {
    throw new Error(`Bản ghi thứ ${position} thiếu trường "text" hợp lệ.`);
  }
  if (typeof raw.page !== 'number' || !Number.isInteger(raw.page) || raw.page < 1) {
    throw new Error(`Bản ghi thứ ${position} có trường "page" không hợp lệ.`);
  }
  if (typeof raw.context !== 'string') {
    throw new Error(`Bản ghi thứ ${position} có trường "context" không đúng kiểu chuỗi.`);
  }
  if (raw.docName !== undefined && typeof raw.docName !== 'string') {
    throw new Error(`Bản ghi thứ ${position} có trường "docName" không đúng kiểu chuỗi.`);
  }
  if (raw.meaning !== undefined && typeof raw.meaning !== 'string') {
    throw new Error(`Bản ghi thứ ${position} có trường "meaning" không đúng kiểu chuỗi.`);
  }
  if (typeof raw.createdAt !== 'number' || !Number.isFinite(raw.createdAt) || raw.createdAt < 0) {
    throw new Error(`Bản ghi thứ ${position} có trường "createdAt" không hợp lệ.`);
  }
  if (
    raw.updatedAt !== undefined &&
    (typeof raw.updatedAt !== 'number' || !Number.isFinite(raw.updatedAt) || raw.updatedAt < 0)
  ) {
    throw new Error(`Bản ghi thứ ${position} có trường "updatedAt" không hợp lệ.`);
  }

  if (!Array.isArray(raw.rects)) {
    throw new Error(`Bản ghi thứ ${position} thiếu mảng "rects" hợp lệ.`);
  }

  const cleanRects = raw.rects.map((rect, rectIndex) => {
    if (
      !isPlainObject(rect) ||
      typeof rect.x !== 'number' ||
      !Number.isFinite(rect.x) ||
      typeof rect.y !== 'number' ||
      !Number.isFinite(rect.y) ||
      typeof rect.width !== 'number' ||
      !Number.isFinite(rect.width) ||
      rect.width < 0 ||
      typeof rect.height !== 'number' ||
      !Number.isFinite(rect.height) ||
      rect.height < 0
    ) {
      throw new Error(
        `Bản ghi thứ ${position} có tọa độ "rects[${rectIndex}]" không hợp lệ.`
      );
    }

    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    };
  });

  // Chỉ trích xuất đúng các trường thuộc mô hình dữ liệu, bỏ qua mọi trường lạ
  return {
    id: raw.id.trim().normalize('NFC'),
    docId: raw.docId.trim().normalize('NFC'),
    docName: normalizeString(raw.docName ?? ''),
    text: raw.text.trim().normalize('NFC'),
    meaning: normalizeString(raw.meaning ?? ''),
    page: raw.page,
    context: raw.context.normalize('NFC'),
    rects: cleanRects,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt ?? raw.createdAt,
  };
}

// Tạo và tải xuống file JSON sao lưu toàn bộ từ của mọi PDF
export function exportBackupToJson(rawWords) {
  const words = (Array.isArray(rawWords) ? rawWords : [])
    .map(sanitizeWordForExport)
    .filter(Boolean)
    .sort((a, b) => a.createdAt - b.createdAt);

  const payload = {
    app: BACKUP_APP_NAME,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    words,
  };

  const fileName = `tu-vung-backup-${formatDateYyyyMmDd(new Date())}.json`;
  triggerJsonDownload(JSON.stringify(payload, null, 2), fileName);

  return { fileName, count: words.length };
}

// Đọc và kiểm tra toàn bộ cấu trúc file sao lưu trước khi cho phép nhập vào IndexedDB
export async function parseAndValidateBackupFile(file) {
  if (!file) {
    throw new Error('Chưa có file sao lưu nào được chọn.');
  }

  if (file.size === 0) {
    throw new Error('File sao lưu rỗng, không có dữ liệu để khôi phục.');
  }

  if (file.size > MAX_BACKUP_FILE_SIZE) {
    throw new Error('File sao lưu vượt quá giới hạn dung lượng 20 MB.');
  }

  let rawText;
  try {
    rawText = await file.text();
  } catch {
    throw new Error('Không thể đọc nội dung file sao lưu đã chọn.');
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('File đã chọn không phải file JSON hợp lệ.');
  }

  if (!isPlainObject(parsed)) {
    throw new Error('Cấu trúc file sao lưu không hợp lệ.');
  }

  if (parsed.app !== BACKUP_APP_NAME) {
    throw new Error('File sao lưu không thuộc ứng dụng đọc PDF này (sai trường "app").');
  }

  if (parsed.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw new Error('Phiên bản file sao lưu chưa được hỗ trợ (yêu cầu schemaVersion = 1).');
  }

  if (!Array.isArray(parsed.words)) {
    throw new Error('File sao lưu thiếu danh sách "words" hợp lệ.');
  }

  const validWords = parsed.words.map((item, index) =>
    validateAndPickImportedWord(item, index)
  );

  return {
    app: parsed.app,
    schemaVersion: parsed.schemaVersion,
    words: validWords,
  };
}

// Tính trước số lượng từ sẽ thêm mới và số từ bỏ qua do trùng id
export function planBackupMerge(importedWords, existingIds) {
  const seenIds = new Set(Array.isArray(existingIds) ? existingIds.map(String) : []);
  const wordsToAdd = [];
  let skippedCount = 0;

  for (const word of importedWords) {
    if (seenIds.has(word.id)) {
      skippedCount += 1;
      continue;
    }
    seenIds.add(word.id);
    wordsToAdd.push(word);
  }

  return {
    wordsToAdd,
    addedCount: wordsToAdd.length,
    skippedCount,
  };
}

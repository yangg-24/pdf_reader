import { preparePdfForLibrary } from '../core/pdf/pdfLoader.js';
import { saveBook } from '../app/db.js';

// Xử lý thêm lần lượt nhiều file PDF: tính hash, đếm trang, vẽ bìa trước rồi mới lưu DB
export async function importPdfFiles(fileList, { onProgress } = {}) {
  const files = Array.from(fileList || []).filter(Boolean);
  const summary = {
    total: files.length,
    addedCount: 0,
    attachedCount: 0,
    duplicateNames: [],
    errors: [],
    savedDocs: [],
  };

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const displayName = String(file?.name ?? `File ${index + 1}`).normalize('NFC');
    onProgress?.({ current: index + 1, total: files.length, fileName: displayName });

    try {
      const prepared = await preparePdfForLibrary(file);
      const result = await saveBook(prepared);

      if (result.status === 'duplicate') {
        summary.duplicateNames.push(displayName);
      } else if (result.status === 'attached') {
        summary.attachedCount += 1;
        summary.savedDocs.push(result.doc);
      } else {
        summary.addedCount += 1;
        summary.savedDocs.push(result.doc);
      }
    } catch (error) {
      const message =
        error?.name === 'QuotaExceededError'
          ? 'Bộ nhớ lưu trữ đã đầy, không thể lưu thêm sách.'
          : error?.message || 'Không thể xử lý file PDF này.';
      summary.errors.push({ fileName: displayName, message });
    }
  }

  return summary;
}

// Tạo thông báo tiếng Việt tổng hợp kết quả thêm nhiều sách
export function formatImportSummary(summary) {
  if (!summary || summary.total === 0) {
    return { message: '', type: 'info' };
  }

  const parts = [];
  if (summary.addedCount > 0) {
    parts.push(`Đã thêm ${summary.addedCount} sách`);
  }
  if (summary.attachedCount > 0) {
    parts.push(`Đã gắn file cho ${summary.attachedCount} sách cũ`);
  }
  if (summary.duplicateNames.length > 0) {
    parts.push(
      `Bỏ qua ${summary.duplicateNames.length} file trùng (${summary.duplicateNames.join(', ')})`
    );
  }
  if (summary.errors.length > 0) {
    const errorDetails = summary.errors
      .map((item) => `${item.fileName}: ${item.message}`)
      .join(' | ');
    parts.push(`Lỗi ${summary.errors.length} file (${errorDetails})`);
  }

  const type = summary.errors.length > 0 ? 'error' : 'info';
  return {
    message: parts.join('. ') + (parts.length > 0 ? '.' : ''),
    type,
  };
}

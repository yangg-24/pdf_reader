import * as pdfjsLib from 'pdfjs-dist';

let activeLoadingTask = null;

// Kiểm tra chữ ký "%PDF-" trong 1024 byte đầu để phát hiện sớm file không phải PDF
function hasPdfSignature(buffer) {
  const headerLength = Math.min(buffer.byteLength, 1024);
  const bytes = new Uint8Array(buffer, 0, headerLength);
  const headerText = new TextDecoder('latin1').decode(bytes);
  return headerText.includes('%PDF-');
}

// Hủy loadingTask đang chạy dở (nếu có) khi người dùng chuyển sang file khác
export async function cancelActivePdfLoad() {
  if (!activeLoadingTask) {
    return;
  }

  const taskToDestroy = activeLoadingTask;
  activeLoadingTask = null;
  try {
    await taskToDestroy.destroy();
  } catch {
    // Bỏ qua lỗi nếu task đã bị hủy trước đó
  }
}

// Tính mã băm SHA-256 dạng hex của nội dung file để phân biệt từng tài liệu PDF
async function computeSha256Hex(arrayBuffer) {
  const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);
  const hashBytes = new Uint8Array(hashBuffer);
  return Array.from(hashBytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Đọc File từ máy bằng ArrayBuffer, tính docId và mở tài liệu PDF bằng PDF.js
export async function loadPdfFromFile(file, { isStale } = {}) {
  if (!file) {
    throw new Error('Chưa có file nào được chọn.');
  }

  let arrayBuffer;
  try {
    arrayBuffer = await file.arrayBuffer();
  } catch {
    throw new Error('Không thể đọc dữ liệu từ file đã chọn.');
  }

  if (isStale?.()) {
    return null;
  }

  if (arrayBuffer.byteLength === 0 || !hasPdfSignature(arrayBuffer)) {
    throw new Error('File đã chọn không phải là file PDF hợp lệ.');
  }

  // Phải tính SHA-256 trước khi gọi getDocument vì PDF.js có thể chuyển ArrayBuffer sang Worker
  const docId = await computeSha256Hex(arrayBuffer);
  if (isStale?.()) {
    return null;
  }

  await cancelActivePdfLoad();
  if (isStale?.()) {
    return null;
  }

  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  activeLoadingTask = loadingTask;

  try {
    const pdfDocument = await loadingTask.promise;

    // Nếu lượt tải này đã bị thay thế bởi file mới thì hủy tài liệu vừa tải xong
    if (loadingTask.destroyed || isStale?.()) {
      await (pdfDocument.loadingTask?.destroy() ?? Promise.resolve()).catch(() => {});
      return null;
    }

    return { pdfDocument, docId };
  } catch (error) {
    if (loadingTask.destroyed || isStale?.()) {
      return null;
    }
    if (error?.name === 'PasswordException') {
      throw new Error('File PDF này được bảo vệ bằng mật khẩu nên chưa thể mở.');
    }
    if (error?.name === 'InvalidPDFException' || error?.name === 'FormatError') {
      throw new Error('File PDF bị hỏng hoặc không đúng định dạng chuẩn.');
    }
    throw new Error('Không thể mở file PDF. Vui lòng kiểm tra lại file.');
  } finally {
    if (activeLoadingTask === loadingTask) {
      activeLoadingTask = null;
    }
  }
}

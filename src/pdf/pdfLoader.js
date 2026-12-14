import * as pdfjsLib from 'pdfjs-dist';

// Kiểm tra chữ ký "%PDF-" trong 1024 byte đầu để phát hiện sớm file không phải PDF
function hasPdfSignature(buffer) {
  const headerLength = Math.min(buffer.byteLength, 1024);
  const bytes = new Uint8Array(buffer, 0, headerLength);
  const headerText = new TextDecoder('latin1').decode(bytes);
  return headerText.includes('%PDF-');
}

// Đọc File từ máy bằng ArrayBuffer và mở tài liệu PDF bằng PDF.js
export async function loadPdfFromFile(file) {
  if (!file) {
    throw new Error('Chưa có file nào được chọn.');
  }

  let arrayBuffer;
  try {
    arrayBuffer = await file.arrayBuffer();
  } catch {
    throw new Error('Không thể đọc dữ liệu từ file đã chọn.');
  }

  if (arrayBuffer.byteLength === 0 || !hasPdfSignature(arrayBuffer)) {
    throw new Error('File đã chọn không phải là file PDF hợp lệ.');
  }

  try {
    const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
    return await loadingTask.promise;
  } catch (error) {
    if (error?.name === 'PasswordException') {
      throw new Error('File PDF này được bảo vệ bằng mật khẩu nên chưa thể mở.');
    }
    if (error?.name === 'InvalidPDFException' || error?.name === 'FormatError') {
      throw new Error('File PDF bị hỏng hoặc không đúng định dạng chuẩn.');
    }
    throw new Error('Không thể mở file PDF. Vui lòng kiểm tra lại file.');
  }
}

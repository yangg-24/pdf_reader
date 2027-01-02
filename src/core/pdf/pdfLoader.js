import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

const COVER_TARGET_WIDTH = 300;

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

function resolvePublicAssetDirUrl(folderName, assetBaseUrl) {
  const rawBase = assetBaseUrl || (typeof import.meta !== 'undefined' ? import.meta.env?.BASE_URL : '') || '/';
  const basePath = `${rawBase.endsWith('/') ? rawBase : `${rawBase}/`}${folderName}/`;
  if (typeof window !== 'undefined' && window.location?.href) {
    return new URL(basePath, window.location.href).href;
  }
  return basePath;
}

// Tạo tùy chọn mở PDF bằng bản sao dữ liệu và cấu hình cmaps/fonts offline nội bộ
function createPdfDocumentOptions(arrayBuffer, assetBaseUrl) {
  return {
    data: arrayBuffer.slice(0),
    cMapUrl: resolvePublicAssetDirUrl('cmaps', assetBaseUrl),
    cMapPacked: true,
    standardFontDataUrl: resolvePublicAssetDirUrl('standard_fonts', assetBaseUrl),
  };
}

// Chuyển đổi lỗi của PDF.js sang thông báo tiếng Việt dễ hiểu
function mapPdfLoadError(error) {
  if (error?.name === 'PasswordException') {
    return new Error('File PDF này được bảo vệ bằng mật khẩu nên chưa thể mở.');
  }
  if (error?.name === 'InvalidPDFException' || error?.name === 'FormatError') {
    return new Error('File PDF bị hỏng hoặc không đúng định dạng chuẩn.');
  }
  return new Error('Không thể mở file PDF. Vui lòng kiểm tra lại file.');
}

async function destroyPdfInstance(pdfDocument, loadingTask) {
  const destroyPromise =
    typeof pdfDocument?.destroy === 'function'
      ? pdfDocument.destroy()
      : typeof loadingTask?.destroy === 'function'
        ? loadingTask.destroy()
        : Promise.resolve();
  await Promise.race([
    destroyPromise.catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);
}

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(null);
      return;
    }
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

// Vẽ ảnh bìa thu nhỏ (~300px) từ trang 1 của PDF để lưu làm ảnh xem trước trong Thư viện
async function renderCoverBlob(pdfDocument) {
  if (!pdfDocument || pdfDocument.numPages < 1 || typeof document === 'undefined') {
    return null;
  }

  const page = await pdfDocument.getPage(1);
  const unscaledViewport = page.getViewport({ scale: 1 });
  const scale =
    unscaledViewport.width > 0
      ? Math.min(4, Math.max(0.1, COVER_TARGET_WIDTH / unscaledViewport.width))
      : 1;
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));

  const context = canvas.getContext('2d');
  if (!context) {
    canvas.width = 0;
    canvas.height = 0;
    return null;
  }

  try {
    // Tô nền trắng trước khi vẽ để PDF nền trong suốt không bị đen khi xuất JPEG
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport }).promise;

    const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', 0.82);
    if (jpegBlob) {
      return jpegBlob;
    }
    return await canvasToBlob(canvas, 'image/png');
  } finally {
    context.clearRect(0, 0, canvas.width, canvas.height);
    canvas.width = 0;
    canvas.height = 0;
  }
}

// Đọc ArrayBuffer từ File hoặc Blob và kiểm tra chữ ký PDF
async function readAndValidatePdfBuffer(blobOrFile) {
  if (!blobOrFile) {
    throw new Error('Chưa có file nào được chọn.');
  }

  let arrayBuffer;
  try {
    arrayBuffer = await blobOrFile.arrayBuffer();
  } catch {
    throw new Error('Không thể đọc dữ liệu từ file đã chọn.');
  }

  if (arrayBuffer.byteLength === 0 || !hasPdfSignature(arrayBuffer)) {
    throw new Error('File đã chọn không phải là file PDF hợp lệ.');
  }

  return arrayBuffer;
}

// Chuẩn bị dữ liệu sách trước khi mở transaction IndexedDB: tính SHA-256, đếm trang và vẽ ảnh bìa
export async function preparePdfForLibrary(file, { assetBaseUrl } = {}) {
  const arrayBuffer = await readAndValidatePdfBuffer(file);
  const docId = await computeSha256Hex(arrayBuffer);

  // Dùng bản sao ArrayBuffer để File/Blob gốc giữ nguyên dữ liệu khi lưu vào bookFiles
  const loadingTask = pdfjsLib.getDocument(createPdfDocumentOptions(arrayBuffer, assetBaseUrl));
  let pdfDocument = null;

  try {
    pdfDocument = await loadingTask.promise;
    const pageCount = pdfDocument.numPages;
    if (!Number.isInteger(pageCount) || pageCount < 1) {
      throw new Error('File PDF không có trang nào hợp lệ.');
    }

    let cover = null;
    try {
      cover = await renderCoverBlob(pdfDocument);
    } catch (coverError) {
      // Nếu lỗi định dạng nặng khi đọc trang 1 thì coi là file hỏng; lỗi nhỏ khác thì bỏ qua ảnh bìa
      if (coverError?.name === 'InvalidPDFException' || coverError?.name === 'FormatError') {
        throw coverError;
      }
      console.warn('[Library] Không thể tạo ảnh bìa cho PDF:', coverError);
    }

    return {
      docId,
      name: String(file.name ?? 'Không tên.pdf').normalize('NFC'),
      size: typeof file.size === 'number' ? file.size : arrayBuffer.byteLength,
      pageCount,
      cover,
      blob: file,
    };
  } catch (error) {
    if (
      error?.name === 'PasswordException' ||
      error?.name === 'InvalidPDFException' ||
      error?.name === 'FormatError'
    ) {
      throw mapPdfLoadError(error);
    }
    throw error instanceof Error ? error : mapPdfLoadError(error);
  } finally {
    await destroyPdfInstance(pdfDocument, loadingTask);
  }
}

// Mở tài liệu PDF từ Blob đã lưu trong IndexedDB (dùng bản sao buffer để giữ nguyên Blob gốc)
export async function loadPdfFromBlob(blob, { isStale, assetBaseUrl } = {}) {
  const arrayBuffer = await readAndValidatePdfBuffer(blob);
  if (isStale?.()) {
    return null;
  }

  const docId = await computeSha256Hex(arrayBuffer);
  if (isStale?.()) {
    return null;
  }

  await cancelActivePdfLoad();
  if (isStale?.()) {
    return null;
  }

  const loadingTask = pdfjsLib.getDocument(createPdfDocumentOptions(arrayBuffer, assetBaseUrl));
  activeLoadingTask = loadingTask;

  try {
    const pdfDocument = await loadingTask.promise;

    if (loadingTask.destroyed || isStale?.()) {
      await destroyPdfInstance(pdfDocument, loadingTask);
      return null;
    }

    return { pdfDocument, docId };
  } catch (error) {
    if (loadingTask.destroyed || isStale?.()) {
      return null;
    }
    throw mapPdfLoadError(error);
  } finally {
    if (activeLoadingTask === loadingTask) {
      activeLoadingTask = null;
    }
  }
}

// Đọc File từ máy bằng ArrayBuffer, tính docId và mở tài liệu PDF bằng PDF.js
export async function loadPdfFromFile(file, { isStale, assetBaseUrl } = {}) {
  return loadPdfFromBlob(file, { isStale, assetBaseUrl });
}

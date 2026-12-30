import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

// Kiểm tra nền tảng Android để rẽ nhánh hành vi riêng, giữ nguyên bản web
export function isAndroidPlatform() {
  return Capacitor.getPlatform() === 'android';
}

export function applyPlatformClass() {
  if (typeof document !== 'undefined' && isAndroidPlatform()) {
    document.documentElement.classList.add('platform-android');
  }
}

function sanitizeFileName(fileName) {
  const cleaned = String(fileName ?? '')
    .normalize('NFC')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
  return cleaned || 'export-file';
}

function triggerBrowserDownload(blob, fileName) {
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

// Chuyển Blob (nhị phân hoặc văn bản) sang chuỗi Base64 thuần để ghi qua Capacitor Filesystem
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIndex = result.indexOf(',');
      if (commaIndex === -1) {
        reject(new Error('Không thể chuyển đổi dữ liệu file sang Base64.'));
        return;
      }
      resolve(result.slice(commaIndex + 1));
    };
    reader.onerror = () => {
      reject(new Error('Không thể đọc dữ liệu file để lưu.'));
    };
    reader.readAsDataURL(blob);
  });
}

function isShareCancelledError(error) {
  const message = String(error?.message ?? error ?? '').toLowerCase();
  return message.includes('cancel');
}

/**
 * Lưu hoặc chia sẻ file theo nền tảng:
 * - Web: tải xuống qua Blob + thẻ <a>.
 * - Android native: ghi vào thư mục tạm (Cache) rồi mở bảng Chia sẻ hệ thống.
 * Trả về true nếu hoàn tất, false nếu người dùng hủy bảng chia sẻ.
 */
export async function saveFile(blob, fileName, mimeType) {
  const safeFileName = sanitizeFileName(fileName);
  const resolvedMime = mimeType || blob?.type || 'application/octet-stream';
  const outputBlob =
    blob instanceof Blob
      ? blob.type === resolvedMime
        ? blob
        : new Blob([blob], { type: resolvedMime })
      : new Blob([blob], { type: resolvedMime });

  if (!Capacitor.isNativePlatform()) {
    try {
      triggerBrowserDownload(outputBlob, safeFileName);
      return true;
    } catch (error) {
      throw new Error('Không thể tải file xuống trên trình duyệt.', { cause: error });
    }
  }

  let fileUri = '';
  try {
    const base64Data = await blobToBase64(outputBlob);
    const writeResult = await Filesystem.writeFile({
      path: safeFileName,
      data: base64Data,
      directory: Directory.Cache,
      recursive: true,
    });
    fileUri =
      writeResult?.uri ||
      (await Filesystem.getUri({ directory: Directory.Cache, path: safeFileName })).uri;
  } catch (error) {
    throw new Error('Không thể ghi file tạm trên thiết bị. Vui lòng thử lại.', { cause: error });
  }

  if (!fileUri) {
    throw new Error('Không thể lấy đường dẫn file tạm để chia sẻ.');
  }

  try {
    await Share.share({
      title: safeFileName,
      files: [fileUri],
      dialogTitle: 'Lưu hoặc chia sẻ file',
    });
    return true;
  } catch (error) {
    if (isShareCancelledError(error)) {
      return false;
    }
    throw new Error('Không thể mở màn hình chia sẻ file trên thiết bị. Vui lòng thử lại.', {
      cause: error,
    });
  }
}

/**
 * Lắng nghe sự kiện app rời nền trên Capacitor (Android/iOS) để lưu ngay vị trí đang đọc.
 */
export function registerAppPauseListener(onPause) {
  if (!Capacitor.isNativePlatform()) {
    return null;
  }

  return App.addListener('pause', () => {
    void onPause?.();
  });
}

/**
 * Lắng nghe sự kiện app quay lại tiền cảnh trên Capacitor (Android/iOS).
 */
export function registerAppResumeListener(onResume) {
  if (!Capacitor.isNativePlatform()) {
    return null;
  }

  return App.addListener('resume', () => {
    void onResume?.();
  });
}

/**
 * Lắng nghe nút Back phần cứng/cử chỉ trên Android:
 * - Nếu hộp thoại đang mở: đóng hộp thoại.
 * - Nếu menu chọn chế độ đang mở: đóng menu.
 * - Nếu bảng từ đang mở: đóng bảng từ.
 * - Nếu đang ở màn Mục tiêu đọc: về màn hình Thư viện.
 * - Nếu đang đọc sách: về màn hình Thư viện.
 * - Nếu đang ở Thư viện: thoát ứng dụng qua exitApp().
 */
export function registerAndroidBackButton({
  isDialogOpen,
  closeDialog,
  isModeMenuOpen,
  closeModeMenu,
  isWordPanelOpen,
  closeWordPanel,
  isGoalsOpen,
  isReaderOpen,
  goToLibrary,
}) {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    return null;
  }

  return App.addListener('backButton', () => {
    if (isDialogOpen?.()) {
      closeDialog?.();
      return;
    }

    if (isModeMenuOpen?.()) {
      closeModeMenu?.();
      return;
    }

    if (isWordPanelOpen?.()) {
      closeWordPanel?.();
      return;
    }

    if (isGoalsOpen?.() || isReaderOpen?.()) {
      void goToLibrary?.();
      return;
    }

    void App.exitApp();
  });
}

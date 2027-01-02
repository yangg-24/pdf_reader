// Chuẩn hóa tên file trước khi lưu để tránh ký tự cấm trên các hệ điều hành
export function sanitizeFileName(fileName) {
  const cleaned = String(fileName ?? '')
    .normalize('NFC')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
  return cleaned || 'export-file';
}

export function normalizeOutputBlob(blob, mimeType) {
  const resolvedMime = mimeType || blob?.type || 'application/octet-stream';
  if (blob instanceof Blob) {
    return blob.type === resolvedMime ? blob : new Blob([blob], { type: resolvedMime });
  }
  return new Blob([blob], { type: resolvedMime });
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

export const WEB_FEATURES = Object.freeze({
  fitContainer: false,
  fullscreenChrome: false,
  habits: false,
  reminders: false,
  spreadFastFlip: false,
  hardwareBack: false,
});

export function createWebPlatform() {
  return {
    name: 'web',
    isAndroid: false,
    isNative: false,
    features: WEB_FEATURES,
    applyPlatformClass() {},
    async saveFile(blob, fileName, mimeType) {
      const safeFileName = sanitizeFileName(fileName);
      const outputBlob = normalizeOutputBlob(blob, mimeType);
      try {
        triggerBrowserDownload(outputBlob, safeFileName);
        return true;
      } catch (error) {
        throw new Error('Không thể tải file xuống trên trình duyệt.', { cause: error });
      }
    },
    onPause(callback) {
      if (typeof document === 'undefined' || typeof window === 'undefined') {
        return () => {};
      }
      const handleVisibility = () => {
        if (document.visibilityState === 'hidden') {
          void callback?.();
        }
      };
      const handlePageHide = () => {
        void callback?.();
      };
      document.addEventListener('visibilitychange', handleVisibility);
      window.addEventListener('pagehide', handlePageHide);
      return () => {
        document.removeEventListener('visibilitychange', handleVisibility);
        window.removeEventListener('pagehide', handlePageHide);
      };
    },
    onResume(callback) {
      if (typeof document === 'undefined') {
        return () => {};
      }
      const handleVisibility = () => {
        if (document.visibilityState === 'visible') {
          void callback?.();
        }
      };
      document.addEventListener('visibilitychange', handleVisibility);
      return () => {
        document.removeEventListener('visibilitychange', handleVisibility);
      };
    },
    onBack() {
      return () => {};
    },
  };
}

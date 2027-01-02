import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { normalizeOutputBlob, sanitizeFileName } from './web.js';

// Chuyển Blob (nhị phân hoặc văn bản) sang Base64 thuần để ghi qua Capacitor Filesystem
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

function wrapPluginHandle(handlePromise) {
  let removed = false;
  return () => {
    if (removed) {
      return;
    }
    removed = true;
    void Promise.resolve(handlePromise)
      .then((handle) => handle?.remove?.())
      .catch(() => {});
  };
}

// Bản Capacitor (Android/iOS): tính năng riêng Android chỉ bật khi getPlatform() === 'android'
export function createCapacitorPlatform() {
  const isAndroid = Capacitor.getPlatform() === 'android';
  const features = Object.freeze({
    fitContainer: isAndroid,
    fullscreenChrome: isAndroid,
    habits: isAndroid,
    reminders: isAndroid,
    spreadFastFlip: isAndroid,
    hardwareBack: isAndroid,
  });

  return {
    name: 'capacitor',
    isAndroid,
    isNative: true,
    features,
    applyPlatformClass() {
      if (typeof document !== 'undefined' && isAndroid) {
        document.documentElement.classList.add('platform-android');
      }
    },
    async saveFile(blob, fileName, mimeType) {
      const safeFileName = sanitizeFileName(fileName);
      const outputBlob = normalizeOutputBlob(blob, mimeType);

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
    },
    onPause(callback) {
      const handlePromise = App.addListener('pause', () => {
        void callback?.();
      });
      return wrapPluginHandle(handlePromise);
    },
    onResume(callback) {
      const handlePromise = App.addListener('resume', () => {
        void callback?.();
      });
      return wrapPluginHandle(handlePromise);
    },
    onBack({
      isDialogOpen,
      closeDialog,
      isModeMenuOpen,
      closeModeMenu,
      isWordPanelOpen,
      closeWordPanel,
      isReaderOpen,
      goToLibrary,
      onBack,
    } = {}) {
      if (!isAndroid) {
        return () => {};
      }
      const handlePromise = App.addListener('backButton', () => {
        if (typeof onBack === 'function') {
          const handled = onBack();
          if (handled) {
            return;
          }
          void App.exitApp();
          return;
        }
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
        if (isReaderOpen?.()) {
          void goToLibrary?.();
          return;
        }
        void App.exitApp();
      });
      return wrapPluginHandle(handlePromise);
    },
  };
}

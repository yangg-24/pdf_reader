import { save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import { WEB_FEATURES, createWebPlatform, normalizeOutputBlob, sanitizeFileName } from './web.js';

// Tạo bộ lọc định dạng đơn giản cho hộp thoại lưu của hệ điều hành
function buildFilters(fileName) {
  const dotIndex = fileName.lastIndexOf('.');
  if (dotIndex <= 0 || dotIndex === fileName.length - 1) {
    return undefined;
  }
  const ext = fileName.slice(dotIndex + 1).toLowerCase();
  return [{ name: ext.toUpperCase(), extensions: [ext] }];
}

// Bản Tauri (macOS): giữ nguyên hành vi như web, chỉ thay lưu file bằng dialog + fs
export function createTauriPlatform() {
  const webPlatform = createWebPlatform();

  return {
    ...webPlatform,
    name: 'tauri',
    isAndroid: false,
    isNative: true,
    features: WEB_FEATURES,
    async saveFile(blob, fileName, mimeType) {
      const safeFileName = sanitizeFileName(fileName);
      const outputBlob = normalizeOutputBlob(blob, mimeType);
      const filters = buildFilters(safeFileName);

      const selectedPath = await save({
        defaultPath: safeFileName,
        ...(filters ? { filters } : {}),
      });
      if (!selectedPath) {
        return false;
      }

      try {
        const bytes = new Uint8Array(await outputBlob.arrayBuffer());
        await writeFile(selectedPath, bytes);
        return true;
      } catch (error) {
        throw new Error('Không thể ghi file vào vị trí đã chọn. Vui lòng thử lại.', {
          cause: error,
        });
      }
    },
  };
}

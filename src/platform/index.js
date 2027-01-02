import { Capacitor } from '@capacitor/core';
import { isTauri } from '@tauri-apps/api/core';

let platformPromise = null;
let cachedPlatform = null;

// Nạp động đúng lớp nền tảng (Tauri / Capacitor / Web) một lần khi khởi động ứng dụng
export async function loadPlatform() {
  if (cachedPlatform) {
    return cachedPlatform;
  }
  if (!platformPromise) {
    platformPromise = (async () => {
      if (isTauri()) {
        const { createTauriPlatform } = await import('./tauri.js');
        return createTauriPlatform();
      }
      if (Capacitor.isNativePlatform()) {
        const { createCapacitorPlatform } = await import('./capacitor.js');
        return createCapacitorPlatform();
      }
      const { createWebPlatform } = await import('./web.js');
      return createWebPlatform();
    })().then((platform) => {
      cachedPlatform = platform;
      return platform;
    });
  }
  return platformPromise;
}

export function getPlatform() {
  if (!cachedPlatform) {
    throw new Error('Platform chưa được khởi tạo. Hãy gọi loadPlatform() trước.');
  }
  return cachedPlatform;
}

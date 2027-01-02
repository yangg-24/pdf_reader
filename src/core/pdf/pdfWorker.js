import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

let configuredWorkerSrc = '';

function resolveWorkerUrlFromBase(assetBaseUrl) {
  const rawBase = String(assetBaseUrl ?? '').trim();
  if (!rawBase) {
    return '';
  }
  const normalizedBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  const workerPath = `${normalizedBase}pdf.worker.min.mjs`;
  if (typeof window !== 'undefined' && window.location?.href) {
    return new URL(workerPath, window.location.href).toString();
  }
  return workerPath;
}

// Cấu hình worker cho PDF.js: ưu tiên assetBaseUrl (khi nhúng lõi vào dự án khác),
// mặc định dùng URL tương đối tương thích Vite
export function initPdfWorker(assetBaseUrl) {
  const nextSrc =
    resolveWorkerUrlFromBase(assetBaseUrl) ||
    new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();

  if (configuredWorkerSrc === nextSrc && pdfjsLib.GlobalWorkerOptions.workerSrc === nextSrc) {
    return;
  }

  pdfjsLib.GlobalWorkerOptions.workerSrc = nextSrc;
  configuredWorkerSrc = nextSrc;
}

import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

let configuredWorkerSrc = '';

function resolveWorkerUrlFromBase(assetBaseUrl) {
  const rawBase = String(assetBaseUrl ?? '').trim() || '/';
  const normalizedBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  const workerPath = `${normalizedBase}pdf.worker.min.mjs`;
  if (typeof window !== 'undefined' && window.location?.href) {
    return new URL(workerPath, window.location.href).toString();
  }
  return workerPath;
}

// Cấu hình worker cho PDF.js: ưu tiên workerSrc do app truyền vào, sau đó tới assetBaseUrl
// (tránh đóng gói inline toàn bộ worker 1.3 MB vào bundle thư viện lõi)
export function initPdfWorker(assetBaseUrl, workerSrc) {
  const nextSrc = String(workerSrc ?? '').trim() || resolveWorkerUrlFromBase(assetBaseUrl);

  if (configuredWorkerSrc === nextSrc && pdfjsLib.GlobalWorkerOptions.workerSrc === nextSrc) {
    return;
  }

  pdfjsLib.GlobalWorkerOptions.workerSrc = nextSrc;
  configuredWorkerSrc = nextSrc;
}

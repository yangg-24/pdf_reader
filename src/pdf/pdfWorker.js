import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

let isWorkerConfigured = false;

// Cấu hình worker cho PDF.js tương thích với Vite (dùng URL tương đối qua import.meta.url)
export function initPdfWorker() {
  if (isWorkerConfigured) {
    return;
  }

  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
    import.meta.url
  ).toString();

  isWorkerConfigured = true;
}

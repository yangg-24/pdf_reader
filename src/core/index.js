import 'pdfjs-dist/legacy/web/pdf_viewer.css';
import './reader.css';

export { createPdfReader } from './createPdfReader.js';
export { preparePdfForLibrary } from './pdf/pdfLoader.js';
export { initPdfWorker } from './pdf/pdfWorker.js';
export { createDefaultWordStorage } from './storage/wordDb.js';
export {
  DB_NAME,
  DB_VERSION,
  WORDS_STORE_NAME,
  DOCS_STORE_NAME,
  BOOK_FILES_STORE_NAME,
  READING_DAILY_STORE_NAME,
  READING_HOURLY_STORE_NAME,
  APP_SETTINGS_STORE_NAME,
  openDatabase,
  normalizeDocRecord,
  requestPersistentStorage,
  getStorageEstimate,
} from './storage/openDatabase.js';

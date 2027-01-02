# PDF Reader

Ứng dụng đọc PDF và học từ vựng chạy trên **Web**, **Android** và **macOS**, đồng thời cung cấp gói lõi `@yangg/pdf-reader-core` để nhúng vào các dự án web khác. Toàn bộ dữ liệu được lưu cục bộ trên máy bằng IndexedDB, không cần backend.

## Tính năng
- Thư viện sách offline: thêm nhiều file PDF, tự tạo ảnh bìa, tiếp tục đọc đúng trang và mức zoom, xóa sách (tùy chọn giữ hoặc xóa từ vựng).
- 3 chế độ đọc: 1 trang, 2 trang có hiệu ứng lật (`page-flip`), liền mạch.
- Học từ vựng: bôi đen từ trong PDF, tự trích câu ngữ cảnh, highlight trực tiếp trên trang, sửa từ/nghĩa tại chỗ.
- Xuất và sao lưu: xuất file Excel (`.xlsx`), sao lưu/khôi phục JSON.
- Giao diện sáng/tối, hỗ trợ cảm ứng (pinch-to-zoom, nút bấm tối thiểu 48×48px), hình nền động màn chờ.
- Tính năng riêng trên Android: đọc toàn màn hình ẩn/hiện thanh công cụ, thống kê thói quen đọc (bản đồ nhiệt, biểu đồ theo giờ/tuần), nhắc giờ đọc hằng ngày.

## Công nghệ
- **Web / UI:** Vite 8.4.2, JavaScript thuần (ES modules)
- **PDF & Lật trang:** `pdfjs-dist` 6.5.438 (bản legacy), `page-flip` 2.0.7
- **Lưu trữ & Xuất file:** IndexedDB (`pdf-reader`, version 5), ExcelJS
- **Đa nền tảng:** Capacitor 9 (Android), Tauri 2 (macOS)

## Yêu cầu môi trường
- Node.js 24+ (khuyến nghị) và npm
- Android: JDK 21, Android Studio / Android SDK
- macOS: Xcode Command Line Tools (`xcode-select --install`), Rust (`rustup`)

## Cài đặt và phát triển

```bash
npm ci
```

### Web
```bash
npm run dev       # Chạy dev server tại http://localhost:5173
npm run build     # Build bản production vào dist/
npm run preview   # Xem thử bản build
```

### Android (Capacitor 9)
```bash
npm run build:android
```
Sau đó mở thư mục `android/` bằng Android Studio hoặc build qua Gradle:
```bash
cd android
./gradlew assembleDebug
```

Bản debug dùng `applicationIdSuffix ".debug"` nên có thể cài song song với bản release.

Để build APK release cục bộ, đặt 4 biến môi trường rồi chạy `assembleRelease`:
- `ANDROID_KEYSTORE_PATH`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

```bash
cd android
./gradlew assembleRelease
```

Trên GitHub Actions, workflow [`.github/workflows/build-android.yml`](.github/workflows/build-android.yml) chạy thủ công (`workflow_dispatch`) gồm 2 job: `build-apk-debug` và `build-apk-release`. Cần cấu hình 4 repository secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.

### macOS (Tauri 2)
```bash
npm run build:mac
```
Kết quả đóng gói nằm trong `src-tauri/target/release/bundle/`.

## Cấu trúc thư mục

```text
├── src/
│   ├── core/               # Lõi trình đọc PDF (đóng gói thành @yangg/pdf-reader-core)
│   │   ├── pdf/            # Worker, loader, renderer, pinch-to-zoom
│   │   ├── reader/         # singleMode, spreadMode, continuousMode, pageView, modeMenu
│   │   ├── word/           # selection, highlights, wordList, store, backup, exportExcel
│   │   ├── storage/        # openDatabase.js (IndexedDB v5), wordDb.js
│   │   ├── reader.css      # CSS lõi cô lập dưới .pdfr-root (--pdfr-*, pdfr-*)
│   │   ├── index.js        # Public API của lõi
│   │   └── package.json    # Manifest riêng của gói lõi
│   ├── platform/           # Adapter theo nền tảng (index, web, capacitor, tauri)
│   ├── app/                # Vỏ ứng dụng: thư viện, thói quen đọc, hình nền, theme, app.css
│   └── main.js             # Điểm khởi động ứng dụng
├── public/
│   ├── cmaps/              # Dữ liệu CMap cho PDF CJK (offline)
│   └── standard_fonts/     # Font chuẩn cho PDF.js (offline)
├── android/                # Project Android (Capacitor)
├── src-tauri/              # Project macOS (Tauri 2)
├── scripts/                # Script chép asset PDF.js và đồng bộ bản build lõi
└── examples/
    └── host.html           # Ví dụ nhúng lõi vào trang có CSS riêng
```

## Sử dụng gói lõi (`@yangg/pdf-reader-core`)

Đóng gói từ repo này:
```bash
npm run build:lib
cd src/core && npm pack --pack-destination ../..
```

Cài đặt vào một dự án Vite khác và chép asset offline của PDF.js:
```bash
npm install ./yangg-pdf-reader-core-0.1.0.tgz
npx pdfr-copy-assets public/pdfjs
```

Ví dụ khởi tạo:
```js
import '@yangg/pdf-reader-core/reader.css';
import { createPdfReader } from '@yangg/pdf-reader-core';

const reader = createPdfReader(containerEl, {
  assetBaseUrl: '/pdfjs',
  initialMode: 'single',
  platform: {
    saveFile: async (blob, fileName, mimeType) => {
      // Lưu hoặc tải file
      return true;
    },
  },
  onPageChange: ({ docId, page, totalPages, zoom }) => {},
  onZoomChange: ({ docId, zoom, page }) => {},
  onModeChange: (mode) => {},
  onWordAdd: (entry) => {},
  onWordChange: (payload) => {},
  onActivity: () => {},
  onError: (error) => {},
});

await reader.open(pdfBlob, {
  docId,
  docName: 'sample.pdf',
  initialPage: 1,
  initialZoom: 1,
});
```

Các phương thức trả về từ `createPdfReader(...)`:
- `open(blob, options)` / `close()`
- `goToPage(page)` / `getCurrentPage()` / `getPageCount()`
- `setMode(mode)` / `getMode()` (`'single' | 'spread' | 'continuous'`)
- `setZoom(zoom)` / `getZoom()`
- `handleBack()`
- `refreshLayout(options)`
- `setTheme(theme)` (`'light' | 'dark'`)
- `destroy()`

Các tùy chọn khác: `storage` (mặc định IndexedDB `pdf-reader` v5), `workerSrc`, `features`, `showBackButton`, `backButtonLabel`, `onBack`, `isExternalDialogOpen`.

## Dữ liệu lưu trữ
Database IndexedDB `pdf-reader` (version 5) gồm 6 object store:
- `words` — danh sách từ đã đánh dấu (index `docId`)
- `docs` — thông tin sách, ảnh bìa, trang và mức zoom đang đọc
- `bookFiles` — nội dung file PDF (`Blob`)
- `readingDaily` — tổng thời gian đọc theo ngày
- `readingHourly` — thời gian đọc theo khung giờ địa phương (0–23)
- `appSettings` — cài đặt mục tiêu và nhắc giờ đọc

## Tạo dự án mới từ template
1. Đổi `appId` trong `capacitor.config.json`, `namespace`/`applicationId` trong `android/app/build.gradle` và package Java tương ứng trong `android/app/src/main/java/`.
2. Đổi `identifier`, `productName`, `windows[0].title` trong `src-tauri/tauri.conf.json`.
3. Đổi `<title>` trong `index.html` và `appName` trong `capacitor.config.json`.
4. Đổi `DB_NAME` trong `src/core/storage/openDatabase.js`.
5. Tạo keystore Android và GitHub Secrets mới cho dự án mới.
6. Thay hoặc gỡ `src/app/assets/wallpaper/` và `src/app/wallpaper/` nếu không sử dụng.

## Kiểm tra trước khi phát hành
- [ ] Thêm, mở, xóa sách; khôi phục đúng trang và mức zoom khi mở lại.
- [ ] Chuyển đổi 3 chế độ đọc, lật trang, chạm hai bên, toàn màn hình (Android).
- [ ] Bôi đen từ, thêm vào bảng, sửa nghĩa, xuất Excel, sao lưu và khôi phục JSON.
- [ ] Thống kê thói quen đọc và nhắc giờ hằng ngày (Android).
- [ ] Hoạt động offline trên APK và macOS; cài đè APK release không mất dữ liệu.

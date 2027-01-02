# PDF Reader

Ứng dụng đọc PDF hỗ trợ học từ vựng: thư viện sách offline, 3 chế độ đọc (1 trang, 2 trang có hiệu ứng lật, liền mạch), đánh dấu từ, xuất Excel, sao lưu/khôi phục JSON, theo dõi thói quen đọc và nhắc giờ (Android). Gồm 3 bản build (**web**, **Android APK**, **macOS Tauri**) và **lõi tái dùng** (`@yangg/pdf-reader-core`).

## Công nghệ
- Vite `8.4.2` + JavaScript thuần (không framework, không backend)
- `pdfjs-dist` `6.5.438` (bản legacy), `page-flip` `2.0.7`, ExcelJS
- IndexedDB (`pdf-reader`, version 5, 6 store: `words`, `docs`, `bookFiles`, `readingDaily`, `readingHourly`, `appSettings`)
- Capacitor 9 (Android), Tauri 2 (macOS)

## Cấu trúc dự án
```text
src/
  core/        Lõi trình đọc độc lập (đóng gói thành @yangg/pdf-reader-core)
    pdf/       Worker, loader, renderer (bản legacy), pinch-to-zoom
    reader/    3 chế độ đọc (single, spread, continuous), pageView, modeMenu
    word/      Chọn từ, highlight, bảng từ, backup JSON, xuất Excel
    storage/   openDatabase.js (mở DB duy nhất v5) & wordDb.js
    reader.css CSS lõi bọc dưới .pdfr-root (biến --pdfr-*, @keyframes pdfr-*)
    index.js   Điểm vào công khai của lõi
    package.json Gói lõi riêng (không dùng workspaces, không phụ thuộc Capacitor/Tauri)
  platform/    web.js, capacitor.js, tauri.js, index.js (chọn bằng import() động)
  app/         Vỏ ứng dụng: thư viện, thói quen đọc, hình nền anime, sáng/tối, app.css
  main.js      Kết nối app + platform + createPdfReader()
public/
  cmaps/       Bảng mã CJK offline của PDF.js
  standard_fonts/ Font chuẩn offline của PDF.js
android/       Dự án Android (Capacitor 9)
src-tauri/     Dự án macOS (Tauri 2)
scripts/       copy-pdfjs-assets.mjs, sync-core-dist.mjs
examples/      host.html (trang thử nhúng lõi có CSS riêng, gắn/gỡ 3 lần)
```

## Chạy và build

Cài đặt lần đầu:
```bash
npm ci
```

### 1. Bản Web
```bash
npm run dev      # chạy môi trường phát triển
npm run build    # build ra dist/
npm run preview  # xem thử bản build
```

### 2. Bản Android (APK)
```bash
npm run build:android
```
- **Debug APK**: `buildTypes.debug` có `applicationIdSuffix ".debug"` nên cài song song được với bản release.
- **Release APK**: đặt 4 biến môi trường (`ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) rồi chạy `./gradlew assembleRelease` trong thư mục `android/`.
- **GitHub Actions**: workflow [.github/workflows/build-android.yml](.github/workflows/build-android.yml) chạy thủ công (`workflow_dispatch`), có 2 job `build-apk-debug` và `build-apk-release` (cần 4 GitHub Secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`).

### 3. Bản macOS (Tauri 2)
Yêu cầu máy macOS có cài Rust (`rustup`) và `xcode-select --install`.
```bash
npm run build:mac
```
(Chưa thêm workflow GitHub Actions cho macOS.)

### 4. Đóng gói lõi tái dùng (`@yangg/pdf-reader-core`)
```bash
npm run build:lib
cd src/core && npm pack --pack-destination ../..
```
Dự án Vite khác khi cài file `.tgz`:
```bash
npm install ./yangg-pdf-reader-core-0.1.0.tgz
npx pdfr-copy-assets public/pdfjs
```
Sau đó truyền `assetBaseUrl: '/pdfjs'` vào `createPdfReader(...)`.

## API của lõi (`src/core/index.js`)
```js
import '@yangg/pdf-reader-core/reader.css';
import { createPdfReader } from '@yangg/pdf-reader-core';

const reader = createPdfReader(containerEl, {
  platform,          // tùy chọn: { saveFile, features, isAndroid }
  storage,           // tùy chọn: mặc định IndexedDB "pdf-reader" v5
  assetBaseUrl: '/pdfjs', // đường dẫn tới pdf.worker.min.mjs, cmaps/, standard_fonts/
  workerSrc: '',     // tùy chọn: ghi đè URL worker (dùng khi bundler đóng gói sẵn worker)
  features,          // { fitContainer, fullscreenChrome, spreadFastFlip, isAndroid }
  initialMode: 'single', // 'single' | 'spread' | 'continuous'
  showBackButton,
  backButtonLabel: '← Thư viện',
  onBack,
  onPageChange,      // ({ docId, page, totalPages, label, zoom })
  onZoomChange,      // ({ docId, zoom, page })
  onModeChange,      // (mode)
  onWordAdd,         // (entry)
  onWordChange,      // (payload)
  onActivity,        // () — dùng cho bộ đếm thói quen đọc
  onError,           // (error)
  isExternalDialogOpen,
});

await reader.open(blob, { docId, docName, initialPage: 1, initialZoom: 1 });
await reader.goToPage(5);
await reader.setMode('spread');
await reader.setZoom(1.25);
reader.getZoom();
reader.getPageCount();
reader.getCurrentPage();
reader.getMode();
reader.handleBack();
reader.refreshLayout({ force: false });
reader.setTheme('dark'); // 'light' | 'dark'
await reader.destroy();
```

## Tạo dự án mới từ template
Khi tạo repo mới từ template này, đổi các thông tin sau:
1. **appId Android**: `capacitor.config.json` (`appId`), `android/app/build.gradle` (`namespace`, `applicationId`), tên package Java trong `android/app/src/main/java/`.
2. **identifier Tauri**: `src-tauri/tauri.conf.json` (`identifier`, `productName`, `windows[0].title`).
3. **Tên ứng dụng & tiêu đề**: `index.html` (`<title>`), `capacitor.config.json` (`appName`).
4. **Tên database IndexedDB**: `src/core/storage/openDatabase.js` (`DB_NAME`).
5. **Keystore & GitHub Secrets**: tạo keystore mới riêng cho ứng dụng mới, không dùng lại keystore hoặc mật khẩu cũ.
6. **Hình nền & nhận diện**: thay hoặc xóa `src/app/assets/wallpaper/` và `src/app/wallpaper/` nếu không dùng.

## Danh sách kiểm tra trước khi phát hành
- [ ] Mở, thêm, xóa sách; đọc tiếp đúng trang và zoom.
- [ ] 3 chế độ đọc, lật trang, chạm hai bên, toàn màn hình (Android).
- [ ] Bôi đen, thêm từ, sửa nghĩa, xuất Excel, sao lưu và khôi phục JSON.
- [ ] Thói quen đọc và nhắc giờ (Android).
- [ ] Tắt mạng vẫn dùng được (APK, macOS); cài đè APK không mất dữ liệu.

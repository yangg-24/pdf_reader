# PDF Reader

Ứng dụng đọc PDF và học từ vựng hoạt động hoàn toàn **offline** trên **Web**, **Android** và **macOS**, đồng thời cung cấp gói lõi `@yangg/pdf-reader-core` để nhúng vào các dự án web khác. Toàn bộ sách, từ vựng và thống kê thói quen đọc được lưu cục bộ bằng **IndexedDB**, không cần backend.

---

## Tính năng chính

### Trang chủ 3 phần & Hình nền động
- **Phần 1 — Màn hình chờ (Hình nền động WebGL):**
  - Hình nền anime Waguri Kaoruko chạy offline bằng WebGL thuần (tự chuyển sang ảnh tĩnh khi không hỗ trợ WebGL hoặc người dùng chọn **Nền tĩnh**).
  - Hiển thị đồng hồ, ngày tháng tiếng Việt và cụm nút nổi **Sáng/Tối** + **Nền động / Nền tĩnh** ở góc trên phải (nút Sáng/Tối chỉ đặt tại đây để giữ gọn không gian bên trong).
  - Không có nút bấm hay dòng chú thích thừa — vuốt dọc (lên/xuống) hoặc cuộn chuột/trackpad để mở thẳng vào đầu Thư viện.
- **Phần 2 — Thư viện sách:**
  - Thêm nhiều file PDF cùng lúc, tự tạo ảnh bìa, ghi nhớ trang và mức zoom đang đọc.
  - Mục **Tiếp tục đọc**, lưới sách, dung lượng đã dùng, hộp thoại xóa sách (giữ lại hoặc xóa kèm từ vựng).
- **Phần 3 — Thói quen đọc *(Android)*:**
  - Vòng cung mục tiêu đọc hằng ngày, chuỗi ngày liên tiếp (hiện tại & kỷ lục), hàng 7 ngày T2–CN.
  - Bản đồ nhiệt (heatmap) kiểu GitHub có chọn năm động, biểu đồ cột **Phân bố theo giờ** và **Phân bố theo tuần**.
  - Nhắc giờ đọc hằng ngày bằng thông báo cục bộ (`@capacitor/local-notifications`).
- **Điều hướng bằng cử chỉ (Web / Android / macOS):**
  - Chuyển giữa **Thư viện** và **Thói quen đọc** bằng tab trên header hoặc vuốt ngang (không cản cuộn ngang bản đồ nhiệt).
  - Từ đỉnh **Thư viện**, **Thói quen đọc** hoặc **Header**, kéo xuống (cảm ứng) hoặc cuộn ngược lên (chuột/trackpad MacBook có chống quán tính) để quay lại **Màn hình chờ**.
  - Trên Android: nút Back đóng hộp thoại / menu chế độ / bảng từ → về Thư viện; đang ở trang chủ bấm Back sẽ thoát ứng dụng.

### Trình đọc PDF & Học từ vựng
- **3 chế độ đọc:** 1 trang, 2 trang kiểu sách thật có hiệu ứng lật (`page-flip`), đọc liền mạch cuộn dọc.
- **Cảm ứng & toàn màn hình:** nhấn giữ chọn từ, pinch-to-zoom, chạm mép/giữa màn hình, thanh công cụ nổi tự ẩn/hiện khi đọc trên Android, nút chạm tối thiểu `48×48px`.
- **Học từ vựng:** bôi đen từ trong PDF (chuẩn hóa Unicode NFC), tự trích câu ngữ cảnh, highlight trực tiếp trên trang, bảng từ ẩn/hiện, sửa từ/nghĩa tại chỗ.
- **Xuất & sao lưu:** xuất bảng từ ra file Excel (`.xlsx`), sao lưu và khôi phục dữ liệu bằng file JSON.
- **Sáng / Tối toàn cục:** lưu lựa chọn vào `localStorage`, đồng bộ màu giữa hình nền động, giao diện ứng dụng và trình đọc (giữ nguyên màu gốc của trang PDF).

---

## Công nghệ sử dụng

- **Giao diện & đóng gói web:** Vite `8.4.2`, JavaScript thuần (ES Modules), CSS Variables
- **PDF & hiệu ứng lật trang:** `pdfjs-dist` `6.5.438` (bản legacy, kèm CMap & font chuẩn offline), `page-flip` `2.0.7`
- **Lưu trữ & xuất file:** IndexedDB (`pdf-reader`, version 5), `exceljs`
- **Đa nền tảng:** Capacitor `9` (Android), Tauri `2` (macOS)

---

## Yêu cầu môi trường

- **Node.js 24+** (khuyến nghị) và npm
- **Android:** JDK 21, Android Studio / Android SDK
- **macOS:** Xcode Command Line Tools (`xcode-select --install`), Rust (`rustup`)

---

## Cài đặt & chạy phát triển

```bash
npm ci
```

### Web
```bash
npm run dev       # Chạy dev server tại http://localhost:5173
npm run build     # Build bản production vào dist/
npm run preview   # Xem thử bản production
```

### Android (Capacitor 9)
```bash
npm run build:android
```
Sau đó mở thư mục `android/` trong Android Studio hoặc build bằng Gradle:
```bash
cd android
./gradlew assembleDebug
```
- Bản **debug** có `applicationIdSuffix ".debug"` nên cài song song được với bản **release**.
- Bản **release** tắt `minifyEnabled` (`false`) để tránh lỗi R8/ProGuard với plugin Capacitor (mã JS đã được Vite nén sẵn).
- Để ký **release APK** cục bộ, đặt 4 biến môi trường rồi chạy `./gradlew assembleRelease`:
  - `ANDROID_KEYSTORE_PATH`
  - `ANDROID_KEYSTORE_PASSWORD`
  - `ANDROID_KEY_ALIAS`
  - `ANDROID_KEY_PASSWORD`

### GitHub Actions (build APK tự động)
Workflow [`.github/workflows/build-android.yml`](.github/workflows/build-android.yml) chạy thủ công (`workflow_dispatch`) và cho phép chọn `build_type`:
- **`debug`:** build `app-debug.apk` → tải tại Artifact `pdf-reader-debug-apk`.
- **`release`:** build và ký `app-release.apk` → tải tại Artifact `pdf-reader-release-apk`.

Để chạy chế độ `release`, cấu hình trước 4 Repository Secrets (Settings → Secrets and variables → Actions):
| Secret | Mô tả |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Nội dung file keystore `.jks` đã mã hóa Base64 |
| `ANDROID_KEYSTORE_PASSWORD` | Mật khẩu keystore |
| `ANDROID_KEY_ALIAS` | Tên alias của key |
| `ANDROID_KEY_PASSWORD` | Mật khẩu key |

> **Lưu ý khi tạo keystore:** lưu file `.jks` ngoài thư mục repo và sao lưu cẩn thận. File `*.jks`, `*.keystore`, `*.p12` đã được chặn trong `.gitignore`.

### macOS (Tauri 2)
```bash
npm run build:mac
```
Bộ cài macOS xuất ra trong `src-tauri/target/release/bundle/`.

---

## Cấu trúc thư mục

```text
├── .github/workflows/
│   └── build-android.yml   # GitHub Actions build APK (chọn debug/release)
├── android/                # Project Android (Capacitor 9)
├── src-tauri/              # Project macOS (Tauri 2)
├── public/
│   ├── cmaps/              # Dữ liệu CMap offline cho PDF CJK
│   └── standard_fonts/     # Font chuẩn offline cho PDF.js
├── scripts/                # Script chép asset PDF.js và đồng bộ bản build lõi
├── examples/
│   └── host.html           # Ví dụ nhúng @yangg/pdf-reader-core vào trang có CSS riêng
└── src/
    ├── core/               # Lõi trình đọc PDF (@yangg/pdf-reader-core)
    │   ├── pdf/            # Worker, loader, renderer, pinch-to-zoom
    │   ├── reader/         # singleMode, spreadMode, continuousMode, pageView, modeMenu
    │   ├── word/           # selection, highlights, wordList, store, backup, exportExcel
    │   ├── storage/        # openDatabase.js (IndexedDB v5), wordDb.js
    │   ├── reader.css      # CSS lõi cô lập dưới .pdfr-root (--pdfr-*, pdfr-*)
    │   ├── index.js        # Public API của gói lõi
    │   └── package.json    # Manifest riêng của gói lõi
    ├── platform/           # Adapter theo nền tảng (index, web, capacitor, tauri)
    ├── app/                # Vỏ ứng dụng: thư viện, thói quen đọc, hình nền, theme, app.css
    └── main.js             # Điểm khởi động ứng dụng & điều hướng 3 phần
```

---

## Sử dụng gói lõi (`@yangg/pdf-reader-core`)

Đóng gói từ repo này:
```bash
npm run build:lib
cd src/core && npm pack --pack-destination ../..
```

Cài vào dự án Vite khác và chép asset offline của PDF.js:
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
    saveFile: async (blob, fileName, mimeType) => true,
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

Các phương thức chính trả về từ `createPdfReader(...)`:
- `open(blob, options)` / `close()`
- `goToPage(page)` / `getCurrentPage()` / `getPageCount()`
- `setMode(mode)` / `getMode()` (`'single' | 'spread' | 'continuous'`)
- `setZoom(zoom)` / `getZoom()`
- `handleBack()` / `refreshLayout(options)`
- `setTheme(theme)` (`'light' | 'dark'`)
- `destroy()`

Tùy chọn bổ sung: `storage` (mặc định IndexedDB `pdf-reader` v5), `workerSrc`, `features`, `showBackButton`, `backButtonLabel`, `onBack`, `isExternalDialogOpen`.

---

## Cấu trúc dữ liệu IndexedDB

Database `pdf-reader` (version 5) gồm 6 object store:
- `words` — danh sách từ đã đánh dấu (index `docId`)
- `docs` — thông tin sách, ảnh bìa, trang và mức zoom đang đọc
- `bookFiles` — nội dung file PDF (`Blob`)
- `readingDaily` — tổng thời gian đọc theo ngày
- `readingHourly` — thời gian đọc theo khung giờ địa phương (`0–23`)
- `appSettings` — cài đặt mục tiêu và nhắc giờ đọc

---

## Lịch sử phiên bản (Tags)

| Tag | Mô tả |
|---|---|
| `v1.0` | Bản đầu tiên đọc PDF offline trên Web & Android kèm hiệu ứng lật trang |
| `v2.0` | Tái cấu trúc thành gói lõi `@yangg/pdf-reader-core`, thêm Tauri 2 (macOS), hình nền động & màn hình chính 3 phần |
| `v2.1` | Hoàn thiện đóng dự án: bỏ nút bấm/chú thích thừa trên màn hình chờ, hỗ trợ vuốt/cuộn về màn hình chờ (chống quán tính trackpad MacBook), GitHub Actions chọn `debug`/`release`, dọn nhánh và tài liệu |

---

## Tạo dự án mới từ template

1. Đổi `appId` trong `capacitor.config.json`, `namespace`/`applicationId` trong `android/app/build.gradle` và package Java tương ứng trong `android/app/src/main/java/`.
2. Đổi `identifier`, `productName`, `windows[0].title` trong `src-tauri/tauri.conf.json`.
3. Đổi `<title>` trong `index.html` và `appName` trong `capacitor.config.json`.
4. Đổi `DB_NAME` trong `src/core/storage/openDatabase.js`.
5. Tạo keystore Android và GitHub Secrets mới cho dự án mới.
6. Thay hoặc gỡ `src/app/assets/wallpaper/` và `src/app/wallpaper/` nếu không sử dụng.

---

## Xử lý sự cố thường gặp

- **Không cài được `app-release.apk`:** kiểm tra APK đã được ký bằng keystore (khi build qua Actions nhớ điền đủ 4 Secrets). Nếu máy đã có bản release cũ ký bằng keystore khác, sao lưu JSON từ vựng rồi gỡ bản cũ trước khi cài mới.
- **Mất từ vựng khi đổi bản:** luôn dùng nút **Sao lưu** (JSON) trong bảng từ trước khi gỡ ứng dụng.
- **Chạy `npx cap sync android` sau khi sửa code web:** luôn dùng `npm run build:android` để đảm bảo bản web mới nhất được đồng bộ vào APK.

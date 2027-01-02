# Nhiệm vụ: 3 bản chạy được (web, APK, macOS) + lõi tái dùng

Bắt đầu từ nhánh `android` (commit `dfbdb53` hoặc mới hơn), KHÔNG từ `main`.
Đọc `AGENTS.md` trước. Làm mục 1 đến 8 theo thứ tự, đánh dấu [x] khi xong.

## Việc của chủ dự án (agent không làm)
- Trước khi giao: commit/push hết thay đổi đang nằm trên máy (`AGENTS.md`, `TASK.md`),
  bỏ thư mục `3496774162_VSTHEMES-ORG/` ra ngoài (hoặc thêm vào `.gitignore`).
- Cài Rust (rustup); nếu build macOS trên Mac thì chạy `xcode-select --install`.
- Tạo keystore (cần JDK), sao lưu file này và mật khẩu ở nơi riêng:
  `keytool -genkeypair -v -keystore pdfreader.jks -alias pdfreader -keyalg RSA -keysize 2048 -validity 10000`
- Thêm 4 GitHub Secrets: `ANDROID_KEYSTORE_BASE64` (macOS: `base64 -i pdfreader.jks | pbcopy`;
  Windows PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("pdfreader.jks")) | Set-Clipboard`),
  `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEYSTORE_ALIAS`, `ANDROID_KEY_PASSWORD`.
- Trước khi cài APK release: xuất JSON. Gỡ bản cũ sẽ mất sách, chỗ đọc và lịch sử
  thói quen đọc; JSON chỉ giữ từ vựng. Giữ sẵn các file PDF gốc để thêm lại.
- Thử trên Mac và tablet, rồi gộp `v2` vào `main`, xóa nhánh cũ đã gộp.
- GitHub → Settings → bật "Template repository".

## [x] 1. Chuẩn bị
- Tạo nhánh `v2` từ `android`, gắn tag `truoc-tai-cau-truc`.
- Ghim chính xác `"pdfjs-dist": "6.5.438"` và `"vite": "8.4.2"` (không dùng `^`, bỏ `latest`).
- Kiểm tra `.gitignore` để không commit nhầm `3496774162_VSTHEMES-ORG/`.
- Xong khi: `npm ci && npm run build` qua.

## [x] 2. PDF.js bản legacy
- Mọi chỗ import dùng `pdfjs-dist/legacy/build/pdf.mjs`, worker dùng
  `pdfjs-dist/legacy/build/pdf.worker.min.mjs`, CSS dùng `pdfjs-dist/legacy/web/pdf_viewer.css`.
- Xong khi: build qua, mở được PDF, bôi đen được chữ.

## [x] 3. Tách lớp nền tảng
- Thay `src/platform.js` bằng `src/platform/{index,web,capacitor,tauri}.js`, cùng giao diện:
  `saveFile`, `onPause`, `onResume`, `onBack`, `features`. Cập nhật mọi import (`main.js`,
  `backup.js`, `exportExcel.js`, `readingReminder.js`).
- `index.js` xuất hàm `async` (ví dụ `loadPlatform()`) chọn bản đúng bằng `import()` động
  (`isTauri()`, `Capacitor.isNativePlatform()`), gọi 1 lần ở `main.js` trước khi khởi tạo app/lõi.
- Bản Tauri: `saveFile` dùng `save()` rồi `writeFile()`, trả `false` nếu người dùng hủy.
- `features` gồm rõ các cờ: `fitContainer`, `fullscreenChrome`, `habits`, `reminders`,
  `spreadFastFlip`, `hardwareBack`. macOS giữ hành vi như web; tính năng chỉ Android vẫn chỉ Android.
- Thư viện được cài: `@tauri-apps/api`, `@tauri-apps/cli`, `@tauri-apps/plugin-dialog`,
  `@tauri-apps/plugin-fs`.

## [x] 4. App macOS
- `npx tauri init` (dùng `--ci` hoặc tạo `src-tauri/` không tương tác): identifier
  `com.yangg.pdfreader`, frontendDist `../dist`, devUrl `http://localhost:5173`,
  trước dev `npm run dev`, trước build `npm run build`.
- `npx tauri add dialog`, `npx tauri add fs`; cấu hình `src-tauri/capabilities/default.json`
  với quyền `dialog:allow-save`, `fs:allow-write-file` và kiểm tra `security.csp` cho worker/cmaps/WebGL offline.
- Thêm script `build:mac`. (Chưa thêm workflow macOS.)
- Xong khi: `npm run build:mac` ra `.app` nếu máy chạy agent là Mac; nếu là Windows/Linux thì
  kiểm tra cấu hình `src-tauri/` hợp lệ và ghi rõ `"chưa kiểm tra build .app"`.
  (Chưa kiểm tra build `.app` — máy hiện tại là Windows, chưa cài Rust/Cargo.)

## [x] 5. APK release
- `android/app/build.gradle`: thêm `applicationIdSuffix ".debug"` cho `buildTypes.debug`.
- `signingConfigs.release` đọc biến môi trường (`ANDROID_KEYSTORE_PATH`,
  `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEYSTORE_ALIAS`, `ANDROID_KEY_PASSWORD`) và bọc điều kiện
  `if (System.getenv('ANDROID_KEYSTORE_PATH'))` để build local không lỗi khi thiếu biến môi trường.
- `buildTypes.release`: `minifyEnabled false`, `versionCode 2`, `versionName "2.0"`.
- `.github/workflows/build-android.yml`: giữ job `debug` (`assembleDebug`) và thêm job `release`
  (giải mã keystore từ secret vào `$RUNNER_TEMP` không in log, chạy `assembleRelease`, tải lên `app-release.apk`).
- `.gitignore` thêm `*.jks`, `*.keystore`, `*.p12`.
  (Chưa kiểm tra chạy workflow `assembleRelease` trên GitHub Actions — cần 4 GitHub Secrets/keystore.)

## [x] 6. Tách lõi vào `src/core/`
- Đưa `pdf/`, `word/` và các chế độ đọc trong `src/reader/` vào `src/core/`.
  Thư viện, thói quen đọc, hình nền, sáng/tối ở `src/app/`.
- API: `createPdfReader(container, { platform, storage, assetBaseUrl, features,
  onPageChange, onZoomChange, onWordAdd, onWordChange, onActivity, onError })`
  trả về `{ open(blob, { docId, docName, initialPage, initialZoom }), goToPage(n),
  setMode(mode), setZoom(z), getZoom(), getPageCount(), handleBack(), refreshLayout(), destroy() }`.
- App chỉ dùng lõi qua API này. Thống kê đọc nghe sự kiện từ lõi.
- `backup.js` và `exportExcel.js` không import `platform`, nhận `saveFile` từ `platform` truyền vào.
- `storage` mặc định là IndexedDB (`pdf-reader` v5), giữ một database và một hàm mở duy nhất
  cho cả 6 store (lõi dùng `words`, `docs`; app dùng `bookFiles`, `readingDaily`, `readingHourly`, `appSettings`).
- Gỡ toàn bộ listener/state cấp module trong `destroy()` (nhất là `selectionLayers`/`selectionListenerAC`
  trong `pdfPageRenderer.js`, `resize` trong `selection.js`, và các listener trong `modeMenu.js`,
  `singleMode.js`, `spreadMode.js`). Không đọc/ghi cứng `localStorage` trong `modeMenu.js`.
- Tách `style.css` thành `core/reader.css` và `app/app.css`: chỉ bọc CSS lõi dưới `.pdfr-root`
  (chưa đổi tên class); đặt tiền tố `--pdfr-` cho biến CSS (có fallback độc lập với `app.css`)
  và `pdfr-` cho `@keyframes`; toast, dialog, tooltip của lõi phải nằm trong `.pdfr-root`.
- Chỉ di chuyển và đổi chỗ nối. KHÔNG viết lại logic lật trang, zoom, bôi đen.
- Làm từng module, build và commit sau mỗi module. Kiểm tra `src/core/` không import
  `capacitor`, `tauri`, `app/`, `platform/` và không gọi `document.getElementById`/`querySelector`.

## [x] 7. Đóng gói lõi
- Tạo `src/core/package.json` riêng (không dùng workspaces, không `"private": true`), chỉ chứa
  dependency/peerDependency của lõi (`pdfjs-dist`, `page-flip`, `exceljs`), không chứa `@capacitor/*`
  hay `@tauri-apps/*`; khai báo `exports`, `files`.
- `vite.lib.config.js` xuất `dist-lib/index.js` và `dist-lib/reader.css` (gom cả `pdf_viewer.css`);
  thư viện ngoài để external.
- Worker, cmaps, standard_fonts lấy từ `assetBaseUrl` (truyền vào cả `pdfWorker` và `pdfLoader`);
  có script chép chúng từ `node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs`, `cmaps/`, `standard_fonts/`.
- Thêm script `build:lib`. Chạy `npm pack` từ gói lõi (`src/core/`).
- `examples/host.html`: trang có CSS riêng, gắn và gỡ trình đọc 3 lần không rò rỉ.
- Xong khi: cài file `.tgz` vào một dự án Vite trống và mở được PDF.
  (Đã build + cài `.tgz` + chạy `copy-pdfjs-assets.mjs` + `vite build` qua trên dự án Vite trống; chưa kiểm tra mở file PDF thật bằng trình duyệt.)

## [ ] 8. Dọn gọn và sẵn sàng làm nền cho dự án sau
"Làm cho mọi thứ gọn gàng, những gì không quan trọng thì xóa, rồi đóng gói để lần sau
phát triển dự án khác từ dự án này vẫn làm được."

Quy tắc xóa: chỉ xóa khi đã chứng minh không dùng (tìm tham chiếu và build qua),
gom vào commit `chore: don dep`, liệt kê từng thứ trong nội dung commit đó.

Nên xóa: test mẫu Android (`ExampleInstrumentedTest.java`, `ExampleUnitTest.java`),
`src/pdf/pageFlipController.js` (nếu xác nhận không còn nơi nào import),
code đo `window.__spreadFlipPerf`, `console.log` gỡ lỗi (giữ `console.warn`/`console.error`
báo lỗi runtime thật), export, CSS, asset, dependency không dùng, và cuối cùng là
`PROGRESS.md`, `TASK.md` (đồng thời cập nhật lại các chỗ nhắc `TASK.md` trong `AGENTS.md`).

KHÔNG xóa: `public/cmaps`, `public/standard_fonts`, Gradle wrapper, `package-lock.json`,
code nâng cấp database, code đọc sao lưu cũ, file giấy phép.

Hình nền anime ở lại `app/`, không được nằm trong `core/` hay gói `.tgz`.

Viết lại `README.md`: cách chạy và build 3 bản; cấu trúc; API của lõi; cách tạo dự án mới
từ template (đổi appId, identifier, tên app, tên database, keystore); danh sách kiểm tra
trước khi phát hành:
- Mở, thêm, xóa sách; đọc tiếp đúng trang và zoom.
- 3 chế độ đọc, lật trang, chạm hai bên, toàn màn hình (Android).
- Bôi đen, thêm từ, sửa nghĩa, xuất Excel, sao lưu và khôi phục JSON.
- Thói quen đọc và nhắc giờ (Android).
- Tắt mạng vẫn dùng được (APK, macOS); cài đè APK không mất dữ liệu.

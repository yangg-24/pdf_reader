# Dự án: PDF Reader (web, Android, macOS và lõi tái dùng)

## Mục tiêu
Đọc PDF để học từ vựng: thư viện sách, 3 chế độ đọc, lật trang, đánh dấu từ, xuất Excel,
dữ liệu lưu trên máy. Chạy được 3 bản (web, APK, app macOS) và đóng gói phần trình đọc
để nhúng vào dự án lớn hơn.

## Công nghệ (không đổi nếu chưa hỏi tôi)
Vite + JavaScript thuần, pdfjs-dist 6.5.438 (bản legacy), page-flip 2.0.7, IndexedDB,
ExcelJS, Capacitor 9 (Android), Tauri 2 (macOS). Không backend, không framework.

## Cấu trúc đích
- `src/core/`     lõi đóng gói
- `src/platform/` web, capacitor, tauri (cùng một giao diện)
- `src/app/`      vỏ app: thư viện, thói quen đọc, hình nền, giao diện sáng/tối
- `src-tauri/`, `android/`, `examples/`

## Luật kiến trúc
- `core` không import Capacitor, Tauri, `app/` hay `platform/`. Mọi thứ đó được truyền vào.
- `core` tự tạo DOM bên trong `container`, không tìm phần tử trên toàn `document`.
- CSS của `core` bọc dưới `.pdfr-root`, không đặt luật cho `html`, `body`, `*` (trừ `pdf_viewer.css` của PDF.js).
  Đặt tiền tố `--pdfr-` cho biến CSS và `pdfr-` cho `@keyframes`. Toast, dialog, tooltip của lõi phải nằm trong `.pdfr-root`.
- Listener, timer, observer của `core` phải được gỡ trong `destroy()` (kể cả listener cấp module).
- Không dùng Shadow DOM (chức năng chọn từ dựa vào `window.getSelection()`).

## Dữ liệu người dùng (không được phá)
- Database `pdf-reader`, version 5, gồm 6 store: `words`, `docs`, `bookFiles`, `readingDaily`, `readingHourly`, `appSettings`.
  Không đổi tên store. Đổi schema thì phải hỏi tôi.
- `docId` là SHA-256 của nội dung file. File sao lưu `schemaVersion` 1 phải đọc được.
- Giữ appId `com.yangg.pdfreader`; identifier của Tauri đặt giống vậy và không đổi.

## Quy tắc làm việc
- Trả lời bằng tiếng Việt. Tên biến, hàm bằng tiếng Anh. Chú thích tiếng Việt cho đoạn quan trọng.
- Làm liền mạch trong phạm vi nhiệm vụ được giao.
  Mỗi mục ít nhất một commit; `npm run build` qua rồi mới commit và push lên nhánh làm việc (ví dụ `v2`),
  không push thẳng `main`/`android`, không force-push.
- Chỉ dừng để hỏi khi: cần mật khẩu, keystore, secret; có nguy cơ mất dữ liệu;
  phải đổi công nghệ; hoặc một lỗi vẫn còn sau 2 lần sửa.
- Không cài thư viện ngoài danh sách đã chốt nếu chưa hỏi tôi.
- Không commit keystore, mật khẩu, secret, `local.properties`, `*.p12`, `.env`.
- Chỉ xóa file khi đã chứng minh không còn nơi nào dùng (tìm tham chiếu và build qua);
  KHÔNG xóa `public/cmaps`, `public/standard_fonts`, Gradle wrapper, `package-lock.json`,
  code nâng cấp database, code đọc sao lưu cũ, file giấy phép.
- Giữ `console.warn`/`console.error` cho lỗi runtime thật; không để lại `console.log` hay biến global debug.
- Không báo "xong" khi chưa chạy kiểm tra. Việc cần thiết bị thật hoặc OS khác thì ghi "chưa kiểm tra".
- Chuẩn hóa chữ lấy từ PDF bằng `.normalize('NFC')` trước khi lưu.

## Lỗi đã mắc (mỗi lần sai thì thêm một dòng, để không lặp lại)
- Mở PDF thứ hai mà canvas vẫn hiện file cũ: phải hủy render và destroy tài liệu cũ trước.

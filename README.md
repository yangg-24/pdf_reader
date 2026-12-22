# PDF Reader

Ứng dụng đọc PDF để học từ vựng: vừa đọc sách, vừa bôi chọn từ mới, ghi nghĩa vào bảng rồi xuất ra Excel để ôn tập.

Chạy được trên trình duyệt (web) và trên máy tính bảng Android (đóng gói bằng Capacitor).

## Làm được gì

- Tải PDF lên và đọc
- Bôi chọn từ trong PDF để thêm vào bảng từ vựng
- Ghi nghĩa cho từng từ
- Xuất bảng từ ra file Excel
- Dữ liệu lưu ngay trên máy, không cần tài khoản hay server

## Công nghệ

- [Vite](https://vitejs.dev/) - build web
- [PDF.js](https://mozilla.github.io/pdf.js/) - hiển thị PDF
- [ExcelJS](https://github.com/exceljs/exceljs) - xuất Excel
- [Capacitor](https://capacitorjs.com/) - đóng gói thành app Android

## Chạy thử

```bash
npm install
npm run dev
```

Mở địa chỉ hiện trong terminal (http://localhost:5173).

## Build app Android

```bash
npm run build:android
```

Lệnh này build web rồi đồng bộ sang thư mục `android/`. Sau đó mở thư mục `android/` bằng Android Studio để chạy hoặc đóng gói APK.

## Cấu trúc chính

```text
src/
  pdf/       đọc và hiển thị PDF
  word/      bôi chọn từ, bảng từ, lưu trữ, xuất Excel
  main.js    điểm vào
android/     project Android (Capacitor)
```

# Dự án: Web đọc PDF + bảng từ + xuất Excel

## Mục tiêu
Web đọc file PDF. Người dùng bôi đen từ trong PDF, từ được thêm vào một bảng
(từ, trang, câu chứa từ), rồi xuất ra file Excel.

## Công nghệ (không đổi nếu chưa hỏi tôi)
Vite + JavaScript thuần, PDF.js (pdfjs-dist), IndexedDB, ExcelJS để xuất Excel.
Chưa dùng backend, chưa dùng framework.

## Quy tắc làm việc
- Luôn trả lời và giải thích bằng tiếng Việt. Tên biến/hàm đặt bằng tiếng Anh.
- Trước khi viết code: nêu kế hoạch và danh sách file sẽ tạo/sửa, chờ tôi duyệt.
- Mỗi lần chỉ làm một việc nhỏ, đúng phạm vi tôi giao.
- Không cài thêm thư viện mới khi chưa hỏi tôi, và nói rõ lý do cần.
- Không xóa file, không sửa file ngoài thư mục dự án.
- Code ngắn, mỗi file một việc, có chú thích tiếng Việt cho đoạn quan trọng.
- Chuẩn hóa chữ lấy từ PDF bằng .normalize('NFC') trước khi lưu.
- Xong mỗi bước: chỉ tôi cách chạy và cách tự kiểm tra kết quả.

## Trạng thái hiện tại
Tuần 2: đánh dấu từ, highlight trên trang và danh sách từ bên cạnh.
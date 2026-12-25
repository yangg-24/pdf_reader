# Tiến độ (AI cập nhật sau mỗi mục; [ ] chưa làm, [x] đã làm và đã build được)

Tuần hiện tại: 7

## Đã có (tuần 1-5)
- Mở PDF, chuyển trang, zoom, text layer, vẽ lại khi xoay màn hình
- Bôi đen thêm từ, highlight, bảng từ ẩn/hiện, sửa nghĩa
- Lưu từ trong IndexedDB "pdf-reader" version 1 (chỉ có store "words")
- Sao lưu/khôi phục JSON, xuất Excel
- Capacitor Android, lưu file qua Share, nút Back đóng bảng từ

## Còn nợ
- [ ] Ô lọc trong bảng từ (làm khi tôi yêu cầu)

## Tuần 6: thư viện sách, nhớ chỗ đọc, offline
- [x] DB version 3: giữ nguyên "words" và "docs" cũ, mở rộng bản ghi "docs" (size, pageCount,
      cover, addedAt, lastOpenedAt), thêm store "bookFiles" (keyPath docId: blob). Ghi hai
      store trong cùng một transaction, chuẩn bị xong dữ liệu rồi mới mở transaction.
- [x] Thêm nhiều PDF một lúc. Đưa bản sao dữ liệu cho PDF.js (ArrayBuffer có thể bị chuyển
      sang worker). Báo lỗi file hỏng, có mật khẩu, trùng, hết dung lượng.
- [x] Màn hình thư viện: lưới bìa sách, "Tiếp tục đọc", xóa sách (hỏi giữ hay xóa các từ),
      dung lượng đã dùng.
- [x] Mở đúng trang và zoom đã lưu; lưu ngay khi app rời nền. Trước khi mở cuốn khác phải hủy
      render cũ và destroy tài liệu cũ.
- [x] cmaps và standard_fonts của pdfjs-dist đặt trong public/, cấu hình cMapUrl, cMapPacked,
      standardFontDataUrl.
- [x] Nút Back: đóng bảng/hộp thoại, rồi về thư viện, rồi thoát app.
Đạt khi: tắt hẳn app, mở lại vẫn còn sách và đúng trang; chạy được ở chế độ máy bay.

## Tuần 7: cảm ứng
- [x] Nhấn giữ chọn từ, nút "Thêm vào bảng" không bị thanh công cụ Android che
- [x] Pinch-to-zoom: phóng tạm CSS transform, thả tay vẽ lại 1 lần và giữ điểm giữa hai ngón
- [x] Nút và ô nhập tối thiểu 48x48px trên cảm ứng, bàn phím ảo không che hay làm mất focus
(Chi tiết bổ sung theo lỗi tôi quan sát được trên tablet.)
Đạt khi: đánh dấu 20 từ liên tiếp trên tablet không vướng.

## Tuần 8-9: lật trang
- [ ] Thử nghiệm trước: lật 10 trang PDF thật trên tablet (thử StPageFlip; hỏi tôi trước khi
      cài, kiểm tra giấy phép, ghim phiên bản)
- [ ] Khi đang lật hiện ảnh trang; khi dừng hiện trang thật có text layer và highlight
- [ ] Chạm hoặc kéo từ mép để lật, nhấn giữ để chọn chữ
- [ ] Chỉ dựng trang hiện tại và vài trang kế bên
Đạt khi: lật mượt, chọn chữ được sau khi lật. Không đạt thì dùng lật phẳng bằng CSS.
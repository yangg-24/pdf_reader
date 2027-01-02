# Tiến độ (AI cập nhật sau mỗi mục; [ ] chưa làm, [x] đã làm và đã build được)

Tuần hiện tại: 8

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
- [x] Thử nghiệm trước: lật 10 trang PDF thật trên tablet (thử StPageFlip; hỏi tôi trước khi
      cài, kiểm tra giấy phép, ghim phiên bản)
- [x] Khi đang lật hiện ảnh trang; khi dừng hiện trang thật có text layer và highlight (vẽ sau
      khi hiệu ứng dừng, giữ ảnh che tới khi vẽ xong)
- [x] Vuốt ở bất kỳ đâu trên trang (touch-action: pan-y khi zoom <= 1.01) hoặc chạm mép 15%
      để lật, nhấn giữ để chọn chữ
- [x] Chỉ dựng sẵn và decode ảnh trang trước, hiện tại, sau (flippingTime 650, maxShadowOpacity 0.3)
Đạt khi: lật mượt, chọn chữ được sau khi lật. Không đạt thì dùng lật phẳng bằng CSS.

## Chế độ đọc & menu cuối trang
- [x] Phần 1: `pageView`, `modeMenu` (nút tròn góc phải dưới, bảng nổi nền tối mờ, số trang giữa cuối, toast đẩy lên trên, ẩn nút khi hiện `.add-word-bar`), `singleMode` (chỉ đổi trang bằng nút trước/sau, tắt vuốt/chạm mép), cập nhật `selection.js`, `pdfPageRenderer.js` (`destroy`/`releaseBitmap`/`maxHeight`), `pinchZoom.js`, `platform.js` (Back đóng menu trước).
- [x] Phần 2: chế độ đọc liền mạch (`continuousMode`) — xếp dọc, lazy-mount `pageView` và chỉ giữ bitmap trang ± 2 (giữ trang đang bôi đen), cuộn tới trang đã lưu trước khi nghe scroll, bù `scrollTop` khi đổi chiều cao trang phía trên, không bật banner scan theo từng trang.
- [x] Phần 3: chế độ đọc 2 trang (`spreadMode`) — ghép cặp kiểu sách thật (trang 1 bên phải, 2–3, 4–5..., trang cuối chẵn bên trái), hiệu ứng lật bằng 2 instance `PageFlip` bền vững (1 trang dọc và 2 trang ngang, không gọi `destroy()`), tự co theo rộng và cao (`baseSlotWidth x baseSlotHeight`), giữ tỉ lệ trang khác khổ (`object-fit: contain`), tự chuyển về 1 trang lật khi màn dọc hoặc vùng đọc < 600px, mở bảng từ vẫn lật, zoom > 1.01 chạm mép đổi trang tức thì, ưu tiên kéo bôi đen chuột trên `.textLayer`.
- [x] Sửa chế độ 2 trang: luôn hiện 2 trang kể cả khi cầm dọc (bỏ ngưỡng 600px và điều kiện màn dọc), giữ nguyên trang 1 đứng riêng bên phải.
- [x] Chế độ 1 trang: chạm nửa phải vùng đọc để sang trang sau, nửa trái để về trang trước (1 ngón, <= 280ms, di chuyển <= 12px); chặn khi lúc pointerdown đang có vùng bôi đen, thanh "Thêm vào bảng", menu chế độ hoặc hộp thoại mở; gỡ listener khi destroy; bỏ nút "Trang trước/Trang sau", giữ phím mũi tên.
- [x] Sửa bôi đen trên tablet: `pdfPageRenderer.js` dùng một listener chung giống `TextLayerBuilder.#enableGlobalSelectionListener` (selectionchange + pointerup, class `selecting`, dời `.endOfContent` cho Chromium cũ); `MainActivity.java` đặt `setTextZoom(100)`; `selection.js` dùng `normalizeUnicode` trước `normalize('NFC')` để nối chữ ghép như "ﬁ" thành "fi".
- [x] Việc 1 (chỉ Android): `computePageViewport` hỗ trợ `fitContainer` để tự phóng lớn/thu nhỏ khớp trọn vùng đọc làm mức 100%; `singleMode` và `spreadMode` fit cả rộng lẫn cao và canh giữa hai chiều; `continuousMode` fit trọn chiều rộng (phương án A); mở sách và xoay máy trên Android tự đưa về 100%, giữ nguyên hành vi web.
- [x] Việc 2 (chỉ Android): Tối ưu lật trang chế độ 2 trang trong `spreadMode.js` — bỏ chặn chạm/vuốt khi đang lật, kéo theo ngón tay ngay cả khi ảnh đích đang decode, cập nhật ảnh slot tại chỗ thay vì rebuild `updateFromHtml`, bỏ double-canvas trong `ensurePageImage`, mở rộng cache ±2 spread, chờ 1 frame trước khi gỡ overlay chống chớp trắng, hoãn `mountSlots` 80ms sau khi lật xong, giảm ngưỡng vuốt (8px) và thời gian lật (420ms), thêm `window.__spreadFlipPerf` để đo trên Chrome DevTools. (Chưa có kết nối Chrome DevTools tới tablet để đo số liệu thực tế trước/sau.)
- [x] Việc 3 (chỉ Android): Màn "Mục tiêu đọc" nền tối mở từ nút ở Thư viện (vòng cung nửa tròn SVG, dấu tích khi đạt, nút "Chỉnh mục tiêu", nút lớn "Đọc tiếp" dùng lại `getLatestOpenedBook`, 7 vòng tròn T2–CN có đường nối ngày liên tiếp, chuỗi hiện tại & kỷ lục); nâng IndexedDB lên version 4 (chỉ thêm `readingDaily` và `appSettings`, giữ nguyên `words`, `docs`, `bookFiles`); bộ đếm thời gian đọc dừng sau 3 phút không chạm, lưu định kỳ 15s + flush khi rời nền/thoát sách, chia đúng qua nửa đêm; cài ghim `@capacitor/local-notifications@9.0.1` cho nhắc giờ đọc hằng ngày (POST_NOTIFICATIONS, SCHEDULE_EXACT_ALARM, hủy lịch cũ khi đổi/tắt, kiểm tra lại lịch khi mở app).
- [x] Sửa fit màn hình 1–2 trang và lật có hiệu ứng khi đang phóng to (chỉ Android): giảm padding vùng đọc (`6px 8px 44px`), sửa flex `width: max-content; min-width: 100%` + `margin: auto` chống cắt góc khi zoom, sửa `singleMode` reset đúng `scrollContainerEl`, gọi `syncModeClasses()` và đo lại sau 1 frame trong `main.js`; trên `spreadMode`, giữ cache và scale CSS overlay `flipStage` theo zoom từ `baseSlotWidth x baseSlotHeight` để lật có hiệu ứng PageFlip mượt ở mọi mức zoom, đặt `touch-action: pan-y` tường minh trên mặt trang/chữ khi 100%, và cho phép vuốt lật khi ở mép 15% hoặc sát biên cuộn lúc đang zoom.
- [x] Đọc toàn màn hình & ẩn/hiện thanh công cụ nổi (chỉ Android): `.toolbar` và `.reader-bottom-bar` (gồm số trang + nút tròn chế độ đọc) chuyển sang lớp nổi `position: fixed` trượt bằng `transform` (không đổi bố cục, không re-render PDF); mặc định ẩn khi mở sách để nội dung chiếm trọn màn hình; chạm giữa màn hình (`30–70%`) hoặc gạt dọc xuống từ 1/3 trên để hiện, gạt lên/chạm giữa/chọn xong chế độ đọc/đóng bảng từ để ẩn lại; `singleMode` đổi vùng chạm sang 3 phần (`0–30%` / `30–70%` / `70–100%`).
- [x] Tái thiết kế trang chủ (chỉ Android cho khu Mục tiêu đọc & thống kê): gỡ nút/màn riêng "Mục tiêu đọc", đưa toàn bộ mục tiêu đọc xuống ngay dưới "Tất cả sách"; nâng IndexedDB lên version 5 (thêm store `readingHourly`, giữ nguyên toàn bộ store và dữ liệu cũ, ngày cũ chưa có dữ liệu giờ giữ 0); cập nhật `readingTracker.js` ghi đồng bộ `readingDaily` + `readingHourly` qua ranh giới giờ/nửa đêm; thêm `src/goals/readingCharts.js` (bản đồ nhiệt kiểu GitHub có danh sách năm động & tooltip `textContent` + 2 biểu đồ cột "Phân bố theo giờ" và "Phân bố theo tuần", thuần DOM/CSS); thêm nút gạt Sáng/Tối dạng viên thuốc (`src/theme.js`, chống nháy trắng bằng script nội tuyến trong `<head>`) và bộ biến CSS light/dark phủ toàn bộ giao diện app (giữ nguyên màu gốc của canvas trang PDF).
- [x] Hình nền động anime màn Thư viện (trên nhánh `live-wallpaper`, đã merge vào `android`): trích xuất Waguri Kaoruko từ gói Wallpaper Engine sang `src/assets/wallpaper/waguri.webp` (`2048×1197`, `250 KB`) và texture gộp 3 flow mask đang bật `src/assets/wallpaper/waguri-flow.png` (`512×299`, `28.6 KB`); thêm `src/wallpaper/animeWallpaper.js` dùng WebGL thuần mô phỏng chuyển động toàn thân/tóc/tay + bóng đổ Sáng/Tối (không dùng thư viện ngoài, tự neo mềm đáy chống kéo vệt pixel, fallback ảnh tĩnh, tự dừng vòng lặp khi vào màn đọc, tab ẩn, app xuống nền hoặc đã cuộn sâu); mở app hiện màn nền động kèm đồng hồ và nút "Vuốt xuống để mở thư viện", ẩn header ("Thư viện sách", "Thêm sách") cho tới khi vuốt xuống gần hết, vuốt xuống làm mờ nền kiểu Gaussian bằng CSS; nút chuyển `Nền động` ↔ `Nền tĩnh` bo tròn mờ kính ở góc trên phải tự ẩn khi header hiện (đã bỏ chế độ tắt nền).
- [x] Thiết kế lại màn chính thành 3 phần tách biệt (chỉ nhánh `android`): Phần 1 **Màn hình chờ** cố định toàn màn hình (`touch-action: none`, không chung vùng cuộn với Thư viện nên vuốt/cuộn không trôi quá đà), đưa cụm nút **Sáng/Tối** + **Nền động/tĩnh** lên góc trên phải màn hình chờ (bỏ nút Sáng/Tối khỏi Phần 2 & 3), bấm *"Mở thư viện"* hoặc vuốt dọc để vào thẳng đầu Phần 2; Phần 2 **Thư viện** và Phần 3 **Thói quen đọc** (chỉ Android) nằm trong không gian chính với header cố định (nút về Màn hình chờ, thanh tab `Thư viện` / `Thói quen đọc`, nút `Thêm sách` ẩn khi ở tab Thói quen đọc) và 2 khung cuộn dọc riêng biệt hỗ trợ bấm tab hoặc vuốt ngang (bỏ qua vùng `.heatmap-scroll`); giữ nguyên nút Back Android thoát ứng dụng luôn.
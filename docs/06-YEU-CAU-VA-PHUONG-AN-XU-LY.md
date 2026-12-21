# 06 — Yêu cầu & Đề xuất phương án xử lý

> Cập nhật: 2026-12-20. Tổng hợp toàn bộ yêu cầu của chủ dự án trong các phiên làm việc và trạng thái hiện tại.

## 1. Bảng tổng hợp

| # | Yêu cầu | Trạng thái | Ghi chú |
|---|---|---|---|
| R1 | Kiểm tra nhánh mới nhất và pull repo `toane54111/CCMPMM` | Xong | Đã chuyển sang `main`, pull `d953c6e`; sau đó push nhánh `tan` commit `13dddf1` |
| R2 | Không cho tải bất kỳ tài liệu nào, chỉ đọc PDF trên hệ thống | Xong | Ảnh trang JPEG + watermark động, bỏ endpoint `/stream` & `/download`, bỏ `ALLOW_DOWNLOAD` |
| R3 | Bỏ giảng viên, gộp giảng viên thành người học | Xong | Xóa role `LECTURER`, gộp tài khoản cũ, xóa policy riêng giảng viên |
| R4 | Đổi role người dùng thành `READER` | Xong | Enum/DB/UI/tests đổi sang `READER` |
| R5 | Bỏ toàn bộ chức năng đặt chỗ | Xong | Đã xóa M2, đặt giữ sách M1, policy/analytics/seed/test/UI liên quan |
| R6 | Tập trung nhóm AI: tải tài liệu/đề cương/nội dung → gợi ý sách + quiz/flashcard | Đã hardening phần lớn | Còn đề xuất mở rộng "Tài liệu của tôi" cho DOCX/TXT và gợi ý sách từ nội dung bất kỳ |
| R7 | Chạy web và hướng dẫn test | Xong | Frontend `:5173`, backend `:5000`, MongoDB đã seed |
| R8 | Cập nhật slide `SmartLib_AI_Presentation.pptx` theo thay đổi | Xong | Đã xóa slide M2, bỏ đặt chỗ/tải PDF/giảng viên, cập nhật 9 slide; bản gốc lưu tại `SmartLib_AI_Presentation.original.pptx` |
| R9 | Đồng bộ tài liệu `README.md`, `docs/` | Xong | README cập nhật 4 phân hệ, 11 test, Reader, không còn đặt chỗ/giảng viên |

## 2. Chi tiết từng yêu cầu & đề xuất

### R1 — Pull nhánh mới nhất
- **Đã làm**: `git fetch`, phát hiện `main` mới hơn `tan`; chuyển `main`, pull `d953c6e`; bảo toàn thay đổi local bằng stash.
- **Đề xuất**: Trước mỗi phiên làm việc chạy `git ls-remote --heads origin`, `git fetch --prune`, so sánh `main`/`tan` trước khi code.

### R2 — Không tải tài liệu, chỉ đọc PDF trên hệ thống
- **Đã làm**:
  - Bỏ hẳn `GET /digital-docs/:id/stream` và `/download` (trả 404).
  - Bỏ `ALLOW_DOWNLOAD` khỏi model, validator, seed, UI.
  - Thêm `m3.pages.service.js`: render PDF thành ảnh từng trang bằng `pdfjs-dist` + `@napi-rs/canvas`, cache tại `storage/pages/`, bake watermark tên + mã + thời gian.
  - Thêm `GET /digital-docs/:id/pages/:page` trả `image/jpeg`, kiểm tra đăng nhập/preview limit/quyền tài liệu, `no-store`.
  - Thêm `GET /digital-docs/:id/pages/:page/text` trả text layout để bôi đen và tô vàng trích dẫn mà không gửi file PDF.
  - Frontend đọc bằng ảnh + text layer trong suốt; chặn chuột phải/kéo/in/lưu; gỡ `react-pdf`.
- **Đề xuất tiếp**:
  - Giữ nguyên kiến trúc ảnh trang; không thêm bất kỳ endpoint nào trả `application/pdf`.
  - Có thể bổ sung watermark theo phiên đăng nhập (sessionId) và giới hạn tần suất mạnh hơn nếu cần.
  - Cập nhật README/docs mô tả 2 mức truy cập (`PUBLIC_PREVIEW`, `STREAM_ONLY`).

### R3 — Bỏ giảng viên, gộp thành người học
- **Đã làm**:
  - Xóa `LECTURER` khỏi enum role, `authorize`, policy, analytics, dropdown, label UI.
  - Xóa 2 policy `maxBorrowBooksLecturer`, `loanDurationDaysLecturer` khỏi model/validator/form/DB.
  - Tài khoản giảng viên cũ (`GV001`/`lecturer@...`) chuyển thành `23110004`/`user4@smartlib.edu.vn`.
- **Đề xuất tiếp**: Rà soát các thông báo/label còn chữ "sinh viên" trong nghiệp vụ mượn trả; thống nhất dùng "Reader" cho role, có thể giữ "bạn đọc" ở văn bản mô tả.

### R4 — Đổi role thành `READER`
- **Đã làm**: enum `['READER','LIBRARIAN','ADMIN']`, default `READER`; cập nhật seed, tests, UI; migrate DB 4 user `STUDENT → READER`; đăng nhập trả `role=READER`.
- **Đề xuất tiếp**:
  - (Tùy chọn) đổi tên field policy nội bộ `maxBorrowBooksStudent`/`loanDurationDaysStudent` → `maxBorrowBooksReader`/`loanDurationDaysReader` kèm migration DB để đồng bộ hoàn toàn.
  - Commit + push các thay đổi R3/R4 lên nhánh `tan`.

### R5 — Bỏ toàn bộ chức năng đặt chỗ (CHƯA LÀM)
Gồm **hai nhóm độc lập**, cần bỏ cả hai:

**A. Đặt chỗ không gian tự học (M2)**
- Xóa `backend/src/modules/m2-spaces/` và `frontend/src/modules/m2-spaces/`.
- Xóa route `/spaces`, `/my-bookings`, `/spaces/kiosk`; bỏ menu/header liên quan trong `MainLayout`.
- Xóa model `StudySpace`, `ShiftTemplate`, `SpaceBooking`; bỏ cron No-Show/Group-Capacity; bỏ socket sơ đồ phòng; bỏ QR check-in kiosk.
- Xóa seed spaces/shifts/bookings; xóa test `[T6]–[T9]`.
- Xóa field policy đặt chỗ trong `systemPolicy.model.js` (maxAdvanceBookingDays, maxSeatBookingsPerDay, maxGroupBookingsPerDay, maxGroupBookingsPerWeek, checkinGraceMinutes, groupRoomMinCheckinCount, noShowPenaltyPoints, earlyCheckoutBonusPoints, minReputationToBook, bookingBanDays).
- Xóa `reputationScore`, `bookingBanUntil`, `reputationHistory` nếu chỉ phục vụ đặt chỗ; bỏ hiển thị "uy tín đặt chỗ" trên Header/Profile.
- Xóa notification/socket loại đặt chỗ.

**B. Đặt giữ sách online & waitlist (M1)**
- Xóa route `/reservations` (`POST /`, `GET /my`, `DELETE /:id`) trong `m1-loans/index.js`.
- Xóa `bookReservation.model.js`, service `createReservation/cancelReservation/getMyReservations`, cron hết hạn giữ, logic chặn gia hạn do `WAITLISTED`.
- Xóa policy `reservationHoldHours`.
- Xóa UI đặt giữ trong `CatalogPage`, `BookDetailPage`, `MyLoansPage`, `LibrarianPosPage` (khối "sách đặt giữ"), đổi menu "Mượn & Đặt giữ" → "Mượn sách".
- Xóa test `[T1]`, sửa `[T5]` bỏ nhánh waitlist, cập nhật `[T12]`/`[T15]`/`[T16]` nếu còn phụ thuộc reservation/waitlist.

**C. Dọn M5 Analytics & tài liệu**
- Công thức gợi ý mua sách bỏ thành phần `Waitlist`, chỉ còn `Miss + Cao tải`.
- Xóa thống kê lượt đặt chỗ/không gian khỏi dashboard, natural query prompt và CSV export.
- Cập nhật `seed.js` (bỏ spaces/shifts/bookings/reservations), README, docs, slide.

**Đề xuất thứ tự thực hiện R5**:
1. Backup DB/seed và tạo nhánh hoặc commit riêng cho việc xóa đặt chỗ.
2. Xóa M2 backend + frontend + routes/menu.
3. Xóa reservation M1 backend + UI.
4. Dọn policy/user fields/notifications/analytics/seed.
5. Sửa test và chạy lại toàn bộ test; build frontend; test tay luồng mượn/trả + đọc PDF + AI.

**Rủi ro cần lưu ý**:
- Xóa model/cron phải đảm bảo không còn `require` tham chiếu (app.js, socket, cron).
- Dữ liệu DB cũ có booking/reservation: có thể drop collection hoặc để lại không dùng; nên viết script dọn an toàn.
- Một số báo cáo analytics và test hiện phụ thuộc waitlist/booking phải sửa đồng bộ.

### R6 — Nhóm AI: tải tài liệu/đề cương/nội dung → gợi ý sách + quiz/flashcard
**Đã làm**:
- ACL toàn bộ API AI M4 (`ask`, `explain-selection`, `summarize-chapter`, `summarize-book`, `quiz/*`, `flashcards`, `feedback`, `history`).
- Khôi phục bôi đen PDF → gửi AI và tô vàng trích dẫn bằng text layer endpoint.
- Gemini timeout 8s + circuit breaker 120s; embedding local 256 chiều mặc định để không lệch chiều.
- Sửa schema Gemini của đề cương sang chữ HOA; lọc tài liệu theo quyền/trạng thái; bỏ nút đặt giữ ở trang đề cương.
- Reader được upload PDF cá nhân (`isPrivate`) và dùng AI/quiz/flashcard trên đó.
- Tự phục hồi ingest nền khi server restart; bổ sung test quiz/explain/summarize/private upload.

**Đề xuất tiếp (nếu muốn "phần ăn tiền" mạnh hơn)**:
1. **Trang "Tài liệu của tôi" thống nhất**: nhận PDF/DOCX/TXT/MD hoặc dán nội dung; PDF dùng pipeline hiện tại, DOCX/TXT convert sang text/PDF đơn giản rồi ingest; lưu riêng tư theo user.
2. **Gợi ý sách liên quan cho mọi nội dung tải lên**: dùng embedding + keyword của tài liệu cá nhân để match với `BookTitle`/`DigitalDocument` đang có (tái sử dụng `hybridRankItems` và logic M5), trả sách còn kệ/hết + sách thay thế.
3. **Quiz/Flashcard từ nội dung tải lên**: tái sử dụng `rag.service` trên doc cá nhân; bổ sung lưu lịch sử làm quiz/flashcard theo user, xác thực `quoteSnippet` nằm trong chunk nguồn, bảo đảm đủ số câu yêu cầu.
4. **Cache flashcard/summary** để giảm chi phí và tăng tốc demo.
5. **Cập nhật PPTX**: thay slide đặt chỗ bằng slide "Tài liệu của tôi & AI Studio"; sửa slide 6 bỏ "3 mức/cho tải về"; sửa slide 9 bỏ "Giảng viên/đặt giữ"; sửa slide 10 bỏ đặt chỗ/giảng viên; giữ mô tả bôi đen + tô vàng (đã khôi phục).

### R7 — Chạy web & test
- **Đã làm**: backend `http://localhost:5000` (`npm run dev`), frontend `http://localhost:5173` (`npm run dev`), MongoDB local đã seed 6 users/50 books/50 docs.
- **Tài khoản test**: Reader `sv1@smartlib.edu.vn / User@123`; Thủ thư `librarian@smartlib.edu.vn / Lib@12345`; Admin `admin@smartlib.edu.vn / Admin@123`.
- **Đề xuất**: sau khi xóa đặt chỗ, cập nhật lại hướng dẫn test (bỏ `/spaces`, `/my-bookings`).

### R8/R9 — Slide, README, docs
- **Chưa làm**, đề xuất làm ngay sau R5 để tài liệu khớp code:
  - PPTX: sửa các slide 1, 3, 4, 5, 6, 9, 10.
  - README: bỏ M2, bỏ đặt giữ, sửa mô tả M3 (2 mức truy cập, ảnh trang), đổi role Reader, cập nhật số test.
  - `docs/`: cập nhật đặc tả nghiệp vụ, schema, kiến trúc API, sổ tay giải thích.

## 3. Thứ tự ưu tiên đề xuất

1. **P0 — Xóa đặt chỗ (R5)** vì đây là yêu cầu trực tiếp của giảng viên và đang còn nguyên.
2. **P0 — Commit/push R3/R4 lên `tan`** để đồng bộ repo.
3. **P1 — Cập nhật PPTX + README/docs** để demo không bị lệch.
4. **P1 — Hoàn thiện "Tài liệu của tôi" + gợi ý sách cho nội dung bất kỳ (R6)**.
5. **P2 — Tối ưu quiz/flashcard, cache, lưu tiến độ học tập**.

## 4. Quyết định chốt & trạng thái mới nhất (2026-12-21)

### 4.1. Quyết định loại bỏ khỏi phạm vi
- **Không làm kho luận văn/đồ án lưu chiểu**: thư viện không có dữ liệu luận văn; bản chất chỉ là tài liệu số kèm metadata riêng, không tạo thêm nghiệp vụ mới.
- **Không làm quy trình đề xuất mua sách**: đã cân nhắc nhưng quyết định bỏ để tránh CRUD dư thừa; vẫn giữ bảng **Dự báo mua bổ sung** trong Thống kê điều hành (`0.5×Miss + Cao tải`).
- **Không dùng AI để gợi ý/điền form đề xuất mua sách**: không cần training; nếu sau này làm chỉ cần RAG trên catalog + prompt trích xuất + Reader xác nhận.

### 4.2. Trạng thái Quiz & Gợi ý sách
- **Quiz**: ổn ở mức demo/bảo vệ.
  - Có sinh câu hỏi theo chương/toàn sách, ẩn đáp án đúng trước khi nộp, chấm điểm, trả đáp án đúng + giải thích + số trang PDF đối chiếu.
  - Đã có test `[T14]` kiểm tra sinh quiz, ẩn `correctOptionIndex`, nộp bài, kết quả và `sourcePdfPage`.
  - Hạn chế còn lại: số câu có thể ít hơn yêu cầu nếu AI trả về thiếu; `quoteSnippet` của AI chưa được đối chiếu chuỗi gốc trong chunk (chỉ kiểm tra khoảng trang); không lưu lịch sử làm quiz dạng bảng riêng (chỉ lưu trong session AI); fallback local tạo phương án nhiễu còn đơn giản.
- **Gợi ý sách cá nhân hóa (Kho sách)**:
  - Hoạt động với người dùng đã đăng nhập; tiêu đề đã đổi thành **“Gợi ý”**.
  - Đã bỏ tag lịch sử học tập/khoa và các tag thống kê lịch sử khỏi UI; backend vẫn dùng tín hiệu nội bộ để xếp hạng nhưng không hiển thị.
- **Gợi ý sách từ đề cương**:
  - Ổn, có test `[T12]`; đối chiếu 3 tầng (còn kệ / bản PDF / sách thay thế), đã lọc tài liệu bị thu hồi/private/không đúng quyền, đã bỏ nút đặt giữ.
  - Hạn chế: chất lượng phụ thuộc metadata sách và nội dung đề cương; PDF scan không OCR sẽ không bóc tách được.

### 4.3. Các thay đổi UI/nghiệp vụ đã làm sau commit `c32448a` (chưa commit/push)
- Trang đăng nhập: bỏ 3 nhãn “Thẻ QR 60s / Đặt chỗ Realtime / PDF & AI RAG”; đổi nút “Đăng nhập hệ thống” → “Đăng nhập”; đổi nhãn “Mã Reader” → **“Mã thư viện”**; khu vực demo chỉ còn **mỗi role 1 tài khoản** (Admin, Thủ thư, Reader) và bỏ “(1 Click)”.
- Kho sách: tiêu đề “Gợi ý Học liệu Dành riêng cho Bạn” → **“Gợi ý”**; bỏ tag “Trung tâm Thư viện số” và các tag lịch sử học tập.
- Các phần đã hoàn thành trước đó: bỏ tải PDF (chỉ ảnh trang + watermark + text layer), bỏ đặt chỗ/đặt giữ, gộp role `READER`, cập nhật PPTX/README/docs, 11/11 test pass, frontend build pass.

### 4.4. Việc còn lại (tùy chọn, không bắt buộc)
- Kiểm kê kho, thẻ bạn đọc có ngày hết hạn, nhắc hạn qua email, nhập danh mục sách từ Excel/CSV.
- Bổ sung test cho quiz nhiều trường hợp biên, lưu lịch sử quiz/flashcard, xác thực `quoteSnippet` thuộc chunk nguồn.
- Commit + push các thay đổi UI sau `c32448a` lên nhánh `tan`.

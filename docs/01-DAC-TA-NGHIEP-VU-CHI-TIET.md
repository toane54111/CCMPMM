# Đặc tả Nghiệp vụ Chi tiết — SmartLib AI

## 1. Tổng quan & 5 Cải tiến Kiến trúc Bắt buộc (So với bản phác thảo ban đầu)
1. **Tương thích MongoDB Standalone (`9.0.8`) lẫn Replica Set / Atlas**:
   - MongoDB Standalone không hỗ trợ `session.withTransaction()` hay `$vectorSearch`.
   - Giải pháp: Chống tranh chấp (race condition) bằng **Unique Partial Indexes (`partialFilterExpression`)** + **Atomic `findOneAndUpdate` (Compare-And-Set)** kết hợp helper `withSafeTransaction(fn)` (tự kiểm tra `hello.setName`: có Replica Set thì chạy ACID Transaction, Standalone thì chạy thao tác nguyên tử + compensating rollback).
2. **Sửa lỗi Text Index tiếng Việt trên MongoDB**:
   - Mọi collection có `$text` index bắt buộc dùng `{ default_language: 'none', language_override: 'textSearchLang' }` để không bị MongoDB báo lỗi `language override unsupported: vi`.
3. **Chống đặt trùng lịch cho cả Trưởng nhóm lẫn Thành viên đi kèm**:
   - `SpaceBooking` lưu mảng `participantIds = [hostUserId, ...memberUserIds]` (đã loại trùng) và đánh **Multikey Unique Partial Index** trên `{ participantIds: 1, bookingDate: 1, shiftId: 1 }` với `status: { $in: ['CONFIRMED', 'CHECKED_IN'] }`. Nhờ đó, một sinh viên đã được mời vào Phòng họp nhóm Ca 2 sẽ bị MongoDB chặn tuyệt đối nếu định đặt thêm Ghế đơn Ca 2 (hoặc ngược lại).
4. **Động cơ AI Kép (`@google/genai` + Local Hybrid Vector/BM25 Engine)**:
   - Retrieval: Lưu vector embedding từ `gemini-embedding-001` ngay trong MongoDB (`DocumentChunk`, `BookTitle`, `DigitalDocument`), tính Cosine Similarity kết hợp `$text` / BM25 (Reciprocal Rank Fusion - RRF) trong Node.js (`< 5ms`), chạy mượt trên MongoDB local không cần dịch vụ Vector DB rời.
   - Chế độ `AI_FALLBACK_MODE=auto`: Nếu có `GEMINI_API_KEY` dùng `gemini-2.5-flash` (ép JSON `responseSchema`); nếu thiếu key hoặc bị rate-limit khi chạy test tự động, tự chuyển sang bộ phân tích/tóm tắt/trích dẫn xác định cục bộ (Deterministic Local Fallback) để không bao giờ vỡ luồng.
5. **UX Quét QR 3 chế độ (Phục vụ Demo 1 Laptop trước Hội đồng)**:
   - Tại Quầy POS Thủ thư (M1) và Kiosk Check-in (M2), giao diện quét hỗ trợ đồng thời 3 tab:
     1. **Camera trực tiếp** (`html5-qrcode`).
     2. **Tải ảnh QR lên** (chứng minh ngay cảnh chụp màn hình QR động để quá 60s bị hệ thống từ chối).
     3. **Nạp nhanh Token Demo** (chọn 1 click từ danh sách QR sinh viên/sách đang mở để thuyết trình mượt mà trên 1 máy).

---

## 2. Phân hệ & Vai trò Người dùng (Actors & RBAC)
| Vai trò (`role`) | Quyền hạn cốt lõi |
| :--- | :--- |
| `STUDENT` | Tra cứu, đặt giữ sách, xem thẻ QR động 60s, đặt ghế/phòng nhóm, check-in/out, đọc PDF theo phân quyền, dùng AI đọc hiểu + AI gợi ý đề cương, xem công nợ & thanh toán VietQR mô phỏng. |
| `LECTURER` | Toàn bộ quyền `STUDENT` nhưng hạn mức mượn cao hơn (`maxBorrowBooksLecturer = 10`, `loanDurationDaysLecturer = 30`), upload đề cương môn học công khai cho sinh viên, ưu tiên upload giáo trình số. |
| `LIBRARIAN` | Quản lý `BookTitle`/`BookCopy`, in tem QR hàng loạt, vận hành quầy POS Mượn/Trả/Gia hạn QR, thu phạt tiền mặt/duyệt VietQR, xử lý hư hỏng/mất sách, quản lý bảo trì không gian & auto-relocate, upload `DigitalDocument`. |
| `ADMIN` | Toàn quyền `LIBRARIAN` + quản lý người dùng, mở khóa tài khoản, điều chỉnh điểm uy tín, chỉnh sửa `SystemPolicy`, cấu hình ngày nghỉ lễ `holidays[]`, xem Dashboard thống kê ra quyết định. |

---

## 3. Đặc tả Nghiệp vụ Chi tiết Từng Phân hệ

### Phân hệ 1 (M1): Quản lý Kho sách & Quy trình Mượn/Trả bằng QR
1. **Tách Đầu sách (`BookTitle`) và Bản sao vật lý (`BookCopy`)**:
   - `BookTitle` chứa thông tin thư mục, vị trí kệ mặc định (`floor`, `zone`, `rack`, `shelf`), `totalCopies`, `availableCopies`, `demandMissCount`, `embedding`.
   - `BookCopy` đại diện cho từng cuốn ngoài kệ: `copyCode` duy nhất (ví dụ `BC-2026-0001`), `condition` (`NEW`, `GOOD`, `WORN`, `DAMAGED`, `LOST`), `borrowType` (`CIRCULATING` hoặc `REFERENCE_ONLY`), `status` (`AVAILABLE`, `RESERVED`, `BORROWED`, `MAINTENANCE`, `LOST`), `price` (dùng làm trần phạt).
2. **Thẻ Thư viện QR Động & QR Sách**:
   - **Thẻ QR Sinh viên**: Backend cấp token ký HMAC/JWT chứa `{ uid, studentCode, nonce, iat, exp }` với `TTL = 60 giây`. Frontend hiển thị QR kèm thanh đếm ngược; hết 60s tự xin token mới. Quét lại ảnh QR cũ hơn 60s trả lỗi `QR_EXPIRED`.
   - **QR Sách**: Mã tĩnh `copyCode` in/dán ở gáy sách.
3. **Đặt giữ sách trước Online (`BookReservation`)**:
   - Nếu `availableCopies > 0`: Atomic chuyển 1 `BookCopy` sang `RESERVED`, tạo phiếu `HOLDING` có `expiresAt`.
   - **Quy tắc giờ mở cửa (`openingHours`)**: Nếu đặt ngoài giờ mở cửa (ví dụ 21:00 tối, thư viện mở `07:30–20:30`), thời hạn giữ `reservationHoldHours` (4 giờ) bắt đầu tính từ thời điểm mở cửa hợp lệ kế tiếp (`07:30` sáng hôm sau → hết hạn `11:30`).
   - Nếu `availableCopies === 0`: Cho phép đặt vào hàng chờ `WAITLISTED` (`queuePosition`). Khi có bản sao được trả về trạng thái sạch, hệ thống tự đẩy người đứng đầu `WAITLISTED` lên `HOLDING`, gán `assignedCopyId`, gửi `Notification` và đặt `expiresAt`.
4. **6 Điều kiện chặn Mượn sách tại Quầy POS (Pre-Loan Guards)**:
   1. `user.status === 'ACTIVE'` (chưa bị khóa).
   2. Không có bất kỳ `LoanItem` nào của người này đang ở trạng thái `OVERDUE`.
   3. `user.unpaidFineTotal <= policy.maxUnpaidFineAllowed` (mặc định `50000` VNĐ).
   4. `activeLoanCount + newItems.length <= maxBorrowBooks` (theo role `STUDENT` hay `LECTURER`).
   5. **Chống gom đầu sách**: Người dùng không được phép đang mượn (hoặc cùng lúc mượn) 2 `BookCopy` cùng thuộc 1 `bookTitleId`.
   6. Mỗi `BookCopy` quét vào phải có `borrowType === 'CIRCULATING'` (chặn `REFERENCE_ONLY`) và (`status === 'AVAILABLE'` HOẶC (`status === 'RESERVED'` mà người đặt giữ `HOLDING` chính là người đang mượn)).
5. **Tính Ngày hẹn trả, Gia hạn & Phí trễ hạn chuẩn thực tế**:
   - **Đẩy ngày hẹn trả né ngày nghỉ**: Khi tính `dueDate = borrowedAt + durationDays`, nếu `dueDate` rơi vào ngày nghỉ hàng tuần (`policy.closedWeekdays`, mặc định Chủ nhật = `0`) hoặc ngày trong `policy.holidays[]`, tự động cộng thêm ngày tới ngày thư viện mở cửa gần nhất.
   - **Gia hạn (`Renewal`)**: Chỉ cho phép gia hạn khi: chưa quá hạn (`now <= dueDate`), `renewalCount < policy.maxRenewals` (mặc định `2`), không có nợ phạt vượt ngưỡng, và **không có người khác đang `WAITLISTED` đầu sách này**!
   - **Trả lẻ từng cuốn (Không cần QR sinh viên)**: Thủ thư quét QR cuốn sách nào thì chốt `LoanItem` của cuốn đó (hỗ trợ trả tách phần trong 1 phiếu nhiều cuốn).
   - **Công thức phạt trễ hạn & Trần phạt (`Fine Cap`)**:
     - `overdueDays` = số ngày thư viện mở cửa nằm trong khoảng `(dueDate, returnedAt]` (bỏ qua Chủ nhật và `holidays[]`).
     - `rawFine = overdueDays * policy.finePerDay` (mặc định `5000` VNĐ/ngày).
     - `cappedFine = Math.min(rawFine, Math.round(bookCopy.price * policy.fineCapPercent / 100))` (mặc định `fineCapPercent = 100`, không bao giờ phạt quá giá sách).
   - **Tách biệt Trả sách và Đóng phạt**: Cuốn sách trễ hạn vẫn chuyển sang `RETURNED` (và `BookCopy` về `AVAILABLE` nếu còn tốt, hoặc xử lý `WAITLISTED`), đồng thời tạo `FineLedger(UNPAID)` và cộng vào `user.unpaidFineTotal`. Người dùng trả nợ qua quầy (Cash) hoặc mô phỏng quét VietQR → `FineLedger` chuyển `PAID`, trừ `user.unpaidFineTotal`.
   - **Hư hỏng / Mất sách**: Khi trả nếu thủ thư chọn `DAMAGED` hoặc báo `LOST` → `BookCopy` sang `MAINTENANCE` hoặc `LOST`, giảm `availableCopies`, sinh `FineLedger` (`DAMAGED` = 50% giá bìa, `LOST` = 100% giá bìa).

---

### Phân hệ 2 (M2): Sơ đồ Đặt chỗ Phòng họp nhóm / Ghế tự học theo Ca
1. **Không gian & Ca học cố định**:
   - `StudySpace`: `INDIVIDUAL_SEAT` (ghế đơn theo khu vực/tầng) và `GROUP_ROOM` (phòng họp có `minCapacity`, `maxCapacity`, `amenities[]`), lưu tọa độ vẽ bản đồ SVG (`mapCoordinates: { x, y, width, height }`).
   - `ShiftTemplate`: 5 ca chuẩn/ngày (`07:30-09:30`, `09:45-11:45`, `13:00-15:00`, `15:15-17:15`, `18:00-20:00`), cách nhau 15 phút chuyển ca.
2. **5 Quy tắc Chặn Lỗi Đặt chỗ**:
   1. **Chặn trùng chỗ & trùng người (Database-enforced)**: Unique Partial Index khóa cả `{ spaceId, bookingDate, shiftId }` và `{ participantIds, bookingDate, shiftId }` cho trạng thái `CONFIRMED`/`CHECKED_IN`.
   2. **Sức chứa Phòng nhóm (`Capacity Guard`)**: Tổng số thành viên (`1 host + memberUserIds`) phải nằm trong `[minCapacity, maxCapacity]`, mọi thành viên đều phải tồn tại, `ACTIVE`, và `reputationScore >= policy.minReputationToBook` (`70`).
   3. **Cửa sổ đặt trước & Quota**: Chỉ đặt trước tối đa `policy.maxAdvanceBookingDays` (`7` ngày). Mỗi sinh viên tối đa `policy.maxSeatBookingsPerDay` (`2` ca ghế đơn/ngày), `policy.maxGroupBookingsPerDay` (`1` ca phòng nhóm/ngày) và `policy.maxGroupBookingsPerWeek` (`3` ca phòng nhóm/tuần).
   4. **Điểm uy tín & Khóa đặt chỗ tự động**: `reputationScore < 70` (hoặc đang trong thời gian `bookingBanUntil > now`) → chặn đặt chỗ mới. Nếu bị trừ xuống `< 70`, tự động set `bookingBanUntil = now + 7 ngày`.
   5. **Mời thành viên & Từ chối tham gia**: Thành viên được mời có thể bấm "Từ chối tham gia". Nếu làm số người hợp lệ tụt dưới `minCapacity` trước giờ vào ca dưới 30 phút (hoặc khi đến giờ mà chưa bổ sung đủ), hệ thống gửi cảnh báo và tự hủy nếu không đủ người trước giờ vào ca.
3. **Check-in QR Chống gian lận, No-Show & Early Check-out**:
   - **Cửa sổ Check-in**: Từ `shiftStart - 15 phút` đến `shiftStart + 15 phút` (`checkinGraceMinutes`).
   - **Luật Check-in Phòng nhóm**: Với `GROUP_ROOM`, yêu cầu ít nhất `policy.groupRoomMinCheckinCount` (`2` thành viên khác nhau nằm trong `participantIds`) quét QR check-in trong cửa sổ mới chuyển booking sang `CHECKED_IN`! (Quét người đầu tiên lưu vào `checkedInParticipants[]` với trạng thái chờ `PARTIAL_CHECKIN` trên UI).
   - **Cronjob `NO_SHOW` (Chạy mỗi 1 phút)**: Booking đang `CONFIRMED` mà `now > shiftStart + 15 phút` (hoặc chế độ `DEMO_FAST_TIMERS=true` để test trong vài giây/1 phút theo tham số demo) → chuyển `NO_SHOW`, trừ `15 điểm uy tín` của `hostUserId`, giải phóng chỗ ngay lập tức và phát `Socket.IO` event `space:status_changed` để các client khác đặt **Walk-in** phần còn lại của ca!
   - **Trả chỗ sớm (`Early Check-out`)**: Đang `CHECKED_IN`, bấm trả chỗ sớm → chuyển `COMPLETED`, cộng `+2` điểm uy tín (tối đa `100`), phát Socket.IO mở chỗ ngay.
4. **Bảo trì Đột xuất & Tự động Dời phòng (`Auto-Relocate`)**:
   - Thủ thư bật trạng thái `MAINTENANCE` cho một phòng/ghế → Hệ thống tự tìm toàn bộ booking tương lai (`CONFIRMED`) của chỗ đó:
     - Nếu còn phòng/ghế cùng `type` và đủ `maxCapacity >= số người đã đặt` đang trống đúng ngày & ca đó → Tự động dời `spaceId` sang phòng mới và gửi `Notification` báo rõ số phòng mới!
     - Nếu hết chỗ thay thế → Chuyển `CANCELLED_BY_SYSTEM`, không trừ điểm uy tín và gửi thông báo xin lỗi.

---

### Phân hệ 3 (M3): Kho Tài liệu số & Trình đọc PDF Trực tuyến
1. **Chống trùng file & Liên kết Kho Vật lý**:
   - Khi upload file PDF, tính `SHA-256` (`fileHashSha256`). Nếu trùng file đã có trong `digital_documents` → chặn trùng (`DUPLICATE_FILE`) và trả về link tài liệu cũ.
   - Cho phép gắn `linkedBookTitleId` trỏ tới đầu sách giấy ở M1 để hiển thị song song "Mượn sách giấy tại kệ ..." và "Đọc bản PDF trực tuyến".
2. **Phân quyền 3 cấp & Bảo vệ Nội dung (`Stream & Watermark`)**:
   - `PUBLIC_PREVIEW`: API stream PDF chỉ cắt và trả về tối đa `previewPageLimit` trang đầu (mặc định 10 trang) bằng `pdf-lib` nếu người dùng chưa đăng nhập hoặc chỉ xem trước.
   - `STREAM_ONLY`: Yêu cầu đăng nhập JWT; endpoint `/stream` trả PDF với `Content-Disposition: inline`, `Cache-Control: private, no-store`, ẩn nút tải/in trên Reader, và React overlay vẽ **Watermark động mờ chéo màn hình**: `FullName - StudentCode - YYYY-MM-DD HH:mm`.
   - `ALLOW_DOWNLOAD`: Cho phép đọc toàn văn và tải file gốc.
3. **Trình đọc Split-Screen & Bridge cho AI (`PdfReaderBridgeContext`)**:
   - Giao diện đọc chia 2 cột (70% PDF Viewer bên trái / 30% Panel AI M4 bên phải).
   - Tự động lưu `lastReadPage`, bookmarks và highlights vào `ReadingProgress` mỗi 10 giây (debounced).
   - Cung cấp API Context `goToPdfPage(pdfPageNumber, quoteSnippet)`: tự cuộn PDF tới đúng trang `pdfPageNumber` và highlight văn bản khớp `quoteSnippet`. Hỗ trợ bôi đen đoạn text trên trang PDF để bật nút nổi **"Giải thích đoạn này với AI"**.

---

### Phân hệ 4 (M4): AI Trợ lý Đọc hiểu, Tóm tắt Chương & Hỏi đáp Trích dẫn Trang (RAG)
1. **Pipeline Bóc tách Chuẩn số trang Vật lý (Khắc phục Page Offset Bug)**:
   - Worker chạy ngay khi upload PDF xong (`PENDING` → `PROCESSING` → `READY` / `FAILED`):
   - Dùng `pdfjs-dist` đọc từng trang `1..pageCount`. Mọi đoạn văn bản đều gắn cứng `pdfPageNumber` (số trang 1-based thực tế của trình đọc PDF) và cố gắng đọc `printedPageLabel` (số trang in ở đầu/cuối trang) để hiển thị cho người dùng hiểu rõ: ví dụ `[Trang PDF 24 (trang in 12)]`.
   - Tự động đọc PDF Outline/Bookmarks để tạo mảng `chapters[]`; nếu PDF không có Outline, lấy text 15 trang đầu gọi Gemini trích xuất Mục lục (`chapters[]`).
   - Chia đoạn (`Page-Aware Chunking`) kích thước ~`500–700 tokens` (overlap ~`100 tokens`), không gộp tràn qua ranh giới chương, tạo `embedding` và lưu `document_chunks`.
2. **3 Tính năng AI Có Kiểm soát (Anti-Hallucination)**:
   - **Tóm tắt Chương có Cache (`AiChapterCache`)**: Sinh viên chọn chương → ưu tiên trả từ cache `< 100ms`; nếu chưa có, tổng hợp các chunks của chương đó thành: Tổng quan, Ý chính (kèm `pdfPageNumber`), Thuật ngữ cốt lõi, và Câu hỏi tự kiểm tra → lưu cache.
   - **Hỏi đáp RAG Trích dẫn Nhảy trang + Giải thích đoạn bôi đen**:
     - Truy xuất Top 6–8 chunks bằng **Hybrid Search (Cosine Similarity + Keyword BM25/Text RRF)** lọc theo `documentId` (và `chapterIndex` nếu người dùng chọn hỏi trong chương).
     - Ép Gemini trả JSON Schema: `{ isAnsweredInBook, answerMarkdown, citations: [{ pdfPageNumber, printedPageLabel, quoteSnippet }], suggestedFollowUps }`.
     - **Post-Validation tại Backend**: Chỉ giữ lại những `citations` có `pdfPageNumber` thực sự nằm trong dải trang của các chunk vừa truy xuất từ DB (hoặc trong `[1, doc.pageCount]`). Nếu câu hỏi nằm ngoài nội dung sách (ví dụ hỏi công thức nấu ăn trong giáo trình Hệ điều hành), buộc `isAnsweredInBook: false` và từ chối lịch sự.
   - **Tạo Quiz Ôn tập & Chấm điểm Nhảy trang**: Sinh `5` hoặc `10` câu trắc nghiệm kèm `sourcePdfPage` và `explanation`. Khi nộp bài, chấm điểm ngay và hiện nút **"Xem lại kiến thức tại Trang X"** bên cạnh từng câu sai.

---

### Phân hệ 5 (M5): AI Gợi ý Sách từ Đề cương & Phân hệ Thủ thư / Thống kê
1. **Phân tích Đề cương (`.pdf`, `.docx`, hoặc dán text)**:
   - Trích xuất cấu trúc JSON gồm: `courseCode`, `courseName`, `extractedReferences[]` (tên sách, tác giả, ISBN nêu trong đề cương), và `weeklyTopics[]` (tuần, tên chủ đề, từ khóa).
2. **Thuật toán Đối chiếu Kho 3 Tầng (Zero-Hallucination)**:
   - *Tầng 1 (Khớp tường minh)*: Tìm kiếm theo ISBN, `$text`, và độ tương đồng tiêu đề/tác giả trong `BookTitle` + `DigitalDocument`.
   - *Tầng 2 (Khớp ngữ nghĩa theo Chủ đề Tuần)*: Chạy Vector Cosine + Keyword trên `BookTitle.embedding` và `DigitalDocument.embedding` cho từng cụm chủ đề tuần học.
   - *Tầng 3 (Ghép Tồn kho Thời gian thực — gọi Service của M1 & M3)*:
     - **Còn bản giấy (`availableCopies > 0`)**: Trả `availabilityStatus: 'IN_STOCK'`, vị trí kệ chi tiết (`Tầng X - Khu Y - Kệ Z`), cho phép bấm **"Đặt giữ sách ngay"**.
     - **Hết bản giấy (`availableCopies === 0`)**: Trả `availabilityStatus: 'OUT_OF_STOCK'`, tính `earliestReturnDate = min(dueDate)` từ các `LoanItem` đang mượn, đính kèm nút **"Xếp hàng chờ"**, tự động nối **Bản PDF số** (nếu có `DigitalDocument` liên kết), và đính kèm tối đa 2 **Sách thay thế cùng chủ đề đang còn sẵn trên kệ** (`substituteBooks[]`).
   - *Không có sách nào phù hợp cho chủ đề*: Đánh dấu `unmatchedTopics[]` và tăng `demandMissCount` để Thủ thư biết cần mua thêm sách gì!
3. **Phân hệ Thủ thư & Dashboard Điều hành**:
   - Quản lý `SystemPolicy` động (không cần sửa code khi thay đổi hạn mức mượn, số ngày mượn, tiền phạt/ngày, trần phạt, phút trễ check-in, danh sách ngày nghỉ lễ `holidays[]`).
   - Quản lý tài khoản sinh viên (khóa/mở khóa, cộng/trừ điểm uy tín có ghi log lý do).
   - Dashboard thống kê: Lưu thông mượn/trả theo ngày/tuần, Top sách được mượn nhiều nhất, **Top chủ đề/sách thiếu từ Đề cương (`unmatchedTopics` / `demandMissCount`)**, Tỷ lệ lấp đầy & `NO_SHOW` theo từng khu vực/ca, Tổng hợp công nợ & doanh thu phí phạt.

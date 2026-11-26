# Bộ Prompt Vận hành `/swarm` và `/goal` cho Đồ án SmartLib AI

> **Hướng dẫn sử dụng**:
> 1. Mở workspace tại `d:\Toane\CNPMM\CK` (hoặc mở tại `d:\Toane\CNPMM` nhưng trỏ rõ vào `d:\Toane\CNPMM\CK`).
> 2. Copy **Prompt 1 (`/swarm`)** để đội 5 worker + coordinator xây dựng hoàn chỉnh toàn bộ hệ thống.
> 3. Sau khi `/swarm` hoàn tất và ghép xong hệ thống, copy **Prompt 2 (`/goal`)** để chạy vòng kiểm thử tự động toàn diện, kiểm tra trình duyệt thật, sửa sạch mọi lỗi logic nghiệp vụ và chốt chất lượng bảo vệ.

---

## PROMPT 1 — Khởi chạy `/swarm` Xây dựng Toàn bộ Hệ thống

```text
/swarm Hãy xây dựng hoàn chỉnh dự án "SmartLib AI" trong thư mục `d:\Toane\CNPMM\CK` theo đúng tài liệu đặc tả đã khóa tại:
- `d:\Toane\CNPMM\CK\docs\01-DAC-TA-NGHIEP-VU-CHI-TIET.md`
- `d:\Toane\CNPMM\CK\docs\02-DATABASE-SCHEMAS.md`
- `d:\Toane\CNPMM\CK\docs\03-KIEN-TRUC-API-VA-PHAN-CONG-SWARM.md`
- Và 18 Mongoose models đã khóa trong `d:\Toane\CNPMM\CK\backend\src\models\`.

MÔI TRƯỜNG ĐÃ KIỂM TRA:
- MongoDB 9.0.8 chạy local dạng Standalone tại `mongodb://127.0.0.1:27017/smartlib_ck` (không có Replica Set, không có Atlas `$vectorSearch`). Mọi transaction bắt buộc chạy qua helper `withSafeTransaction` + Unique Partial Indexes + Atomic `findOneAndUpdate`.
- Backend chạy CommonJS (`backend/package.json`), Frontend chạy React + Vite + Ant Design 5 + TailwindCSS (`frontend/package.json`).

QUY TRÌNH ĐIỀU PHỐI BẮT BUỘC (3 GIAI ĐOẠN):

### Giai đoạn 1 — Coordinator dựng Khung Dùng chung (làm xong & cài npm trước khi gọi 5 worker):
1. Tạo `.env` từ `.env.example` (giữ `AI_FALLBACK_MODE=auto`). Chạy `npm install` trong `backend/` và `frontend/`.
2. Viết toàn bộ hạ tầng dùng chung trong `backend/src/`:
   - `config/env.js`, `config/db.js` (bao gồm `detectReplicaSet()` và `withSafeTransaction()`), `app.js`, `server.js` (HTTP + Socket.IO + khởi động các cronjob).
   - `shared/middlewares/` (`auth.middleware.js`, `rbac.middleware.js`, `validate.middleware.js`, `error.middleware.js`).
   - `shared/utils/` (`apiResponse.js`, `qrToken.js` sinh & kiểm tra QR động 60s HMAC/JWT, `datePolicy.js` tính ngày mở cửa né Chủ nhật & `holidays[]`).
   - `shared/services/` (`availability.service.js`, `aiProvider.service.js` tích hợp `@google/genai` + fallback deterministic, `vectorSearch.service.js` chạy Cosine + Keyword RRF trên MongoDB Standalone, `notification.service.js`).
   - `auth/` (`/api/v1/auth/login`, `register`, `me`, `qr-token`).
   - Tạo sẵn các file route stub hoặc cơ chế tự mount `m1-loans`..`m5-syllabus` trong `app.js`.
3. Viết hạ tầng Frontend dùng chung trong `frontend/src/`:
   - `main.jsx`, `App.jsx`, `index.css` (Tailwind v4 + AntD ConfigProvider theme học thuật hiện đại).
   - `shared/api/axiosClient.js`, `shared/context/AuthContext.jsx`, `shared/context/SocketContext.jsx`, `shared/context/PdfReaderBridgeContext.jsx`.
   - `shared/components/DynamicStudentQrCard.jsx` (QR động 60s + countdown + copy token demo), `shared/components/QrScannerModal.jsx` (3 chế độ: Camera `html5-qrcode`, Upload ảnh QR, và Demo Token Picker), `shared/layouts/MainLayout.jsx`.
   - `modules/auth/LoginPage.jsx` (có sẵn nút điền nhanh tài khoản Demo SV/GV/Thủ thư/Admin) và `ProfilePage.jsx`.

### Giai đoạn 2 — Spawn 5 Worker chạy song song (mỗi worker dùng `workspace: "share"` để không xung đột, CHỈ sửa thư mục được phân công):
- **Worker 1 (`worker-m1-loans`)**: Sở hữu `backend/src/modules/m1-loans/` & `frontend/src/modules/m1-loans/`.
  - Xây dựng đầy đủ: Catalog `BookTitle` + `BookCopy`, In tem QR hàng loạt, Đặt giữ sách theo giờ mở cửa + Hàng chờ `WAITLISTED`, POS Mượn/Trả QR 3 chế độ, kiểm tra đủ 6 Pre-loan Guards (bao gồm chặn mượn 2 bản cùng đầu sách và chặn `REFERENCE_ONLY`), Trả lẻ từng cuốn không cần QR SV, Gia hạn (chặn nếu có waitlist), Tính phạt né ngày nghỉ & trần `fineCapPercent`, `FineLedger` tách riêng Trả sách & Đóng phạt (Cash + VietQR mock), Hư hỏng/Mất sách, Cron hết hạn Hold & quét Overdue lúc `00:05`.
- **Worker 2 (`worker-m2-spaces`)**: Sở hữu `backend/src/modules/m2-spaces/` & `frontend/src/modules/m2-spaces/`.
  - Xây dựng đầy đủ: Sơ đồ SVG mặt bằng đa tầng (`INDIVIDUAL_SEAT` & `GROUP_ROOM`), Ca cố định, Socket.IO realtime, Chặn trùng người (host + mọi member qua `participantIds` index), Sức chứa & mời/từ chối thành viên, Quota ngày/tuần, Check-in QR cửa sổ `-15m..+15m` (Phòng nhóm bắt buộc >= 2 thành viên check-in), Cron `NO_SHOW` chạy mỗi 1 phút (-15 uy tín, mở ghế walk-in, hỗ trợ `DEMO_FAST_TIMERS`), Trả chỗ sớm (+2 uy tín), Bảo trì khẩn cấp tự động Auto-Relocate sang phòng trống tương đương.
- **Worker 3 (`worker-m3-digital`)**: Sở hữu `backend/src/modules/m3-digital/` & `frontend/src/modules/m3-digital/`.
  - Xây dựng đầy đủ: Quản lý & Upload PDF chống trùng `SHA-256`, liên kết `linkedBookTitleId` hiển thị song song bản giấy & bản số, phân quyền 3 cấp (`PUBLIC_PREVIEW` cắt tối đa N trang đầu bằng `pdf-lib`, `STREAM_ONLY` stream bảo mật + chặn download/print + lớp phủ Watermark động `Tên - MSSV - Thời gian`, `ALLOW_DOWNLOAD`), Lưu tiến độ đọc + Bookmark/Highlight, Màn hình Split-Screen 70/30 tích hợp `PdfReaderBridgeContext` (`goToPdfPage` + highlight snippet + bôi đen chữ gọi panel M4), và kích hoạt async worker bóc tách của M4 khi upload xong.
- **Worker 4 (`worker-m4-rag-ai`)**: Sở hữu `backend/src/modules/m4-rag-ai/` & `frontend/src/modules/m4-rag-ai/`.
  - Xây dựng đầy đủ: Pipeline bóc tách PDF dùng `pdfjs-dist` đóng dấu cứng `pdfPageNumber` (1-based) + `printedPageLabel`, đọc Outline hoặc AI phân tích Mục lục 15 trang đầu, Page-aware Chunking (~600 tokens, overlap 100), tạo Embedding lưu `DocumentChunk`, API Tóm tắt chương có Cache `AiChapterCache`, API Hỏi đáp RAG Hybrid Search (Cosine + Keyword) ép JSON trích dẫn kèm Post-Validation `pdfPageNumber` & từ chối ngoài phạm vi sách, API Giải thích đoạn text bôi đen, API Tạo & Chấm Quiz ôn tập kèm link nhảy tới trang đáp án, và Panel React nhúng vào cột phải Split-Screen của M3.
- **Worker 5 (`worker-m5-syllabus`)**: Sở hữu `backend/src/modules/m5-syllabus/`, `frontend/src/modules/m5-syllabus/`, và `backend/src/seeds/seed.js`.
  - Xây dựng đầy đủ: Upload & bóc tách đề cương `.pdf` / `.docx` (`mammoth`) / text, Thuật toán đối chiếu kho 3 tầng (Exact/ISBN + Vector chủ đề tuần + Join tồn kho thực tế từ `availabilityService` để chỉ rõ kệ sách, ngày trả sớm nhất, bản PDF số, tối đa 2 sách thay thế còn trên kệ, tuyệt đối không bịa sách ngoài kho), ghi log `unmatchedTopics` & tăng `demandMissCount`, Trang quản trị `SystemPolicy` & `holidays[]` động, Quản lý người dùng & điểm uy tín, Dashboard Thống kê toàn hệ thống (Recharts/AntD cards + bảng Top sách thiếu theo đề cương), và viết `backend/src/seeds/seed.js` dùng `pdf-lib` sinh **ít nhất 4 cuốn giáo trình/luận văn PDF thật** (trong đó có 1 cuốn có 6 trang bìa/mục lục La Mã `i..vi` trước Trang in số 1 để test lỗi Page Offset!) cùng 35 đầu sách, 90 bản sao, 18 chỗ ngồi/phòng, 5 ca, 6 tài khoản và 3 file đề cương mẫu.

### Giai đoạn 3 — Coordinator Merge, Lắp ghép & Smoke Check:
- Merge kết quả từ 5 worker về `main`, đảm bảo mọi route được mount trong `app.js`, mọi trang được gắn vào `App.jsx` & menu `MainLayout.jsx`.
- Chạy `npm run seed` thành công vào `mongodb://127.0.0.1:27017/smartlib_ck`, build `frontend` (`npm run build`) không lỗi, khởi động `backend` & kiểm tra API `/health`, sau đó commit lên nhánh `main`.
```

---

## PROMPT 2 — Khởi chạy `/goal` Kiểm thử Hậu cần, Bẫy Nghiệp vụ & Hoàn thiện Tuyệt đối

```text
/goal Kiểm thử toàn diện, truy tìm và sửa sạch mọi lỗi logic nghiệp vụ, race condition, UI/UX và AI grounding cho dự án SmartLib AI tại `d:\Toane\CNPMM\CK` cho đến khi hệ thống đạt trạng thái sẵn sàng bảo vệ 100% trước giảng viên khó tính.

DANH SÁCH MỤC TIÊU BẮT BUỘC PHẢI ĐẠT & CHỨNG MINH BẰNG KẾT QUẢ THỰC TẾ:

1. **Kiểm tra Build, Seed & Data Integrity**:
   - Đảm bảo `backend` cài đủ package, `frontend` build production (`npm run build`) sạch không lỗi/cảnh báo nghiêm trọng.
   - Chạy `npm run seed` idempotent (chạy lại 2 lần không lỗi trùng key). Kiểm tra toàn bộ PDF seed đã được bóc tách `DocumentChunk` thành công (`ingestionStatus === 'READY'`).

2. **Viết & Chạy Bộ Test Tự động Nghiệp vụ Lõi (`backend/tests/business-logic.test.js` với `node --test` + `supertest`) phủ đủ 12 Bẫy Nghiệp vụ sau**:
   - [T1] Đặt giữ sách online ngoài giờ mở cửa → `expiresAt` phải tính từ giờ mở cửa hôm sau; quá hạn giữ → cron trả sách về `AVAILABLE`.
   - [T2] Chống gom đầu sách & Chặn `REFERENCE_ONLY` & Chặn quá quota `maxBorrowBooks` & Chặn người đang có sách `OVERDUE` hoặc nợ vượt `maxUnpaidFineAllowed`.
   - [T3] QR động thẻ sinh viên: Token mới hoạt động; Token giả hoặc quá 60s bị trả mã lỗi `QR_EXPIRED`.
   - [T4] Trả lẻ từng cuốn trong 1 phiếu 3 cuốn (không cần QR sinh viên) + Tính phí trễ hạn bỏ qua Chủ nhật & `holidays[]` + Bị chặn bởi trần `fineCapPercent` + Tách trạng thái trả sách (`RETURNED`) và ghi nợ `FineLedger` (`UNPAID`), sau đó thanh toán VietQR mock thì mở lại quyền mượn.
   - [T5] Gia hạn sách: Bị chặn nếu đã quá hạn, quá `maxRenewals`, hoặc đầu sách đang có người `WAITLISTED`.
   - [T6] Race Condition Đặt chỗ & Mượn sách: Dùng `Promise.all` gửi 5 request đặt CÙNG 1 ghế / CÙNG 1 cuốn sách cuối cùng đồng thời → CHỈ ĐÚNG 1 request thành công (`201`), 4 request còn lại nhận lỗi `409 Conflict`.
   - [T7] Chống phân thân thành viên (`participantIds` Multikey Index): SV A đặt Ghế đơn Ca 2 → SV B mời SV A vào Phòng nhóm Ca 2 → Bị chặn trùng lịch ngay lập tức.
   - [T8] Check-in Phòng họp nhóm: Chỉ 1 người quét chưa đủ chuyển `CHECKED_IN`; đủ 2 thành viên khác nhau quét mới thành công; hết cửa sổ `+15m` không check-in → cron `NO_SHOW` trừ 15 uy tín & mở trống phòng; tụt dưới `70` uy tín → bị khóa đặt chỗ 7 ngày.
   - [T9] Bảo trì khẩn cấp (`Auto-Relocate`): Chuyển 1 phòng đang có booking sang `MAINTENANCE` → tự động dời booking sang phòng trống tương đương và tạo thông báo cho sinh viên.
   - [T10] Bảo mật Tài liệu số (`PUBLIC_PREVIEW` vs `STREAM_ONLY` vs `ALLOW_DOWNLOAD`): Tài liệu `PUBLIC_PREVIEW` không đăng nhập chỉ nhận được đúng `previewPageLimit` trang PDF (kiểm tra số trang thực tế bằng `pdf-lib`/`pdfjs-dist`); upload trùng SHA-256 bị chặn.
   - [T11] AI RAG Page Offset & Anti-Hallucination: Trên cuốn luận văn PDF có 6 trang bìa/mục lục La Mã đầu tiên, hỏi câu kiến thức nằm ở trang in số 1 (tức `pdfPageNumber = 7`) → câu trả lời phải trích dẫn đúng `pdfPageNumber === 7` (không lệch về trang 1!); hỏi câu ngoài phạm vi sách (ví dụ "cách nấu phở bò") → `isAnsweredInBook === false` và không bịa `citations`.
   - [T12] AI Đề cương & Dynamic Policy: Upload đề cương chứa 1 sách đã hết bản giấy (`0 AVAILABLE`), 1 sách còn trên kệ, và 1 chủ đề chưa có trong kho → Kết quả trả về phải chỉ ra đúng vị trí kệ sách còn, ngày trả sớm nhất + link PDF + sách thay thế cho cuốn hết, và tăng `demandMissCount` / ghi `unmatchedTopics` cho chủ đề thiếu. Đổi `SystemPolicy.maxBorrowBooksStudent` qua API Admin → có hiệu lực ngay ở lần mượn tiếp theo.

3. **Kiểm thử Giao diện Thật trên Trình duyệt (`browser` subagent)**:
   - Khởi động cả Backend (`:5000`) và Frontend (`:5173`).
   - Mở trình duyệt kiểm tra trực quan không lỗi Console/Network 500 trên tất cả các luồng: Đăng nhập nhanh → Mượn/Trả POS QR (chế độ Demo/Upload ảnh) → Sơ đồ SVG đặt ghế/phòng nhóm realtime → Mở trình đọc Split-Screen PDF, bấm trích dẫn `[Trang PDF X]` của AI để xác minh PDF tự cuộn đúng trang & hiện watermark → Upload đề cương xem kết quả đối chiếu kho → Màn hình Admin đổi chính sách & xem Dashboard thống kê.

4. **Chốt Sạch Repo**:
   - Đảm bảo toàn bộ `node --test` pass 100% và `frontend` build sạch.
   - Commit mọi bản sửa lỗi lên Git nhánh `main` và báo cáo chi tiết các test cases đã chạy kèm hướng dẫn khởi chạy demo.
```

# SmartLib AI — Hệ thống Thư viện số Tích hợp AI

Đồ án cuối kỳ môn **Công nghệ phần mềm mới** (MERN Stack + Realtime + RAG/Syllabus AI).

---

## Kiến trúc & Công nghệ
- **Frontend**: React 18 (Vite), Ant Design 5, TailwindCSS, Giao diện Sáng/Tối đồng bộ (`ThemeContext` — Light/Dark Mode), TanStack Query, Socket.IO Client, `react-pdf` (`pdfjs-dist`), `qrcode.react`, `html5-qrcode`.
- **Backend**: Node.js (CommonJS), Express.js, Mongoose 8 (**22 Mongoose models**, bao gồm `AuditLog`, `ShelfItem`, `Review`, `SupportTicket` và dịch vụ kiểm toán `audit.service.js`), Zod, Socket.IO, `node-cron`, `multer`, `pdfjs-dist`, `pdf-lib`, `mammoth`, `@google/genai`.
- **Database**: MongoDB (**15 thực thể**, tương thích cả **Standalone** `mongodb://127.0.0.1:27017/smartlib_ck` và **MongoDB Atlas / Replica Set** thông qua `withSafeTransaction` + Unique Partial Indexes + Hybrid Cosine/BM25 Engine).

---

## 4 Phân hệ Nghiệp vụ
1. **Auth & M1 — Kho sách & Quy trình Mượn/Trả QR**: Tách `BookTitle` & `BookCopy`, thẻ QR động 60s, đổi mật khẩu an toàn (`PATCH /auth/change-password`), gợi ý học liệu cá nhân hóa (`GET /books/recommendations`), lọc sách thiếu Metadata (`?missingMetadata=true`), AI gợi ý phân loại & từ khóa (`POST /books/ai-autofill`), trả lẻ từng cuốn, cron nhắc hạn trả trước 24h (`LOAN_DUE_SOON`), tính phí trễ hạn bỏ Chủ nhật & ngày lễ cùng trần phạt, sổ nợ `FineLedger`.
2. **M3 — Kho Tài liệu số & Trình đọc Trực tuyến (chống tải xuống)**: Chống trùng SHA-256, Metadata mở rộng (`ISBN`, `NXB`, `Ngôn ngữ`), quản lý phiên bản không phá hủy (`v+1`, giữ nguyên tiến độ đọc cũ), **chỉ phục vụ ảnh trang JPEG render từ PDF phía máy chủ kèm watermark động (họ tên + mã người đọc + thời gian)** — không có endpoint tải hoặc trả file PDF gốc; phân quyền 2 cấp (`PUBLIC_PREVIEW`, `STREAM_ONLY`) kết hợp phân quyền theo vai trò/khoa/thời hạn & thu hồi tức thì (`isRevoked`), phát hiện PDF bản scan ít chữ (`qualityDiagnostics`), giới hạn tần suất tải ảnh trang & nhật ký truy cập (`AuditLog`), liên kết sách giấy - bản số, Split-Screen PDF Bridge (`goToPdfPage`) và Modal Đối chiếu Đa tài liệu bằng AI (`POST /ai-reader/compare`).
4. **M4 — AI Trợ lý Đọc hiểu & Trích dẫn Số trang (RAG)**: Bóc tách chuẩn `pdfPageNumber` vật lý (khắc phục lệch mục lục La Mã), giải thích thích ứng 3 trình độ (`Cơ bản / Trung cấp / Chuyên sâu`), điểm độ tin cậy trích dẫn (`confidenceLevel` / `confidenceScore`), phản hồi chất lượng câu trả lời 👍/👎 (`POST /ai-reader/:docId/feedback`), hỏi đáp kèm trích dẫn nhảy đúng trang & từ chối ngoài phạm vi, tóm tắt chương có cache & tóm tắt toàn sách kèm xuất ghi chú `.md`, tạo Quiz trắc nghiệm sửa sai theo trang và Tab Flashcard tương tác gắn trang PDF.
3. **M5 — AI Gợi ý Sách từ Đề cương & Phân hệ Thủ thư/Thống kê**: Bóc tách đề cương `.pdf`/`.docx`/`.txt`, đối chiếu đa tầng kho thư viện (còn kệ / ngày dự kiến trả / bản PDF số / sách thay thế), hiển thị chủ đề chưa khớp cho từng bạn đọc, tách nhu cầu từ đề cương cá nhân khỏi báo cáo bổ sung sách, tra cứu số liệu bằng ngôn ngữ tự nhiên an toàn (`POST /admin/analytics/natural-query`), thống kê chất lượng Trợ lý AI (`aiQualityStats`), xuất báo cáo `.CSV` chuẩn UTF-8 BOM, cấu hình `SystemPolicy` động & Dashboard điều hành.
5. **Bổ sung trải nghiệm bạn đọc & kiểm soát vận hành**: **Tủ sách cá nhân** (lưu tài liệu yêu thích và ghi chú cá nhân; chỉ chủ tài khoản xem, không phải đặt giữ), **Đánh giá tài liệu & Hỗ trợ bạn đọc** (1 đánh giá/bạn đọc/tài liệu, kiểm duyệt ẩn/hiện; báo lỗi và ticket trạng thái *Mới → Đang xử lý → Đã xử lý*, không tự khóa tài liệu; tùy chọn chọn tài liệu liên quan và đính kèm 1 ảnh minh họa ≤ 2MB), **Nhật ký kiểm toán Admin** (chỉ ghi thêm, không sửa/xóa; ghi thao tác sách/chính sách/tài khoản/kiểm duyệt/ticket; chỉ Admin xem).

---

## Hướng dẫn Cài đặt & Chạy thử (Dành cho Thành viên Test)

### Yêu cầu môi trường
- **Git**
- **Node.js `>= 20`** (khuyến nghị LTS 20 / 22 / 24, hỗ trợ sẵn `node --test`)
- **MongoDB**:
  - Cài **MongoDB Community Server** chạy local tại `mongodb://127.0.0.1:27017`, **HOẶC** dùng URI của **MongoDB Atlas**.
  - Lưu ý: Hệ thống đã xử lý để chạy mượt trên **MongoDB Standalone** mặc định, **không cần** cấu hình Replica Set hay Atlas `$vectorSearch`.

### Bước 1 — Clone mã nguồn
```bash
git clone https://github.com/toane54111/CCMPMM.git
cd CCMPMM
```

### Bước 2 — Tạo file cấu hình `.env`
Copy file `.env.example` ngay tại thư mục gốc dự án thành `.env` (Backend tự động đọc file `.env` ở thư mục gốc hoặc trong `backend/.env`):

- **Windows PowerShell**:
  ```powershell
  Copy-Item .env.example .env
  ```
- **macOS / Linux / Git Bash**:
  ```bash
  cp .env.example .env
  ```

Giải thích các biến môi trường chính trong `.env`:
- `MONGO_URI=mongodb://127.0.0.1:27017/smartlib_ck` *(giữ nguyên nếu chạy MongoDB local, hoặc thay bằng connection string MongoDB Atlas)*.
- Đặt `GEMINI_API_KEY` trong `backend/.env` nếu muốn dùng Gemini. Khi thiếu khóa, hệ thống tìm và trích nội dung cục bộ. Các câu hỏi dùng cách diễn đạt khác với sách có thể khó tìm hơn.
- Model mặc định là `gemini-3.5-flash-lite` cho nội dung và `gemini-embedding-001` cho vector. `AI_FALLBACK_MODE=auto` cho phép xử lý cục bộ khi dịch vụ trực tuyến gặp lỗi. Trình đọc hiển thị nguồn xử lý và điểm khớp với văn bản. Điểm này không phải xác suất câu trả lời đúng.
- Với `AI_EMBED_MODE=auto`, khi có khóa, hệ thống có thể gửi từng đoạn sách cho Gemini để lập chỉ mục. Khi truy vấn chỉ mục cục bộ 256 chiều, hệ thống dùng bộ tạo vector cục bộ tương ứng. Đặt `AI_EMBED_MODE=local` để luôn tạo vector trên máy. Biến này chỉ điều khiển phần tạo vector. Muốn mọi tác vụ AI chạy cục bộ, để trống khóa Gemini.
- Nếu chỉ mục cũ gộp nhiều trang vào một đoạn, thủ thư nên lập lại chỉ mục để trích đúng trang. PDF không có lớp chữ vẫn đọc được, nhưng cần nhận dạng chữ trước khi dùng AI. Khi tạo trắc nghiệm theo hội thoại, hệ thống chỉ lấy các đoạn đối chiếu được với trích dẫn của tài khoản hiện tại. Số câu thực tế có thể ít hơn yêu cầu nếu nguồn quá ngắn.

### Bước 3 — Cài đặt thư viện cho Backend & Frontend
- **macOS / Linux / Git Bash**:
  ```bash
  cd backend && npm install
  cd ../frontend && npm install
  cd ..
  ```
- **Windows PowerShell** *(chạy từng lệnh hoặc nối bằng `;`, tránh lỗi `&&` trên PowerShell 5.1)*:
  ```powershell
  cd backend; npm install
  cd ..\frontend; npm install
  cd ..
  ```

### Bước 4 — Chọn dữ liệu

**DB đang sử dụng** — Sao lưu MongoDB và thư mục PDF trước khi nâng cấp. Từ `backend/`, chạy `node review/migrate-reader-roles.cjs` để xem số tài khoản và tài liệu còn dùng phân quyền cũ. Thêm `--apply` để chuyển `STUDENT` và `LECTURER` thành `READER`, đồng bộ vai trò được đọc tài liệu và chuyển `ALLOW_DOWNLOAD` thành `STREAM_ONLY`. Lệnh này giữ nguyên mã tài khoản, mật khẩu, phiếu mượn và sổ phạt. Khi backend khởi động, tác vụ quá hạn sẽ tự chạy theo chính sách hiện hành.

**DB mẫu mới** — Chỉ dùng lệnh tạo dữ liệu trên DB riêng dành cho demo. Lệnh có thể đặt lại mật khẩu mẫu và thay tệp giáo trình. Nên dùng một bản thư mục dự án riêng nếu muốn giữ nguyên cả thư mục PDF.
Tại thư mục `backend/`, chạy lệnh:
```bash
npm run seed
```
Lệnh sẽ tự động
- Tạo 6 tài khoản demo, kho sách, phiếu mượn và sổ phạt mẫu. Reader 1 chưa có khoản mượn mở và có thể mượn ngay.
- Mặc định dùng [4 giáo trình tiếng Việt có dấu](backend/seeds/samples/vi/) với 12, 6, 6 và 5 trang. Mục lục PDF giữ đúng 3 chương mỗi cuốn. Sách Hệ điều hành có 6 trang đầu đánh số La Mã nên trang in 1 là trang PDF 7. Ứng dụng chép PDF vào `backend/storage/pdfs/` rồi lập chỉ mục cho AI. Bộ mẫu khác trong `backend/seeds/samples/real/` chỉ được dùng khi đặt `SMARTLIB_SAMPLE_SET=real` lúc tạo DB mẫu riêng.
- Khi sửa nội dung nguồn trong `textbooks.json`, chạy `python backend/seeds/samples/vi/render.py` từ thư mục gốc để tạo lại 4 PDF mẫu. Công cụ cần ReportLab và các phông chữ ghi trong tệp. Phông chữ được nhúng sẵn trong PDF nên máy chạy ứng dụng không cần Python. Việc tạo tệp mẫu không tự cập nhật tài liệu trong DB đang dùng.

**Bôi đen để hỏi AI** — Kéo chọn tối đa 80 từ và 500 ký tự trong một trang, chọn **Giải thích AI** rồi chọn **Giải thích đoạn này với AI** ở mục Hỏi đáp. Máy chủ gửi ảnh có dấu nhận diện và vị trí từng từ. Máy chủ kiểm tra quyền đọc, xác định đoạn theo vị trí và kiểm chứng với nội dung đã lập chỉ mục. Trình đọc hạn chế sao chép, cắt, kéo, in và lưu. Người dùng vẫn có thể chụp màn hình hoặc nhận dạng chữ từ ảnh.

### Bước 5 — Khởi chạy hệ thống (mở 2 cửa sổ Terminal)
- **Terminal 1 — Backend API + Socket.IO (cổng `5000`)**:
  ```bash
  cd backend
  npm run dev
  ```
  *(Hoặc `npm start` nếu không cần auto-reload)*. Kiểm tra backend đã lên bằng cách mở trình duyệt tới `http://localhost:5000/api/v1/health`.

- **Terminal 2 — Frontend React Vite (cổng `5173`)**:
  ```bash
  cd frontend
  npm run dev
  ```
  Mở trình duyệt truy cập **`http://localhost:5173`**.

---

## Tài khoản Demo & Kịch bản Test Nhanh 4 Phân hệ

> Mỗi tab có phiên đăng nhập riêng. Mở hai tab, chọn **Bạn đọc** (Reader 1) và **Thủ thư** để trình diễn cùng lúc. Sau khi cập nhật từ bản cũ, đăng nhập lại một lần.
>
> Khi chưa cấu hình ImageKit, ảnh đại diện và ảnh bìa được lưu tại `backend/uploads/public-images/`. Nếu truy cập từ máy khác, đặt `PUBLIC_BACKEND_URL` thành địa chỉ backend mà trình duyệt mở được.

### Đăng nhập và cấp thẻ

- Sinh viên mở [Đăng nhập](http://localhost:5173/login) và chọn Google trường dạng `MSSV@student.hcmute.edu.vn`. Hệ thống tạo thẻ bạn đọc có hạn một năm ngay lần đầu, không cần đăng ký, OTP của thư viện hay duyệt thủ công. Đăng nhập lại giữ nguyên hồ sơ và hạn thẻ.
- Hệ thống tự điền khoa theo bảng mã K23. Nếu ngành có nhiều khoa, mặc định chọn khoa quản lý chương trình chuẩn. Ví dụ, ngành `110` được gán khoa `18` (Công nghệ Thông tin). Quản trị viên có thể sửa tại **Quản lý Người dùng → Cập nhật khoa**. Lần đăng nhập sau giữ nguyên chỉnh sửa.
- Trong `backend/.env`, đặt `GOOGLE_CLIENT_ID` cho ứng dụng web đã khai báo nguồn `http://localhost` và `http://localhost:5173`. Đặt `GOOGLE_HOSTED_DOMAIN` theo miền Workspace đã xác minh. Dùng hai khóa riêng cho `JWT_SECRET` và `QR_HMAC_SECRET`. Khi chạy thử mà để trống, mỗi lần khởi động lại máy chủ sẽ tạo khóa tạm mới.
- Khi dùng dữ liệu mẫu trên máy cá nhân, bật `SMARTLIB_LOCAL_DEMO=true` cùng `NODE_ENV=development` rồi mở [Bản demo](http://localhost:5173/login?demo=1) trong các tab độc lập. Chọn **Bạn đọc** (23110001), **Bạn đọc phụ** (GV001 hoặc 23110004 tùy kho mẫu), **Thủ thư** hoặc **Quản trị viên**. Tắt bản demo khi dùng hồ sơ thật. Nhân viên chính thức dùng tài khoản được cấp riêng.
- Xem [hướng dẫn đăng nhập và kịch bản ngắn](docs/22-DANG-NHAP-VA-KIEM-THU.md).

### Checklist test nhanh giao diện Web
1. **Auth & M1 — Kho sách, Gợi ý Cá nhân hóa & Quầy POS QR 60s**:
   - Chuyển đổi giao diện **Light / Dark Mode** (`ThemeContext`) trên thanh Header; dùng tài khoản nhân viên vào **Hồ sơ cá nhân** thử **Đổi mật khẩu** (`PATCH /auth/change-password`) và mở **Thẻ QR 60s** để copy *Demo Token*.
   - Đăng nhập **Reader 1** → xem dải **Gợi ý học liệu cá nhân hóa** (`GET /books/recommendations`) tại trang *Kho sách*, xem vị trí kệ và mang Thẻ QR 60s tới quầy để mượn (hệ thống có cron tự động nhắc hạn trả trước 24h `LOAN_DUE_SOON`).
   - Đăng nhập **Thủ thư** → vào **Quản lý Kho sách** thử bộ lọc **Thiếu Metadata** (`?missingMetadata=true`) và nút **AI Gợi ý Phân loại & Từ khóa** (`POST /books/ai-autofill`); vào **Quầy POS Mượn/Trả** chọn **Quét QR Bạn đọc → Tải ảnh QR / Dán mã** để dùng mã còn hiệu lực và xuất phiếu mượn, trả lẻ từng cuốn và kiểm tra `FineLedger`.
2. **M3 & M4 — Quản trị Tài liệu số, Watermark & Trợ lý AI Đọc hiểu Thích ứng**:
   - Tại **Tài liệu số & AI Đọc hiểu** (vai trò **Thủ thư**), kiểm tra Metadata mở rộng (`ISBN`, `NXB`, `Ngôn ngữ`), cảnh báo PDF bản scan ít chữ (`qualityDiagnostics`), tải lên **Phiên bản mới (`v+1`)** không làm mất tiến độ đọc cũ, thiết lập phân quyền vai trò/khoa/thời hạn hoặc **Thu hồi tức thì (`isRevoked`)**, xem **Nhật ký truy cập (`AuditLog`)**, và mở Modal **Đối chiếu Đa tài liệu bằng AI** (`POST /ai-reader/compare`).
   - Mở cuốn *Giáo trình Hệ Điều Hành & Kiến trúc Máy tính* → kiểm tra watermark động chéo trang; ở panel **Trợ lý AI Đọc hiểu**, chọn trình độ giải thích (`Cơ bản / Trung cấp / Chuyên sâu`) rồi hỏi: `"Process Control Block (PCB) và Context Switch hoạt động như thế nào?"` → kiểm tra nhãn **Độ tin cậy trích dẫn** (`confidenceLevel` / `confidenceScore`), gửi phản hồi 👍/👎 (`POST /ai-reader/:docId/feedback`), và bấm chip **Trang PDF 7** để nhảy tới đúng trang.
   - Thử hỏi câu ngoài giáo trình (ví dụ: `"Cách nấu phở bò Hà Nội?"`) để kiểm chứng chống ảo giác; trải nghiệm thêm **Tóm tắt Chương / Toàn sách**, nút **Xuất ghi chú `.md`**, **Quiz ôn tập** và **Tab Flashcard tương tác** gắn số trang PDF.
4. **M5 — AI Gợi ý theo Đề cương, Truy vấn Ngôn ngữ Tự nhiên & Quản trị**:
   - Vào **AI Gợi ý theo Đề cương**, tải lên các file mẫu trong `backend/seeds/samples/` (`syllabus_it301_operating_systems.pdf`, `syllabus_se402_software_ai.txt`, `syllabus_mk205_demand_gap.txt`) để xem gợi ý 3 tầng (Còn sẵn trên kệ / Bản số PDF đọc ngay / Thiếu trong kho).
   - Đăng nhập **Thủ thư / Admin** vào **Thống kê Điều hành** để thử **Tra cứu số liệu bằng ngôn ngữ tự nhiên an toàn** (`POST /admin/analytics/natural-query`), xem bảng **Dự báo mua bổ sung định lượng** (`0.5×Miss + Cao tải`), thẻ **Thống kê Chất lượng Trợ lý AI** (`aiQualityStats`), bấm **Xuất báo cáo `.CSV`** (UTF-8 BOM), và thay đổi **Chính sách Hệ thống** động.

---

## Kiểm thử nghiệp vụ và AI
Tại thư mục `backend/`, chạy:
```bash
npm test
```
Lệnh này chạy các ca nghiệp vụ và AI trong `tests/business-logic.test.js` cùng các phép thử kiểm chứng nguồn trong `review/check-ai-guards.cjs`. Cần MongoDB cục bộ ở cổng 27017. Bộ kiểm thử tạo DB và thư mục tạm riêng, tự dọn sau khi chạy, tắt Gemini và email.
- **`[T2]`–`[T5]` (M1 — Mượn/Trả & Sổ phạt)**: Chặn mượn trùng đầu sách, `REFERENCE_ONLY`, quá quota, nợ quá hạn/vượt trần phạt (`[T2]`); thẻ QR động 60s chống giả mạo/hết hạn (`[T3]`); trả lẻ không cần QR sinh viên, tính phạt trừ Chủ nhật & ngày lễ kèm trần phạt `fineCapPercent` & thanh toán `FineLedger`/VietQR (`[T4]`); chặn gia hạn khi hết lượt hoặc quá hạn (`[T5]`).
- **`[T10]`–`[T12]` (M3, M4, M5 — Cốt lõi Tài liệu số & AI)**: Chỉ trả ảnh trang JPEG có watermark (không còn endpoint `/stream` hay `/download`), chặn vượt giới hạn trang `PUBLIC_PREVIEW`, bắt đăng nhập với `STREAM_ONLY` & chống trùng SHA-256 (`[T10]`); AI RAG trích dẫn chính xác `pdfPageNumber` vật lý sau trang La Mã & từ chối câu hỏi ngoài phạm vi (`[T11]`); đối chiếu đề cương, hiển thị chủ đề thiếu, giữ nguyên `demandMissCount` và áp dụng `SystemPolicy` động tức thì (`[T12]`).
- **`[T13]` (M3 Nâng cao — Versioning, ACL & AuditLog)**: Metadata mở rộng (`ISBN`, `publisher`, `language`), nâng cấp phiên bản không phá hủy (`v+1` bảo toàn tiến độ đọc), phân quyền vai trò/khoa/thời hạn, thu hồi tức thì (`isRevoked`) và ghi nhận `AuditLog` qua `audit.service.js`.
- **`[T14]` (M4 Nâng cao — Adaptive RAG, Flashcards & Multi-Doc Compare)**: Giải thích thích ứng 3 trình độ, điểm độ tin cậy trích dẫn (`confidenceLevel` / `confidenceScore`), phản hồi 👍/👎, tóm tắt toàn sách, sinh Flashcard gắn trang PDF và đối chiếu đa tài liệu (`POST /ai-reader/compare`).
- **`[T15]` (M5 Nâng cao — NL Analytics, Dự báo Định lượng & CSV)**: Tra cứu thống kê bằng ngôn ngữ tự nhiên an toàn, công thức dự báo mua bổ sung (`0.5×Miss + Cao tải`), thống kê `aiQualityStats` và xuất báo cáo `.CSV` chuẩn UTF-8 BOM.
- **`[T16]` (M1 & Auth Nâng cao)**: Gợi ý học liệu cá nhân hóa, AI tự động gợi ý phân loại & từ khóa sách, lọc sách thiếu Metadata, cron nhắc hạn trả trước 24h (`LOAN_DUE_SOON`) và đổi mật khẩu an toàn (`PATCH /auth/change-password`).
- **`[T17]` (Tủ sách cá nhân)**: Bắt buộc đăng nhập, dữ liệu riêng tư theo tài khoản, lưu tài liệu yêu thích, ghi chú cá nhân, không tạo đặt giữ và không thay đổi tồn kho.
- **`[T18]` (Đánh giá & Hỗ trợ bạn đọc)**: Mỗi bạn đọc 1 đánh giá/tài liệu (được sửa), đánh giá công khai không lộ email/mã số, Thủ thư ẩn/hiện kèm lý do; ticket trạng thái *Mới → Đang xử lý → Đã xử lý* (chặn chuyển ngược), báo lỗi không tự khóa tài liệu, có ghi `AuditLog`.
- **`[T19]` (Nhật ký kiểm toán Admin)**: Chỉ Admin xem, ghi nhận thao tác sách/chính sách/tài khoản/kiểm duyệt/ticket, và nhật ký chỉ ghi thêm (mọi lệnh sửa/xóa bị từ chối).

- Các ca D1–D6 kiểm tra hạn mức đồng thời, thay đổi phiếu và mức phạt, gia hạn thẻ, tệp riêng, giới hạn đọc PDF, ảnh cục bộ và chuyển quyền cũ. Ca đối chiếu kiểm tra riêng cả câu kết luận và trích dẫn.
- Nhóm AI kiểm tra phạm vi chương, trích dẫn, PDF thiếu chữ, quyền tài liệu, trắc nghiệm theo hội thoại, kiểm soát nộp bài, ISBN, lịch sử gợi ý, dự phòng model và lỗi đảo số liệu/phủ định.

### Thử lịch và tập demo

Mở [trang tập ngoại tuyến](demo/On-tap-SmartLib/03-Tap-demo.html) bằng trình duyệt. Phần **Thử lịch** có 12 mục kèm ảnh và kết quả mẫu. Phần phản biện có 64 câu. [Kịch bản gửi Gemini](demo/On-tap-SmartLib/01-Dan-vao-Gemini.txt) và [phụ đề](demo/On-tap-SmartLib/02-Loi-thoai.srt) dùng cùng mốc thời gian.

Khi đã cài thư viện backend và MongoDB đang chạy ở `127.0.0.1:27017`, chạy hai lệnh từ thư mục gốc dự án.

```powershell
node demo/On-tap-SmartLib/04-thu-lich.cjs
node demo/On-tap-SmartLib/06-thu-ngoai-le.cjs
```

Tệp 04 thử 6 nhóm cơ bản. Tệp 06 kiểm tra 14 tình huống, gồm giao dịch bị lùi giờ, tính phí đồng thời với nhận trả, tra cứu quá hạn, ngày nghỉ, quyền đọc và yêu cầu hỗ trợ. Mỗi lần chạy dùng cơ sở dữ liệu tạm riêng và dọn khi kết thúc. Giờ máy và dữ liệu demo được giữ nguyên.

### Thử Gemini trực tuyến

Từ thư mục `backend/`, chạy `node review/check-ai-live.cjs` khi đã cấu hình khóa và bật tạo vector Gemini. Lệnh này dùng hạn mức API và một đoạn văn bản mô phỏng trong mã kiểm thử. Phần lưu trữ được giả lập nên lệnh không đọc sách hoặc ghi vào MongoDB.

---

## Xử lý lỗi thường gặp (Troubleshooting)
- **Lỗi `ECONNREFUSED 127.0.0.1:27017`**: Dịch vụ MongoDB chưa bật. Hãy mở Services trên Windows (start `MongoDB Server`), chạy `mongod`, hoặc đổi `MONGO_URI` trong `.env` sang MongoDB Atlas.
- **Không mở được tài liệu PDF trên trình đọc web** — Kiểm tra quyền đọc và tệp tương ứng trong `backend/storage/pdfs/`. Nếu mất tệp, hãy khôi phục từ bản sao lưu. Máy chủ lưu ảnh trang đã kết xuất tại `backend/storage/pages/`.
- **Đụng cổng `5000` hoặc `5173`**: Nếu cổng `5000` bị chiếm (trên macOS hay gặp do AirPlay Receiver), đổi `PORT=5001` trong `.env`, đồng thời cập nhật `VITE_API_BASE_URL=http://localhost:5001/api/v1`, `VITE_SOCKET_URL=http://localhost:5001` và target proxy trong `frontend/vite.config.js`.
- **Lỗi `&&` trong Windows PowerShell 5.1**: PowerShell cũ không hỗ trợ toán tử `&&`; hãy chạy từng lệnh trên một dòng hoặc ngăn cách bằng dấu `;`.

---

## Tài liệu Đặc tả & Thiết kế
- [Đặc tả Nghiệp vụ Chi tiết](docs/01-DAC-TA-NGHIEP-VU-CHI-TIET.md)
- [Thiết kế Database & Mongoose Schemas](docs/02-DATABASE-SCHEMAS.md)
- [Kiến trúc API & Phân công Swarm](docs/03-KIEN-TRUC-API-VA-PHAN-CONG-SWARM.md)
- [Bộ Prompt Swarm & Goal](docs/04-PROMPTS-SWARM-VA-GOAL.md)
- [Sổ tay Giải phẫu Hệ thống & Luồng RAG/AI](docs/05-SO-TAY-GIAI-THICH-DO-AN.md)

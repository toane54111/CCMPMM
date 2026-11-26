# Sổ tay Giải phẫu Hệ thống & Luồng RAG/AI — SmartLib AI

Tài liệu này tổng hợp toàn bộ kiến trúc, lý do thiết kế Cơ sở dữ liệu (18 Schemas), lựa chọn công nghệ, logic nghiệp vụ từng phân hệ và giải thích chi tiết luồng hoạt động bên dưới của **AI RAG** & **AI Gợi ý Đề cương** trong dự án `SmartLib AI`.

---

## Phần 1: Bức tranh tổng thể — 5 Phân hệ liên kết với nhau ra sao?

Điểm mạnh nhất của đề tài là **5 phân hệ không tách rời mà tạo thành một vòng khép kín**:

```mermaid
flowchart LR
    M5["M5: Upload Đề cương<br/>(AI Syllabus Matcher)"] -->|Chỉ ra sách giấy & kệ| M1["M1: Kho sách & POS QR<br/>(Đặt giữ, Mượn/Trả, Phạt)"]
    M5 -->|Nếu hết sách in -> Mở bản số| M3["M3: Kho Tài liệu số PDF<br/>(Stream bảo mật + Watermark)"]
    M1 <-->|Liên kết linkedBookTitleId| M3
    M3 <-->|Split-Screen Bridge<br/>goToPdfPage()| M4["M4: AI Đọc hiểu RAG<br/>(Tóm tắt, Hỏi đáp nhảy trang, Quiz)"]
    Auth["Auth & Thẻ QR Động 60s"] --> M1
    Auth --> M2["M2: Đặt chỗ Tự học SVG<br/>(Realtime, Check-in nhóm, No-Show)"]
    M5 -->|Cấu hình SystemPolicy động| M1
    M5 -->|Cấu hình SystemPolicy động| M2
```

- **Cấu trúc mã nguồn chính**:
  - Backend ([`backend/src/app.js`](../backend/src/app.js)): Tự động quét mảng `['m1-loans', 'm2-spaces', 'm3-digital', 'm4-rag-ai', 'm5-syllabus']` để gắn Router vào `/api/v1` và kích hoạt các Cronjob ngầm.
  - Frontend ([`frontend/src/App.jsx`](../frontend/src/App.jsx)): Dùng cơ chế `import.meta.glob('./modules/*/routes.jsx', { eager: true })` của Vite để tự gom toàn bộ trang của 5 phân hệ vào khung giao diện chung [`MainLayout.jsx`](../frontend/src/shared/layouts/MainLayout.jsx).

---

## Phần 2: Các công nghệ sử dụng & Vì sao lại chọn đúng từng thư viện này?

| Thành phần | Công nghệ / Thư viện | Lý do chọn (Trả lời khi bảo vệ) |
| :--- | :--- | :--- |
| **Backend Core** | `Node.js` + `Express` + `Mongoose 8` + `Zod` | `Zod` ([`validate.middleware.js`](../backend/src/shared/middlewares/validate.middleware.js)) chặn dữ liệu rác ngay ở cửa API trước khi chạm vào logic nghiệp vụ; `Mongoose 8` quản lý schema chặt và tạo các Partial Unique Index chống trùng. |
| **Xử lý PDF (Dùng song song 2 thư viện!)** | `pdf-lib` **VÀ** `pdfjs-dist` | Mỗi thư viện giải quyết 1 việc khác nhau:<br/>1. `pdf-lib` dùng để **tạo mới và cắt trang PDF vật lý** (khi tài liệu ở chế độ `PUBLIC_PREVIEW`, server cắt đúng N trang đầu gửi về trình duyệt, trang sau không hề được gửi mạng!).<br/>2. `pdfjs-dist` dùng để **đọc văn bản kèm tọa độ `(x, y)` từng chữ và đọc cây Mục lục (Outline)** nhằm phân biệt dòng tiêu đề, nội dung chính và số trang in ở chân trang cho RAG. |
| **Đọc file Word** | `mammoth` | Trích xuất văn bản sạch từ file đề cương môn học định dạng `.docx` của giảng viên ([`syllabus.service.js`](../backend/src/modules/m5-syllabus/syllabus.service.js)). |
| **AI & LLM** | `@google/genai` (`gemini-2.5-flash` + `gemini-embedding-001`) + **Local Fallback** | Hỗ trợ tiếng Việt học thuật rất tốt, có chế độ ép đầu ra **JSON Schema (`responseSchema`)** giúp kết quả trả về không bao giờ sai cấu trúc. Đi kèm bộ dự phòng cục bộ (`AI_FALLBACK_MODE=auto`) để chạy offline hoặc khi hết quota mà không bao giờ lỗi 500. |
| **Realtime & Tác vụ ngầm** | `Socket.IO` + `node-cron` | `Socket.IO` giúp khi 1 bạn vừa đặt ghế hoặc phòng bị chuyển sang bảo trì, sơ đồ SVG trên máy người khác đổi màu ngay lập tức không cần F5. `node-cron` chạy mỗi phút để thu hồi ghế `NO_SHOW` và hủy phiếu giữ sách quá hạn. |
| **Frontend UI, PDF & QR** | `React 18` + `Ant Design 5` + `Tailwind v4` + `react-pdf` + `qrcode.react` + `html5-qrcode` | `Ant Design` xử lý cực tốt các bảng quản trị, form chính sách, modal, tabs; `react-pdf` cho phép can thiệp `customTextRenderer` để **tô vàng đúng câu văn AI trích dẫn** và phủ lớp Watermark chống chụp lén; bộ đôi QR vừa tạo mã động đếm ngược 60s vừa quét được qua Webcam hoặc ảnh tải lên. |

---

## Phần 3: Thiết kế Database (18 Schemas) — Vì sao thiết kế như vậy?

Toàn bộ 18 bảng nằm trong [`backend/src/models/index.js`](../backend/src/models/index.js). Có **4 quyết định thiết kế CSDL then chốt** giúp dự án tránh được các lỗi logic kinh điển:

### 1. Tách `BookTitle` (Đầu sách) và `BookCopy` (Cuốn sách vật lý)
- **Sai lầm phổ biến**: Gộp thành 1 bảng `Book` có trường `quantity: 5`. Làm vậy thì không biết dán mã QR vào đâu, cuốn số 2 bị rách xử lý sao, cuốn số 5 là sách quý chỉ đọc tại chỗ làm sao phân biệt?
- **Cách hệ thống thiết kế**:
  - [`bookTitle.model.js`](../backend/src/models/bookTitle.model.js): Lưu thông tin chung (ISBN, tên, tác giả, mô tả, kệ mặc định, vector `embedding` phục vụ AI gợi ý đề cương).
  - [`bookCopy.model.js`](../backend/src/models/bookCopy.model.js): Lưu từng cuốn cụ thể trên kệ với `copyCode` duy nhất (mã QR dán gáy sách), `borrowType` (`CIRCULATING` cho mượn về / `REFERENCE_ONLY` chỉ đọc tại chỗ), `condition` (`NEW`, `GOOD`, `WORN`, `DAMAGED`, `LOST`) và `status` (`AVAILABLE`, `RESERVED`, `BORROWED`, `MAINTENANCE`, `LOST`).

### 2. Tách `LoanTicket` (Phiếu mượn), `LoanItem` (Từng cuốn trong phiếu) và `FineLedger` (Sổ nợ phạt)
- **Vì sao tách `LoanTicket` và `LoanItem`?** Sinh viên mượn 1 lần 3 cuốn (chung 1 `LoanTicket`), nhưng 3 ngày sau mang **trả trước 1 cuốn**, tuần sau mới trả 2 cuốn còn lại. Nhờ tách [`loanItem.model.js`](../backend/src/models/loanItem.model.js), thủ thư chỉ cần quét mã QR trên cuốn sách vừa đưa là trả lẻ đúng cuốn đó, 2 cuốn kia vẫn giữ nguyên trạng thái đang mượn.
- **Vì sao tách `FineLedger` ([`fineLedger.model.js`](../backend/src/models/fineLedger.model.js))?** Để tách rời hành động **"Trả sách"** và **"Nộp tiền phạt"**. Sinh viên mang sách trễ hạn tới trả nhưng quên mang tiền → Thư viện vẫn nhận lại sách ngay (`LoanItem` sang `RETURNED` để dừng tính thêm ngày phạt và đưa sách lên kệ cho bạn khác mượn), còn tiền phạt ghi vào `FineLedger` ở trạng thái `UNPAID` để khóa quyền mượn mới cho tới khi sinh viên thanh toán.

### 3. Chống Race Condition trên MongoDB Standalone (Không cần Replica Set vẫn khóa cứng 100%)
Máy cá nhân mặc định chạy MongoDB ở chế độ **Standalone** (`setName: null`), nếu gọi `session.startTransaction()` của Mongoose sẽ báo lỗi ngay lập tức. Hệ thống giải quyết bằng 3 lớp bảo vệ kết hợp:
1. **Hàm thích ứng `withSafeTransaction` ([`db.js`](../backend/src/config/db.js))**: Tự kiểm tra MongoDB lúc khởi động — nếu chạy trên MongoDB Atlas/Replica Set thì bật Transaction thật; nếu chạy máy local Standalone thì chạy chế độ nguyên tử kèm cơ chế tự hoàn tác (compensating rollback) khi có lỗi.
2. **Thao tác nguyên tử Compare-And-Set (`findOneAndUpdate`)**: Khi khóa sách mượn hoặc đặt giữ, luôn tìm với điều kiện `{ _id: copyId, status: 'AVAILABLE' }` và đổi sang `'BORROWED'` trong **1 lệnh nguyên tử duy nhất**. Nếu 5 request lao vào cùng lúc, MongoDB chỉ cho đúng 1 lệnh khớp, 4 lệnh kia nhận `null` và trả về `409 Conflict`.
3. **Unique Partial Indexes (`partialFilterExpression`) ngay trong nhân MongoDB**:
   - Trong [`loanItem.model.js`](../backend/src/models/loanItem.model.js): Khóa cứng không cho 1 `bookCopyId` nằm trong 2 dòng mượn đang mở (`BORROWED`/`OVERDUE`), và không cho 1 `borrowerId` giữ 2 cuốn của cùng 1 `bookTitleId`.
   - Trong [`spaceBooking.model.js`](../backend/src/models/spaceBooking.model.js): Ngoài việc khóa `{ spaceId, bookingDate, shiftId }`, model có hook `pre('validate')` tự gộp `[hostUserId, ...memberUserIds]` vào mảng `participantIds` rồi đánh **Multikey Unique Partial Index** trên `{ participantIds: 1, bookingDate: 1, shiftId: 1 }`. Nhờ vậy, nếu SV A đã đặt ghế đơn Ca 2 mà SV B lại điền tên SV A vào phòng họp nhóm Ca 2, chính nhân MongoDB sẽ từ chối ngay lập tức.

### 4. Cấu hình Động `SystemPolicy` & Sửa lỗi Tiếng Việt cho `$text` Index
- **Bảng [`systemPolicy.model.js`](../backend/src/models/systemPolicy.model.js)**: Lưu toàn bộ quy định (hạn mức mượn SV/GV, số ngày mượn, tiền phạt/ngày, trần phạt theo % giá bìa, giờ mở/đóng cửa, danh sách ngày nghỉ lễ `holidays[]`, phút chờ check-in...). Khi đổi chính sách ở trang Admin, quy định mới có hiệu lực ngay lập tức mà không cần sửa code hay restart server.
- **`textSearchLang: 'none'`**: MongoDB mặc định sẽ lỗi nếu gặp trường ngôn ngữ tiếng Việt. Cả 3 bảng tìm kiếm văn bản ([`bookTitle.model.js`](../backend/src/models/bookTitle.model.js), [`digitalDocument.model.js`](../backend/src/models/digitalDocument.model.js), [`documentChunk.model.js`](../backend/src/models/documentChunk.model.js)) đều cấu hình `{ default_language: 'none', language_override: 'textSearchLang' }` để chạy an toàn tuyệt đối.

---

## Phần 4: Tóm lược Logic Nghiệp vụ 3 Phân hệ Nền (M1, M2, M3)

### Phân hệ 1 (M1): Kho sách & Mượn/Trả bằng QR ([`m1.loans.service.js`](../backend/src/modules/m1-loans/m1.loans.service.js))
- **Cơ chế 2 loại QR**:
  1. **Thẻ QR Động Sinh viên ([`qrToken.js`](../backend/src/shared/utils/qrToken.js))**: Ký JWT `HS256` kèm `nonce` ngẫu nhiên và hạn sống **60 giây**. Quá 60 giây mã tự đổi mới; ai chụp ảnh màn hình thẻ bạn mang đi quét sẽ bị chặn bởi lỗi `QR_EXPIRED`.
  2. **QR Tĩnh Bản sao Sách**: Dán trên từng cuốn (`BC-...`).
- **Đặt giữ sách tính theo giờ mở cửa ([`datePolicy.js`](../backend/src/shared/utils/datePolicy.js))**: Nếu sinh viên bấm giữ sách lúc `22:15` đêm (thư viện đóng cửa lúc `20:30`), thời hạn giữ 4 tiếng không bị trôi mất trong đêm mà tự dời sang `07:30` sáng ngày mở cửa kế tiếp → hết hạn lúc `11:30` trưa hôm sau. Nếu sách đã hết bản in, sinh viên được xếp vào hàng chờ `WAITLISTED`; ngay khi có người mang sách trả (và sách không hư hỏng), hệ thống tự gán cuốn đó cho người đứng số 1 hàng chờ.
- **6 chốt chặn Mượn & Tính phạt thông minh**: Kiểm tra đủ 6 điều kiện trước khi cho mượn (tài khoản `ACTIVE`, 0 sách `OVERDUE`, nợ phạt dưới ngưỡng, dưới quota `maxBorrowBooks`, không mượn 2 bản cùng đầu sách, bản sao là `CIRCULATING` và `AVAILABLE` hoặc `RESERVED` của chính người đó). Khi trả trễ, hàm `countOpenOverdueDays` chỉ đếm những ngày thư viện thực sự mở cửa (tự trừ Chủ nhật và các ngày lễ trong `holidays[]`), và hàm `calculateOverdueFine` khóa **trần tiền phạt** không vượt quá `fineCapPercent` (mặc định 100% giá bìa cuốn sách).

### Phân hệ 2 (M2): Sơ đồ Đặt chỗ Không gian học ([`m2.service.js`](../backend/src/modules/m2-spaces/m2.service.js))
- **Check-in Phòng nhóm chống "đặt khống"**: Ghế đơn chỉ cần 1 người quét QR check-in; riêng `GROUP_ROOM` yêu cầu tối thiểu `groupRoomMinCheckinCount` (`2` thành viên khác nhau trong nhóm) quét thẻ QR động tại Kiosk trong khung `-15 phút .. +15 phút` đầu ca mới chuyển sang `CHECKED_IN` (chống 1 người lấy MSSV cả tổ đặt phòng 8 chỗ ngồi một mình).
- **Hệ thống Điểm uy tín & Tự thu hồi chỗ (`NO_SHOW`)**: Cronjob chạy mỗi 1 phút ([`m2.cron.js`](../backend/src/modules/m2-spaces/m2.cron.js)). Quá hạn 15 phút đầu ca chưa check-in đủ (hoặc đã quá giờ kết thúc ca) → chuyển `NO_SHOW`, mở trống ghế ngay trên bản đồ SVG cho bạn khác đặt *Walk-in*, trừ `15` điểm uy tín của trưởng nhóm. Nếu điểm tụt xuống dưới `70`, tự động khóa quyền đặt chỗ trong `7` ngày (`bookingBanUntil`). Ngược lại, học xong bấm **"Trả chỗ sớm"** được thưởng `+2` điểm uy tín.
- **Bảo trì khẩn cấp tự dời phòng (`Auto-Relocate`)**: Khi thủ thư gạt 1 phòng sang `MAINTENANCE` (ví dụ hỏng máy lạnh), hàm `toggleSpaceMaintenance` tự động tìm phòng trống cùng loại, ưu tiên cùng tầng và đủ sức chứa ở đúng ca đó để chuyển lịch tự động cho sinh viên kèm gửi thông báo số phòng mới (nếu hết chỗ tương đương mới hủy miễn phạt).

### Phân hệ 3 (M3): Kho Tài liệu số & Trình đọc PDF ([`m3.service.js`](../backend/src/modules/m3-digital/m3.service.js) & [`SplitPdfReaderPage.jsx`](../frontend/src/modules/m3-digital/SplitPdfReaderPage.jsx))
- **Chống trùng bằng `SHA-256`**: Đổi tên file PDF rồi upload lại vẫn bị phát hiện trùng nội dung byte (`409 DUPLICATE_FILE`).
- **Bảo vệ bản quyền 3 mức**:
  - `PUBLIC_PREVIEW`: Cắt cứng `previewPageLimit` trang đầu ngay ở Backend bằng `pdf-lib` trước khi gửi về mạng.
  - `STREAM_ONLY`: Phải đăng nhập, chặn phím tắt `Ctrl+P` / `Ctrl+S`, ẩn nút tải, và phủ **Watermark chéo màn hình** chứa `Họ tên - Mã SV - Giờ hiện tại`.
  - `ALLOW_DOWNLOAD`: Tài liệu mở cho phép tải file gốc.
- **Cầu nối Split-Screen ([`PdfReaderBridgeContext.jsx`](../frontend/src/shared/context/PdfReaderBridgeContext.jsx))**: Liên kết khung PDF 70% bên trái với khung AI 30% bên phải: hỗ trợ vừa **bấm trích dẫn bên phải → PDF bên trái nhảy trang & tô vàng câu gốc**, vừa **bôi đen đoạn khó hiểu bên trái → hiện nút nổi gửi sang AI bên phải giải thích**.

---

## Phần 5: Giải phẫu Chi tiết Luồng RAG & AI (Phân hệ 4 & Phân hệ 5)

Hệ thống có **2 luồng AI hoàn toàn khác nhau** giải quyết 2 bài toán thực tế, dùng chung tầng hạ tầng AI Kép tại [`aiProvider.service.js`](../backend/src/shared/services/aiProvider.service.js) và [`vectorSearch.service.js`](../backend/src/shared/services/vectorSearch.service.js).

### A. Hạ tầng AI Kép (Dual-Mode AI Architecture) hoạt động thế nào?
Trong file `.env`, nếu bạn điền `GEMINI_API_KEY`, hệ thống gọi trực tiếp **Google Gemini API**:
- Sinh văn bản có cấu trúc JSON: model `gemini-2.5-flash` (với `responseMimeType: 'application/json'` và `responseSchema`).
- Tạo Vector biểu diễn ngữ nghĩa: model `gemini-embedding-001` (vector số thực nhiều chiều).

**Còn nếu chưa có `GEMINI_API_KEY` (hoặc mất mạng / hết hạn mức khi chấm bài)?**
Nhờ chế độ `AI_FALLBACK_MODE=auto`:
- Hàm `buildDeterministicEmbedding` tự chuyển văn bản đã bỏ dấu tiếng Việt thành **Vector chuẩn hóa L2 gồm 256 chiều** dựa trên băm từ đơn (word unigrams, trọng số `2.0`) kết hợp cụm 3 ký tự liên tiếp (character 3-grams, trọng số `1.0` — giúp bắt được cả từ viết gần giống nhau) thông qua hàm băm FNV-1a.
- Các hàm sinh câu trả lời tự chuyển sang bộ trích xuất câu & phân tích cấu trúc xác định (deterministic extractive analyzer) đọc trực tiếp trên chính dữ liệu PDF/Đề cương vừa nạp. Nhờ vậy demo không bao giờ bị treo hay chết tính năng.

---

### B. Luồng AI số 1: Trợ lý Đọc hiểu PDF & Trích dẫn Nhảy đúng Trang (Page-Aware Hybrid RAG — Phân hệ 4)

Hành trình của một cuốn giáo trình PDF từ lúc được tải lên cho đến lúc sinh viên bấm vào nút `[Trang PDF 7]`:

```mermaid
sequenceDiagram
    participant Lib as Thủ thư / Seed
    participant M3 as M3 Digital Service
    participant Parser as M4 pdfParser.service
    participant Ingest as M4 ingestion.service
    participant DB as MongoDB (DocumentChunk)
    participant RAG as M4 rag.service
    participant UI as SplitPdfReader + AiReaderPanel

    Lib->>M3: Upload giáo trình PDF (ví dụ 6 trang La Mã i..vi + nội dung từ trang PDF 7)
    M3->>Ingest: triggerDocumentIngestion(docId)
    Ingest->>Parser: extractPdfPagesAndOutline(filePath)
    Parser-->>Ingest: Mảng pages[{ pdfPageNumber: 1..N, printedPageLabel: "i".."6", text, lines }] + Outline
    Ingest->>Ingest: detectChapters() (3 tầng: Native Outline -> Gemini 15 trang đầu -> Regex lọc TOC)
    Ingest->>Ingest: chunkPagesAware() (~500-700 tokens, overlap 100, không cắt tràn qua Chương)
    Ingest->>DB: Tạo Vector Embedding cho từng Chunk & lưu vào document_chunks (status = READY)

    UI->>RAG: Sinh viên hỏi: "PCB và Context Switch hoạt động thế nào?"
    RAG->>DB: Lấy các chunks của tài liệu hiện tại
    RAG->>RAG: Hybrid Search RRF (Cosine Similarity + Keyword BM25 không dấu) -> Top 8 chunks
    RAG->>RAG: Khiên 1: Kiểm tra độ phủ từ khóa chuyên ngành (Chặn câu hỏi ngoài lề như "nấu phở")
    RAG->>RAG: Khiên 2: Gọi Gemini 2.5 Flash kèm nhãn [CHUNK_k | pdfPageStart: 7 | printed: 1]
    RAG->>RAG: Khiên 3 (Post-Validation): Đối chiếu citations[].pdfPageNumber có nằm trong Top 8 chunks không
    RAG-->>UI: Trả JSON { isAnsweredInBook: true, answerMarkdown, citations: [{ pdfPageNumber: 7, printedPageLabel: "1", quoteSnippet }] }
    UI->>UI: Sinh viên click chip [Trang PDF 7 (in 1)] -> goToPdfPage(7, quoteSnippet) -> Cuộn tới trang 7 & tô vàng câu gốc!
```

#### Giải thích 4 kỹ thuật cốt lõi bên trong Phân hệ 4:

1. **Cách giải quyết dứt điểm "Lỗi lệch số trang PDF" ([`pdfParser.service.js`](../backend/src/modules/m4-rag-ai/pdfParser.service.js))**:
   - Trong sách học thuật hay luận văn, 6–10 trang đầu của file PDF là Bìa, Lời cảm ơn, Mục lục đánh số La Mã (`i, ii, iii, iv, v, vi`). Đến trang thứ 7 của file PDF mới in chữ `"Page 1"` ở cuối trang.
   - Nếu đọc PDF kiểu gộp chung thành 1 cục text, AI sẽ nhìn chữ `"Page 1"` hoặc `"Chương 1 ... trang 1"` trong Mục lục rồi bảo sinh viên nhảy tới trang `1` (nhảy nhầm ra trang bìa).
   - **Cách hệ thống xử lý**:
     - Duyệt vòng lặp cứng `for (let pageNum = 1; pageNum <= pageCount; pageNum++)`.
     - Gom các mảnh chữ rời rạc của PDF thành từng dòng hoàn chỉnh dựa vào tọa độ tung độ `y` (sai số `<= 3pt`), sắp xếp từ trên xuống dưới, trái sang phải.
     - Những dòng nằm ở **12% mép trên hoặc 14% mép dưới trang** được đánh dấu `isHeaderOrFooter` để hàm `detectPrintedPageLabel` tách riêng con số in trên giấy (`"iv"` hoặc `"1"`), trong khi chỉ số vòng lặp `pageNum` (`7`) được đóng dấu cứng vào trường `pdfPageNumber`.
     - Nhờ lưu **cả hai** (`pdfPageNumber: 7` và `printedPageLabel: "1"`), giao diện hiển thị rõ: **`[Trang PDF 7 (trang in 1)]`**, và khi click thì trình đọc nhảy chính xác tới trang vật lý số **7**.

2. **Nhận diện Chương thông minh & Chia đoạn bảo toàn ranh giới ([`ingestion.service.js`](../backend/src/modules/m4-rag-ai/ingestion.service.js))**:
   - **3 tầng tìm Chương (`detectChapters`)**: (1) Đọc cây Bookmark/Outline gốc của file PDF trước; (2) Nếu PDF không có Bookmark, trích 15 trang đầu gửi Gemini nhận diện Mục lục; (3) Kết hợp bộ lọc Regex thông minh (`extractChaptersByRegex`) tự động **bỏ qua trang Mục lục** (nhận biết trang có chữ *Mục lục / Table of Contents* đi kèm các dòng chấm chấm `...... 5`) để chỉ bắt tiêu đề chương thật ở phần nội dung.
   - **Page-Aware Chunking (`chunkPagesAware`)**: Gom văn bản theo từng chương riêng biệt (không bao giờ ghép cuối Chương 1 lẫn sang đầu Chương 2), mỗi chunk dài khoảng `500–700 tokens` và giữ lại `100 tokens` cuối đoạn trước làm phần gối đầu (`overlap`) để không bị đứt câu ở ranh giới trang, đồng thời ghi rõ `pdfPageStart` đến `pdfPageEnd`.

3. **Công thức Tìm kiếm Lai — Hybrid Search + Reciprocal Rank Fusion ([`vectorSearch.service.js`](../backend/src/shared/services/vectorSearch.service.js))**:
   - Nếu chỉ tìm bằng Vector (ngữ nghĩa), đôi khi các mã hiệu chính xác như `PCB`, `2PL`, `SJF` bị mờ đi. Nếu chỉ tìm bằng từ khóa, sinh viên hỏi diễn đạt khác chữ trong sách sẽ không tìm ra.
   - Hệ thống chấm điểm từng `DocumentChunk` theo **cả 2 bảng xếp hạng**:
     1. **Điểm Ngữ nghĩa (Cosine Similarity)**:
        $$\text{Cosine}(\mathbf{q}, \mathbf{d}) = \frac{\mathbf{q} \cdot \mathbf{d}}{\|\mathbf{q}\| \|\mathbf{d}\|}$$
     2. **Điểm Từ khóa không dấu (BM25-style Keyword Score)**: Chuẩn hóa tiếng Việt không dấu, tính độ phủ từ khóa kết hợp tần suất bão hòa $\frac{tf \times 2.2}{tf + 1.2}$ và điểm thưởng cụm từ liền nhau.
     3. **Hợp nhất bằng Reciprocal Rank Fusion (RRF với hằng số $k = 60$)**:
        $$\text{Score}(d) = \frac{1}{60 + \text{rank}_{\text{vector}}(d)} + \frac{1}{60 + \text{rank}_{\text{keyword}}(d)} + 0.05 \cdot \text{Cosine}(d) + 0.02 \cdot \text{Keyword}(d)$$
   - Đoạn văn nào vừa đúng ý nghĩa vừa trúng thuật ngữ chuyên ngành sẽ vọt lên Top đầu.

4. **3 Lớp Khiên Chống Bịa Đặt (Anti-Hallucination) & Cache Tóm tắt Chương ([`rag.service.js`](../backend/src/modules/m4-rag-ai/rag.service.js))**:
   - **Khiên 1 (Chặn đầu vào ngoài phạm vi)**: Tách bỏ các từ nối/từ hỏi tiếng Việt (`là gì`, `như thế nào`, `hướng dẫn`, `chi tiết`...), kiểm tra số từ chuyên ngành thực sự xuất hiện trong Top chunks (`computeContentOverlap`). Nếu hỏi *"cách nấu phở bò Hà Nội"* trong sách Hệ điều hành → Độ khớp chuyên ngành thấp hơn ngưỡng → Từ chối ngay lập tức (`isAnsweredInBook: false`, `citations: []`).
   - **Khiên 2 (Prompt đóng khung ngữ cảnh)**: Chỉ truyền Top 8 chunks kèm nhãn `[CHUNK_1 | pdfPageStart: 7 | pdfPageEnd: 7]` vào Gemini và ép trả JSON Schema.
   - **Khiên 3 (Hậu kiểm `validateCitationsAgainstChunks`)**: Sau khi AI trả lời xong, code Backend kiểm tra lại từng `pdfPageNumber` trong mảng `citations` xem có thực sự nằm trong `[pdfPageStart..pdfPageEnd]` của 8 chunk vừa lấy từ DB hay không. Nếu AI tự chế ra số trang không nằm trong ngữ cảnh, Backend xóa bỏ trích dẫn giả đó ngay.
   - **Cache Tóm tắt Chương (`AiChapterCache`)**: Sinh viên đầu tiên bấm tóm tắt Chương 1 thì AI xử lý và lưu vào bảng `ai_chapter_caches`; sinh viên thứ 2 trở đi bấm vào lấy thẳng từ MongoDB trong **`1–5ms`**, tốn `0` token AI.

---

### C. Luồng AI số 2: Phân tích Đề cương & Đối chiếu Kho Kệ 3 Tầng (Syllabus Matcher — Phân hệ 5)

Nằm tại [`syllabus.service.js`](../backend/src/modules/m5-syllabus/syllabus.service.js). Hệ thống giải quyết bài toán chống bịa tên sách ngoài kho bằng quy trình **Tách cấu trúc trước → Đối chiếu Kho thực tế 3 tầng sau**:

1. **Bước 1 — Đọc & Bóc tách Cấu trúc Đề cương (`extractSyllabusText` + `parseSyllabusStructure`)**:
   - Nhận file `.pdf` (đọc qua `pdfjs-dist`), `.docx` (đọc qua `mammoth`), `.txt` hoặc văn bản dán trực tiếp.
   - Dùng Gemini JSON Schema (kèm bộ parser biểu thức chính quy dự phòng `heuristicParseSyllabus`) bóc tách đề cương thành 2 danh sách sạch:
     - `extractedReferences[]`: Các đầu sách tham khảo giảng viên ghi rõ trong đề cương (tách cả mã `ISBN`, tên sách, tác giả).
     - `weeklyTopics[]`: Danh sách chủ đề giảng dạy từ Tuần 1 đến Tuần 15 kèm bộ từ khóa từng tuần.

2. **Bước 2 — Thuật toán Đối chiếu Kho 3 Tầng (100% sách gợi ý đều tồn tại thật trong MongoDB)**:
   - **Tầng 1 — Khớp Sách Tham khảo Tường minh (`EXPLICIT_REFERENCE`)**:
     - Quét bảng `BookTitle` và `DigitalDocument` theo thứ tự ưu tiên: Khớp chính xác mã `ISBN` (điểm tuyệt đối `10`) → Tìm kiếm `$text` của MongoDB → So khớp độ phủ từ khóa tiêu đề + tác giả không dấu (`computeExplicitReferenceScore`).
   - **Tầng 2 — Tìm Sách Bổ trợ theo Chủ đề Từng Tuần (`TOPIC_SEMANTIC`)**:
     - Với mỗi tuần học trong `weeklyTopics`, tạo Vector Embedding cho chủ đề tuần đó rồi chạy `hybridRankItems` (Cosine + Keyword RRF) trên toàn bộ kho `BookTitle` và `DigitalDocument`.
     - **Chốt chặn chống ghép bừa (`isAdequateTopicMatch`)**: Bắt buộc phải có ít nhất 2 từ khóa chuyên ngành trùng khớp (hoặc điểm ngữ nghĩa cao kèm trùng từ cốt lõi ở tên/thể loại sách). Nếu trong đề cương có một chủ đề hoàn toàn xa lạ mà thư viện chưa từng nhập sách → Không ép ghép bừa mà đẩy thẳng vào mảng **`unmatchedTopics[]`** (*"Chủ đề chưa có tài liệu trong kho"*).
   - **Tầng 3 — Ghép Tồn kho Kệ sách Thời gian thực & Tìm Sách Thay thế ([`availability.service.js`](../backend/src/shared/services/availability.service.js))**:
     - Với mỗi đầu sách tìm được ở Tầng 1 & 2, hệ thống kiểm tra số lượng bản sao vật lý ngay lúc đó:
       - **Trường hợp 1 (`IN_STOCK` — Còn bản in trên kệ)**: Hiển thị số cuốn đang rảnh + Địa chỉ kệ chính xác (`Tầng 1 - Khu CNTT - Kệ A1 - Ngăn 2`) + Nút bấm **"Đặt giữ sách ngay"**.
       - **Trường hợp 2 (`OUT_OF_STOCK` — Sách có trong danh mục thư viện nhưng đã bị mượn hết sạch `0` cuốn)**:
         1. Truy vấn các `LoanItem` đang mượn của đầu sách đó, lấy `min(dueDate)` để báo cho sinh viên **Ngày dự kiến sớm nhất có người mang trả**.
         2. Nếu đầu sách đó có bản PDF điện tử liên kết (`linkedBookTitleId`), gắn ngay nút **"Đọc bản PDF & Hỏi AI ngay"** để sinh viên học liền không phải đợi.
         3. Tự động dùng `hybridRankItems` tìm trong cùng thể loại tối đa **2 cuốn sách thay thế (`substituteBooks`) đang còn sẵn trên kệ**.
         4. Tự động cộng `+1` vào trường `demandMissCount` của đầu sách đó.
       - **Giá trị Quản trị khép kín**: Mảng `unmatchedTopics[]` và chỉ số `demandMissCount` được tổng hợp thẳng lên trang **Dashboard Thống kê của Thủ thư** ([`AnalyticsDashboardPage.jsx`](../frontend/src/modules/m5-syllabus/AnalyticsDashboardPage.jsx)) thành bảng *"Báo cáo Thiếu hụt Giáo trình theo Đề cương thực tế"* để nhà trường biết học kỳ tới cần mua bổ sung đầu sách nào.

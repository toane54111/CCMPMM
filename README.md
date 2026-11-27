# SmartLib AI — Hệ thống Thư viện số & Đặt chỗ Không gian Tự học Tích hợp AI

Đồ án cuối kỳ môn **Công nghệ phần mềm mới** (MERN Stack + Realtime + RAG/Syllabus AI).

---

## Kiến trúc & Công nghệ
- **Frontend**: React 18 (Vite), Ant Design 5, TailwindCSS, TanStack Query, Socket.IO Client, `react-pdf` (`pdfjs-dist`), `qrcode.react`, `html5-qrcode`.
- **Backend**: Node.js (CommonJS), Express.js, Mongoose 8, Zod, Socket.IO, `node-cron`, `multer`, `pdfjs-dist`, `pdf-lib`, `mammoth`, `@google/genai`.
- **Database**: MongoDB (tương thích cả **Standalone** `mongodb://127.0.0.1:27017/smartlib_ck` và **MongoDB Atlas / Replica Set** thông qua `withSafeTransaction` + Unique Partial Indexes + Hybrid Cosine/BM25 Engine).

---

## 5 Phân hệ Nghiệp vụ
1. **M1 — Kho sách & Quy trình Mượn/Trả QR**: Tách `BookTitle` & `BookCopy`, thẻ QR động 60s, đặt giữ sách online theo giờ mở cửa, trả lẻ từng cuốn, tính phí trễ hạn bỏ Chủ nhật & ngày lễ cùng trần phạt, sổ nợ `FineLedger`.
2. **M2 — Sơ đồ Đặt chỗ Không gian Tự học theo Ca**: Bản đồ SVG 3 tầng realtime (`Socket.IO`), chặn trùng lịch cá nhân & thành viên nhóm ở tầng DB, check-in QR nhóm tối thiểu 2 người, cron thu hồi `NO_SHOW` sau 15 phút, điểm uy tín & tự động dời phòng khi bảo trì.
3. **M3 — Kho Tài liệu số & Trình đọc PDF Trực tuyến**: Chống trùng SHA-256, phân quyền 3 cấp (`PUBLIC_PREVIEW`, `STREAM_ONLY` kèm watermark động, `ALLOW_DOWNLOAD`), liên kết sách giấy - bản số, Split-Screen PDF Bridge (`goToPdfPage`).
4. **M4 — AI Trợ lý Đọc hiểu & Trích dẫn Số trang (RAG)**: Bóc tách chuẩn `pdfPageNumber` vật lý (khắc phục lệch mục lục La Mã), tóm tắt chương có cache, hỏi đáp kèm trích dẫn nhảy đúng trang & từ chối ngoài phạm vi, tạo Quiz trắc nghiệm sửa sai theo trang.
5. **M5 — AI Gợi ý Sách từ Đề cương & Phân hệ Thủ thư/Thống kê**: Bóc tách đề cương `.pdf`/`.docx`/`.txt`, đối chiếu đa tầng kho thư viện (còn kệ / ngày dự kiến trả / bản PDF số / sách thay thế), log nhu cầu thiếu sách, cấu hình `SystemPolicy` động & Dashboard thống kê.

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
- `GEMINI_API_KEY=` và `AI_FALLBACK_MODE=auto`:
  - **Không bắt buộc phải có API Key**: nếu để trống `GEMINI_API_KEY`, hệ thống tự động dùng **Deterministic Local AI Engine** để chạy đầy đủ 100% tính năng RAG trích dẫn trang, chống ảo giác, Quiz và gợi ý đề cương 3 tầng.
  - Nếu muốn chạy LLM thật của Google, bạn có thể dán `GEMINI_API_KEY` miễn phí vào `.env` để dùng `gemini-2.5-flash` và `gemini-embedding-001`.
- `DEMO_FAST_TIMERS=false` *(có thể đổi thành `true` nếu muốn test các cron tự động hủy giữ / `NO_SHOW` nhanh hơn)*.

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

### Bước 4 — Khởi tạo dữ liệu mẫu (`seed`)
Tại thư mục `backend/`, chạy lệnh:
```bash
npm run seed
```
Lệnh này **an toàn khi chạy lại nhiều lần (idempotent)** và sẽ tự động:
- Tạo 6 tài khoản demo, 36 đầu sách / 107 bản sao vật lý, 18 không gian tự học 3 tầng, 5 ca học, cùng các phiếu mượn & sổ phạt mẫu.
- Tự sinh 4 file PDF giáo trình mẫu vào `backend/storage/pdfs/` và bóc tách sẵn `DocumentChunk` (`ingestionStatus: 'READY'`) để dùng ngay cho trình đọc PDF và AI RAG.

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

## Tài khoản Demo & Kịch bản Test Nhanh 5 Phân hệ

> Mẹo: Tại màn hình **Đăng nhập**, phía dưới có sẵn các nút điền nhanh **1-click** cho từng vai trò (`Admin`, `Thủ thư`, `Giảng viên`, `Sinh viên 1/2/3`).

| Vai trò | Email / Mã số | Mật khẩu |
| :--- | :--- | :--- |
| Admin | `admin@smartlib.edu.vn` | `Admin@123` |
| Thủ thư | `librarian@smartlib.edu.vn` | `Lib@12345` |
| Giảng viên | `lecturer@smartlib.edu.vn` (`GV001`) | `User@123` |
| Sinh viên 1 | `sv1@smartlib.edu.vn` (`23110001`) | `User@123` |
| Sinh viên 2 | `sv2@smartlib.edu.vn` (`23110002`) | `User@123` |
| Sinh viên 3 | `sv3@smartlib.edu.vn` (`23110003`) | `User@123` |

### Checklist test nhanh giao diện Web
1. **M1 — Kho sách & Quầy POS QR 60s**:
   - Đăng nhập **Sinh viên 1** → mở nút **Thẻ QR 60s** ở góc trên (hoặc vào trang Hồ sơ) để copy *Demo Token*, đồng thời thử **Đặt giữ sách** ở trang *Mượn & Đặt giữ sách*.
   - Đăng nhập **Thủ thư** → vào **Quầy POS Mượn/Trả** → dùng Scanner chế độ *Demo Token Picker* để quét thẻ sinh viên, quét/chọn mã vạch sách để xuất phiếu mượn, trả lẻ từng cuốn và kiểm tra sổ phạt `FineLedger`.
2. **M2 — Sơ đồ Đặt chỗ SVG Realtime 3 Tầng**:
   - Mở 2 tab/cửa sổ ẩn danh (tab 1 đăng nhập **SV1**, tab 2 đăng nhập **SV2**) cùng vào **Đặt chỗ Tự học**.
   - SV1 đặt 1 ghế đơn hoặc phòng nhóm (mời SV2) → tab của SV2 tự đổi màu trạng thái **Realtime** không cần F5; thử đặt trùng ca sẽ bị chặn; vào **Kiosk Check-in Không gian** (vai trò Thủ thư) để quét check-in.
3. **M3 & M4 — Trình đọc PDF Watermark & AI RAG**:
   - Vào **Tài liệu số & AI Đọc hiểu**, mở cuốn *Giáo trình Hệ Điều Hành & Kiến trúc Máy tính* → kiểm tra watermark động chéo trang.
   - Ở panel **Trợ lý AI Đọc hiểu**, hỏi: `"Process Control Block (PCB) và Context Switch hoạt động như thế nào?"` → bấm vào chip trích dẫn **Trang PDF 7** để trình đọc tự nhảy tới trang 7 và tô sáng đoạn gốc.
   - Thử hỏi câu ngoài giáo trình (ví dụ: `"Cách nấu phở bò Hà Nội?"`) để kiểm chứng cơ chế chống ảo giác (*Ngoài phạm vi tài liệu*).
   - Thử thêm tab **Tóm tắt Chương** và **Quiz ôn tập**.
4. **M5 — AI Gợi ý theo Đề cương & Quản trị**:
   - Vào **AI Gợi ý theo Đề cương**, tải lên các file mẫu có sẵn trong `backend/seeds/samples/` (`syllabus_it301_operating_systems.pdf`, `syllabus_se402_software_ai.txt`, `syllabus_mk205_demand_gap.txt`) để xem gợi ý 3 tầng (Còn sẵn trên kệ / Bản số PDF đọc ngay / Thiếu trong kho).
   - Đăng nhập **Admin** để thử thay đổi **Chính sách Hệ thống** (phí phạt, giờ mở cửa, ngưỡng uy tín) và xem **Thống kê Điều hành**.

---

## Chạy Bộ Test Tự động (12 Bẫy Nghiệp vụ Lõi)
Tại thư mục `backend/`, chạy:
```bash
npm test
```
Lệnh này chạy `node --test tests/business-logic.test.js` với `supertest` kiểm tra đủ 12 bẫy nghiệp vụ (giữ sách ngoài giờ mở cửa, chặn quá quota/REFERENCE_ONLY, QR động 60s hết hạn, trả lẻ + ngày lễ + trần phạt, gia hạn bị chặn bởi waitlist, race condition `Promise.all` 5 request đồng thời chỉ 1 thắng `409 Conflict`, chống phân thân nhóm, check-in 2 người & `NO_SHOW`, auto-relocate bảo trì phòng, PDF SHA-256 + watermark, RAG trích dẫn trang + out-of-scope, Syllabus 3 tầng).

> Lưu ý: Sau khi chạy `npm test`, nên chạy lại `npm run seed` nếu muốn đưa dữ liệu DB về trạng thái demo ban đầu sạch sẽ.

---

## Xử lý lỗi thường gặp (Troubleshooting)
- **Lỗi `ECONNREFUSED 127.0.0.1:27017`**: Dịch vụ MongoDB chưa bật. Hãy mở Services trên Windows (start `MongoDB Server`), chạy `mongod`, hoặc đổi `MONGO_URI` trong `.env` sang MongoDB Atlas.
- **Không mở được file PDF trên trình đọc web**: Do chưa chạy `npm run seed` trong `backend/` để tạo 4 file PDF trong `backend/storage/pdfs/`. Hãy chạy `npm run seed` rồi tải lại trang.
- **Đụng cổng `5000` hoặc `5173`**: Nếu cổng `5000` bị chiếm (trên macOS hay gặp do AirPlay Receiver), đổi `PORT=5001` trong `.env`, đồng thời cập nhật `VITE_API_BASE_URL=http://localhost:5001/api/v1`, `VITE_SOCKET_URL=http://localhost:5001` và target proxy trong `frontend/vite.config.js`.
- **Lỗi `&&` trong Windows PowerShell 5.1**: PowerShell cũ không hỗ trợ toán tử `&&`; hãy chạy từng lệnh trên một dòng hoặc ngăn cách bằng dấu `;`.

---

## Tài liệu Đặc tả & Thiết kế
- [Đặc tả Nghiệp vụ Chi tiết](docs/01-DAC-TA-NGHIEP-VU-CHI-TIET.md)
- [Thiết kế Database & Mongoose Schemas](docs/02-DATABASE-SCHEMAS.md)
- [Kiến trúc API & Phân công Swarm](docs/03-KIEN-TRUC-API-VA-PHAN-CONG-SWARM.md)
- [Bộ Prompt Swarm & Goal](docs/04-PROMPTS-SWARM-VA-GOAL.md)
- [Sổ tay Giải phẫu Hệ thống & Luồng RAG/AI](docs/05-SO-TAY-GIAI-THICH-DO-AN.md)

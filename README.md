# SmartLib AI — Hệ thống Thư viện số & Đặt chỗ Không gian Tự học Tích hợp AI

Đồ án cuối kỳ môn **Công nghệ phần mềm mới** (MERN Stack + Realtime + RAG/Syllabus AI).

## Kiến trúc & Công nghệ
- **Frontend**: React 18 (Vite), Ant Design 5, TailwindCSS, TanStack Query, Socket.IO Client, `react-pdf` (`pdfjs-dist`), `qrcode.react`, `html5-qrcode`.
- **Backend**: Node.js (CommonJS), Express.js, Mongoose 8, Zod, Socket.IO, `node-cron`, `multer`, `pdfjs-dist`, `pdf-lib`, `mammoth`, `@google/genai`.
- **Database**: MongoDB 9 (tương thích cả Standalone `mongodb://127.0.0.1:27017/smartlib_ck` và Atlas/Replica Set thông qua `withSafeTransaction` + Unique Partial Indexes + Hybrid Vector/BM25 Engine).

## 5 Phân hệ Nghiệp vụ
1. **M1 — Kho sách & Quy trình Mượn/Trả QR**: Tách `BookTitle` & `BookCopy`, thẻ QR động 60s, đặt giữ sách online theo giờ mở cửa, trả lẻ từng cuốn, tính phí trễ hạn bỏ ngày lễ & trần phạt, sổ nợ `FineLedger`.
2. **M2 — Sơ đồ Đặt chỗ Không gian Tự học theo Ca**: Bản đồ SVG đa tầng realtime (`Socket.IO`), chặn trùng lịch cá nhân & thành viên nhóm ở tầng DB, check-in QR nhóm tối thiểu 2 người, worker thu hồi `NO_SHOW` sau 15 phút, điểm uy tín & tự động dời phòng khi bảo trì.
3. **M3 — Kho Tài liệu số & Trình đọc PDF Trực tuyến**: Chống trùng SHA-256, phân quyền 3 cấp (`PUBLIC_PREVIEW`, `STREAM_ONLY` kèm watermark động, `ALLOW_DOWNLOAD`), liên kết sách giấy - bản số, Split-Screen PDF Bridge (`goToPdfPage`).
4. **M4 — AI Trợ lý Đọc hiểu & Trích dẫn Số trang (RAG)**: Bóc tách chuẩn `pdfPageNumber` vật lý (khắc phục lệch mục lục La Mã), tóm tắt chương có cache, hỏi đáp kèm trích dẫn nhảy đúng trang & từ chối ngoài phạm vi, tạo Quiz trắc nghiệm sửa sai theo trang.
5. **M5 — AI Gợi ý Sách từ Đề cương & Phân hệ Thủ thư/Thống kê**: Bóc tách đề cương `.pdf`/`.docx`, đối chiếu đa tầng kho thư viện (còn kệ / ngày dự kiến trả / bản PDF số / sách thay thế), log nhu cầu thiếu sách, cấu hình `SystemPolicy` động & Dashboard thống kê.

## Tài liệu Đặc tả
- [Đặc tả Nghiệp vụ Chi tiết](docs/01-DAC-TA-NGHIEP-VU-CHI-TIET.md)
- [Thiết kế Database & Mongoose Schemas](docs/02-DATABASE-SCHEMAS.md)
- [Kiến trúc API & Phân công Swarm](docs/03-KIEN-TRUC-API-VA-PHAN-CONG-SWARM.md)
- [Bộ Prompt Swarm & Goal](docs/04-PROMPTS-SWARM-VA-GOAL.md)
- [Sổ tay Giải phẫu Hệ thống & Luồng RAG/AI](docs/05-SO-TAY-GIAI-THICH-DO-AN.md)

## Tài khoản Demo mặc định (sau khi Seed)
| Vai trò | Email / Mã số | Mật khẩu |
| :--- | :--- | :--- |
| Admin | `admin@smartlib.edu.vn` | `Admin@123` |
| Thủ thư | `librarian@smartlib.edu.vn` | `Lib@12345` |
| Giảng viên | `lecturer@smartlib.edu.vn` (`GV001`) | `User@123` |
| Sinh viên 1 | `sv1@smartlib.edu.vn` (`23110001`) | `User@123` |
| Sinh viên 2 | `sv2@smartlib.edu.vn` (`23110002`) | `User@123` |
| Sinh viên 3 | `sv3@smartlib.edu.vn` (`23110003`) | `User@123` |

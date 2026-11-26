# Kiến trúc Monorepo, API Contracts & Phân công Swarm (Zero-Conflict)

## 1. Cấu trúc Thư mục Chuẩn
```text
CK/
├── docs/
├── backend/
│   ├── package.json
│   ├── storage/pdfs/                  # Lưu file PDF gốc nội bộ (không serve static công khai!)
│   ├── uploads/                       # File đề cương tạm (.pdf, .docx)
│   ├── tests/                         # Integration & business logic tests
│   └── src/
│       ├── server.js                  # Express + HTTP + Socket.IO + Cron bootstrap
│       ├── app.js                     # Mount middlewares, shared routes & m1..m5 routers
│       ├── config/
│       │   ├── env.js
│       │   └── db.js                  # Kết nối MongoDB + detectStandalone + withSafeTransaction
│       ├── models/                    # [LOCKED] 18 Mongoose models + index.js
│       ├── shared/
│       │   ├── middlewares/           # auth.middleware.js, rbac.middleware.js, validate.middleware.js, error.middleware.js
│       │   ├── utils/                 # apiResponse.js, qrToken.js, datePolicy.js
│       │   └── services/              # aiProvider.service.js, vectorSearch.service.js, notification.service.js, availability.service.js
│       ├── auth/                      # /api/v1/auth/* (login, register, me, dynamic-qr)
│       ├── modules/
│       │   ├── m1-loans/              # Controller, Service, Validator, Routes, Cron
│       │   ├── m2-spaces/             # Controller, Service, Validator, Routes, Socket, Cron
│       │   ├── m3-digital/            # Controller, Service, Validator, Routes
│       │   ├── m4-rag-ai/             # Controller, Service, Validator, Routes, Ingestion Worker
│       │   └── m5-syllabus/           # Controller, Service, Validator, Routes (Syllabus + Admin/Stats)
│       └── seeds/
│           └── seed.js                # Sinh 35+ đầu sách, 90+ bản sao, 15+ chỗ ngồi/phòng, 6+ PDF thật (pdf-lib), 4+ đề cương
└── frontend/
    ├── package.json
    ├── index.html
    └── src/
        ├── main.jsx
        ├── App.jsx                    # Router + AuthProvider + QueryClientProvider + Layout
        ├── shared/
        │   ├── api/axiosClient.js     # Tự gắn Bearer token & xử lý lỗi chuẩn
        │   ├── context/AuthContext.jsx
        │   ├── context/SocketContext.jsx
        │   ├── context/PdfReaderBridgeContext.jsx  # goToPdfPage(page, quote), selectedText
        │   ├── components/DynamicStudentQrCard.jsx # Dùng chung M1 & M2
        │   ├── components/QrScannerModal.jsx       # 3 mode: Camera / Upload Ảnh / Demo Simulator
        │   └── layouts/MainLayout.jsx
        └── modules/
            ├── auth/                  # LoginPage, ProfilePage (Thẻ QR, Nợ phạt, Uy tín)
            ├── m1-loans/              # CatalogPage, BookDetailPage, MyLoansPage, LibrarianPosPage, InventoryManagePage
            ├── m2-spaces/             # SpaceBookingMapPage (SVG), MyBookingsPage, CheckinKioskPage
            ├── m3-digital/            # DigitalRepoPage, SplitPdfReaderPage (70% PDF + 30% M4 AI Panel)
            ├── m4-rag-ai/             # AiReaderPanel.jsx (Summary, Page-Cited Q&A, Quiz)
            └── m5-syllabus/           # SyllabusMatcherPage, AdminPolicyPage, AnalyticsDashboardPage
```

## 2. Quy ước API & Hợp đồng Dữ liệu
- **Response Envelope chuẩn**:
  - Thành công: `{ "success": true, "data": ..., "message": "..." }`
  - Thất bại: `{ "success": false, "errorCode": "BOOK_ALREADY_BORROWED", "message": "Thông báo tiếng Việt rõ ràng", "details": ... }`
- **Các nhóm Endpoint chính (`/api/v1`)**:
  - **Auth & Shared**: `POST /auth/login`, `POST /auth/register`, `GET /auth/me`, `GET /auth/qr-token` (cấp QR động 60s), `GET /notifications`, `PATCH /notifications/:id/read`.
  - **M1 (`/books`, `/copies`, `/reservations`, `/loans`, `/fines`)**:
    - `GET /books` (lọc thể loại, còn sẵn, search), `GET /books/:id`, `POST /books`, `POST /books/:id/copies`, `GET /books/:id/copies/qr-sheet`.
    - `POST /reservations`, `GET /reservations/my`, `DELETE /reservations/:id`.
    - `POST /loans/preview-student-qr` (giải mã QR động + kiểm tra 6 điều kiện), `POST /loans/checkout` (mượn theo QR sách), `POST /loans/return-copy` (trả lẻ theo QR sách), `POST /loans/items/:itemId/renew`, `GET /loans/my`, `GET /loans/all`.
    - `GET /fines/my`, `POST /fines/:id/pay-vietqr-mock`, `POST /fines/:id/pay-cash`.
  - **M2 (`/spaces`, `/shifts`, `/bookings`)**:
    - `GET /spaces/map?date=YYYY-MM-DD&shiftId=...`, `POST /spaces`, `PATCH /spaces/:id/maintenance` (kích hoạt Auto-Relocate!).
    - `GET /shifts`, `POST /bookings`, `GET /bookings/my`, `POST /bookings/:id/respond-invite`, `POST /bookings/:id/checkin-qr`, `POST /bookings/:id/checkout-early`, `DELETE /bookings/:id`.
  - **M3 (`/digital-docs`)**:
    - `GET /digital-docs`, `GET /digital-docs/:id`, `POST /digital-docs` (multer PDF + SHA-256 + trigger M4 ingestion), `GET /digital-docs/:id/stream` (Range/AccessLevel-enforced stream), `GET /digital-docs/:id/download`.
    - `GET /digital-docs/:id/progress`, `PUT /digital-docs/:id/progress` (page, bookmarks, highlights).
  - **M4 (`/ai-reader`)**:
    - `POST /ai-reader/:docId/reindex`, `GET /ai-reader/:docId/status`.
    - `POST /ai-reader/:docId/summarize-chapter` (cache-first).
    - `POST /ai-reader/:docId/ask` (RAG trích dẫn `pdfPageNumber` + `quoteSnippet` + post-validation).
    - `POST /ai-reader/:docId/explain-selection` (giải thích đoạn text bôi đen).
    - `POST /ai-reader/:docId/quiz/generate`, `POST /ai-reader/:docId/quiz/submit`, `GET /ai-reader/:docId/history`.
  - **M5 (`/syllabus`, `/admin`)**:
    - `POST /syllabus/analyze` (upload `.pdf`/`.docx` hoặc text → parse + 3-tier matching + log miss), `GET /syllabus/history`, `GET /syllabus/:id`.
    - `GET /admin/policies`, `PUT /admin/policies` (cập nhật động toàn hệ thống), `GET /admin/users`, `PATCH /admin/users/:id/status`, `PATCH /admin/users/:id/reputation`, `GET /admin/analytics/dashboard`.

## 3. Socket.IO Events
- Room: `space_map:${date}:${shiftId}` và `user:${userId}`.
- Events từ server:
  - `space:status_changed`: `{ spaceId, bookingDate, shiftId, status, bookingId }` (khi đặt, check-in, trả sớm, no-show, bảo trì/relocate).
  - `doc:ingestion_updated`: `{ documentId, ingestionStatus, pageCount, chaptersCount }`.
  - `notification:new`: `{ _id, title, message, type, link }`.

## 4. Hợp đồng Service Nội bộ (Cross-Module Contracts)
Để 5 worker không import chéo controller hay đụng code của nhau:
1. `backend/src/shared/services/availability.service.js`:
   - `getBookAvailabilitySummary(bookTitleIds[])`: trả `{ bookTitleId, totalCopies, availableCopies, shelfLocationLabel, earliestReturnDate, linkedDigitalDocId }`. (Dùng cho M3 và M5).
2. `backend/src/shared/services/aiProvider.service.js` & `vectorSearch.service.js`:
   - `embedText(text)`, `generateStructuredJson({ systemPrompt, userPrompt, schema, fallbackFn })`, `cosineSimilarity(vecA, vecB)`, `hybridRankChunks(...)`. (Dùng chung cho M4 và M5).
3. `backend/src/shared/services/notification.service.js`:
   - `notifyUser(userId, payload)`: lưu DB + bắn Socket.IO tới `user:${userId}`. (Dùng cho M1, M2, M4, M5).
4. Frontend `PdfReaderBridgeContext`:
   - `registerPdfJumpHandler(fn)` (M3 đăng ký), `goToPdfPage(pdfPageNumber, quoteSnippet)` (M4 gọi), `selectedSnippet` & `clearSelectedSnippet()` (M3 set khi bôi đen, M4 đọc để giải thích).

## 5. Phân quyền Sở hữu File cho `/swarm` (Cấm sửa chéo ngoài phạm vi!)
- **Coordinator (Stage 1 trước khi spawn 5 worker, hoặc sau Stage 2 khi lắp ghép)**:
  - Sở hữu toàn bộ `backend/src/config/`, `backend/src/shared/`, `backend/src/auth/`, `backend/src/app.js`, `backend/src/server.js`, và `frontend/src/shared/`, `frontend/src/App.jsx`, `frontend/src/modules/auth/`.
  - `backend/src/models/` đã **KHÓA CỨNG**, worker không tự ý sửa schema trừ khi báo Coordinator.
- **Worker 1 (`worker-m1-loans`)**: CHỈ sửa/tạo trong `backend/src/modules/m1-loans/` và `frontend/src/modules/m1-loans/`.
- **Worker 2 (`worker-m2-spaces`)**: CHỈ sửa/tạo trong `backend/src/modules/m2-spaces/` và `frontend/src/modules/m2-spaces/`.
- **Worker 3 (`worker-m3-digital`)**: CHỈ sửa/tạo trong `backend/src/modules/m3-digital/` và `frontend/src/modules/m3-digital/`.
- **Worker 4 (`worker-m4-rag-ai`)**: CHỈ sửa/tạo trong `backend/src/modules/m4-rag-ai/` và `frontend/src/modules/m4-rag-ai/`.
- **Worker 5 (`worker-m5-syllabus`)**: CHỈ sửa/tạo trong `backend/src/modules/m5-syllabus/`, `frontend/src/modules/m5-syllabus/`, và `backend/src/seeds/seed.js`.

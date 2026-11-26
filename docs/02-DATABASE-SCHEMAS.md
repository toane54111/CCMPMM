# Thiết kế Cơ sở Dữ liệu & Mongoose 8 Schemas — SmartLib AI

## 1. Sơ đồ Quan hệ Thực thể (ERD)
```mermaid
erDiagram
    User ||--o{ LoanTicket : borrows
    User ||--o{ BookReservation : holds
    User ||--o{ FineLedger : owes
    User ||--o{ SpaceBooking : hosts
    User ||--o{ ReadingProgress : tracks
    User ||--o{ AiReadingSession : chats
    User ||--o{ SyllabusAnalysis : uploads
    User ||--o{ Notification : receives

    BookTitle ||--o{ BookCopy : has_physical
    BookTitle ||--o{ BookReservation : reserved_for
    BookTitle ||--o| DigitalDocument : linked_digital

    BookCopy ||--o{ LoanItem : lent_as
    LoanTicket ||--|{ LoanItem : contains
    LoanItem ||--o{ FineLedger : generates

    StudySpace ||--o{ SpaceBooking : booked_in
    ShiftTemplate ||--o{ SpaceBooking : scheduled_at

    DigitalDocument ||--o{ DocumentChunk : split_into
    DigitalDocument ||--o{ AiChapterCache : summarized_in
    DigitalDocument ||--o{ ReadingProgress : read_by
    DigitalDocument ||--o{ AiReadingSession : queried_in
```

## 2. Nguyên tắc Kỹ thuật Khóa cứng trong `backend/src/models/`
1. **Unique Partial Indexes chống Race Condition trên cả Standalone lẫn Replica Set**:
   - `LoanItem`:
     - `{ bookCopyId: 1 }` (`unique: true`, `partialFilterExpression: { status: { $in: ['BORROWED', 'OVERDUE'] } }`) → 1 cuốn vật lý không bao giờ đang nằm trong 2 phiếu mượn cùng lúc.
     - `{ borrowerId: 1, bookTitleId: 1 }` (`unique: true`, `partialFilterExpression: { status: { $in: ['BORROWED', 'OVERDUE'] } }`) → 1 người không bao giờ mượn 2 bản sao cùng đầu sách tại cùng thời điểm.
   - `BookReservation`:
     - `{ userId: 1, bookTitleId: 1 }` (`unique: true`, `partialFilterExpression: { status: { $in: ['HOLDING', 'WAITLISTED'] } }`) → 1 người không đặt giữ/xếp hàng trùng 1 đầu sách.
   - `SpaceBooking`:
     - `{ spaceId: 1, bookingDate: 1, shiftId: 1 }` (`unique: true`, `partialFilterExpression: { status: { $in: ['CONFIRMED', 'CHECKED_IN'] } }`) → 1 chỗ không thể có 2 lịch trùng ca.
     - `{ participantIds: 1, bookingDate: 1, shiftId: 1 }` (`unique: true`, `partialFilterExpression: { status: { $in: ['CONFIRMED', 'CHECKED_IN'] } }`) → 1 người (dù là trưởng nhóm hay thành viên) không thể nằm trong 2 lịch trùng ca.
2. **Text Index An toàn Tiếng Việt**:
   - Tất cả `$text` index (`BookTitle`, `DigitalDocument`, `DocumentChunk`) khai báo `{ default_language: 'none', language_override: 'textSearchLang' }`.
3. **Hỗ trợ Standalone `withSafeTransaction`**:
   - Khi chạy trên MongoDB Standalone local (`hello.setName == null`), Mongoose không khởi tạo `session.withTransaction()`. Các service sử dụng `withSafeTransaction` kết hợp Atomic `findOneAndUpdate` để đảm bảo toàn vẹn dữ liệu ở tầng Storage Engine.

## 3. Danh sách 18 Locked Models
| STT | File Model | Collection | Module sở hữu ghi |
| :---: | :--- | :--- | :--- |
| 1 | `user.model.js` | `users` | Auth / M5 (Admin), M1/M2 (cập nhật nợ phạt & uy tín qua helper) |
| 2 | `systemPolicy.model.js` | `system_policies` | M5 (singleton key: `'DEFAULT_POLICY'`) |
| 3 | `bookTitle.model.js` | `book_titles` | M1 (CRUD), M5 (tăng `demandMissCount`) |
| 4 | `bookCopy.model.js` | `book_copies` | M1 |
| 5 | `bookReservation.model.js` | `book_reservations` | M1 |
| 6 | `loanTicket.model.js` | `loan_tickets` | M1 |
| 7 | `loanItem.model.js` | `loan_items` | M1 |
| 8 | `fineLedger.model.js` | `fine_ledgers` | M1 (ghi), M5 (thu tiền/miễn phạt) |
| 9 | `studySpace.model.js` | `study_spaces` | M2 |
| 10 | `shiftTemplate.model.js` | `shift_templates` | M2 |
| 11 | `spaceBooking.model.js` | `space_bookings` | M2 |
| 12 | `digitalDocument.model.js` | `digital_documents` | M3 (CRUD), M4 (cập nhật `chapters` & `ingestionStatus`) |
| 13 | `readingProgress.model.js` | `reading_progresses` | M3 |
| 14 | `documentChunk.model.js` | `document_chunks` | M4 |
| 15 | `aiChapterCache.model.js` | `ai_chapter_caches` | M4 |
| 16 | `aiReadingSession.model.js` | `ai_reading_sessions` | M4 |
| 17 | `syllabusAnalysis.model.js` | `syllabus_analyses` | M5 |
| 18 | `notification.model.js` | `notifications` | Shared NotificationService |

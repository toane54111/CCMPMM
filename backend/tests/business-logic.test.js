process.env.NODE_ENV = 'test';
process.env.MONGO_URI = 'mongodb://127.0.0.1:27017/smartlib_ck_test';
process.env.DEMO_FAST_TIMERS = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const mongoose = require('mongoose');
const { PDFDocument, StandardFonts } = require('pdf-lib');

const env = require('../src/config/env');
const { connectDB, disconnectDB, ensureDefaultPolicy } = require('../src/config/db');
const models = require('../src/models');
const app = require('../src/app');
const { generateStudentQrToken } = require('../src/shared/utils/qrToken');
const { computeReservationExpiry, formatLocalDate } = require('../src/shared/utils/datePolicy');
const { embedText } = require('../src/shared/services/aiProvider.service');
const { expireOverdueReservations, remindDueSoonLoans } = require('../src/modules/m1-loans/m1.cron');
const { runNoShowSweep } = require('../src/modules/m2-spaces/m2.service');
const { triggerDocumentIngestion } = require('../src/modules/m4-rag-ai');

const {
  User,
  SystemPolicy,
  BookTitle,
  BookCopy,
  BookReservation,
  LoanTicket,
  LoanItem,
  FineLedger,
  StudySpace,
  ShiftTemplate,
  SpaceBooking,
  DigitalDocument,
  ReadingProgress,
  Notification,
  AuditLog,
} = models;

const createdTestFiles = [];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function addDaysYmd(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return formatLocalDate(d);
}

async function loginAs(email, password) {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.body)}`);
  return res.body.data.token;
}

async function createSamplePdfBytes(pageLines = ['Sample Academic Library Page']) {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  for (const text of pageLines) {
    const page = pdfDoc.addPage([595, 842]);
    page.drawText(text, { x: 50, y: 760, size: 12, font });
  }
  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

async function createRomanOffsetOsPdf(filePath) {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const pages = [
    { footer: 'Page i', body: 'BIA GIAO TRINH HE DIEU HANH & KIEN TRUC MAY TINH' },
    { footer: 'Page ii', body: 'Loi cam on Khoa Cong nghe Thong tin.' },
    { footer: 'Page iii', body: 'Tom tat noi dung giao trinh He dieu hanh.' },
    { footer: 'Page iv', body: 'Muc luc: Chuong 1 Tien trinh... 1; Chuong 2 Deadlock & 2PL... 3' },
    { footer: 'Page v', body: 'Danh muc hinh ve va bang bieu he dieu hanh.' },
    { footer: 'Page vi', body: 'Ky hieu chuyen nganh PCB, 2PL, TLB.' },
    {
      footer: 'Page 1',
      body: 'Chuong 1: Quan ly Tien trinh. Process Control Block (PCB) luu trang thai tien trinh, Program Counter va thanh ghi CPU. Context Switch chuyen ngu canh giua cac tien trinh.',
    },
    {
      footer: 'Page 2',
      body: '1.2 Lap lich CPU: FCFS, Shortest Job First (SJF) va Round-Robin (RR) voi time quantum q.',
    },
    {
      footer: 'Page 3',
      body: 'Chuong 2: Dong bo hoa va Deadlock. Bon dieu kien Coffman gay Deadlock: Mutual Exclusion, Hold and Wait, No Preemption, Circular Wait.',
    },
    {
      footer: 'Page 4',
      body: '2.2 Two-Phase Locking (2PL) gom Growing Phase (chi xin khoa) va Shrinking Phase (chi nha khoa), dam bao tinh kha tuan tu xung dot.',
    },
    {
      footer: 'Page 5',
      body: 'Chuong 3: Bo nho ao (Virtual Memory), Page Fault va bang trang Page Table.',
    },
    {
      footer: 'Page 6',
      body: '3.2 Thay the trang LRU va Belady Anomaly trong FIFO.',
    },
  ];

  for (const p of pages) {
    const page = pdfDoc.addPage([595, 842]);
    page.drawText(p.body, { x: 50, y: 760, size: 11, font });
    page.drawText(p.footer, { x: 260, y: 36, size: 10, font });
  }

  const bytes = await pdfDoc.save();
  await fs.promises.writeFile(filePath, bytes);
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  return { fileSizeBytes: bytes.length, fileHashSha256: hash, pageCount: pages.length };
}

const ctx = {
  tokens: {},
  users: {},
  books: {},
  copies: {},
  spaces: {},
  shifts: {},
  docs: {},
};

test.before(async () => {
  await connectDB(process.env.MONGO_URI);
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(models).map((m) => m.syncIndexes()));
  await ensureDefaultPolicy();

  const passwordHash = await bcrypt.hash('Test@1234', 10);
  const userSpecs = [
    { key: 'admin', studentCode: 'ADMIN01', fullName: 'Quản trị Hệ thống', email: 'admin@test.edu', role: 'ADMIN' },
    { key: 'librarian', studentCode: 'LIB01', fullName: 'Thủ thư Kiểm thử', email: 'lib@test.edu', role: 'LIBRARIAN' },
    { key: 'lecturer', studentCode: 'GV001', fullName: 'Giảng viên Test', email: 'gv@test.edu', role: 'LECTURER' },
    { key: 'sv1', studentCode: 'SV001', fullName: 'Sinh viên Một', email: 'sv1@test.edu', role: 'STUDENT' },
    { key: 'sv2', studentCode: 'SV002', fullName: 'Sinh viên Hai', email: 'sv2@test.edu', role: 'STUDENT' },
    { key: 'sv3', studentCode: 'SV003', fullName: 'Sinh viên Ba', email: 'sv3@test.edu', role: 'STUDENT' },
    { key: 'sv4', studentCode: 'SV004', fullName: 'Sinh viên Bốn', email: 'sv4@test.edu', role: 'STUDENT' },
    { key: 'sv5', studentCode: 'SV005', fullName: 'Sinh viên Năm', email: 'sv5@test.edu', role: 'STUDENT' },
    { key: 'sv6', studentCode: 'SV006', fullName: 'Sinh viên Sáu', email: 'sv6@test.edu', role: 'STUDENT', reputationScore: 75 },
    { key: 'svSus', studentCode: 'SVSUS', fullName: 'Sinh viên Bị Khóa', email: 'svsus@test.edu', role: 'STUDENT', status: 'SUSPENDED' },
  ];

  for (const spec of userSpecs) {
    const u = await User.create({
      studentCode: spec.studentCode,
      fullName: spec.fullName,
      email: spec.email,
      passwordHash,
      role: spec.role,
      status: spec.status || 'ACTIVE',
      reputationScore: spec.reputationScore ?? 100,
      qrSecretSeed: crypto.randomBytes(16).toString('hex'),
    });
    ctx.users[spec.key] = u;
    if (spec.status !== 'SUSPENDED') {
      ctx.tokens[spec.key] = await loginAs(spec.email, 'Test@1234');
    }
  }

  // BookTitles & Copies
  const titleSpecs = [
    { key: 'osOut', isbn: '9786040001016', title: 'Giáo trình Hệ Điều Hành & Kiến trúc Máy tính', authors: ['PGS.TS. Nguyễn Văn An'], category: 'Hệ điều hành', keywords: ['Operating Systems', 'PCB', 'Deadlock', '2PL'] },
    { key: 'osSub', isbn: '9780133591620', title: 'Operating System Concepts (Silberschatz)', authors: ['Abraham Silberschatz'], category: 'Hệ điều hành', keywords: ['Process', 'CPU Scheduling', 'Deadlock'] },
    { key: 'cnpm', isbn: '9780132350884', title: 'Clean Code & Software Architecture', authors: ['Robert C. Martin'], category: 'Công nghệ phần mềm', keywords: ['SOLID', 'Clean Code', 'Architecture'] },
    { key: 'db', isbn: '9780321884497', title: 'Database Systems and Two-Phase Locking', authors: ['Ramez Elmasri'], category: 'Cơ sở dữ liệu', keywords: ['Database', 'SQL', 'ACID', '2PL'] },
    { key: 'net', isbn: '9780133594140', title: 'Computer Networking Top-Down Approach', authors: ['Kurose & Ross'], category: 'Mạng máy tính', keywords: ['TCP', 'HTTP', 'Network'] },
    { key: 'ai', isbn: '9780134610993', title: 'Artificial Intelligence & RAG Systems', authors: ['Stuart Russell'], category: 'Trí tuệ nhân tạo', keywords: ['AI', 'RAG', 'Search'] },
  ];

  for (let i = 0; i < titleSpecs.length; i += 1) {
    const spec = titleSpecs[i];
    const emb = await embedText(`${spec.title} ${spec.category} ${spec.keywords.join(' ')}`);
    const book = await BookTitle.create({
      isbn: spec.isbn,
      title: spec.title,
      authors: spec.authors,
      category: spec.category,
      keywords: spec.keywords,
      description: `Tài liệu chuyên ngành ${spec.category}: ${spec.title}`,
      defaultShelfLocation: { floor: 1, zone: 'Khu CNTT', rack: `Kệ 0${i + 1}`, shelf: 'Ngăn 1' },
      embedding: emb,
    });
    ctx.books[spec.key] = book;
  }

  // Copies for osOut: 1 BORROWED copy + 1 active LoanItem so earliestReturnDate & 0 availableCopies hold
  const osCopy = await BookCopy.create({
    bookTitleId: ctx.books.osOut._id,
    copyCode: 'TEST-OS-01',
    status: 'BORROWED',
    borrowType: 'CIRCULATING',
    price: 150000,
  });
  ctx.copies.osOut = osCopy;
  const ticketOs = await LoanTicket.create({
    ticketCode: 'LT-TEST-OS-01',
    borrowerId: ctx.users.sv5._id,
    issuedByLibrarianId: ctx.users.librarian._id,
    totalItems: 1,
  });
  await LoanItem.create({
    ticketId: ticketOs._id,
    borrowerId: ctx.users.sv5._id,
    bookTitleId: ctx.books.osOut._id,
    bookCopyId: osCopy._id,
    dueDate: new Date(Date.now() + 3 * 86400000),
    status: 'BORROWED',
  });
  await BookTitle.findByIdAndUpdate(ctx.books.osOut._id, { totalCopies: 1, availableCopies: 0 });

  // Copies for osSub (available substitute + T1 reservation + T5 waitlist)
  ctx.copies.osSub1 = await BookCopy.create({
    bookTitleId: ctx.books.osSub._id,
    copyCode: 'TEST-OSSUB-01',
    status: 'AVAILABLE',
    borrowType: 'CIRCULATING',
    price: 200000,
  });
  ctx.copies.osSub2 = await BookCopy.create({
    bookTitleId: ctx.books.osSub._id,
    copyCode: 'TEST-OSSUB-02',
    status: 'AVAILABLE',
    borrowType: 'CIRCULATING',
    price: 200000,
  });
  await BookTitle.findByIdAndUpdate(ctx.books.osSub._id, { totalCopies: 2, availableCopies: 2 });

  // Copies for cnpm (2 circulating + 1 REFERENCE_ONLY)
  ctx.copies.cnpm1 = await BookCopy.create({
    bookTitleId: ctx.books.cnpm._id,
    copyCode: 'TEST-CNPM-01',
    status: 'AVAILABLE',
    borrowType: 'CIRCULATING',
    price: 80000,
  });
  ctx.copies.cnpm2 = await BookCopy.create({
    bookTitleId: ctx.books.cnpm._id,
    copyCode: 'TEST-CNPM-02',
    status: 'AVAILABLE',
    borrowType: 'CIRCULATING',
    price: 80000,
  });
  ctx.copies.cnpmRef = await BookCopy.create({
    bookTitleId: ctx.books.cnpm._id,
    copyCode: 'TEST-CNPM-REF',
    status: 'AVAILABLE',
    borrowType: 'REFERENCE_ONLY',
    price: 80000,
  });
  await BookTitle.findByIdAndUpdate(ctx.books.cnpm._id, { totalCopies: 3, availableCopies: 2 });

  // Copies for db, net, ai
  ctx.copies.db1 = await BookCopy.create({
    bookTitleId: ctx.books.db._id,
    copyCode: 'TEST-DB-01',
    status: 'AVAILABLE',
    borrowType: 'CIRCULATING',
    price: 200000,
  });
  await BookTitle.findByIdAndUpdate(ctx.books.db._id, { totalCopies: 1, availableCopies: 1 });

  ctx.copies.net1 = await BookCopy.create({
    bookTitleId: ctx.books.net._id,
    copyCode: 'TEST-NET-01',
    status: 'AVAILABLE',
    borrowType: 'CIRCULATING',
    price: 150000,
  });
  await BookTitle.findByIdAndUpdate(ctx.books.net._id, { totalCopies: 1, availableCopies: 1 });

  ctx.copies.ai1 = await BookCopy.create({
    bookTitleId: ctx.books.ai._id,
    copyCode: 'TEST-AI-01',
    status: 'AVAILABLE',
    borrowType: 'CIRCULATING',
    price: 120000,
  });
  await BookTitle.findByIdAndUpdate(ctx.books.ai._id, { totalCopies: 1, availableCopies: 1 });

  // StudySpaces & Shifts
  ctx.spaces.seat1 = await StudySpace.create({
    code: 'T-G01',
    name: 'Ghế đơn T1-01',
    type: 'INDIVIDUAL_SEAT',
    floor: 1,
    zone: 'Yên tĩnh',
    minCapacity: 1,
    maxCapacity: 1,
  });
  ctx.spaces.seat2 = await StudySpace.create({
    code: 'T-G02',
    name: 'Ghế đơn T1-02',
    type: 'INDIVIDUAL_SEAT',
    floor: 1,
    zone: 'Yên tĩnh',
    minCapacity: 1,
    maxCapacity: 1,
  });
  ctx.spaces.room1 = await StudySpace.create({
    code: 'T-R301',
    name: 'Phòng nhóm R301',
    type: 'GROUP_ROOM',
    floor: 3,
    zone: 'Thảo luận',
    minCapacity: 3,
    maxCapacity: 8,
  });
  ctx.spaces.room2 = await StudySpace.create({
    code: 'T-R302',
    name: 'Phòng nhóm R302',
    type: 'GROUP_ROOM',
    floor: 3,
    zone: 'Thảo luận',
    minCapacity: 3,
    maxCapacity: 8,
  });

  const now = new Date();
  const activeStart = new Date(now.getTime() - 5 * 60000);
  const activeEnd = new Date(now.getTime() + 115 * 60000);
  // Keep activeStart/activeEnd safely on same day if near midnight
  const activeStartStr = activeStart.getDate() === now.getDate() ? `${pad2(activeStart.getHours())}:${pad2(activeStart.getMinutes())}` : '00:00';
  const activeEndStr = activeEnd.getDate() === now.getDate() ? `${pad2(activeEnd.getHours())}:${pad2(activeEnd.getMinutes())}` : '23:59';

  ctx.shifts.shift1 = await ShiftTemplate.create({
    shiftCode: 'SHIFT_1',
    name: 'Ca 1',
    startTime: '07:30',
    endTime: '09:30',
    order: 1,
  });
  ctx.shifts.shift2 = await ShiftTemplate.create({
    shiftCode: 'SHIFT_2',
    name: 'Ca 2',
    startTime: '09:45',
    endTime: '11:45',
    order: 2,
  });
  ctx.shifts.liveShift = await ShiftTemplate.create({
    shiftCode: 'SHIFT_LIVE',
    name: 'Ca Hiện Tại',
    startTime: activeStartStr,
    endTime: activeEndStr,
    order: 3,
  });

  // Seed 12-page Roman-offset OS PDF linked to osOut and ingest via M4
  await fs.promises.mkdir(env.storagePdfsDir, { recursive: true });
  const osPdfName = `test-os-roman-${Date.now()}.pdf`;
  const osPdfPath = path.join(env.storagePdfsDir, osPdfName);
  createdTestFiles.push(osPdfPath);
  const osPdfMeta = await createRomanOffsetOsPdf(osPdfPath);

  const osDoc = await DigitalDocument.create({
    title: 'Giáo trình Hệ Điều Hành & Kiến trúc Máy tính — Bản chuẩn',
    authors: ['PGS.TS. Nguyễn Văn An'],
    docType: 'TEXTBOOK',
    category: 'Hệ điều hành',
    publishYear: 2025,
    linkedBookTitleId: ctx.books.osOut._id,
    fileStorageKey: osPdfName,
    originalFileName: osPdfName,
    fileSizeBytes: osPdfMeta.fileSizeBytes,
    fileHashSha256: osPdfMeta.fileHashSha256,
    pageCount: osPdfMeta.pageCount,
    accessLevel: 'STREAM_ONLY',
    previewPageLimit: 10,
    uploadedById: ctx.users.librarian._id,
    embedding: await embedText('Giáo trình Hệ Điều Hành Kiến trúc Máy tính PCB Context Switch Deadlock Two-Phase Locking 2PL'),
  });
  await triggerDocumentIngestion(osDoc._id, { sync: true });
  ctx.docs.osDoc = await DigitalDocument.findById(osDoc._id).lean();
  assert.equal(ctx.docs.osDoc.ingestionStatus, 'READY');
});

test.after(async () => {
  for (const fp of createdTestFiles) {
    if (fs.existsSync(fp)) {
      await fs.promises.unlink(fp).catch(() => {});
    }
  }
  await mongoose.connection.dropDatabase().catch(() => {});
  await disconnectDB();
});

test('[T1] Online Reservation outside opening hours calculates next open morning expiry & cron releases expired holds', async () => {
  const todayStr = formatLocalDate(new Date());
  const defaultPolicy = await SystemPolicy.findOne({ key: 'DEFAULT_POLICY' }).lean();

  // Pure calculation check at 22:15 on an open weekday (Thu 2026-11-26)
  const nightHold = computeReservationExpiry(new Date('2026-11-26T22:15:00'), defaultPolicy);
  assert.equal(formatLocalDate(nightHold), '2026-11-27');
  assert.equal(nightHold.getHours(), 11);
  assert.equal(nightHold.getMinutes(), 30);

  // Mark today as a holiday via Admin Policy API so live POST /reservations runs outside open hours
  const policyRes = await request(app)
    .put('/api/v1/admin/policies')
    .set('Authorization', `Bearer ${ctx.tokens.admin}`)
    .send({ holidays: [{ date: todayStr, name: 'Test Holiday' }] });
  assert.equal(policyRes.status, 200);

  const resHold = await request(app)
    .post('/api/v1/reservations')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({ bookTitleId: String(ctx.books.osSub._id) });

  assert.equal(resHold.status, 201);
  assert.equal(resHold.body.data.reservation.status, 'HOLDING');
  const assignedCopyId = resHold.body.data.reservation.assignedCopyId;
  const expiresAt = new Date(resHold.body.data.reservation.expiresAt);
  assert.ok(formatLocalDate(expiresAt) > todayStr, 'Expiry must shift to next open day');
  assert.equal(expiresAt.getHours(), 11);
  assert.equal(expiresAt.getMinutes(), 30);

  const lockedCopy = await BookCopy.findById(assignedCopyId).lean();
  assert.equal(lockedCopy.status, 'RESERVED');

  // Force reservation expired and run M1 expiry cron
  await BookReservation.findByIdAndUpdate(resHold.body.data.reservation._id, {
    $set: { expiresAt: new Date(Date.now() - 60000) },
  });
  const cronOut = await expireOverdueReservations(new Date());
  assert.ok(cronOut.expiredCount >= 1);

  const afterRes = await BookReservation.findById(resHold.body.data.reservation._id).lean();
  const afterCopy = await BookCopy.findById(assignedCopyId).lean();
  assert.equal(afterRes.status, 'EXPIRED');
  assert.equal(afterCopy.status, 'AVAILABLE');

  // Restore holidays
  await request(app)
    .put('/api/v1/admin/policies')
    .set('Authorization', `Bearer ${ctx.tokens.admin}`)
    .send({ holidays: [] });
});

test('[T2] Pre-Loan Guards block duplicate BookTitle, REFERENCE_ONLY, quota exceeded, overdue borrower, fine exceeded, and suspended user', async () => {
  const sv1Qr = generateStudentQrToken(ctx.users.sv1);
  const svSusQr = generateStudentQrToken(ctx.users.svSus);

  // 1) Duplicate BookTitle in same basket
  const dupBasket = await request(app)
    .post('/api/v1/loans/checkout')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ studentQrToken: sv1Qr, copyCodes: ['TEST-CNPM-01', 'TEST-CNPM-02'] });
  assert.equal(dupBasket.status, 400);
  assert.equal(dupBasket.body.errorCode, 'DUPLICATE_BOOK_TITLE_IN_BASKET');

  // 2) REFERENCE_ONLY copy blocked
  const refBlock = await request(app)
    .post('/api/v1/loans/checkout')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ studentQrToken: sv1Qr, copyCodes: ['TEST-CNPM-REF'] });
  assert.equal(refBlock.status, 400);
  assert.equal(refBlock.body.errorCode, 'REFERENCE_ONLY_BOOK');

  // 3) Suspended user blocked
  const susBlock = await request(app)
    .post('/api/v1/loans/checkout')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ studentQrToken: svSusQr, copyCodes: ['TEST-CNPM-01'] });
  assert.equal(susBlock.status, 403);
  assert.equal(susBlock.body.errorCode, 'USER_SUSPENDED');

  // 4) Unpaid fine > maxUnpaidFineAllowed blocked
  await User.findByIdAndUpdate(ctx.users.sv1._id, { $set: { unpaidFineTotal: 90000 } });
  const fineBlock = await request(app)
    .post('/api/v1/loans/checkout')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ studentQrToken: sv1Qr, copyCodes: ['TEST-CNPM-01'] });
  assert.equal(fineBlock.status, 400);
  assert.equal(fineBlock.body.errorCode, 'UNPAID_FINE_EXCEEDED');
  await User.findByIdAndUpdate(ctx.users.sv1._id, { $set: { unpaidFineTotal: 0 } });

  // 5) Quota exceeded (temporarily set maxBorrowBooksStudent = 1, try 2 titles)
  await SystemPolicy.updateOne({ key: 'DEFAULT_POLICY' }, { $set: { maxBorrowBooksStudent: 1 } });
  const quotaBlock = await request(app)
    .post('/api/v1/loans/checkout')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ studentQrToken: sv1Qr, copyCodes: ['TEST-CNPM-01', 'TEST-DB-01'] });
  assert.equal(quotaBlock.status, 400);
  assert.equal(quotaBlock.body.errorCode, 'BORROW_LIMIT_EXCEEDED');
  await SystemPolicy.updateOne({ key: 'DEFAULT_POLICY' }, { $set: { maxBorrowBooksStudent: 5 } });

  // 6) Borrower already has an OVERDUE LoanItem -> blocked (sv5 check)
  const sv5Qr = generateStudentQrToken(ctx.users.sv5);
  await LoanItem.updateOne({ borrowerId: ctx.users.sv5._id, status: 'BORROWED' }, { $set: { status: 'OVERDUE' } });
  const overdueBlock = await request(app)
    .post('/api/v1/loans/checkout')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ studentQrToken: sv5Qr, copyCodes: ['TEST-CNPM-01'] });
  assert.equal(overdueBlock.status, 400);
  assert.equal(overdueBlock.body.errorCode, 'HAS_OVERDUE_LOANS');
  await LoanItem.updateOne({ borrowerId: ctx.users.sv5._id, status: 'OVERDUE' }, { $set: { status: 'BORROWED' } });
});

test('[T3] Dynamic 60s Student QR works when fresh and rejects forged or expired (>60s) tokens with QR_EXPIRED', async () => {
  const qrRes = await request(app)
    .get('/api/v1/auth/qr-token')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(qrRes.status, 200);
  const freshToken = qrRes.body.data.token;

  const previewOk = await request(app)
    .post('/api/v1/loans/preview-student-qr')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ studentQrToken: freshToken });
  assert.equal(previewOk.status, 200);
  assert.equal(previewOk.body.data.user.studentCode, 'SV001');

  const expiredToken = jwt.sign(
    { uid: String(ctx.users.sv1._id), studentCode: 'SV001', nonce: 'old' },
    env.qrHmacSecret,
    { algorithm: 'HS256', expiresIn: -10 }
  );
  const expiredRes = await request(app)
    .post('/api/v1/loans/preview-student-qr')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ studentQrToken: expiredToken });
  assert.equal(expiredRes.status, 400);
  assert.equal(expiredRes.body.errorCode, 'QR_EXPIRED');

  const forgedRes = await request(app)
    .post('/api/v1/loans/preview-student-qr')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ studentQrToken: 'tampered.invalid.token' });
  assert.equal(forgedRes.status, 400);
  assert.equal(forgedRes.body.errorCode, 'QR_EXPIRED');
});

test('[T4] Partial return without student QR + holiday/Sunday-skipped fine + fineCapPercent cap + FineLedger & VietQR unblock', async () => {
  const sv2Qr = generateStudentQrToken(ctx.users.sv2);
  const checkoutRes = await request(app)
    .post('/api/v1/loans/checkout')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({
      studentQrToken: sv2Qr,
      copyCodes: ['TEST-CNPM-01', 'TEST-DB-01', 'TEST-NET-01'],
    });
  assert.equal(checkoutRes.status, 201);
  assert.equal(checkoutRes.body.data.items.length, 3);

  // Set finePerDay=10000, fineCapPercent=50, maxUnpaidFineAllowed=20000, and mark yesterday as a holiday
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = formatLocalDate(yesterday);
  await SystemPolicy.updateOne(
    { key: 'DEFAULT_POLICY' },
    {
      $set: {
        finePerDay: 10000,
        fineCapPercent: 50,
        maxUnpaidFineAllowed: 20000,
        holidays: [{ date: yesterdayStr, name: 'Mid-Overdue Holiday' }],
      },
    }
  );

  // Backdate TEST-CNPM-01 (price 80,000 -> 50% cap = 40,000) by 12 days (raw overdue >= 90,000 -> capped at 40,000)
  const twelveDaysAgo = new Date();
  twelveDaysAgo.setDate(twelveDaysAgo.getDate() - 12);
  await LoanItem.updateOne(
    { bookCopyId: ctx.copies.cnpm1._id, status: 'BORROWED' },
    { $set: { dueDate: twelveDaysAgo } }
  );

  // Partial return ONLY TEST-CNPM-01 without student QR
  const ret1 = await request(app)
    .post('/api/v1/loans/return-copy')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ copyCode: 'TEST-CNPM-01', conditionIn: 'GOOD' });
  assert.equal(ret1.status, 200);
  assert.equal(ret1.body.data.loanItem.status, 'RETURNED');
  assert.equal(ret1.body.data.copy.status, 'AVAILABLE');
  assert.equal(ret1.body.data.overdueFine, 40000, 'Overdue fine must be capped at 50% of 80,000đ');

  // Verify TEST-NET-01 is still BORROWED on the same ticket
  const stillOpen = await LoanItem.findOne({ bookCopyId: ctx.copies.net1._id, status: 'BORROWED' }).lean();
  assert.ok(stillOpen);

  // Verify fine ledger UNPAID & sv2 blocked from new checkout
  const fineId = ret1.body.data.finesCreated[0]._id;
  const blockedCheckout = await request(app)
    .post('/api/v1/loans/checkout')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ studentQrToken: generateStudentQrToken(ctx.users.sv2), copyCodes: ['TEST-AI-01'] });
  assert.equal(blockedCheckout.status, 400);
  assert.equal(blockedCheckout.body.errorCode, 'UNPAID_FINE_EXCEEDED');

  // Also test exact holiday + Sunday exclusion on TEST-DB-01: due 4 days ago, containing yesterday (holiday) and any Sunday
  const fourDaysAgo = new Date();
  fourDaysAgo.setDate(fourDaysAgo.getDate() - 4);
  // Count expected open days using Sunday & yesterday holiday
  let expectedOpen = 0;
  for (let i = 3; i >= 0; i -= 1) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const ymd = formatLocalDate(d);
    if (d.getDay() !== 0 && ymd !== yesterdayStr) expectedOpen += 1;
  }
  await LoanItem.updateOne(
    { bookCopyId: ctx.copies.db1._id, status: 'BORROWED' },
    { $set: { dueDate: fourDaysAgo } }
  );
  const ret2 = await request(app)
    .post('/api/v1/loans/return-copy')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ copyCode: 'TEST-DB-01', conditionIn: 'GOOD' });
  assert.equal(ret2.status, 200);
  assert.equal(ret2.body.data.overdueDays, expectedOpen);
  assert.equal(ret2.body.data.overdueFine, expectedOpen * 10000);

  // Pay both fines via VietQR mock -> sv2 unblocked -> checkout TEST-AI-01 succeeds
  const pay1 = await request(app)
    .post(`/api/v1/fines/${fineId}/pay-vietqr-mock`)
    .set('Authorization', `Bearer ${ctx.tokens.sv2}`)
    .send({});
  assert.equal(pay1.status, 200);
  if (ret2.body.data.finesCreated[0]?._id) {
    await request(app)
      .post(`/api/v1/fines/${ret2.body.data.finesCreated[0]._id}/pay-vietqr-mock`)
      .set('Authorization', `Bearer ${ctx.tokens.sv2}`)
      .send({});
  }

  const unblockedCheckout = await request(app)
    .post('/api/v1/loans/checkout')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ studentQrToken: generateStudentQrToken(ctx.users.sv2), copyCodes: ['TEST-AI-01'] });
  assert.equal(unblockedCheckout.status, 201);

  // Clean up returns & reset policy
  await request(app)
    .post('/api/v1/loans/return-copy')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ copyCode: 'TEST-NET-01', conditionIn: 'GOOD' });
  await request(app)
    .post('/api/v1/loans/return-copy')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ copyCode: 'TEST-AI-01', conditionIn: 'GOOD' });
  await SystemPolicy.updateOne(
    { key: 'DEFAULT_POLICY' },
    { $set: { finePerDay: 5000, fineCapPercent: 100, maxUnpaidFineAllowed: 50000, holidays: [] } }
  );
});

test('[T5] Loan renewal succeeds normally and is blocked on maxRenewals, overdue, or active WAITLISTED reservation', async () => {
  await SystemPolicy.updateOne({ key: 'DEFAULT_POLICY' }, { $set: { maxRenewals: 1 } });

  const sv3Qr = generateStudentQrToken(ctx.users.sv3);
  const coRes = await request(app)
    .post('/api/v1/loans/checkout')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ studentQrToken: sv3Qr, copyCodes: ['TEST-DB-01'] });
  assert.equal(coRes.status, 201);
  const dbItemId = coRes.body.data.items[0]._id;

  // 1) Valid renewal
  const renew1 = await request(app)
    .post(`/api/v1/loans/items/${dbItemId}/renew`)
    .set('Authorization', `Bearer ${ctx.tokens.sv3}`);
  assert.equal(renew1.status, 200);
  assert.equal(renew1.body.data.renewalCount, 1);

  // 2) Exceed maxRenewals
  const renew2 = await request(app)
    .post(`/api/v1/loans/items/${dbItemId}/renew`)
    .set('Authorization', `Bearer ${ctx.tokens.sv3}`);
  assert.equal(renew2.status, 400);
  assert.equal(renew2.body.errorCode, 'MAX_RENEWALS_REACHED');

  // 3) Raise maxRenewals to 3, then have sv4 WAITLIST db -> blocked by WAITLIST_EXISTS_CANNOT_RENEW
  await SystemPolicy.updateOne({ key: 'DEFAULT_POLICY' }, { $set: { maxRenewals: 3 } });
  const waitRes = await request(app)
    .post('/api/v1/reservations')
    .set('Authorization', `Bearer ${ctx.tokens.sv4}`)
    .send({ bookTitleId: String(ctx.books.db._id) });
  assert.equal(waitRes.status, 201);
  assert.equal(waitRes.body.data.reservation.status, 'WAITLISTED');

  const renewBlockedByWaitlist = await request(app)
    .post(`/api/v1/loans/items/${dbItemId}/renew`)
    .set('Authorization', `Bearer ${ctx.tokens.sv3}`);
  assert.equal(renewBlockedByWaitlist.status, 409);
  assert.equal(renewBlockedByWaitlist.body.errorCode, 'WAITLIST_EXISTS_CANNOT_RENEW');

  // Cancel sv4 waitlist, set dueDate in the past -> blocked by CANNOT_RENEW_OVERDUE
  await request(app)
    .delete(`/api/v1/reservations/${waitRes.body.data.reservation._id}`)
    .set('Authorization', `Bearer ${ctx.tokens.sv4}`);
  await LoanItem.findByIdAndUpdate(dbItemId, { $set: { dueDate: new Date(Date.now() - 86400000) } });

  const renewBlockedOverdue = await request(app)
    .post(`/api/v1/loans/items/${dbItemId}/renew`)
    .set('Authorization', `Bearer ${ctx.tokens.sv3}`);
  assert.equal(renewBlockedOverdue.status, 400);
  assert.equal(renewBlockedOverdue.body.errorCode, 'CANNOT_RENEW_OVERDUE');

  // Clean up
  await LoanItem.findByIdAndUpdate(dbItemId, { $set: { dueDate: new Date(Date.now() + 86400000) } });
  await request(app)
    .post('/api/v1/loans/return-copy')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ copyCode: 'TEST-DB-01', conditionIn: 'GOOD' });
  await SystemPolicy.updateOne({ key: 'DEFAULT_POLICY' }, { $set: { maxRenewals: 2 } });
});

test('[T6] Race Condition (Promise.all x5) allows exactly 1 winner (201) and 4 conflicts (409) for both SpaceBooking and LoanCheckout', async () => {
  const tomorrowStr = addDaysYmd(1);
  const contenders = ['sv1', 'sv2', 'sv3', 'sv4', 'sv5'];

  // Part A: 5 simultaneous requests for the exact same seat + date + shift
  const bookingResponses = await Promise.all(
    contenders.map((key) =>
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${ctx.tokens[key]}`)
        .send({
          spaceId: String(ctx.spaces.seat1._id),
          bookingDate: tomorrowStr,
          shiftId: String(ctx.shifts.shift1._id),
          purpose: 'Race condition seat test',
        })
    )
  );
  const bookingStatuses = bookingResponses.map((r) => r.status).sort((a, b) => a - b);
  assert.deepEqual(bookingStatuses, [201, 409, 409, 409, 409]);

  // Clean up the winning booking
  const winnerBooking = bookingResponses.find((r) => r.status === 201);
  await SpaceBooking.deleteOne({ _id: winnerBooking.body.data._id });

  // Part B: 5 simultaneous checkouts for the exact same physical copy TEST-AI-01
  const checkoutResponses = await Promise.all(
    contenders.map((key) =>
      request(app)
        .post('/api/v1/loans/checkout')
        .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
        .send({
          studentQrToken: generateStudentQrToken(ctx.users[key]),
          copyCodes: ['TEST-AI-01'],
        })
    )
  );
  const checkoutStatuses = checkoutResponses.map((r) => r.status).sort((a, b) => a - b);
  assert.deepEqual(checkoutStatuses, [201, 409, 409, 409, 409]);

  const activeAiLoans = await LoanItem.countDocuments({
    bookCopyId: ctx.copies.ai1._id,
    status: { $in: ['BORROWED', 'OVERDUE'] },
  });
  assert.equal(activeAiLoans, 1);

  // Return TEST-AI-01 cleanly
  await request(app)
    .post('/api/v1/loans/return-copy')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ copyCode: 'TEST-AI-01', conditionIn: 'GOOD' });
});

test('[T7] Cross-Space Participant Overlap (participantIds Multikey Index) blocks invited member booked elsewhere in same shift', async () => {
  const dayAfterStr = addDaysYmd(2);

  // SV1 books individual seat in shift2
  const seatBook = await request(app)
    .post('/api/v1/bookings')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({
      spaceId: String(ctx.spaces.seat1._id),
      bookingDate: dayAfterStr,
      shiftId: String(ctx.shifts.shift2._id),
      purpose: 'Individual seat booking',
    });
  assert.equal(seatBook.status, 201);

  // SV2 tries to invite SV1 (plus SV3) to Group Room in the exact same shift2 -> 409 PARTICIPANT_SHIFT_CONFLICT
  const groupOverlap = await request(app)
    .post('/api/v1/bookings')
    .set('Authorization', `Bearer ${ctx.tokens.sv2}`)
    .send({
      spaceId: String(ctx.spaces.room1._id),
      bookingDate: dayAfterStr,
      shiftId: String(ctx.shifts.shift2._id),
      memberStudentCodes: ['SV001', 'SV003'],
      purpose: 'Group overlap test',
    });
  assert.equal(groupOverlap.status, 409);
  assert.equal(groupOverlap.body.errorCode, 'PARTICIPANT_SHIFT_CONFLICT');

  await SpaceBooking.deleteOne({ _id: seatBook.body.data._id });
});

test('[T8] Group Room requires 2 distinct QR check-ins & real NO_SHOW cron (-15 rep < 70) triggers 7-day booking ban', async () => {
  const todayStr = formatLocalDate(new Date());

  // 1) Book Group Room on liveShift (now is inside shift window)
  const groupBook = await request(app)
    .post('/api/v1/bookings')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({
      spaceId: String(ctx.spaces.room1._id),
      bookingDate: todayStr,
      shiftId: String(ctx.shifts.liveShift._id),
      memberStudentCodes: ['SV002', 'SV003'],
      purpose: 'Group check-in test',
    });
  assert.equal(groupBook.status, 201);
  const bookingId = groupBook.body.data._id;

  // First member check-in (sv1) -> PARTIAL (still CONFIRMED)
  const c1 = await request(app)
    .post(`/api/v1/bookings/${bookingId}/checkin-qr`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ studentQrToken: generateStudentQrToken(ctx.users.sv1) });
  assert.equal(c1.status, 200);
  assert.equal(c1.body.data.checkedInCount, 1);
  assert.equal(c1.body.data.isFullyCheckedIn, false);
  assert.equal(c1.body.data.booking.status, 'CONFIRMED');

  // Same user scanning twice is rejected
  const cDup = await request(app)
    .post(`/api/v1/bookings/${bookingId}/checkin-qr`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ studentQrToken: generateStudentQrToken(ctx.users.sv1) });
  assert.equal(cDup.status, 400);
  assert.equal(cDup.body.errorCode, 'DUPLICATE_CHECKIN_PARTICIPANT');

  // Second distinct member check-in (sv2) -> CHECKED_IN
  const c2 = await request(app)
    .post(`/api/v1/bookings/${bookingId}/checkin-qr`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ studentQrToken: generateStudentQrToken(ctx.users.sv2) });
  assert.equal(c2.status, 200);
  assert.equal(c2.body.data.checkedInCount, 2);
  assert.equal(c2.body.data.isFullyCheckedIn, true);
  assert.equal(c2.body.data.booking.status, 'CHECKED_IN');

  // 2) Create an expired CONFIRMED booking for sv6 (reputationScore: 75) on yesterday's shift1 and run real NO_SHOW sweep
  const yesterdayStr = addDaysYmd(-1);
  const expiredBooking = await SpaceBooking.create({
    spaceId: ctx.spaces.seat2._id,
    bookingDate: yesterdayStr,
    shiftId: ctx.shifts.shift1._id,
    hostUserId: ctx.users.sv6._id,
    memberUserIds: [],
    purpose: 'No-show test',
    status: 'CONFIRMED',
  });

  const sweepRes = await runNoShowSweep();
  assert.ok(sweepRes.noShowCount >= 1);

  const afterSweepBooking = await SpaceBooking.findById(expiredBooking._id).lean();
  assert.equal(afterSweepBooking.status, 'NO_SHOW');

  const sv6After = await User.findById(ctx.users.sv6._id).lean();
  assert.equal(sv6After.reputationScore, 60); // 75 - 15
  assert.ok(sv6After.bookingBanUntil && new Date(sv6After.bookingBanUntil) > new Date());

  // Attempt new booking while banned -> 403 BOOKING_BANNED
  const bannedAttempt = await request(app)
    .post('/api/v1/bookings')
    .set('Authorization', `Bearer ${ctx.tokens.sv6}`)
    .send({
      spaceId: String(ctx.spaces.seat2._id),
      bookingDate: addDaysYmd(1),
      shiftId: String(ctx.shifts.shift2._id),
      purpose: 'Should fail banned',
    });
  assert.equal(bannedAttempt.status, 403);
  assert.equal(bannedAttempt.body.errorCode, 'BOOKING_BANNED');

  await SpaceBooking.deleteOne({ _id: bookingId });
});

test('[T9] Emergency Maintenance triggers Auto-Relocate to equivalent free space and creates SPACE_RELOCATED notification', async () => {
  const futureDate = addDaysYmd(3);
  const bookRes = await request(app)
    .post('/api/v1/bookings')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({
      spaceId: String(ctx.spaces.room1._id),
      bookingDate: futureDate,
      shiftId: String(ctx.shifts.shift1._id),
      memberStudentCodes: ['SV002', 'SV003'],
      purpose: 'Auto relocate test',
    });
  assert.equal(bookRes.status, 201);
  const bookingId = bookRes.body.data._id;

  const maintRes = await request(app)
    .patch(`/api/v1/spaces/${ctx.spaces.room1._id}/maintenance`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ status: 'MAINTENANCE', maintenanceReason: 'Hỏng điều hòa' });
  assert.equal(maintRes.status, 200);
  assert.equal(maintRes.body.data.relocatedCount, 1);

  const relocatedBooking = await SpaceBooking.findById(bookingId).lean();
  assert.equal(String(relocatedBooking.spaceId), String(ctx.spaces.room2._id));
  assert.equal(String(relocatedBooking.relocatedFromSpaceId), String(ctx.spaces.room1._id));
  assert.equal(relocatedBooking.status, 'CONFIRMED');

  const notif = await Notification.findOne({
    userId: ctx.users.sv1._id,
    type: 'SPACE_RELOCATED',
  }).lean();
  assert.ok(notif, 'Expected SPACE_RELOCATED notification for participant');

  // Restore room1 ACTIVE & clean up booking
  await request(app)
    .patch(`/api/v1/spaces/${ctx.spaces.room1._id}/maintenance`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ status: 'ACTIVE' });
  await SpaceBooking.deleteOne({ _id: bookingId });
});

function collectBinaryBody(res, cb) {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

test('[T10] Digital Document serves watermarked page images only (no PDF stream/download), enforces preview page limit, and blocks SHA-256 duplicates', async () => {
  const pages12 = Array.from({ length: 12 }, (_, i) => `Digital Security Test Page ${i + 1}`);
  const pdfBuffer = await createSamplePdfBytes(pages12);

  // Upload PUBLIC_PREVIEW (previewPageLimit: 4)
  const up1 = await request(app)
    .post('/api/v1/digital-docs')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .field('title', 'Tài liệu Bảo mật PDF 12 Trang')
    .field('category', 'An toàn thông tin')
    .field('docType', 'LECTURE_NOTES')
    .field('accessLevel', 'PUBLIC_PREVIEW')
    .field('previewPageLimit', '4')
    .attach('file', pdfBuffer, 'security-12p.pdf');

  assert.equal(up1.status, 201);
  const uploadedDocId = up1.body.data._id;
  createdTestFiles.push(path.join(env.storagePdfsDir, up1.body.data.fileStorageKey));

  // Raw PDF stream/download endpoints are removed
  const streamRemoved = await request(app).get(`/api/v1/digital-docs/${uploadedDocId}/stream`);
  assert.equal(streamRemoved.status, 404);

  const downloadRemoved = await request(app)
    .get(`/api/v1/digital-docs/${uploadedDocId}/download`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(downloadRemoved.status, 404);

  // Unauthenticated preview page 1 returns a watermarked JPEG page image
  const previewPage1 = await request(app)
    .get(`/api/v1/digital-docs/${uploadedDocId}/pages/1`)
    .buffer(true)
    .parse(collectBinaryBody);
  assert.equal(previewPage1.status, 200);
  assert.ok(
    String(previewPage1.headers['content-type']).startsWith('image/jpeg'),
    `Expected image/jpeg, got ${previewPage1.headers['content-type']}`
  );
  assert.equal(previewPage1.headers['x-preview-mode'], 'true');
  assert.equal(previewPage1.headers['x-preview-page-limit'], '4');
  assert.ok(previewPage1.body.length > 1000, 'Expected non-empty JPEG page image');
  assert.equal(previewPage1.body[0], 0xff);
  assert.equal(previewPage1.body[1], 0xd8);

  // Page beyond preview limit is blocked
  const previewPage5 = await request(app).get(
    `/api/v1/digital-docs/${uploadedDocId}/pages/5`
  );
  assert.equal(previewPage5.status, 403);
  assert.equal(previewPage5.body.errorCode, 'PREVIEW_PAGE_LIMIT');

  // Transparent selectable text layout endpoint mirrors access & preview limits
  const previewText1 = await request(app).get(
    `/api/v1/digital-docs/${uploadedDocId}/pages/1/text`
  );
  assert.equal(previewText1.status, 200);
  assert.ok(Array.isArray(previewText1.body.data.items) && previewText1.body.data.items.length > 0);
  assert.ok(previewText1.body.data.baseWidth > 0);

  const previewText5 = await request(app).get(
    `/api/v1/digital-docs/${uploadedDocId}/pages/5/text`
  );
  assert.equal(previewText5.status, 403);
  assert.equal(previewText5.body.errorCode, 'PREVIEW_PAGE_LIMIT');

  // Duplicate SHA-256 upload blocked with 409 DUPLICATE_FILE
  const upDup = await request(app)
    .post('/api/v1/digital-docs')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .field('title', 'Bản trùng SHA-256')
    .field('category', 'An toàn thông tin')
    .attach('file', pdfBuffer, 'duplicate.pdf');
  assert.equal(upDup.status, 409);
  assert.equal(upDup.body.errorCode, 'DUPLICATE_FILE');

  // STREAM_ONLY doc blocks unauthenticated page access with 401
  const pageUnauth = await request(app).get(
    `/api/v1/digital-docs/${ctx.docs.osDoc._id}/pages/1`
  );
  assert.equal(pageUnauth.status, 401);

  // Authenticated reader receives only a JPEG page image (never application/pdf)
  const authPage = await request(app)
    .get(`/api/v1/digital-docs/${ctx.docs.osDoc._id}/pages/1`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .buffer(true)
    .parse(collectBinaryBody);
  assert.equal(authPage.status, 200);
  assert.ok(
    String(authPage.headers['content-type']).startsWith('image/jpeg'),
    `Expected image/jpeg for STREAM_ONLY, got ${authPage.headers['content-type']}`
  );
  assert.notEqual(String(authPage.headers['content-type']), 'application/pdf');
  assert.ok(authPage.body.length > 1000, 'Expected non-empty JPEG page image');

  // Direct PDF stream/download endpoints remain unavailable for STREAM_ONLY docs
  const streamOnlyRemoved = await request(app)
    .get(`/api/v1/digital-docs/${ctx.docs.osDoc._id}/download`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(streamOnlyRemoved.status, 404);

  // Student personal upload -> private document only visible/readable by owner
  const privatePdf = await createSamplePdfBytes(['Student Private Upload Page']);
  const privateUp = await request(app)
    .post('/api/v1/digital-docs')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .field('title', 'Tài liệu cá nhân của SV1')
    .field('category', 'Ghi chú cá nhân')
    .field('docType', 'LECTURE_NOTES')
    .attach('file', privatePdf, 'sv1-private.pdf');
  assert.equal(privateUp.status, 201, `Private upload failed: ${JSON.stringify(privateUp.body)}`);
  const privateDocId = privateUp.body.data._id;
  assert.equal(privateUp.body.data.isPrivate, true);
  createdTestFiles.push(path.join(env.storagePdfsDir, privateUp.body.data.fileStorageKey));

  const ownerPage = await request(app)
    .get(`/api/v1/digital-docs/${privateDocId}/pages/1`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .buffer(true)
    .parse(collectBinaryBody);
  assert.equal(ownerPage.status, 200);

  const otherPage = await request(app)
    .get(`/api/v1/digital-docs/${privateDocId}/pages/1`)
    .set('Authorization', `Bearer ${ctx.tokens.sv2}`);
  assert.equal(otherPage.status, 403);
  assert.equal(otherPage.body.errorCode, 'DOC_PRIVATE');

  const otherList = await request(app)
    .get('/api/v1/digital-docs')
    .set('Authorization', `Bearer ${ctx.tokens.sv2}`);
  assert.ok(
    !(otherList.body.data.items || []).some((d) => String(d._id) === String(privateDocId)),
    'Private document must not appear in another student library list'
  );

  fs.rmSync(path.join(env.storagePagesDir, String(privateDocId)), { recursive: true, force: true });

  // Wait briefly for async ingestion on uploadedDocId before test ends so no background timer hangs
  for (let i = 0; i < 20; i += 1) {
    const d = await DigitalDocument.findById(uploadedDocId).select('ingestionStatus').lean();
    if (d && ['READY', 'FAILED'].includes(d.ingestionStatus)) break;
    await new Promise((r) => setTimeout(r, 150));
  }

  fs.rmSync(path.join(env.storagePagesDir, String(uploadedDocId)), { recursive: true, force: true });
});

test('[T11] AI RAG cites exact physical pdfPageNumber (7 for Printed Page 1 after 6 Roman pages) and refuses out-of-scope queries', async () => {
  // Printed Page 1 = PDF Page 7 (Process Control Block PCB & Context Switch)
  const askRes = await request(app)
    .post(`/api/v1/ai-reader/${ctx.docs.osDoc._id}/ask`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({ question: 'Process Control Block (PCB) và Context Switch hoạt động như thế nào?' });

  assert.equal(askRes.status, 200);
  assert.equal(askRes.body.data.isAnsweredInBook, true);
  assert.ok(Array.isArray(askRes.body.data.citations) && askRes.body.data.citations.length > 0);
  assert.ok(
    askRes.body.data.citations.some((c) => c.pdfPageNumber === 7),
    `Expected citation on physical pdfPageNumber=7, got ${JSON.stringify(askRes.body.data.citations)}`
  );

  // Out-of-scope query must be rejected cleanly with zero citations
  const oosRes = await request(app)
    .post(`/api/v1/ai-reader/${ctx.docs.osDoc._id}/ask`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({ question: 'Hướng dẫn chi tiết cách nấu phở bò truyền thống Hà Nội?' });
  assert.equal(oosRes.status, 200);
  assert.equal(oosRes.body.data.isAnsweredInBook, false);
  assert.deepEqual(oosRes.body.data.citations, []);
});

test('[T12] AI Syllabus Matcher returns IN_STOCK shelf, OUT_OF_STOCK earliestReturn + PDF + substitutes + demandMissCount, and Dynamic Policy takes immediate effect', async () => {
  const beforeBook = await BookTitle.findById(ctx.books.osOut._id).lean();
  const prevMissCount = beforeBook.demandMissCount || 0;

  const syllabusText = [
    'Mã học phần: IT301',
    'Tên môn học: Hệ điều hành & Công nghệ Phần mềm',
    'Tài liệu tham khảo:',
    `1. ${ctx.books.osOut.title} - PGS.TS. Nguyễn Văn An (ISBN: ${ctx.books.osOut.isbn})`,
    `2. ${ctx.books.cnpm.title} - Robert C. Martin (ISBN: ${ctx.books.cnpm.isbn})`,
    'Kế hoạch giảng dạy:',
    'Tuần 1: Quản lý Tiến trình, PCB và lập lịch CPU',
    'Tuần 2: Clean Code và SOLID Software Architecture',
    'Tuần 3: Nghệ thuật gốm sứ Raku và kỹ thuật men cổ truyền Kyoto Nhật Bản',
  ].join('\n');

  const sylRes = await request(app)
    .post('/api/v1/syllabus/analyze')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({ syllabusText, courseCode: 'IT301', courseName: 'Hệ điều hành & CNPM' });

  assert.equal(sylRes.status, 201);
  const recs = sylRes.body.data.matchedRecommendations;
  const unmatched = sylRes.body.data.unmatchedTopics;

  const outItem = recs.find((r) => String(r.bookTitleId) === String(ctx.books.osOut._id));
  const inItem = recs.find((r) => String(r.bookTitleId) === String(ctx.books.cnpm._id));

  assert.ok(outItem, 'Expected out-of-stock OS book in recommendations');
  assert.equal(outItem.availabilityStatus, 'OUT_OF_STOCK');
  assert.ok(outItem.earliestReturnDate, 'Expected earliestReturnDate on OUT_OF_STOCK book');
  assert.equal(String(outItem.digitalDocumentId), String(ctx.docs.osDoc._id));
  assert.ok(Array.isArray(outItem.substituteBooks) && outItem.substituteBooks.length > 0, 'Expected substituteBooks');

  assert.ok(inItem, 'Expected in-stock CNPM book in recommendations');
  assert.equal(inItem.availabilityStatus, 'IN_STOCK');
  assert.ok(inItem.shelfLocationLabel && inItem.shelfLocationLabel.length > 0);

  assert.ok(unmatched.length >= 1, 'Expected unmatched topic recorded for missing Kyoto pottery topic');
  const afterBook = await BookTitle.findById(ctx.books.osOut._id).lean();
  assert.equal(afterBook.demandMissCount, prevMissCount + 1);

  // Dynamic SystemPolicy: Admin lowers maxBorrowBooksStudent to 1 -> immediate enforcement on next checkout
  const polUpd = await request(app)
    .put('/api/v1/admin/policies')
    .set('Authorization', `Bearer ${ctx.tokens.admin}`)
    .send({ maxBorrowBooksStudent: 1 });
  assert.equal(polUpd.status, 200);
  assert.equal(polUpd.body.data.maxBorrowBooksStudent, 1);

  const coBlocked = await request(app)
    .post('/api/v1/loans/checkout')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({
      studentQrToken: generateStudentQrToken(ctx.users.sv4),
      copyCodes: ['TEST-CNPM-01', 'TEST-DB-01'],
    });
  assert.equal(coBlocked.status, 400);
  assert.equal(coBlocked.body.errorCode, 'BORROW_LIMIT_EXCEEDED');
});

test('[T13] M3 Metadata, Non-destructive Versioning, Revocation/Expiry ACL & AuditLog', async () => {
  const v1Buf = await createSamplePdfBytes([
    'Operating Systems Notes Page 1',
    'Process scheduling overview',
    'Memory management overview',
  ]);
  const v2Buf = await createSamplePdfBytes([
    'Operating Systems Notes v2 Page 1',
    'Updated Process Control Block PCB and Context Switch',
    'Updated Deadlock prevention',
    'Updated Virtual Memory',
  ]);

  // 1) Upload v1 with rich metadata
  const upV1 = await request(app)
    .post('/api/v1/digital-docs')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .field('title', 'Bài giảng Hệ điều hành (Phiên bản kiểm thử)')
    .field('category', 'Hệ điều hành')
    .field('docType', 'LECTURE_NOTES')
    .field('accessLevel', 'STREAM_ONLY')
    .field('isbn', '978-604-999-001')
    .field('publisher', 'NXB Đại học Quốc gia')
    .field('language', 'vi')
    .attach('file', v1Buf, 'os-notes-v1.pdf');

  assert.equal(upV1.status, 201, `Upload v1 failed: ${JSON.stringify(upV1.body)}`);
  const v1 = upV1.body.data;
  assert.equal(v1.isbn, '978-604-999-001');
  assert.equal(v1.publisher, 'NXB Đại học Quốc gia');
  assert.equal(v1.language, 'vi');
  assert.equal(v1.versionNumber, 1);
  createdTestFiles.push(path.join(env.storagePdfsDir, v1.fileStorageKey));

  // 2) Save sv1 reading progress on v1
  const progRes = await request(app)
    .put(`/api/v1/digital-docs/${v1._id}/progress`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({ lastReadPage: 2 });
  assert.equal(progRes.status, 200);
  assert.equal(progRes.body.data.lastReadPage, 2);

  // 3) Upload non-destructive v2
  const upV2 = await request(app)
    .post(`/api/v1/digital-docs/${v1._id}/versions`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .field('versionNote', 'Bổ sung chương PCB & Deadlock')
    .attach('file', v2Buf, 'os-notes-v2.pdf');

  assert.equal(upV2.status, 201, `Upload v2 failed: ${JSON.stringify(upV2.body)}`);
  const v2 = upV2.body.data;
  assert.equal(v2.versionNumber, 2);
  assert.equal(v2.isLatestVersion, true);
  assert.equal(String(v2.previousVersionId), String(v1._id));
  createdTestFiles.push(path.join(env.storagePdfsDir, v2.fileStorageKey));

  // 4) Verify v1 ReadingProgress for sv1 is still preserved
  const v1Progress = await ReadingProgress.findOne({
    userId: ctx.users.sv1._id,
    documentId: v1._id,
  }).lean();
  assert.ok(v1Progress, 'Expected v1 ReadingProgress for sv1 to be preserved');
  assert.equal(v1Progress.lastReadPage, 2);

  // 5) Default list shows v2 and hides archived v1; versions endpoint returns [v2, v1]
  const listRes = await request(app)
    .get('/api/v1/digital-docs')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(listRes.status, 200);
  const listedIds = (listRes.body.data.items || []).map((d) => String(d._id));
  assert.ok(listedIds.includes(String(v2._id)), 'Expected v2 in default digital-docs list');
  assert.ok(!listedIds.includes(String(v1._id)), 'Expected archived v1 to be hidden by default');

  const verRes = await request(app)
    .get(`/api/v1/digital-docs/${v2._id}/versions`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(verRes.status, 200);
  assert.equal(verRes.body.data.items.length, 2);
  assert.equal(String(verRes.body.data.items[0]._id), String(v2._id));
  assert.equal(String(verRes.body.data.items[1]._id), String(v1._id));

  // 6) Revoke v2 -> sv1 page access blocked with 403 DOC_REVOKED
  const revokeRes = await request(app)
    .patch(`/api/v1/digital-docs/${v2._id}`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ isRevoked: true, revokedReason: 'Hết hạn bản quyền thử nghiệm' });
  assert.equal(revokeRes.status, 200);
  assert.equal(revokeRes.body.data.isRevoked, true);

  const revokedPage = await request(app)
    .get(`/api/v1/digital-docs/${v2._id}/pages/1`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(revokedPage.status, 403);
  assert.equal(revokedPage.body.errorCode, 'DOC_REVOKED');

  // 7) Un-revoke and set expired availableUntil -> sv1 page access blocked with 403 DOC_EXPIRED
  const expireRes = await request(app)
    .patch(`/api/v1/digital-docs/${v2._id}`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({
      isRevoked: false,
      availableUntil: new Date(Date.now() - 3600 * 1000).toISOString(),
    });
  assert.equal(expireRes.status, 200);

  const expiredPage = await request(app)
    .get(`/api/v1/digital-docs/${v2._id}/pages/1`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(expiredPage.status, 403);
  assert.equal(expiredPage.body.errorCode, 'DOC_EXPIRED');

  // Restore v2 active access for [T14]
  const restoreRes = await request(app)
    .patch(`/api/v1/digital-docs/${v2._id}`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ isRevoked: false, availableUntil: null });
  assert.equal(restoreRes.status, 200);

  // 8) Verify access-logs endpoint & AuditLog persistence contain DOC_NEW_VERSION and DOC_REVOKE
  const logsRes = await request(app)
    .get(`/api/v1/digital-docs/${v2._id}/access-logs`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`);
  assert.equal(logsRes.status, 200);
  const actions = (logsRes.body.data.items || []).map((entry) => entry.action);
  assert.ok(actions.includes('DOC_NEW_VERSION'), `Expected DOC_NEW_VERSION in ${JSON.stringify(actions)}`);
  assert.ok(actions.includes('DOC_REVOKE'), `Expected DOC_REVOKE in ${JSON.stringify(actions)}`);

  const auditCount = await AuditLog.countDocuments({
    targetType: 'DigitalDocument',
    targetId: v2._id,
  });
  assert.ok(auditCount >= 2, 'Expected AuditLog records persisted for v2');

  ctx.docs.v2DocId = v2._id;

  // Wait briefly for v1 and v2 async ingestion to settle
  for (let i = 0; i < 20; i += 1) {
    const docsState = await DigitalDocument.find({ _id: { $in: [v1._id, v2._id] } })
      .select('ingestionStatus')
      .lean();
    if (
      docsState.length === 2 &&
      docsState.every((d) => ['READY', 'FAILED'].includes(d.ingestionStatus))
    ) {
      break;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
});

test('[T14] M4 Adaptive Level, Grounding Confidence, Feedback, Whole-Book Summary, Flashcards & Cross-Document Comparison', async () => {
  // 1) Ask with adaptive level BASIC -> check confidence & messageId
  const askRes = await request(app)
    .post(`/api/v1/ai-reader/${ctx.docs.osDoc._id}/ask`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({
      question: 'Process Control Block (PCB) và Context Switch hoạt động như thế nào?',
      level: 'BASIC',
    });

  assert.equal(askRes.status, 200, `AI ask failed: ${JSON.stringify(askRes.body)}`);
  const askData = askRes.body.data;
  assert.equal(askData.isAnsweredInBook, true);
  assert.equal(askData.explanationLevel, 'BASIC');
  assert.ok(
    typeof askData.messageId === 'string' && askData.messageId.startsWith('msg_'),
    `Expected messageId starting with msg_, got ${askData.messageId}`
  );
  assert.ok(
    ['HIGH', 'MEDIUM', 'LOW'].includes(askData.confidenceLevel),
    `Unexpected confidenceLevel: ${askData.confidenceLevel}`
  );
  assert.ok(askData.confidenceScore > 0, `Expected confidenceScore > 0, got ${askData.confidenceScore}`);

  // 2) Submit DOWN feedback on that message
  const fbRes = await request(app)
    .post(`/api/v1/ai-reader/${ctx.docs.osDoc._id}/feedback`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({
      messageId: askData.messageId,
      rating: 'DOWN',
      issueType: 'WRONG_CITATION',
      comment: 'Kiểm thử đánh dấu trích dẫn',
    });

  assert.equal(fbRes.status, 200, `AI feedback failed: ${JSON.stringify(fbRes.body)}`);
  assert.equal(fbRes.body.data.feedback.rating, 'DOWN');
  assert.equal(fbRes.body.data.feedback.issueType, 'WRONG_CITATION');

  // 3) Summarize whole book
  const sumBookRes = await request(app)
    .post(`/api/v1/ai-reader/${ctx.docs.osDoc._id}/summarize-book`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({});

  assert.equal(sumBookRes.status, 200, `Summarize book failed: ${JSON.stringify(sumBookRes.body)}`);
  assert.ok(
    typeof sumBookRes.body.data.bookOverview === 'string' &&
      sumBookRes.body.data.bookOverview.trim().length > 0,
    'Expected non-empty bookOverview'
  );
  assert.ok(
    Array.isArray(sumBookRes.body.data.chapterSummaries) &&
      sumBookRes.body.data.chapterSummaries.length >= 1,
    'Expected non-empty chapterSummaries'
  );

  // 4) Generate flashcards
  const fcRes = await request(app)
    .post(`/api/v1/ai-reader/${ctx.docs.osDoc._id}/flashcards`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({ count: 4 });

  assert.equal(fcRes.status, 200, `Flashcards failed: ${JSON.stringify(fcRes.body)}`);
  const cards = fcRes.body.data.cards;
  assert.ok(Array.isArray(cards) && cards.length >= 1, 'Expected at least 1 flashcard');
  for (const card of cards) {
    assert.ok(typeof card.front === 'string' && card.front.trim().length > 0, 'Flashcard front required');
    assert.ok(typeof card.back === 'string' && card.back.trim().length > 0, 'Flashcard back required');
    assert.ok(Number(card.pdfPageNumber) >= 1, `Invalid flashcard pdfPageNumber: ${card.pdfPageNumber}`);
  }

  // 4b) Chapter summary (cached) + explain-selection + Quiz generate/submit
  const osDocFresh = await DigitalDocument.findById(ctx.docs.osDoc._id)
    .select('chapters')
    .lean();
  assert.ok(Array.isArray(osDocFresh.chapters) && osDocFresh.chapters.length > 0);
  const chapSumRes = await request(app)
    .post(`/api/v1/ai-reader/${ctx.docs.osDoc._id}/summarize-chapter`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({ chapterIndex: osDocFresh.chapters[0].chapterIndex });
  assert.equal(chapSumRes.status, 200, `Summarize chapter failed: ${JSON.stringify(chapSumRes.body)}`);
  assert.ok(String(chapSumRes.body.data.overview || '').trim().length > 0);

  const explainRes = await request(app)
    .post(`/api/v1/ai-reader/${ctx.docs.osDoc._id}/explain-selection`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({
      selectedText: 'Process Control Block (PCB) lưu trạng thái tiến trình',
      pdfPageNumber: 7,
      level: 'BASIC',
    });
  assert.equal(explainRes.status, 200, `Explain selection failed: ${JSON.stringify(explainRes.body)}`);
  assert.ok(String(explainRes.body.data.answerMarkdown || '').trim().length > 0);
  assert.equal(explainRes.body.data.citations[0].pdfPageNumber, 7);

  const quizGenRes = await request(app)
    .post(`/api/v1/ai-reader/${ctx.docs.osDoc._id}/quiz/generate`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({ count: 3 });
  assert.equal(quizGenRes.status, 201, `Quiz generate failed: ${JSON.stringify(quizGenRes.body)}`);
  const quizQuestions = quizGenRes.body.data.questions || [];
  assert.ok(quizQuestions.length >= 1);
  assert.equal(quizQuestions[0].correctOptionIndex, undefined, 'Quiz must hide correct answers before submit');
  assert.ok(Number(quizQuestions[0].sourcePdfPage) >= 1);

  const quizSubmitRes = await request(app)
    .post(`/api/v1/ai-reader/${ctx.docs.osDoc._id}/quiz/submit`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({
      attemptId: quizGenRes.body.data.attemptId,
      answers: quizQuestions.map(() => 0),
    });
  assert.equal(quizSubmitRes.status, 200, `Quiz submit failed: ${JSON.stringify(quizSubmitRes.body)}`);
  assert.ok(Array.isArray(quizSubmitRes.body.data.results));
  assert.equal(quizSubmitRes.body.data.results.length, quizQuestions.length);
  assert.ok(Number(quizSubmitRes.body.data.results[0].correctOptionIndex) >= 0);

  // 5) Ensure v2DocId is READY before cross-document comparison
  const v2Doc = await DigitalDocument.findById(ctx.docs.v2DocId).select('ingestionStatus').lean();
  if (!v2Doc || v2Doc.ingestionStatus !== 'READY') {
    const reindexRes = await request(app)
      .post(`/api/v1/ai-reader/${ctx.docs.v2DocId}/reindex`)
      .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
      .send({ sync: true });
    assert.equal(reindexRes.status, 200);
  }

  // 5b) M4 AI endpoints enforce document ACL (role-restricted doc blocked)
  const restrictRes = await request(app)
    .patch(`/api/v1/digital-docs/${ctx.docs.v2DocId}`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ allowedRoles: ['ADMIN'] });
  assert.equal(restrictRes.status, 200);

  const aclAskRes = await request(app)
    .post(`/api/v1/ai-reader/${ctx.docs.v2DocId}/ask`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({ question: 'Process Control Block là gì?' });
  assert.equal(aclAskRes.status, 403);
  assert.equal(aclAskRes.body.errorCode, 'DOC_ROLE_FORBIDDEN');

  const aclQuizRes = await request(app)
    .post(`/api/v1/ai-reader/${ctx.docs.v2DocId}/quiz/generate`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({ count: 2 });
  assert.equal(aclQuizRes.status, 403);
  assert.equal(aclQuizRes.body.errorCode, 'DOC_ROLE_FORBIDDEN');

  const unrestrictRes = await request(app)
    .patch(`/api/v1/digital-docs/${ctx.docs.v2DocId}`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ allowedRoles: [] });
  assert.equal(unrestrictRes.status, 200);

  // 6) Cross-document comparison
  const cmpRes = await request(app)
    .post('/api/v1/ai-reader/compare')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({
      documentIds: [String(ctx.docs.osDoc._id), String(ctx.docs.v2DocId)],
      topic: 'Process Control Block PCB và Deadlock',
    });

  assert.equal(cmpRes.status, 200, `Cross-doc compare failed: ${JSON.stringify(cmpRes.body)}`);
  assert.ok(
    typeof cmpRes.body.data.synthesisMarkdown === 'string' &&
      cmpRes.body.data.synthesisMarkdown.trim().length > 0,
    'Expected non-empty synthesisMarkdown'
  );
  assert.ok(
    Array.isArray(cmpRes.body.data.documentBreakdown) &&
      cmpRes.body.data.documentBreakdown.length === 2,
    'Expected documentBreakdown with 2 documents'
  );
});

test('[T15] M5 Safe Natural-Language Query, Quantitative Restock Forecast, AI Quality Stats & UTF-8 BOM CSV Export', async () => {
  // 1) Analytics dashboard: purchaseRecommendations & aiQualityStats
  const dashRes = await request(app)
    .get('/api/v1/admin/analytics/dashboard')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`);

  assert.equal(dashRes.status, 200, `Dashboard failed: ${JSON.stringify(dashRes.body)}`);
  const recs = dashRes.body.data.purchaseRecommendations;
  assert.ok(Array.isArray(recs) && recs.length >= 1, 'Expected purchaseRecommendations >= 1');
  assert.ok(recs[0].recommendedExtraCopies >= 1, 'Expected recommendedExtraCopies >= 1');
  assert.ok(
    typeof recs[0].formulaBreakdown === 'string' && recs[0].formulaBreakdown.trim().length > 0,
    'Expected non-empty formulaBreakdown'
  );

  const aiStats = dashRes.body.data.aiQualityStats;
  assert.ok(aiStats, 'Expected aiQualityStats in dashboard response');
  assert.ok(aiStats.downCount >= 1, `Expected aiQualityStats.downCount >= 1, got ${aiStats.downCount}`);
  assert.ok(aiStats.totalRated >= 1, `Expected aiQualityStats.totalRated >= 1, got ${aiStats.totalRated}`);

  // 2) Safe natural-language analytics query
  const nlRes = await request(app)
    .post('/api/v1/admin/analytics/natural-query')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ query: 'Những sách nào về hệ điều hành đang được mượn nhiều?' });

  assert.equal(nlRes.status, 200, `Natural query failed: ${JSON.stringify(nlRes.body)}`);
  const nlData = nlRes.body.data;
  assert.ok(typeof nlData.intent === 'string' && nlData.intent.trim().length > 0, 'Expected non-empty intent');
  assert.ok(
    typeof nlData.answerMarkdown === 'string' && nlData.answerMarkdown.trim().length > 0,
    'Expected non-empty answerMarkdown'
  );
  assert.ok(Array.isArray(nlData.columns) && nlData.columns.length >= 1, 'Expected non-empty columns');
  assert.ok(Array.isArray(nlData.rows), 'Expected rows array');

  // 3) UTF-8 BOM CSV export
  const csvRes = await request(app)
    .get('/api/v1/admin/analytics/export-csv?type=restock')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`);

  assert.equal(csvRes.status, 200);
  assert.ok(
    String(csvRes.headers['content-type'] || '').includes('text/csv'),
    `Expected text/csv content-type, got ${csvRes.headers['content-type']}`
  );
  assert.ok(
    typeof csvRes.text === 'string' && csvRes.text.startsWith('\uFEFF'),
    'Expected CSV export to start with UTF-8 BOM (\\uFEFF)'
  );
  assert.ok(csvRes.text.includes('Đầu sách'), 'Expected Vietnamese header Đầu sách in restock CSV');
});

test('[T16] M1 Personalized Recommendations, AI Metadata Autofill, Missing Metadata Filter, 24h Due-Soon Cron & Auth Change Password', async () => {
  // 1) Personalized recommendations for sv1
  const recRes = await request(app)
    .get('/api/v1/books/recommendations')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);

  assert.equal(recRes.status, 200, `Recommendations failed: ${JSON.stringify(recRes.body)}`);
  const recItems = recRes.body.data.items;
  assert.ok(Array.isArray(recItems) && recItems.length >= 1, 'Expected at least 1 recommendation');
  for (const item of recItems) {
    assert.ok(
      typeof item.reasonTag === 'string' && item.reasonTag.trim().length > 0,
      'Every recommendation item must have a non-empty reasonTag'
    );
  }

  // 2) AI metadata autofill
  const autofillRes = await request(app)
    .post('/api/v1/books/ai-autofill')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({
      title: 'Deep Learning và Mạng Nơ-ron Nhân tạo',
      authors: ['Ian Goodfellow'],
    });

  assert.equal(autofillRes.status, 200, `AI autofill failed: ${JSON.stringify(autofillRes.body)}`);
  assert.ok(
    typeof autofillRes.body.data.category === 'string' && autofillRes.body.data.category.trim().length > 0,
    'Expected non-empty category'
  );
  assert.ok(
    Array.isArray(autofillRes.body.data.keywords) && autofillRes.body.data.keywords.length >= 2,
    'Expected at least 2 keywords'
  );
  assert.ok(
    typeof autofillRes.body.data.description === 'string' &&
      autofillRes.body.data.description.trim().length > 0,
    'Expected non-empty description'
  );

  // 3) Missing metadata filter
  const incompleteBook = await BookTitle.create({
    isbn: '9786049998881',
    title: 'Sách Thiếu Metadata Kiểm Thử',
    authors: ['Tác giả Test'],
    category: 'Khoa học máy tính',
  });

  const missingRes = await request(app)
    .get('/api/v1/books?missingMetadata=true')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`);

  assert.equal(missingRes.status, 200);
  const foundIncomplete = (missingRes.body.data.items || []).find(
    (b) => String(b._id) === String(incompleteBook._id)
  );
  assert.ok(foundIncomplete, 'Expected newly created book missing metadata in missingMetadata=true results');
  assert.equal(foundIncomplete.hasMissingMetadata, true);
  assert.ok(
    Array.isArray(foundIncomplete.missingFields) &&
      (foundIncomplete.missingFields.includes('Nhà xuất bản') ||
        foundIncomplete.missingFields.includes('publisher')),
    `Expected missingFields to report missing publisher, got ${JSON.stringify(foundIncomplete.missingFields)}`
  );

  // 4) 24h due-soon reminder cron (idempotent on second run)
  const dueSoonTicket = await LoanTicket.create({
    ticketCode: 'LT-TEST-DUESOON-01',
    borrowerId: ctx.users.sv2._id,
    issuedByLibrarianId: ctx.users.librarian._id,
    totalItems: 1,
  });
  await LoanItem.create({
    ticketId: dueSoonTicket._id,
    borrowerId: ctx.users.sv2._id,
    bookTitleId: ctx.books.net._id,
    bookCopyId: ctx.copies.net1._id,
    dueDate: new Date(Date.now() + 12 * 3600 * 1000),
    dueSoonReminderSentAt: null,
    status: 'BORROWED',
  });

  const firstRemind = await remindDueSoonLoans(new Date());
  assert.ok(
    firstRemind.remindedCount >= 1,
    `Expected first remindDueSoonLoans to remind >= 1 item, got ${firstRemind.remindedCount}`
  );

  const dueSoonNotif = await Notification.findOne({
    userId: ctx.users.sv2._id,
    type: 'LOAN_DUE_SOON',
  }).lean();
  assert.ok(dueSoonNotif, 'Expected LOAN_DUE_SOON notification for sv2');

  const secondRemind = await remindDueSoonLoans(new Date());
  assert.equal(secondRemind.remindedCount, 0, 'Second remindDueSoonLoans call must be idempotent');

  // 5) Auth change password (sv3) & restore original password
  const changePwRes = await request(app)
    .patch('/api/v1/auth/change-password')
    .set('Authorization', `Bearer ${ctx.tokens.sv3}`)
    .send({ currentPassword: 'Test@1234', newPassword: 'NewPass@1234' });
  assert.equal(changePwRes.status, 200, `Change password failed: ${JSON.stringify(changePwRes.body)}`);

  const newSv3Token = await loginAs('sv3@test.edu', 'NewPass@1234');
  assert.ok(typeof newSv3Token === 'string' && newSv3Token.length > 0, 'Expected login token with new password');

  const restorePwRes = await request(app)
    .patch('/api/v1/auth/change-password')
    .set('Authorization', `Bearer ${newSv3Token}`)
    .send({ currentPassword: 'NewPass@1234', newPassword: 'Test@1234' });
  assert.equal(restorePwRes.status, 200);
});

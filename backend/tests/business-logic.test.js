process.env.NODE_ENV = 'test';
// Regression tests always use their own DB, offline AI and disposable file store.
const testDbName = 'smartlib_test_' + require('node:crypto').randomBytes(8).toString('hex');
process.env.MONGO_URI = 'mongodb://127.0.0.1:27017/' + testDbName;
process.env.GEMINI_API_KEY = '';
process.env.RESEND_API_KEY = '';
process.env.IMAGEKIT_PRIVATE_KEY = '';
process.env.AI_EMBED_MODE = 'local';
process.env.AI_FALLBACK_MODE = 'auto';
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
const tempRoot = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'smartlib-ai-tests-'));
for (const key of ['storagePdfsDir', 'storagePagesDir', 'uploadsDir']) {
  env[key] = path.join(tempRoot, key);
  fs.mkdirSync(env[key]);
}
const { connectDB, disconnectDB, ensureDefaultPolicy } = require('../src/config/db');
const models = require('../src/models');
const app = require('../src/app');
test.beforeEach(() => { app.locals.aiWindows = new Map(); });
const { generateStudentQrToken } = require('../src/shared/utils/qrToken');
const { formatLocalDate } = require('../src/shared/utils/datePolicy');
const { embedText } = require('../src/shared/services/aiProvider.service');
const { remindDueSoonLoans } = require('../src/modules/m1-loans/m1.cron');
const { triggerDocumentIngestion } = require('../src/modules/m4-rag-ai');

const {
  User,
  SystemPolicy,
  BookTitle,
  BookCopy,
  LoanTicket,
  LoanItem,
  FineLedger,
  DigitalDocument,
  ReadingProgress,
  Notification,
  AuditLog,
  ShelfItem,
  Review,
  SupportTicket,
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

// Reader fixtures are signed locally. The public password endpoint is staff-only.
env.localDemo = true;
function readerFixtureToken(user) {
  return jwt.sign({ sub: String(user._id), version: user.sessionVersion || 0, demo: true },
    env.jwtSecret, { expiresIn: '1h' });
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
  docs: {},
};

test.before(async () => {
  await connectDB(process.env.MONGO_URI);
  assert.equal(mongoose.connection.name, testDbName);
  await Promise.all(Object.values(models).map((m) => m.syncIndexes()));
  await ensureDefaultPolicy();

  const passwordHash = await bcrypt.hash('Test@1234', 10);
  const userSpecs = [
    { key: 'admin', studentCode: 'ADMIN01', fullName: 'Quản trị Hệ thống', email: 'admin@test.edu', role: 'ADMIN' },
    { key: 'librarian', studentCode: 'LIB01', fullName: 'Thủ thư Kiểm thử', email: 'lib@test.edu', role: 'LIBRARIAN' },
    { key: 'lecturer', studentCode: 'GV001', fullName: 'Người dùng Test', email: 'gv@test.edu', role: 'READER' },
    { key: 'sv1', studentCode: 'SV001', fullName: 'Sinh viên Một', email: 'sv1@test.edu', role: 'READER' },
    { key: 'sv2', studentCode: 'SV002', fullName: 'Sinh viên Hai', email: 'sv2@test.edu', role: 'READER' },
    { key: 'sv3', studentCode: 'SV003', fullName: 'Sinh viên Ba', email: 'sv3@test.edu', role: 'READER' },
    { key: 'sv4', studentCode: 'SV004', fullName: 'Sinh viên Bốn', email: 'sv4@test.edu', role: 'READER' },
    { key: 'sv5', studentCode: 'SV005', fullName: 'Sinh viên Năm', email: 'sv5@test.edu', role: 'READER' },
    { key: 'sv6', studentCode: 'SV006', fullName: 'Sinh viên Sáu', email: 'sv6@test.edu', role: 'READER' },
    { key: 'svSus', studentCode: 'SVSUS', fullName: 'Sinh viên Bị Khóa', email: 'svsus@test.edu', role: 'READER', status: 'SUSPENDED' },
  ];

  for (const spec of userSpecs) {
    const u = await User.create({
      studentCode: spec.studentCode,
      fullName: spec.fullName,
      email: spec.email,
      passwordHash,
      role: spec.role,
      status: spec.status || 'ACTIVE',
      
      qrSecretSeed: crypto.randomBytes(16).toString('hex'),
    });
    ctx.users[spec.key] = u;
    if (spec.status !== 'SUSPENDED') {
      ctx.tokens[spec.key] = spec.role === 'READER' ? readerFixtureToken(u) : await loginAs(spec.email, 'Test@1234');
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

  // Copies for osSub (available substitute)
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
  await demoRequest('sv1','post','/digital-docs/' + osDoc.id + '/loans').expect(201);
  await demoRequest('sv3','post','/digital-docs/' + osDoc.id + '/loans').expect(201);
  assert.equal(ctx.docs.osDoc.ingestionStatus, 'READY');
});

test.after(async () => {
  for (const fp of createdTestFiles) {
    if (fs.existsSync(fp)) {
      await fs.promises.unlink(fp).catch(() => {});
    }
  }
  try {
    if (mongoose.connection.name === testDbName) await mongoose.connection.dropDatabase();
  } finally {
    await disconnectDB();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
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

test('[T5] Loan renewal succeeds normally and is blocked on maxRenewals or overdue', async () => {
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

  // 3) Set dueDate in the past -> blocked by CANNOT_RENEW_OVERDUE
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
  assert.equal(previewPage1.headers['x-preview-page-limit'], '1');
  assert.ok(previewPage1.body.length > 1000, 'Expected non-empty JPEG page image');
  assert.equal(previewPage1.body[0], 0xff);
  assert.equal(previewPage1.body[1], 0xd8);

  // A blank page with a footer watermark is still a valid JPEG. Check the
  // actual Helvetica line drawn near the top by createSamplePdfBytes.
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const cover = await loadImage(previewPage1.body);
  const context = createCanvas(cover.width, cover.height).getContext('2d');
  context.drawImage(cover, 0, 0);
  const pixels = context.getImageData(0, 0, cover.width, Math.floor(cover.height / 5)).data;
  let ink = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] < 150 && pixels[i + 1] < 150 && pixels[i + 2] < 150) ink++;
  }
  assert.ok(ink > 100, 'Missing visible PDF text above the watermark');

  // Guest is limited to cover page 1 only
  const guestPage2 = await request(app).get(
    `/api/v1/digital-docs/${uploadedDocId}/pages/2`
  );
  assert.equal(guestPage2.status, 401);
  assert.equal(guestPage2.body.errorCode, 'GUEST_COVER_ONLY');

  // A legacy previewPageLimit of 4 is capped at two pages before checkout.
  const readerPreviewPage1 = await request(app)
    .get(`/api/v1/digital-docs/${uploadedDocId}/pages/1?preview=1`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .buffer(true)
    .parse(collectBinaryBody);
  assert.equal(readerPreviewPage1.status, 200);
  assert.equal(readerPreviewPage1.headers['x-preview-page-limit'], '2');

  const previewPage5 = await request(app)
    .get(`/api/v1/digital-docs/${uploadedDocId}/pages/5?preview=1`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(previewPage5.status, 403);
  assert.equal(previewPage5.body.errorCode, 'PREVIEW_PAGE_LIMIT');

  // Transparent selectable text layout endpoint mirrors access & preview limits
  const previewText1 = await request(app).get(
    `/api/v1/digital-docs/${uploadedDocId}/pages/1/text`
  );
  assert.equal(previewText1.status, 200);
  assert.ok(Array.isArray(previewText1.body.data.items) && previewText1.body.data.items.length > 0);
  assert.ok(previewText1.body.data.baseWidth > 0);

  const guestText2 = await request(app).get(
    `/api/v1/digital-docs/${uploadedDocId}/pages/2/text`
  );
  assert.equal(guestText2.status, 401);
  assert.equal(guestText2.body.errorCode, 'GUEST_COVER_ONLY');

  // Duplicate SHA-256 upload blocked with 409 DUPLICATE_FILE
  const upDup = await request(app)
    .post('/api/v1/digital-docs')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .field('title', 'Bản trùng SHA-256')
    .field('category', 'An toàn thông tin')
    .attach('file', pdfBuffer, 'duplicate.pdf');
  assert.equal(upDup.status, 409);
  assert.equal(upDup.body.errorCode, 'DUPLICATE_FILE');

  // Guest can view cover page 1 of any doc, but page 2 requires login
  const pageUnauth = await request(app).get(
    `/api/v1/digital-docs/${ctx.docs.osDoc._id}/pages/1`
  );
  assert.equal(pageUnauth.status, 200);
  const pageUnauth2 = await request(app).get(
    `/api/v1/digital-docs/${ctx.docs.osDoc._id}/pages/2`
  );
  assert.equal(pageUnauth2.status, 401);
  assert.equal(pageUnauth2.body.errorCode, 'GUEST_COVER_ONLY');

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

  for (const [method, action, who] of [
    ['get', 'status', 'sv2'], ['get', 'history', 'sv2'], ['delete', 'history', 'sv2'],
    ['post', 'reindex', 'librarian'], ['post', 'ask', 'sv2'],
  ]) {
    const call = request(app)[method]('/api/v1/ai-reader/' + privateDocId + '/' + action)
      .set('Authorization', 'Bearer ' + ctx.tokens[who]);
    const result = await (action === 'ask' ? call.send({ question: 'What is this about?' }) : call);
    assert.equal(result.status, 403, action);
    assert.equal(result.body.errorCode, 'DOC_PRIVATE', action);
  }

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

test('[T12] AI Syllabus Matcher returns IN_STOCK shelf, OUT_OF_STOCK earliestReturn + PDF + substitutes without procurement changes, and Dynamic Policy takes immediate effect', async () => {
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

  assert.ok(unmatched.some(t => t.topicTitle.includes('Kyoto')), 'Reader should see which topic has no supporting material');
  const afterBook = await BookTitle.findById(ctx.books.osOut._id).lean();
  assert.equal(afterBook.demandMissCount || 0, prevMissCount, 'Private syllabus searches must not raise purchase demand');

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
  await demoRequest('sv1','post','/digital-docs/' + v1._id + '/loans').expect(201);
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
  await demoRequest('sv1','post','/digital-docs/' + ctx.docs.v2DocId + '/loans').expect(201);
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

  // 5) Auth change password (librarian) & restore original password
  const changePwRes = await request(app)
    .patch('/api/v1/auth/change-password')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ currentPassword: 'Test@1234', newPassword: 'NewPass@1234' });
  assert.equal(changePwRes.status, 200, `Change password failed: ${JSON.stringify(changePwRes.body)}`);

  const newLibrarianToken = await loginAs('lib@test.edu', 'NewPass@1234');
  assert.ok(typeof newLibrarianToken === 'string' && newLibrarianToken.length > 0, 'Expected login token with new password');

  const restorePwRes = await request(app)
    .patch('/api/v1/auth/change-password')
    .set('Authorization', `Bearer ${newLibrarianToken}`)
    .send({ currentPassword: 'NewPass@1234', newPassword: 'Test@1234' });
  assert.equal(restorePwRes.status, 200);
  await request(app).get('/api/v1/auth/me').set('Authorization', 'Bearer ' + ctx.tokens.librarian).expect(401);
  ctx.tokens.librarian = await loginAs('lib@test.edu', 'Test@1234');
});

test('[T17] Personal Shelf: login-only privacy, saved favorites, manual notes & no reservation hold', async () => {
  const guestRes = await request(app).get('/api/v1/shelf');
  assert.equal(guestRes.status, 401);

  const emptyRes = await request(app)
    .get('/api/v1/shelf')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(emptyRes.status, 200, JSON.stringify(emptyRes.body));
  assert.equal(emptyRes.body.data.items.length, 0);

  // Save favorite book
  const addRes = await request(app)
    .post('/api/v1/shelf')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({ itemType: 'BOOK', targetId: String(ctx.books.osOut._id) });
  assert.equal(addRes.status, 201, JSON.stringify(addRes.body));
  const shelfItemId = addRes.body.data._id;
  assert.equal(addRes.body.data.target.available, true);
  assert.equal(addRes.body.data.status, undefined, 'Shelf must not store manual reading status');
  assert.equal(addRes.body.data.isFavorite, undefined, 'Shelf membership itself is favorite');

  // Duplicate save does not create another item
  await request(app)
    .post('/api/v1/shelf')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({ itemType: 'BOOK', targetId: String(ctx.books.osOut._id) });
  const dupListRes = await request(app)
    .get('/api/v1/shelf')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(dupListRes.body.data.items.length, 1);

  // Privacy: sv2 cannot see or delete sv1 shelf item
  const sv2ShelfRes = await request(app)
    .get('/api/v1/shelf')
    .set('Authorization', `Bearer ${ctx.tokens.sv2}`);
  assert.equal(sv2ShelfRes.body.data.items.length, 0);

  const crossDeleteRes = await request(app)
    .delete(`/api/v1/shelf/${shelfItemId}`)
    .set('Authorization', `Bearer ${ctx.tokens.sv2}`);
  assert.equal(crossDeleteRes.status, 404);
  assert.equal(crossDeleteRes.body.errorCode, 'SHELF_ITEM_NOT_FOUND');

  // Manual note
  const noteRes = await request(app)
    .post(`/api/v1/shelf/${shelfItemId}/notes`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({ text: 'Ghi chú ôn thi chương 1' });
  assert.equal(noteRes.status, 201);
  assert.equal(noteRes.body.data.notes.length, 1);
  assert.equal(noteRes.body.data.notes[0].text, 'Ghi chú ôn thi chương 1');
  const noteId = noteRes.body.data.notes[0]._id;

  // Quick-note endpoint for highlight/AI duplication must be removed
  const removedQuickNote = await request(app)
    .post('/api/v1/shelf/quick-note')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({
      itemType: 'DOCUMENT',
      targetId: String(ctx.docs.osDoc._id),
      text: 'Trích dẫn trùng lặp',
      source: 'HIGHLIGHT',
    });
  assert.equal(removedQuickNote.status, 404);

  // Saved favorite is NOT a reservation/hold and does not change inventory
  const bookAfter = await BookTitle.findById(ctx.books.osOut._id).lean();
  assert.equal(bookAfter.availableCopies, 0, 'Shelf favorite must not change inventory');

  // Delete note + item
  const delNoteRes = await request(app)
    .delete(`/api/v1/shelf/${shelfItemId}/notes/${noteId}`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(delNoteRes.status, 200);
  assert.equal(delNoteRes.body.data.notes.length, 0);

  const delRes = await request(app)
    .delete(`/api/v1/shelf/${shelfItemId}`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(delRes.status, 200);
  assert.equal(await ShelfItem.countDocuments({ userId: ctx.users.sv1._id }), 0);
});

test('[T18] Reader Reviews & Support Tickets: 1 review/user/target, public visibility, moderation, ticket workflow & no auto-lock', async () => {
  const targetBook = String(ctx.books.osOut._id);

  // Public list starts empty
  const initialRes = await request(app).get(
    `/api/v1/reviews?itemType=BOOK&targetId=${targetBook}`
  );
  assert.equal(initialRes.status, 200);
  assert.equal(initialRes.body.data.summary.total, 0);

  // sv1 creates review
  const r1 = await request(app)
    .post('/api/v1/reviews')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({ itemType: 'BOOK', targetId: targetBook, rating: 5, comment: 'Tài liệu rất hay' });
  assert.equal(r1.status, 201, JSON.stringify(r1.body));
  assert.equal(r1.body.data.updated, false);

  // sv2 creates review
  const r2 = await request(app)
    .post('/api/v1/reviews')
    .set('Authorization', `Bearer ${ctx.tokens.sv2}`)
    .send({ itemType: 'BOOK', targetId: targetBook, rating: 4, comment: 'Nội dung tốt' });
  assert.equal(r2.status, 201, JSON.stringify(r2.body));
  const sv2ReviewId = r2.body.data.review._id;

  // sv1 edits own review -> still 1 per user, average recalculated
  const r1Edit = await request(app)
    .post('/api/v1/reviews')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({ itemType: 'BOOK', targetId: targetBook, rating: 3, comment: 'Cập nhật nhận xét' });
  assert.equal(r1Edit.status, 200);
  assert.equal(r1Edit.body.data.updated, true);
  assert.equal(await Review.countDocuments({ userId: ctx.users.sv1._id, targetKey: `BOOK:${targetBook}` }), 1);

  // Guest sees public reviews (no email/studentCode) + average
  const guestView = await request(app).get(
    `/api/v1/reviews?itemType=BOOK&targetId=${targetBook}`
  );
  assert.equal(guestView.status, 200);
  assert.equal(guestView.body.data.summary.total, 2);
  assert.equal(guestView.body.data.summary.averageRating, 3.5);
  assert.equal(guestView.body.data.items.length, 2);
  for (const item of guestView.body.data.items) {
    assert.ok(item.author?.fullName);
    assert.equal(item.author.email, undefined);
    assert.equal(item.author.studentCode, undefined);
  }

  // Logged-in sv1 gets own review
  const sv1View = await request(app)
    .get(`/api/v1/reviews?itemType=BOOK&targetId=${targetBook}`)
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(sv1View.body.data.myReview.rating, 3);

  // Only staff can access moderation; reader blocked
  const readerStaffRes = await request(app)
    .get('/api/v1/staff/reviews')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(readerStaffRes.status, 403);

  // Librarian hides sv2 review
  const hideRes = await request(app)
    .patch(`/api/v1/staff/reviews/${sv2ReviewId}/hide`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ hidden: true, reason: 'Nội dung không phù hợp' });
  assert.equal(hideRes.status, 200, JSON.stringify(hideRes.body));
  assert.equal(hideRes.body.data.isHidden, true);

  // Public no longer sees hidden review; sv2 still sees own review with hidden flag
  const afterHide = await request(app).get(
    `/api/v1/reviews?itemType=BOOK&targetId=${targetBook}`
  );
  assert.equal(afterHide.body.data.summary.total, 1);
  assert.equal(afterHide.body.data.items.length, 1);
  assert.ok(!afterHide.body.data.items.some((r) => r._id === sv2ReviewId));

  const sv2AfterHide = await request(app)
    .get(`/api/v1/reviews?itemType=BOOK&targetId=${targetBook}`)
    .set('Authorization', `Bearer ${ctx.tokens.sv2}`);
  assert.equal(sv2AfterHide.body.data.myReview.isHidden, true);

  const auditHide = await AuditLog.findOne({ action: 'REVIEW_HIDE', targetId: sv2ReviewId }).lean();
  assert.ok(auditHide, 'Review hide must be recorded in AuditLog');

  // Create error report ticket for a digital document
  const ticketRes = await request(app)
    .post('/api/v1/support-tickets')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`)
    .send({
      type: 'ERROR',
      title: 'Trang PDF bị mờ',
      description: 'Trang 7 hiển thị mờ, khó đọc nội dung.',
      itemType: 'DOCUMENT',
      targetId: String(ctx.docs.osDoc._id),
    });
  assert.equal(ticketRes.status, 201, JSON.stringify(ticketRes.body));
  assert.equal(ticketRes.body.data.status, 'NEW');
  assert.ok(ticketRes.body.data.ticketCode.startsWith('SP-'));
  const ticketId = ticketRes.body.data._id;

  // Reader sees own tickets only; reader cannot access staff list
  const myTickets = await request(app)
    .get('/api/v1/support-tickets/my')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(myTickets.status, 200);
  assert.equal(myTickets.body.data.items.length, 1);

  const sv2Tickets = await request(app)
    .get('/api/v1/support-tickets/my')
    .set('Authorization', `Bearer ${ctx.tokens.sv2}`);
  assert.equal(sv2Tickets.body.data.items.length, 0);

  const readerStaffTickets = await request(app)
    .get('/api/v1/support-tickets')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(readerStaffTickets.status, 403);

  // Librarian processes ticket: NEW -> IN_PROGRESS -> RESOLVED; backward blocked
  const staffList = await request(app)
    .get('/api/v1/support-tickets')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`);
  assert.equal(staffList.status, 200);
  assert.ok(staffList.body.data.items.some((t) => t._id === ticketId));

  const inProgressRes = await request(app)
    .patch(`/api/v1/support-tickets/${ticketId}/status`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ status: 'IN_PROGRESS', resolutionNote: 'Đang kiểm tra lại file PDF' });
  assert.equal(inProgressRes.status, 200, JSON.stringify(inProgressRes.body));
  assert.equal(inProgressRes.body.data.status, 'IN_PROGRESS');

  const backwardRes = await request(app)
    .patch(`/api/v1/support-tickets/${ticketId}/status`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ status: 'NEW' });
  assert.equal(backwardRes.status, 400);
  assert.equal(backwardRes.body.errorCode, 'INVALID_TICKET_STATUS_TRANSITION');

  const resolvedRes = await request(app)
    .patch(`/api/v1/support-tickets/${ticketId}/status`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ status: 'RESOLVED', resolutionNote: 'Đã render lại trang 7, bạn đọc tải lại trang.' });
  assert.equal(resolvedRes.status, 200);
  assert.equal(resolvedRes.body.data.status, 'RESOLVED');
  assert.ok(resolvedRes.body.data.resolvedAt);

  // Reader sees resolution note
  const afterResolve = await request(app)
    .get('/api/v1/support-tickets/my')
    .set('Authorization', `Bearer ${ctx.tokens.sv1}`);
  assert.equal(afterResolve.body.data.items[0].resolutionNote, 'Đã render lại trang 7, bạn đọc tải lại trang.');

  // Error report must NOT auto-lock the document
  const docAfterTicket = await DigitalDocument.findById(ctx.docs.osDoc._id).lean();
  assert.equal(docAfterTicket.isRevoked, false, 'Error report must not auto-revoke document');
  assert.equal(docAfterTicket.isArchived, false, 'Error report must not auto-archive document');

  const auditTicket = await AuditLog.findOne({
    action: 'TICKET_STATUS_UPDATE',
    targetId: ticketId,
  }).lean();
  assert.ok(auditTicket, 'Ticket status update must be recorded in AuditLog');
  const ticketDoc = await SupportTicket.findById(ticketId).lean();
  assert.equal(ticketDoc.handledById?.toString(), ctx.users.librarian._id.toString());
  // Optional illustration image + optional related document (neither is required)
  const pngBuffer = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
  const attachRes = await request(app)
    .post('/api/v1/support-tickets')
    .set('Authorization', `Bearer ${ctx.tokens.sv2}`)
    .field('type', 'ERROR')
    .field('title', 'Ảnh minh họa lỗi hiển thị')
    .field('description', 'Trang bị lỗi, mình gửi kèm ảnh minh họa.')
    .attach('attachment', pngBuffer, { filename: 'loi.png', contentType: 'image/png' });
  assert.equal(attachRes.status, 201, JSON.stringify(attachRes.body));
  assert.equal(attachRes.body.data.itemType, null);
  assert.equal(attachRes.body.data.relatedLabel, '');
  assert.ok(
    String(attachRes.body.data.attachment?.dataUrl || '').startsWith('data:image/png;base64,'),
    'Expected optional image attachment as data URL'
  );
  assert.equal(attachRes.body.data.attachment.fileName, 'loi.png');

  const plainTicketRes = await request(app)
    .post('/api/v1/support-tickets')
    .set('Authorization', `Bearer ${ctx.tokens.sv2}`)
    .send({
      type: 'SUPPORT',
      title: 'Hỏi giờ mở cửa thư viện',
      description: 'Thư viện mở cửa đến mấy giờ ạ?',
    });
  assert.equal(plainTicketRes.status, 201, JSON.stringify(plainTicketRes.body));
  assert.equal(plainTicketRes.body.data.attachment, null);
  assert.equal(plainTicketRes.body.data.itemType, null);
});


test('[T19] Admin Audit Log: admin-only access, book/policy actions logged, append-only (no update/delete)', async () => {
  // Librarian cannot read admin audit log
  const libRes = await request(app)
    .get('/api/v1/admin/audit-logs')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`);
  assert.equal(libRes.status, 403);

  // Book create/update must be logged
  const createBookRes = await request(app)
    .post('/api/v1/books')
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({
      title: 'Sách Kiểm Thử Nhật Ký Hệ Thống',
      authors: ['Nhóm Kiểm Thử'],
      category: 'Công nghệ phần mềm',
      description: 'Đầu sách dùng để kiểm thử ghi nhật ký thao tác quản trị.',
    });
  assert.equal(createBookRes.status, 201, JSON.stringify(createBookRes.body));
  const newBookId = createBookRes.body.data._id;

  const updateBookRes = await request(app)
    .put(`/api/v1/books/${newBookId}`)
    .set('Authorization', `Bearer ${ctx.tokens.librarian}`)
    .send({ publisher: 'NXB Kiểm Thử' });
  assert.equal(updateBookRes.status, 200, JSON.stringify(updateBookRes.body));

  const createLog = await AuditLog.findOne({
    action: 'BOOK_CREATE',
    targetId: newBookId,
  }).lean();
  assert.ok(createLog, 'BOOK_CREATE must be logged');
  assert.equal(createLog.actorId.toString(), ctx.users.librarian._id.toString());

  const updateLog = await AuditLog.findOne({
    action: 'BOOK_UPDATE',
    targetId: newBookId,
  }).lean();
  assert.ok(updateLog, 'BOOK_UPDATE must be logged');

  // Admin sees audit logs + filters
  const adminRes = await request(app)
    .get('/api/v1/admin/audit-logs?action=BOOK_CREATE&limit=50')
    .set('Authorization', `Bearer ${ctx.tokens.admin}`);
  assert.equal(adminRes.status, 200, JSON.stringify(adminRes.body));
  assert.ok(adminRes.body.data.items.some((log) => log.action === 'BOOK_CREATE'));
  assert.ok(Array.isArray(adminRes.body.data.availableActions));

  // Append-only: update/delete are rejected at model level
  const anyLog = await AuditLog.findOne({}).lean();
  assert.ok(anyLog);
  await assert.rejects(
    () => AuditLog.updateOne({ _id: anyLog._id }, { $set: { action: 'TAMPERED' } }),
    /chỉ ghi thêm|append-only/i
  );
  await assert.rejects(
    () => AuditLog.deleteOne({ _id: anyLog._id }),
    /chỉ ghi thêm|append-only/i
  );
  const stillThere = await AuditLog.findById(anyLog._id).lean();
  assert.ok(stillThere, 'Audit log entry must remain after rejected delete');
  assert.equal(stillThere.action, anyLog.action, 'Audit log action must remain unchanged');
});

const aiCall = (method, path, who = 'sv3', documentId = ctx.docs.osDoc._id) =>
  request(app)[method]('/api/v1/ai-reader/' + documentId + '/' + path)
    .set('Authorization', 'Bearer ' + ctx.tokens[who]);

test('[AI1] chapter boundaries, short English term in Vietnamese and missing numeric evidence', async () => {
  for (const [question, chapterIndex] of [
    ['CPU giá bao nhiêu tiền?', null],
    ['Hiện tượng Belady là gì?', 1],
    ['Hiện tượng Belady là gì?', 99],
    ['Hiện tượng Belady trong chương 3 là gì?', 1],
  ]) {
    const { body, status } = await aiCall('post', 'ask').send({ question, chapterIndex });
    assert.equal(status, 200);
    assert.equal(body.data.isAnsweredInBook, false, question);
    assert.deepEqual(body.data.citations, []);
  }
  const answer = await aiCall('post', 'ask').send({ question: 'Hiện tượng Belady là gì?', chapterIndex: 3 });
  assert.equal(answer.body.data.isAnsweredInBook, true);
  assert.ok(answer.body.data.citations.some(c => c.pdfPageNumber === 12 && c.quoteSnippet.includes('Belady')));
  const selection = await aiCall('post', 'explain-selection').send({
    selectedText: 'The processor costs 800 USD.',
    pdfPageNumber: 7,
  });
  assert.equal(selection.status, 422);
  assert.equal(selection.body.errorCode, 'SELECTION_NOT_IN_PAGE');
  const chunks = await models.DocumentChunk.find({ documentId: ctx.docs.osDoc._id }).lean();
  assert.ok(chunks.length && chunks.every(c => c.pdfPageStart === c.pdfPageEnd && c.embedding.length === 256));
});

test('[AI2] quiz uses only verified chat pages, hides keys, and cannot reuse cleared messages', async () => {
  await aiCall('delete', 'history');
  const answer = await aiCall('post', 'ask').send({ question: 'Process Control Block (PCB) và Context Switch hoạt động như thế nào?' });
  assert.ok(answer.body.data.citations.some(c => c.pdfPageNumber === 7));
  const quiz = await aiCall('post', 'quiz/generate').send({ count: 3, basedOnChat: true });
  assert.equal(quiz.status, 201);
  assert.equal(quiz.body.data.basedOnChat, true);
  assert.ok(quiz.body.data.questions.length > 0);
  for (const q of quiz.body.data.questions) {
    assert.equal(q.sourcePdfPage, 7);
    assert.equal(q.options.length, 4);
    assert.equal(q.correctOptionIndex, undefined);
  }
  const history = await aiCall('get', 'history');
  const attempt = history.body.data.quizAttempts.find(t => t.attemptId === quiz.body.data.attemptId);
  assert.equal(attempt.questions[0].correctOptionIndex, undefined);
  assert.equal(attempt.questions[0].quoteSnippet, undefined);
  await aiCall('delete', 'history');
  const after = await aiCall('get', 'history');
  assert.deepEqual(after.body.data.messages, []);
  assert.ok(after.body.data.quizAttempts.some(t => t.attemptId === attempt.attemptId));
  const submit = answers => aiCall('post','quiz/submit').send({ attemptId: attempt.attemptId, answers });
  assert.equal((await submit([{ questionId: 'unknown', selectedOptionIndex: 0 }])).status, 400);
  const answers = quiz.body.data.questions.map(() => 0);
  const submissions = await Promise.all([submit(answers), submit(answers)]);
  assert.deepEqual(submissions.map(r => r.status).sort(), [200, 409]);
  const noHistory = await aiCall('post', 'quiz/generate').send({ count: 2, basedOnChat: true });
  assert.equal(noHistory.status, 422);
  assert.equal(noHistory.body.errorCode, 'QUIZ_CHAT_EVIDENCE_REQUIRED');
  const emptyChapter = await aiCall('post', 'quiz/generate').send({ chapterIndex: 99, count: 2 });
  assert.equal(emptyChapter.status, 422);
});

test('[AI3] PDF without extractable text stays readable but has no fabricated AI content', async () => {
  const upload = await request(app).post('/api/v1/digital-docs')
    .set('Authorization', 'Bearer ' + ctx.tokens.librarian)
    .field('title', 'Trang tài liệu chưa nhận dạng').field('category', 'Tài liệu')
    .field('docType', 'TEXTBOOK').field('accessLevel', 'STREAM_ONLY')
    .attach('file', await createSamplePdfBytes([' ', ' ']), 'no-text.pdf');
  assert.equal(upload.status, 201);
  const id = upload.body.data._id;
  await demoRequest('sv3','post','/digital-docs/' + id + '/loans').expect(201);
  let state;
  for (let i = 0; i < 60; i++) {
    state = (await aiCall('get', 'status', 'sv3', id)).body.data;
    if (!['PENDING', 'PROCESSING'].includes(state.ingestionStatus)) break;
    await new Promise(resolve => setTimeout(resolve, 75));
  }
  assert.equal(state.ingestionStatus, 'NO_TEXT');
  assert.equal(state.qualityDiagnostics.requiresOcr, true);
  assert.equal(state.chunksCount, 0);
  const page = await request(app).get('/api/v1/digital-docs/' + id + '/pages/1')
    .set('Authorization', 'Bearer ' + ctx.tokens.sv3);
  assert.equal(page.status, 200);
  const ask = await aiCall('post','ask','sv3',id).send({ question: 'Giải thích tài liệu này' });
  assert.equal(ask.body.data.isAnsweredInBook, false);
  assert.equal(ask.body.data.requiresOcr, true);
  const quiz = await aiCall('post', 'quiz/generate', 'sv3', id).send({ count: 2 });
  assert.equal(quiz.body.errorCode, 'OCR_REQUIRED');
});

test('[AI4] syllabus edition and inventory refresh respect ISBN and access changes', async () => {
  const analyze = isbn => request(app).post('/api/v1/syllabus/analyze')
    .set('Authorization', 'Bearer ' + ctx.tokens.sv3)
    .send({ syllabusText: 'Tài liệu tham khảo:\n1. ' + ctx.books.osOut.title +
      ' - PGS.TS. Nguyễn Văn An (ISBN: ' + isbn + ')\nTuần 1: Quản lý tiến trình' });
  const wrong = await analyze('9780123456789');
  assert.equal(wrong.status, 201);
  assert.equal(wrong.body.data.extractedReferences[0].matchedInLibrary, false);
  assert.ok(!wrong.body.data.matchedRecommendations.some(r => r.matchSource === 'EXPLICIT_REFERENCE'));
  const exact = await analyze(ctx.books.osOut.isbn);
  const findBook = data => data.matchedRecommendations.find(r => String(r.bookTitleId) === String(ctx.books.osOut._id));
  assert.equal(String(findBook(exact.body.data).digitalDocumentId), String(ctx.docs.osDoc._id));
  const originalCount = (await BookTitle.findById(ctx.books.osOut._id)).availableCopies;
  try {
    await DigitalDocument.updateOne({ _id: ctx.docs.osDoc._id }, { isRevoked: true });
    await BookTitle.updateOne({ _id: ctx.books.osOut._id }, { availableCopies: 1 });
    const again = await analyze(ctx.books.osOut.isbn);
    assert.equal(findBook(again.body.data).digitalDocumentId, null);
    const history = await request(app).get('/api/v1/syllabus/history')
      .set('Authorization', 'Bearer ' + ctx.tokens.sv3);
    const results = history.body.data.items || history.body.data;
    const fresh = findBook(results.find(r => r._id === exact.body.data._id));
    assert.equal(fresh.digitalDocumentId, null);
    assert.equal(fresh.availabilityStatus, 'IN_STOCK');
  } finally {
    await DigitalDocument.updateOne({ _id: ctx.docs.osDoc._id }, { isRevoked: false });
    await BookTitle.updateOne({ _id: ctx.books.osOut._id }, { availableCopies: originalCount });
  }
});

test('[AI5] personal suggestions consult only the reader’s own syllabus and omit borrowed titles', async () => {
  const load = async who => {
    const res = await request(app).get('/api/v1/books/recommendations?limit=12')
      .set('Authorization', 'Bearer ' + ctx.tokens[who]);
    assert.equal(res.status, 200);
    return res.body.data.items;
  };
  const label = 'Khớp đề cương bạn đã phân tích';
  const own = await load('sv3');
  assert.ok(own.some(book => book._id === String(ctx.books.osOut._id) && book.reasonTag === label));
  assert.ok(!(await load('sv5')).some(book => book.reasonTag === label));
  const active = await LoanItem.findOne({ bookTitleId: ctx.books.osOut._id, status: { $in: ['BORROWED','OVERDUE'] } }).lean();
  assert.ok(active);
  const borrower = Object.keys(ctx.users).find(who => String(ctx.users[who]._id) === String(active.borrowerId));
  assert.ok(!(await load(borrower)).some(book => book._id === String(ctx.books.osOut._id)));
});

function demoRequest(role, method, url) {
  return request(app)[method]('/api/v1' + url).set('Authorization', 'Bearer ' + ctx.tokens[role]);
}

test('[D1] Atomic borrower quota, receipt, policy-aware fines and stale returns', async () => {
  const policy = await demoRequest('admin', 'put', '/admin/policies').send({
    maxBorrowBooksStudent: 1, maxRenewals: 2, closingTime: '17:00', damagedFinePercent: 20, lostFinePercent: 150,
  });
  assert.equal(policy.status, 200);
  const reader = ctx.users.lecturer;
  const checkout = code => demoRequest('librarian', 'post', '/loans/checkout')
    .send({ studentQrToken: generateStudentQrToken(reader), copyCodes: [code] });
  const codes = ['D1-ONE', 'D1-TWO'];
  await Promise.all(codes.map((copyCode, i) => BookCopy.create({
    copyCode, bookTitleId: [ctx.books.ai, ctx.books.db][i]._id,
    status: 'AVAILABLE', borrowType: 'CIRCULATING', price: 260000,
  })));
  const results = await Promise.all(codes.map(checkout));
  const ok = results.filter(r => r.status === 201);
  assert.equal(ok.length, 1);
  assert.equal(await LoanItem.countDocuments({ borrowerId: reader._id, status: 'BORROWED' }), 1);
  assert.ok(ok[0].body.data.ticket.ticketCode);
  const item = ok[0].body.data.items[0];
  const code = item.bookCopyId.copyCode;
  assert.equal(new Date(item.dueDate).getHours(), 17);
  const renew = await demoRequest('lecturer', 'post', '/loans/items/' + item._id + '/renew').send({});
  assert.equal(renew.status, 200);
  assert.equal((await LoanItem.findById(item._id)).dueDate.getHours(), 17);
  const preview = (await demoRequest('librarian', 'get', '/copies/by-code/' + code)).body.data;
  assert.equal(preview.damagedFinePercent, 20);
  assert.equal(preview.lostFinePercent, 150);
  const complete = (loanItemId, expectedConditionFine) => demoRequest('librarian', 'post', '/loans/return-copy')
    .send({ copyCode: code, loanItemId, expectedConditionFine, conditionIn: 'DAMAGED' });
  assert.equal((await complete(String(new mongoose.Types.ObjectId()), 52000)).status, 409);
  assert.equal((await complete(item._id, 130000)).status, 409);
  assert.equal((await LoanItem.findById(item._id)).status, 'BORROWED');
  assert.equal(await FineLedger.countDocuments({ loanItemId: item._id }), 0);
  assert.equal((await complete(preview.activeLoan._id, 52000)).status, 200);
  assert.equal((await FineLedger.findOne({ loanItemId: item._id })).amount, 52000);
  const filtered = await demoRequest('librarian', 'get', '/loans/all?status=DAMAGED&limit=1&search=' + code);
  assert.equal(filtered.body.data.pagination.total, 1);
  assert.equal(filtered.body.data.items[0]._id, item._id);
});

test('[D2] Card extension preserves suspension, adds one year to an unexpired card and keeps unlimited cards unlimited', async () => {
  const user = ctx.users.svSus;
  const year = new Date().getUTCFullYear() + 3;
  await User.updateOne({ _id: user._id }, { cardExpiryDate: new Date(Date.UTC(year, 4, 1)) });
  const renew = id => demoRequest('admin', 'patch', '/admin/users/' + id + '/status').send({ renewCard: true });
  assert.equal((await renew(user._id)).status, 200);
  const fresh = await User.findById(user._id);
  assert.equal(fresh.status, 'SUSPENDED');
  assert.equal(fresh.cardExpiryDate.getTime(), Date.UTC(year + 1, 4, 1));
  assert.equal((await renew(ctx.users.sv6._id)).status, 400);
});

test('[D3] Duplicate private upload does not disclose another owner or link to a forbidden document', async () => {
  const bytes = await createSamplePdfBytes(['D3 private handout']);
  const upload = who => demoRequest(who, 'post', '/digital-docs').field('title','D3 personal title')
    .field('category','Test').field('docType','LECTURE_NOTES').attach('file', bytes, 'd3.pdf');
  const first = await upload('sv1');
  assert.equal(first.status, 201);
  const id = first.body.data._id;
  await Promise.all([triggerDocumentIngestion(id, { sync: true }), triggerDocumentIngestion(id, { sync: true })]);
  assert.equal((await DigitalDocument.findById(id)).ingestionStatus, 'READY');
  const dup = await upload('sv2');
  assert.equal(dup.status, 409);
  assert.ok(!JSON.stringify(dup.body).includes(id));
  assert.ok(!JSON.stringify(dup.body).includes('D3 personal title'));
  assert.equal((await upload('sv1')).body.details.existingDocId, id);
  assert.equal((await demoRequest('sv2', 'get', '/digital-docs/' + id + '/versions')).status, 403);
});

test('[D4] PDF layout and image share a page number but use separate rate budgets', async () => {
  const url = '/digital-docs/' + ctx.docs.osDoc._id + '/pages/1';
  const fetch = suffix => demoRequest('sv6', 'get', url + suffix).set('x-test-ratelimit','1');
  for (let i = 0; i < 45; i++) assert.equal((await fetch('/text')).status, 200);
  assert.equal((await fetch('')).status, 200);
  const over = await fetch('/text');
  assert.equal(over.status, 429);
  assert.ok(Number(over.headers['retry-after']) > 0);
});

test('[D5] Local cover and avatar are valid WebP images without an ImageKit key', async () => {
  const png = require('@napi-rs/canvas').createCanvas(8, 8).toBuffer('image/png');
  for (const [who, url, field] of [['librarian', '/books/upload-cover','cover'], ['sv1','/auth/avatar','avatar']]) {
    const response = await demoRequest(who,'post',url).attach(field,png,'demo.png');
    assert.ok(response.status === 200 || response.status === 201);
    const data = response.body.data;
    const image = await request(app).get(new URL(data.url || data.avatarUrl).pathname);
    assert.equal(image.status, 200);
    assert.match(image.headers['content-type'], /image\/webp/);
  }
  const invalid = await demoRequest('sv1','post','/auth/avatar').attach('avatar',Buffer.from('not an image'),'fake.png');
  assert.equal(invalid.status, 400);
});

test('[D6] Existing reader and document migration is idempotent and preserves identity', async () => {
  const { migrateReaderRoles } = require('../review/migrate-reader-roles.cjs');
  const id = ctx.users.sv6._id;
  const db = mongoose.connection.db;
  await User.collection.updateOne({ _id: id }, { $set: { role:'STUDENT' } });
  await DigitalDocument.collection.updateOne({ _id:ctx.docs.osDoc._id },
    { $set: { accessLevel:'ALLOW_DOWNLOAD', allowedRoles:['LECTURER','STUDENT'] } });
  assert.equal((await migrateReaderRoles(db)).users, 1);
  await migrateReaderRoles(db, true);
  assert.equal((await User.findById(id)).role, 'READER');
  const doc = await DigitalDocument.findById(ctx.docs.osDoc._id).lean();
  assert.equal(doc.accessLevel, 'STREAM_ONLY');
  assert.deepEqual(doc.allowedRoles, ['READER']);
  assert.deepEqual(await migrateReaderRoles(db, true), {apply:true,users:0,documents:0});
});

test('[R16] Only the signed-in reader can request their library card', async () => {
  const demo = await request(app).get('/api/v1/auth/demo-picker');
  assert.equal(demo.status, 404);
  assert.ok(!demo.body.data);
  assert.equal((await request(app).get('/api/v1/auth/qr-token')).status, 401);
  assert.ok((await demoRequest('sv1', 'get', '/auth/qr-token')).body.data.token);
});

test('[R16] Concurrent versions keep one current PDF, preserve faculty and reject stale updates', async () => {
  const faculty = 'Khoa Kinh tế';
  const base = await demoRequest('librarian', 'post', '/digital-docs')
    .field('title', 'R16 Economics').field('category', 'Kinh tế').field('faculty', faculty)
    .field('docType', 'LECTURE_NOTES').attach('file', await createSamplePdfBytes(['R16 Economics']), 'r16.pdf');
  assert.equal(base.status, 201);
  const root = base.body.data._id;
  const upload = async (id, name) => demoRequest('librarian', 'post', '/digital-docs/' + id + '/versions')
    .attach('file', await createSamplePdfBytes([name]), name + '.pdf');
  const responses = await Promise.all([upload(root, 'revision-A'), upload(root, 'revision-B')]);
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
  assert.equal((await upload(root, 'stale')).body.errorCode, 'VERSION_CONFLICT');
  const lineage = await DigitalDocument.find({ $or: [{ _id: root }, { parentDocumentId: root }] });
  assert.equal(lineage.length, 2);
  assert.deepEqual(lineage.map(v => v.versionNumber).sort(), [1, 2]);
  const latest = lineage.filter(v => v.isLatestVersion && !v.isArchived);
  assert.equal(latest.length, 1);
  assert.equal(latest[0].faculty, faculty);
  assert.equal(latest[0].versionNumber, 2);

  const editUrl = '/digital-docs/' + latest[0].id;
  const expiry = await demoRequest('librarian', 'patch', editUrl)
    .send({ availableUntil: new Date(Date.now() - 86400000).toISOString() });
  assert.equal(expiry.status, 200);
  const list = role => demoRequest(role, 'get', '/digital-docs?search=R16%20Economics&limit=1');
  assert.equal((await list('sv1')).body.data.total, 0);
  assert.equal((await list('librarian')).body.data.total, 1);
  assert.equal((await demoRequest('sv1', 'get', editUrl)).body.errorCode, 'DOC_EXPIRED');
});

test('[R16] Failed archival rolls back the new PDF and leaves the original usable', async t => {
  const base = await DigitalDocument.findById(ctx.docs.osDoc._id);
  const before = await DigitalDocument.countDocuments();
  const update = DigitalDocument.updateOne;
  t.mock.method(DigitalDocument, 'updateOne', function (filter, change, options) {
    if (String(filter._id) === base.id && change.$set?.isArchived) throw new Error('simulated archival failure');
    return update.call(this, filter, change, options);
  });
  const service = require('../src/modules/m3-digital/m3.service');
  const filePath = path.join(env.storagePdfsDir, 'failed-version.pdf');
  fs.writeFileSync(filePath, await createSamplePdfBytes(['Failed version 16']));
  await assert.rejects(service.createDocumentVersion({
    docId: base.id, file: { path: filePath, originalname: 'failed-version.pdf' },
    user: ctx.users.librarian, body: {},
  }), /simulated archival failure/);
  assert.equal((await DigitalDocument.findById(base.id)).isLatestVersion, true);
  assert.equal(await DigitalDocument.countDocuments(), before);
  assert.equal(fs.existsSync(filePath), false);
});

test('[R16] Syllabus recognizes inline ISBN and discards an invented textbook', async t => {
  const analyze = syllabusText => demoRequest('sv1', 'post', '/syllabus/analyze').send({ syllabusText });
  for (const separator of [' ', '\n']) {
    const res = await analyze('Tên môn học: Hệ điều hành\nTuần 1: Quản lý tiến trình\nGiáo trình chính:' +
      separator + 'Operating System Concepts, ISBN 9780133591620');
    assert.equal(res.status, 201);
    const refs = res.body.data.extractedReferences;
    assert.ok(refs.some(r => r.isbn === '9780133591620' && r.matchedInLibrary));
  }
  t.mock.method(require('../src/shared/services/aiProvider.service'), 'generateStructuredJson', async () => ({
    courseName: 'Lịch sử', weeklyTopics: [], extractedReferences: [{ rawTitle: ctx.books.osSub.title }],
  }));
  const history = await analyze('Tên môn học: Lịch sử\nTuần 1: Chiến tranh thế giới lần thứ nhất.');
  assert.equal(history.status, 201);
  assert.equal(history.body.data.extractedReferences.length, 0);
  assert.ok(!history.body.data.matchedRecommendations.some(r => r.matchSource === 'EXPLICIT_REFERENCE'));
});

test('[R16] No unrelated substitutes for an out-of-stock book without a suitable replacement', async () => {
  const book = await BookTitle.create({
    title: 'Nghệ thuật nấu ăn', category: 'Ẩm thực', isbn: '9780000000011', authors: ['Bếp Việt'],
  });
  const res = await demoRequest('sv1', 'post', '/syllabus/analyze')
    .send({ syllabusText: 'Tên môn học: Ẩm thực Việt Nam\nGiáo trình chính: Nghệ thuật nấu ăn, ISBN 9780000000011' });
  assert.equal(res.status, 201);
  const entry = res.body.data.matchedRecommendations.find(r => r.bookTitleId === book.id);
  assert.ok(entry);
  assert.deepEqual(entry.substituteBooks, []);
});

async function createReviewLoan(code, days) {
  const user = await User.create({
    studentCode: code, fullName: 'Test ' + code, email: code.toLowerCase() + '@test.edu',
    passwordHash: ctx.users.sv1.passwordHash, role: 'READER', qrSecretSeed: crypto.randomUUID(),
  });
  const copy = await BookCopy.create({ bookTitleId: ctx.books.net._id, copyCode: code, status: 'BORROWED' });
  const ticket = await LoanTicket.create({
    ticketCode: 'LT-' + code, borrowerId: user._id, issuedByLibrarianId: ctx.users.librarian._id, totalItems: 1,
  });
  const loan = await LoanItem.create({
    ticketId: ticket._id, borrowerId: user._id, bookTitleId: copy.bookTitleId, bookCopyId: copy._id,
    dueDate: new Date(Date.now() + days * 86400000), status: 'BORROWED',
  });
  return { user, copy, loan };
}

test('[R16] A lost or damaged copy needs a valid condition before reissue', async () => {
  for (const conditionIn of ['LOST', 'DAMAGED']) {
    const { copy } = await createReviewLoan('R16-' + conditionIn, 5);
    const returned = await demoRequest('librarian', 'post', '/loans/return-copy')
      .send({ copyCode: copy.copyCode, conditionIn });
    assert.equal(returned.status, 200);
    const patch = fields => demoRequest('librarian', 'patch', '/copies/' + copy.id).send(fields);
    assert.equal((await patch({ status: 'AVAILABLE' })).body.errorCode, 'COPY_INSPECTION_REQUIRED');
    assert.equal((await patch({ status: 'AVAILABLE', condition: 'DAMAGED' })).status, 400);
    const ready = await patch({ status: 'AVAILABLE', condition: 'GOOD' });
    assert.equal(ready.status, 200);
    assert.equal(ready.body.data.copy.condition, 'GOOD');
  }
});

test('[R16] Renewal checks the debt threshold and restarts the reminder for the new due date', async () => {
  const { user, loan } = await createReviewLoan('R16-RENEW', 4);
  const service = require('../src/modules/m1-loans/m1.loans.service');
  await User.updateOne({ _id: user._id }, { unpaidFineTotal: 1000000 });
  const [item] = await service.getMyLoans(user._id);
  assert.equal(item.canRenew, false);
  assert.match(item.renewDisabledReason, /Dư nợ/);
  await assert.rejects(service.renewLoanItem(loan.id, user), /Dư nợ/);
  await User.updateOne({ _id: user._id }, { unpaidFineTotal: 0 });
  const remind = due => remindDueSoonLoans(new Date(+due - 43200000));
  await remind(loan.dueDate);
  assert.ok((await LoanItem.findById(loan.id)).dueSoonReminderSentAt);
  const renewed = await service.renewLoanItem(loan.id, user);
  assert.equal(renewed.dueSoonReminderSentAt, null);
  await remind(renewed.dueDate);
  assert.equal(+(await LoanItem.findById(loan.id)).dueSoonReminderSentAt, +renewed.dueDate - 43200000);
  assert.equal((await remind(renewed.dueDate)).remindedCount, 0);
});

test('[R16] Reference-only inventory is not a loan in restock forecasts', async () => {
  const book = await BookTitle.create({ title: 'R16 Atlas', category: 'Địa lý', isbn: '9780000000035' });
  await BookCopy.create({ bookTitleId: book._id, copyCode: 'R16-REF', borrowType: 'REFERENCE_ONLY' });
  await require('../src/modules/m1-loans/m1.helpers').syncBookTitleCounts(book._id);
  const res = await demoRequest('admin', 'get', '/admin/analytics/dashboard');
  const rec = res.body.data.purchaseRecommendations.find(r => r._id === book.id);
  assert.match(rec.formulaBreakdown, /đang mượn 0\/1/);
});


test('[R16] Failed checkout restores counters, copies and ticket after a partial write', async t => {
  const loanService = require('../src/modules/m1-loans/m1.loans.service');
  const user = await User.create({
    studentCode: 'R16-ROLLBACK', fullName: 'Test rollback', email: 'rollback@test.edu',
    passwordHash: ctx.users.sv1.passwordHash, role: 'READER', qrSecretSeed: crypto.randomUUID(),
  });
  const ids = [ctx.books.ai._id, ctx.books.net._id];
  const copies = await Promise.all(ids.map((bookTitleId, i) =>
    BookCopy.create({ bookTitleId, copyCode: 'R16-ROLLBACK-' + i })));
  const counts = () => Promise.all(ids.map(async id => (await BookTitle.findById(id)).borrowCount));
  const before = await counts();
  const update = BookTitle.findByIdAndUpdate;
  t.mock.method(BookTitle, 'findByIdAndUpdate', function (id, changes, options) {
    if (id.equals(ids[1]) && changes.$inc?.borrowCount === 1) throw new Error('simulated count failure');
    return update.call(this, id, changes, options);
  });
  await SystemPolicy.updateOne({ key: 'DEFAULT_POLICY' }, { maxBorrowBooksStudent: 5 });
  await assert.rejects(loanService.checkoutLoans(ctx.users.librarian, {
    studentQrToken: generateStudentQrToken(user), copyCodes: copies.map(c => c.copyCode),
  }), /simulated count failure/);
  assert.deepEqual(await counts(), before);
  assert.equal(await LoanTicket.countDocuments({ borrowerId: user._id }), 0);
  assert.equal(await LoanItem.countDocuments({ borrowerId: user._id }), 0);
  assert.equal(await BookCopy.countDocuments({ _id: { $in: copies.map(c => c._id) }, status: 'AVAILABLE' }), 2);
});

test('[R16] A zero overdue rate clears unpaid accruals in both normal and automatic loss processing', async () => {
  const { markOverdueLoans } = require('../src/modules/m1-loans/m1.cron');
  const a = await createReviewLoan('R16-FINE-A', -7);
  const b = await createReviewLoan('R16-FINE-B', -8);
  const setRate = rate => SystemPolicy.updateOne({ key: 'DEFAULT_POLICY' }, { finePerDay: rate });
  await setRate(5000);
  await markOverdueLoans();
  const open = loan => FineLedger.findOne({ loanItemId: loan._id, reason: 'OVERDUE', status: 'UNPAID' });
  assert.ok((await open(a.loan)).amount > 0);
  assert.ok((await open(b.loan)).amount > 0);
  await LoanItem.updateOne({ _id: b.loan._id }, { dueDate: new Date(Date.now() - 31 * 86400000) });
  await setRate(0);
  await markOverdueLoans();
  assert.equal(await open(a.loan), null);
  assert.equal(await open(b.loan), null);
  assert.equal((await User.findById(a.user.id)).unpaidFineTotal, 0);
  const lost = await FineLedger.findOne({ loanItemId: b.loan._id, reason: 'LOST' });
  assert.ok(lost.amount > 0);
  assert.equal((await User.findById(b.user.id)).unpaidFineTotal, lost.amount);
  await setRate(5000);
});

test('[Clock] Refuse backdated returns without changing the loan, stock, fines or debt', async () => {
  const { loan, copy, user } = await createReviewLoan('CLOCK-RETURN', 4);
  const submit = conditionIn => demoRequest('librarian', 'post', '/loans/return-copy')
    .send({ copyCode: copy.copyCode, loanItemId: loan.id, conditionIn });
  const lookup = () => demoRequest('librarian', 'get', '/copies/by-code/' + copy.copyCode);
  // A stale POS tab may still hold a valid preview when the server clock changes.
  assert.equal((await lookup()).body.data.returnDisabledReason, '');
  const future = new Date(Date.now() + 86400000);
  await LoanItem.updateOne({ _id: loan.id }, { borrowedAt: future });
  const readState = () => Promise.all([
    LoanItem.findById(loan.id).lean(), BookCopy.findById(copy.id).lean(),
    BookTitle.findById(copy.bookTitleId).lean(), User.findById(user.id).lean(),
    FineLedger.find({ loanItemId: loan.id }).lean(), Notification.countDocuments({ userId: user.id }),
  ]);
  const before = await readState();
  for (const condition of ['GOOD', 'DAMAGED', 'LOST']) {
    const result = await submit(condition);
    assert.equal(result.status, 409);
    assert.equal(result.body.errorCode, 'LOAN_TIME_CONFLICT');
    assert.match(result.body.message, /trước thời điểm mượn/);
    assert.equal((await lookup()).body.data.returnDisabledReason, result.body.message);
    assert.deepEqual(await readState(), before);
  }
  await LoanItem.updateOne({ _id: loan.id }, { borrowedAt: loan.borrowedAt });
  assert.equal((await submit('GOOD')).status, 200);
});

test('[Clock] Refuse early renewals in the reader list and on submit without resetting reminders', async () => {
  const { user, loan } = await createReviewLoan('CLOCK-RENEW', 4);
  const token = readerFixtureToken(user);
  const list = async () => (await request(app).get('/api/v1/loans/my')
    .set('Authorization', 'Bearer ' + token).expect(200)).body.data[0];
  const renew = () => request(app).post('/api/v1/loans/items/' + loan.id + '/renew')
    .set('Authorization', 'Bearer ' + token).send({});
  assert.equal((await list()).canRenew, true);
  await LoanItem.updateOne({ _id: loan.id }, {
    borrowedAt: new Date(Date.now() + 60000), dueSoonReminderSentAt: new Date(),
  });
  const before = await LoanItem.findById(loan.id).lean();
  const result = await renew();
  assert.equal(result.status, 409);
  assert.equal(result.body.errorCode, 'LOAN_TIME_CONFLICT');
  const item = await list();
  assert.equal(item.canRenew, false);
  assert.equal(item.renewDisabledCode, 'LOAN_TIME_CONFLICT');
  assert.match(item.renewDisabledReason, /trước thời điểm mượn/);
  assert.equal(item.renewDisabledReason, result.body.message);
  assert.deepEqual(await LoanItem.findById(loan.id).lean(), before);
  await LoanItem.updateOne({ _id: loan.id }, { borrowedAt: loan.borrowedAt });
  assert.equal((await list()).canRenew, true);
  assert.equal((await renew()).status, 200);
  assert.equal((await LoanItem.findById(loan.id)).renewalCount, 1);
});

test('[Clock] A one-millisecond rollback is blocked, equality is allowed for returns and renewals', async t => {
  const { user, copy, loan } = await createReviewLoan('CLOCK-BOUNDARY', 4);
  const service = require('../src/modules/m1-loans/m1.loans.service');
  const renew = () => service.renewLoanItem(loan.id, user);
  const giveBack = () => service.returnCopy(ctx.users.librarian, { copyCode: copy.copyCode, conditionIn: 'GOOD' });
  t.mock.timers.enable({ apis: ['Date'], now: +loan.borrowedAt - 1 });
  await assert.rejects(renew(), { errorCode: 'LOAN_TIME_CONFLICT' });
  await assert.rejects(giveBack(), { errorCode: 'LOAN_TIME_CONFLICT' });
  t.mock.timers.tick(1);
  assert.equal((await renew()).renewalCount, 1);
  await giveBack();
  const returned = await LoanItem.findById(loan.id);
  assert.equal(returned.status, 'RETURNED');
  assert.equal(+returned.returnedAt, +loan.borrowedAt);
});

test('[Catalog] Legacy books use the same faculty and type in filters, counts, search and details', async () => {
  const it = 'Khoa Công nghệ Thông tin';
  const economics = 'Khoa Kinh tế';
  const category = 'Công nghệ Thông tin - CL01';
  // Bypass Mongoose defaults to reproduce titles saved before the new fields existed.
  const rows = [
    { title: 'CL01 Kiến trúc máy tính', category, availableCopies: 1 },
    { title: 'CL01 Quản trị hệ thống', category, faculty: null, bookType: '', availableCopies: 0 },
    { title: 'CL01 Luận văn', category, faculty: ' ', availableCopies: 1 },
    { title: 'CL01 Sách liên ngành', category, faculty: economics, bookType: 'REFERENCE' },
    { title: 'CL01 Kinh doanh', category: 'Kinh tế & Quản trị - CL01' },
  ];
  await BookTitle.collection.insertMany(rows);
  const list = async query => (await request(app).get('/api/v1/books')
    .query({ search: 'CL01', ...query }).expect(200)).body.data;
  const first = await list({ faculty: it, limit: 2 });
  assert.ok(first.taxonomy[it].includes(category));
  assert.ok(first.taxonomy[economics].includes('Kinh tế & Quản trị - CL01'));
  assert.equal(first.pagination.total, 3);
  assert.equal(first.pagination.totalPages, 2);
  const second = await list({ faculty: it, limit: 2, page: 2 });
  const all = first.items.concat(second.items);
  assert.equal(new Set(all.map(b => b._id)).size, 3);
  assert.ok(all.every(b => b.faculty === it));
  const filtered = await list({ faculty: it, category, bookType: 'TEXTBOOK', availableOnly: true });
  assert.deepEqual(filtered.items.map(b => b.title), [rows[0].title]);
  assert.equal((await list({ faculty: economics })).pagination.total, 2);
  assert.equal((await list({ faculty: economics, category, search: 'Khoa Kinh tế' })).pagination.total, 1);
  const thesis = await list({ faculty: it, category, bookType: 'THESIS', missingMetadata: true });
  assert.equal(thesis.pagination.total, 1);
  const detail = (await request(app).get('/api/v1/books/' + thesis.items[0]._id).expect(200)).body.data.book;
  assert.equal(detail.faculty, it);
  assert.equal(detail.bookType, 'THESIS');
  assert.equal((await BookTitle.collection.findOne({ title: rows[0].title })).faculty, undefined);
});

test('[Catalog] Digital filters infer the faculty before pagination and respect document visibility', async () => {
  const faculty = 'Khoa Cơ khí Chế tạo máy';
  const category = 'Cơ điện tử & Robot - CL02';
  const rows = [
    { title: 'CL02 Robot', category },
    { title: 'CL02 PLC', category, faculty: '' },
    { title: 'CL02 Restricted', category, faculty: 'Khoa hạn chế CL02', allowedRoles: ['ADMIN'] },
    { title: 'CL02 Private', category, faculty: 'Khoa riêng CL02', isPrivate: true, uploadedById: ctx.users.sv2._id },
  ].map(doc => ({ ...doc, fileHashSha256: crypto.randomUUID(), accessLevel: 'STREAM_ONLY' }));
  await DigitalDocument.collection.insertMany(rows);
  const list = async query => (await request(app).get('/api/v1/digital-docs')
    .set('Authorization', 'Bearer ' + ctx.tokens.sv1)
    .query({ search: 'CL02', ...query }).expect(200)).body.data;
  const result = await list({ faculty, category, limit: 1, page: 2 });
  assert.equal(result.total, 2);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].faculty, faculty);
  assert.ok(result.taxonomy[faculty].includes(category));
  assert.ok(!result.faculties.some(name => name.includes('CL02')));
  assert.equal((await list({ faculty: 'ALL', category: 'ALL' })).total, 2);
  assert.equal((await list({ faculty: 'Khoa riêng CL02' })).total, 0);
});

test('[Reader] All 29 Vietnamese sample pages retain searchable text, chapter starts and printed numbering', async () => {
  const specs = require('../seeds/samples/vi/textbooks.json');
  const { extractPdfPagesAndOutline } = require('../src/modules/m4-rag-ai/pdfParser.service');
  const { renderWatermarkedPage } = require('../src/modules/m3-digital/m3.pages.service');
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const compact = str => str.normalize('NFC').replace(/[^\p{L}\d]/gu, '');
  assert.deepEqual(specs.map(s => s.pages.length), [12, 6, 6, 5]);
  for (const [i, spec] of specs.entries()) {
    const pdf = path.join(__dirname, '../seeds/samples/vi', spec.key);
    const { pages, outlineChapters } = await extractPdfPagesAndOutline(pdf);
    assert.equal(pages.length, spec.pages.length);
    assert.deepEqual(outlineChapters.map(c => c.pdfPageStart), i === 0 ? [7, 9, 11] : [1, 3, 5]);
    assert.ok(outlineChapters.every(c => c.title.startsWith('Chương ')));
    fs.copyFileSync(pdf, path.join(env.storagePdfsDir, spec.key));
    const doc = { _id: new mongoose.Types.ObjectId(), fileStorageKey: spec.key };
    for (const [n, page] of pages.entries()) {
      const source = spec.pages[n];
      assert.equal(page.printedPageLabel, source.footerLabel);
      assert.match(page.text, /[\u1ea0-\u1ef9]/u);
      for (const paragraph of source.paragraphs) {
        assert.ok(compact(page.text).includes(compact(paragraph)), spec.key + ' page ' + (n + 1));
      }
      const buffer = await renderWatermarkedPage({ doc, pageNumber: n + 1, user: ctx.users.sv1 });
      const img = await loadImage(buffer);
      const context = createCanvas(img.width, img.height).getContext('2d');
      context.drawImage(img, 0, 0);
      const pixels = context.getImageData(0, 165, img.width, img.height - 310).data;
      let ink = 0;
      for (let p = 0; p < pixels.length; p += 4) if (pixels[p + 2] < 140) ink++;
      assert.ok(ink > 3000, 'Blank body in ' + spec.key + ' page ' + (n + 1));
    }
  }
});

test('[Reader] Word boxes hide text, highlight citations and resolve a selection only for an authorized reader', async () => {
  const doc = ctx.docs.osDoc;
  const pageUrl = '/digital-docs/' + doc._id + '/pages/7/text';
  const askUrl = '/ai-reader/' + doc._id + '/explain-selection';
  const quote = 'Process Control Block (PCB)';
  const layout = (await demoRequest('sv1', 'get', pageUrl).expect(200)).body.data;
  assert.ok(layout.items.length > 4);
  for (const item of layout.items) {
    assert.deepEqual(Object.keys(item).sort(), ['angle', 'height', 'left', 'top', 'width']);
    assert.ok(Object.values(item).every(Number.isFinite));
  }
  const highlighted = (await demoRequest('sv1', 'post', pageUrl).send({ quote }).expect(200)).body.data;
  assert.ok(!JSON.stringify(highlighted).includes('Process'));
  const wordRange = highlighted.highlight;
  assert.equal(wordRange.end - wordRange.start, 3);
  const ask = body => demoRequest('sv1', 'post', askUrl).send({ pdfPageNumber: 7, ...body });
  const result = await ask({ wordRange }).expect(200);
  assert.equal(result.body.data.citations[0].pdfPageNumber, 7);
  assert.ok(result.body.data.answerMarkdown);
  for (const range of [{ start: -1, end: 2 }, { start: 4, end: 2 }, { start: 0, end: 80 },
    { start: layout.items.length, end: layout.items.length }]) {
    await ask({ wordRange: range }).expect(400);
  }
  await ask({ wordRange, selectedText: quote }).expect(400);
  await ask({ selectedText: 'a'.repeat(501) }).expect(400);
  await ask({ selectedText: 'abc '.repeat(81) }).expect(400);
  await request(app).post('/api/v1' + askUrl).send({ pdfPageNumber: 7, wordRange }).expect(401);
  await request(app).post('/api/v1' + pageUrl).send({ quote }).expect(401);
  const { insertedId } = await DigitalDocument.collection.insertOne({
    title: 'Private selection', fileHashSha256: crypto.randomUUID(), isPrivate: true,
    uploadedById: ctx.users.sv2._id, pageCount: 1,
  });
  await demoRequest('sv1', 'post', '/ai-reader/' + insertedId + '/explain-selection')
    .send({ pdfPageNumber: 1, wordRange }).expect(403);
});

test('[Reader] Fresh sample data keeps four Vietnamese files and resolves PCB on PDF 7, printed 1', async () => {
  const { seedDigitalDocuments } = require('../src/seeds/seed');
  const specs = require('../seeds/samples/vi/textbooks.json');
  await seedDigitalDocuments(new Map([['librarian@smartlib.edu.vn', ctx.users.librarian]]), new Map(), 'vi');
  for (const spec of specs) {
    const doc = await DigitalDocument.findOne({ fileStorageKey: spec.key }).lean();
    assert.equal(doc.ingestionStatus, 'READY');
    assert.equal(doc.pageCount, spec.pages.length);
    assert.equal(doc.chapters.length, 3);
    const bytes = fs.readFileSync(path.join(env.storagePdfsDir, spec.key));
    assert.equal(doc.fileHashSha256, crypto.createHash('sha256').update(bytes).digest('hex'));
    assert.equal(await models.DocumentChunk.countDocuments({ documentId: doc._id }), spec.pages.length);
    if (doc.pageCount !== 12) continue;
    await demoRequest('sv1','post','/digital-docs/' + doc._id + '/loans').expect(201);
    const quote = 'Mỗi tiến trình có một khối PCB lưu trạng thái';
    const layout = await demoRequest('sv1', 'post', '/digital-docs/' + doc._id + '/pages/7/text')
      .send({ quote }).expect(200);
    const wordRange = layout.body.data.highlight;
    assert.ok(wordRange);
    const response = await demoRequest('sv1', 'post', '/ai-reader/' + doc._id + '/explain-selection')
      .send({ pdfPageNumber: 7, wordRange }).expect(200);
    const [citation] = response.body.data.citations;
    assert.equal(citation.pdfPageNumber, 7);
    assert.equal(citation.printedPageLabel, '1');
    assert.ok(citation.quoteSnippet.includes(quote));
  }
});

test('[School] Every shared K23 major defaults to its primary faculty, independent of object key order', () => {
  const { inferFaculty } = require('../src/auth/school');
  const { programsByMajorAndFaculty } = require('../src/config/school2023.json');
  const defaults = { 110:'18', 116:'07', 119:'01', 124:'22', 142:'01', 143:'02',
    144:'02', 145:'03', 146:'02', 149:'04', 151:'01', 161:'01' };
  for (const [major, faculties] of Object.entries(programsByMajorAndFaculty)) {
    const codes = Object.keys(faculties);
    const expected = codes.length === 1 ? codes[0] : defaults[major];
    assert.ok(expected, major);
    assert.equal(inferFaculty('23' + major + '001').facultyCode, expected, major);
  }
  assert.equal(inferFaculty('23999000').facultyCode, undefined);
});

test('[School] Direct sign-in, immediate reader access, faculty, session and expiry', async t => {
  const old = env.googleClientId;
  env.googleClientId = 'test-client';
  t.after(() => { env.googleClientId = old; });
  const studentCode = '23110999';
  const profile = { email: studentCode + '@student.hcmute.edu.vn', hd: env.googleHostedDomain,
    email_verified: true, name: 'Sinh viên thử', sub: 'google-example-22' };
  t.mock.method(require('google-auth-library').OAuth2Client.prototype, 'verifyIdToken', async ({ idToken, audience }) => {
    if (idToken === 'invalid' || audience !== 'test-client') throw Error('Bad token');
    return { getPayload: () => ({ ...profile, ...JSON.parse(idToken) }) };
  });
  const signIn = (props = {}) => request(app).post('/api/v1/auth/google').send({ credential: JSON.stringify(props) });
  await request(app).post('/api/v1/auth/login').send({ email: 'sv1@test.edu', password: 'Test@1234' }).expect(401);
  await request(app).post('/api/v1/auth/register').send({}).expect(404);
  await demoRequest('librarian', 'get', '/auth/qr-token').expect(403);
  await request(app).post('/api/v1/auth/demo').send({ account: 'admin' }).expect(403);
  await request(app).post('/api/v1/auth/google').send({ credential: 'invalid' }).expect(401);
  for (const bad of [{ email: studentCode + '@gmail.com' }, { hd: '' }, { email_verified: false },
    { email: 'admin@student.hcmute.edu.vn' }, { hd: 'another.edu.vn' }]) {
    assert.equal((await signIn(bad)).body.errorCode, 'SCHOOL_EMAIL_REQUIRED');
  }
  assert.equal(await models.User.countDocuments({ studentCode }), 0);
  const [first, concurrent] = await Promise.all([signIn().expect(200), signIn().expect(200)]);
  const { user, token } = first.body.data;
  assert.equal(user.role, 'READER');
  assert.equal(user.studentCode, studentCode);
  assert.equal(user.authProvider, 'GOOGLE');
  assert.equal(user.status, 'ACTIVE');
  assert.equal(user.fullName, profile.name);
  assert.ok(new Date(user.cardExpiryDate) > new Date());
  assert.equal(concurrent.body.data.user._id, user._id);
  assert.equal(await models.User.countDocuments({ studentCode }), 1);
  assert.equal(user.facultyCode, '18');
  assert.equal(user.department, 'Khoa Công nghệ Thông tin');
  assert.equal(user.programCode, undefined);
  assert.equal(user.qrSecretSeed, undefined);
  assert.equal(user.passwordHash, undefined);
  const key = require('../seeds/samples/vi/textbooks.json')[0].key;
  const doc = await DigitalDocument.findOne({ fileStorageKey: key });
  const auth = 'Bearer ' + token;
  const qr = () => request(app).get('/api/v1/auth/qr-token').set('Authorization', auth);
  const result = (await qr().expect(200)).body.data;
  assert.ok(new Date(result.expiresAt) > new Date());
  const preview = await demoRequest('librarian', 'post', '/loans/preview-student-qr')
    .send({ studentQrToken: result.token }).expect(200);
  assert.equal(preview.body.data.user.studentCode, studentCode);
  assert.equal(preview.body.data.eligibility.eligible, true);
  await request(app).get('/api/v1/digital-docs/' + doc.id + '/pages/7').set('Authorization', auth).expect(403);
  await request(app).post('/api/v1/digital-docs/' + doc.id + '/loans').set('Authorization', auth).expect(201);
  await request(app).get('/api/v1/digital-docs/' + doc.id + '/pages/7').set('Authorization', auth).expect(200);
  const ai = await request(app).post('/api/v1/ai-reader/' + doc.id + '/ask')
    .set('Authorization', auth).send({ question: 'Tóm tắt trang PDF 7' }).expect(200);
  assert.ok(ai.body.data.isAnsweredInBook);
  await demoRequest('sv1', 'get', '/auth/memberships').expect(403);
  const table = (await demoRequest('admin','get','/auth/memberships').expect(200)).body.data;
  assert.equal(table.defaultFacultyByMajor['110'], '18');
  await demoRequest('admin', 'post', '/auth/memberships').send({ studentCode }).expect(404);
  const assign = (fields, role='admin') => demoRequest(role,'patch','/auth/memberships').send({
    studentCode, facultyCode:'18', programCode:'23110', ...fields,
  });
  await assign({}, 'sv1').expect(403);
  await assign({ programCode:'23110FIE' }).expect(400);
  await assign({}).expect(200);
  const returning = (await signIn().expect(200)).body.data.user;
  assert.equal(returning.facultyCode, '18');
  assert.equal(returning.cardExpiryDate, user.cardExpiryDate);
  assert.equal(user.googleSub, undefined);
  assert.equal((await signIn().expect(200)).body.data.user._id, user._id);
  await signIn({ sub: 'other-identity' }).expect(409);
  await models.User.updateOne({ studentCode }, { status: 'SUSPENDED' });
  await qr().expect(403);
  await signIn().expect(403);
  await demoRequest('admin','patch','/admin/users/' + user._id + '/status')
    .send({status:'ACTIVE',cardExpiryDate:new Date(1).toISOString()}).expect(200);
  assert.equal(await models.DigitalLoan.countDocuments({userId:user._id,status:'ACTIVE'}),0);
  await qr().expect(401);
  assert.equal((await signIn()).body.errorCode, 'CARD_EXPIRED');

  const otherCode = '23110159';
  const identity = { sub: 'second-account-22', email: otherCode + '@student.hcmute.edu.vn' };
  await signIn(identity).expect(200);
  await User.updateOne({ studentCode: otherCode }, { $unset: { facultyCode: 1 }, $set: { department: '' } });
  const repaired = (await signIn(identity).expect(200)).body.data.user;
  assert.equal(repaired.facultyCode, '18');
  assert.equal(repaired.department, 'Khoa Công nghệ Thông tin');
  await assign({ studentCode: otherCode, facultyCode: '09', programCode: '23110FIE' }).expect(200);
  const other = (await signIn(identity).expect(200)).body.data;
  assert.equal(other.user.facultyCode, '09');
  assert.equal(other.user.department, 'Khoa Đào tạo Quốc tế');
  assert.equal(other.user.programCode, '23110FIE');
  assert.equal((await signIn(identity).expect(200)).body.data.user._id, other.user._id);
  const { enforceDocumentAccess } = require('../src/modules/m3-digital/m3.service');
  assert.doesNotThrow(() => enforceDocumentAccess({ allowedDepartments: ['09'] }, other.user));
  assert.throws(() => enforceDocumentAccess({ allowedDepartments: ['09'] }, null), {errorCode:'DOC_DEPT_FORBIDDEN'});
  assert.throws(() => enforceDocumentAccess({ allowedDepartments: ['18'] }, other.user), {errorCode:'DOC_DEPT_FORBIDDEN'});
  await request(app).patch('/api/v1/auth/me').set('Authorization', 'Bearer ' + other.token)
    .send({fullName: 'Sinh viên', department:'Khoa Công nghệ Thông tin'}).expect(403);
  for (const status of ['SUSPENDED','ACTIVE']) {
    await demoRequest('admin','patch','/admin/users/' + other.user._id + '/status').send({ status }).expect(200);
  }
  await request(app).get('/api/v1/auth/me').set('Authorization', 'Bearer ' + other.token).expect(401);
  await signIn(identity).expect(200);

  const unique = (await signIn({ email:'23133001@student.hcmute.edu.vn', sub:'k23-data' }).expect(200)).body.data.user;
  assert.equal(unique.facultyCode, '18');
  const unknown = (await signIn({ email:'24133001@student.hcmute.edu.vn', sub:'other-cohort' }).expect(200)).body.data.user;
  assert.equal(unknown.facultyCode, undefined);
  await signIn({ email:'23133001@student.hcmute.edu.vn', sub:'other-cohort' }).expect(409);
  await User.create({ studentCode:'23110160',email:'23110160@student.hcmute.edu.vn',fullName:'Nhân viên',
    role:'LIBRARIAN', passwordHash:ctx.users.sv1.passwordHash,qrSecretSeed:crypto.randomUUID() });
  await signIn({email:'23110160@student.hcmute.edu.vn', sub:'staff-sub'}).expect(409);
  const legacy = await User.create({ studentCode:'23110161',email:'23110161@student.hcmute.edu.vn',fullName:'Bạn đọc cũ',
    role:'READER', department:'Tự khai', unpaidFineTotal:12345, passwordHash:ctx.users.sv1.passwordHash,
    qrSecretSeed:crypto.randomUUID() });
  const linked = (await signIn({email:legacy.email,sub:'linked-reader'}).expect(200)).body.data.user;
  assert.equal(linked._id,legacy.id);
  assert.equal(linked.unpaidFineTotal,12345);
  assert.equal(linked.department,'Khoa Công nghệ Thông tin');
  assert.equal((await User.findById(legacy._id).select('+passwordHash')).passwordHash,undefined);
});

test('[AI22] Preserve editions and distinguish course code from course name', async () => {
  const analyze = async syllabusText => (await demoRequest('sv1','post','/syllabus/analyze').send({ syllabusText }).expect(201)).body.data;
  const course = await analyze(fs.readFileSync(path.join(__dirname,'../seeds/samples/syllabus_it301_operating_systems.txt'),'utf8'));
  assert.equal(course.courseName, 'Hệ điều hành & Kiến trúc Máy tính');
  assert.equal(course.courseCode, 'IT301');
  for (const sep of [' ', '\n']) {
    const report = await analyze('Tên môn học: Hệ điều hành\nTài liệu tham khảo:\nGiáo trình Hệ điều hành' + sep + 'ISBN: 9780262046305');
    assert.ok(report.extractedReferences.some(r => r.isbn === '9780262046305' && !r.matchedInLibrary), JSON.stringify(report.extractedReferences));
  }
});

test('[AI22] Page-specific answers, unavailable pages, local facts and separate subjects', async t => {
  const rag = require('../src/modules/m4-rag-ai/rag.service');
  const specs = require('../seeds/samples/vi/textbooks.json');
  const ids = await Promise.all(specs.map(async spec => String((await DigitalDocument.findOne({ fileStorageKey: spec.key }))._id)));
  const reader = { user: ctx.users.sv1, userId: ctx.users.sv1._id, docId: ids[0] };
  // Set up the remaining titles for comparison in a test library with a larger allowance.
  await demoRequest('admin','put','/admin/policies').send({maxDigitalLoansPerReader: 10}).expect(200);
  t.after(async () => {
    await demoRequest('admin','put','/admin/policies').send({maxDigitalLoansPerReader: 3}).expect(200);
    await models.DigitalLoan.deleteMany({userId:{$in:[ctx.users.sv1._id,ctx.users.sv3._id]}});
  });
  for (const id of ids.slice(1)) await demoRequest('sv1','post','/digital-docs/'+id+'/loans').expect(201);
  const documents = require('../src/modules/m3-digital/m3.service');
  assert.equal((await documents.getReadingProgress(ids[0], reader.userId)).lastReadPage, 1);
  const ask = (question, options) => rag.askDocumentQuestion({ ...reader, question, ...options });
  for (const [q,page] of [['Tóm tắt trang 8',8],['Tóm tắt trang in 1',7],['Tóm tắt trang PDF 10',10]]) {
    const answer = await ask(q);
    assert.ok(answer.isAnsweredInBook && answer.citations.length && answer.citations.every(c => c.pdfPageNumber === page), answer.answerMarkdown);
  }
  for (const [q,opts] of [['Tóm tắt trang 99'], ['Tóm tắt trang -1'], ['Tóm tắt trang 7-10'],
    ['Tóm tắt trang 8',{chapterIndex:2}], ['Mua CPU ở đâu?'], ['Tóm tắt giá CPU bao nhiêu tiền ở trang 8']]) {
    const response = await ask(q,opts);
    assert.ok(!response.isAnsweredInBook && !response.citations.length, response.answerMarkdown);
  }
  for (const [topic, other] of [['Two-Phase Locking',1],['So sánh quản lý tiến trình, bộ nhớ và đồng bộ hóa',2]]) {
    const result = await rag.compareDocuments({ user: reader.user, documentIds:[ids[0],ids[other]], topic });
    assert.equal(result.hasSufficientEvidence, false, topic);
  }
  const cards = (await rag.generateFlashcards({ ...reader, count: 6, chapterIndex:2 })).cards;
  const quiz = await rag.generateQuiz({ ...reader, count: 5 });
  const rrf = await ask('Hằng số k trong RRF là bao nhiêu?', {docId:ids[3]});
  const coffman = await ask('4 điều kiện Coffman là gì?');
  assert.ok(cards.length >= 4);
  assert.ok(new Set(quiz.questions.map(q => q.sourcePdfPage)).size >= 3);
  assert.match(coffman.answerMarkdown,/Circular Wait/i);
  assert.match(rrf.answerMarkdown,/\b60\b/);
});

test('[Reader22] Expiry blocks further reading, bookmarks, new shelf entries and reviews', async () => {
  const key = require('../seeds/samples/vi/textbooks.json')[0].key;
  const doc = await DigitalDocument.findOne({ fileStorageKey: key });
  const target = { itemType: 'DOCUMENT', targetId: String(doc._id) };
  const engagement = require('../src/modules/m5-syllabus/engagement.service');
  const progress = '/digital-docs/' + doc._id + '/progress';
  const checkout = await demoRequest('sv1','post','/digital-docs/' + doc.id + '/loans').expect(201);
  await demoRequest('sv1','get',progress).expect(200);
  await DigitalDocument.updateOne({ _id: doc._id }, { availableUntil: new Date(1) });
  try {
    await demoRequest('sv1','get',progress).expect(403);
    await assert.rejects(require('../src/modules/m3-digital/m3.service').upsertReadingProgress(
      doc._id, ctx.users.sv1._id, { lastReadPage: 2 }), { statusCode: 403 });
    await assert.rejects(engagement.addToShelf(ctx.users.sv1._id, target), { statusCode: 403 });
    await assert.rejects(engagement.upsertReview(ctx.users.sv1._id, { ...target, rating: 5 }), { statusCode: 403 });
  } finally {
    await DigitalDocument.updateOne({ _id: doc._id }, { availableUntil: doc.availableUntil || null });
    await models.DigitalLoan.deleteOne({ _id: checkout.body.data._id });
  }
});

test('[Desk22] Exclude late estimates and lock borrow type until returned', async () => {
  const books = require('../src/modules/m1-loans/m1.books.service');
  const availability = require('../src/shared/services/availability.service');
  const { copy, loan } = await createReviewLoan('LATE22', -2);
  const book = await BookTitle.create({ title: 'Kho thử dự báo', isbn: '9780306406140',
    category: 'Kỹ thuật', authors: ['Nhóm thử'], defaultShelfLocation: ctx.books.net.defaultShelfLocation });
  await BookCopy.updateOne({ _id:copy._id }, { bookTitleId:book._id });
  await LoanItem.updateOne({ _id:loan._id }, { bookTitleId:book._id });
  await assert.rejects(books.updateBookCopy(copy.id,{borrowType:'REFERENCE_ONLY'}), {errorCode:'COPY_CURRENTLY_BORROWED'});
  const check = async expected => {
    const detail = await books.getBookDetail(book.id);
    const [summary] = await availability.getBookAvailabilitySummary([book.id]);
    assert.deepEqual(summary.earliestReturnDate, expected);
    assert.deepEqual(detail.earliestReturnDate, expected);
  };
  await check(null);
  const future = await createReviewLoan('FUTURE22', 3);
  await BookCopy.updateOne({ _id:future.copy._id }, { bookTitleId:book._id });
  await LoanItem.updateOne({ _id:future.loan._id }, { bookTitleId:book._id });
  await check(future.loan.dueDate);
});

test('[Desk22] Full-history chart, inventory counts and debts beyond 200 entries', async () => {
  const { user, loan } = await createReviewLoan('BIG22', 1);
  const { getAnalyticsDashboard } = require('../src/modules/m5-syllabus/admin.service');
  const { getAllFines } = require('../src/modules/m1-loans/m1.loans.service');
  await BookTitle.collection.insertMany(Array.from({ length: 51 }, (_,i) => ({
    title: 'Stock 22 ' + i, isbn: 'STOCK22-' + i, availableCopies: 0,
  })));
  const before = new Date();
  before.setDate(before.getDate() - 400);
  await LoanTicket.updateOne({ _id: loan.ticketId }, { borrowedAt: before });
  await LoanTicket.create({ ticketCode: 'LT-BIG22-TODAY', borrowerId: user._id,
    issuedByLibrarianId: ctx.users.librarian._id, totalItems: 3 });
  await FineLedger.collection.insertMany(Array.from({ length:201 }, (_,i) => ({
    userId: user._id, loanItemId:new mongoose.Types.ObjectId(), amount:1000,
    reason:'DAMAGED', status:'UNPAID', createdAt:new Date(Date.now()-1000*i),
  })));
  assert.equal((await getAllFines({ search:user.studentCode })).length, 201);
  const all = await getAnalyticsDashboard({ days: 'all' });
  assert.equal(all.kpis.outOfStockTitlesCount, await BookTitle.countDocuments({availableCopies:0}));
  assert.ok(all.loanCirculationTrend.length >= 401);
  assert.ok(all.loanCirculationTrend.at(-1).borrowed >= 3);
  assert.equal(all.fineSummary.debtors.find(row => row.userId === user.id)?.totalAmount,201000);
});

// Use the four real Vietnamese PDFs installed by the reader tests above.
async function lendingSample(index = 0) {
  const { key } = require('../seeds/samples/vi/textbooks.json')[index];
  const doc = await DigitalDocument.findOne({ fileStorageKey: key });
  const path = '/digital-docs/' + doc.id;
  return {
    id: doc.id, path, ai: '/ai-reader/' + doc.id,
    set: body => demoRequest('librarian', 'patch', path).send(body),
    borrow: reader => demoRequest(reader, 'post', path + '/loans').send({ loanDurationDays: 999 }),
    giveBack: (reader, id) => demoRequest(reader, 'post', path + '/loans/' + id + '/return'),
  };
}

test('[Digital loans] Require checkout before PDF, layout, progress and every AI tool, including comparison', async () => {
  const d = await lendingSample();
  const other = await lendingSample(1);
  await demoRequest('sv1','patch',d.path).send({ loanDurationDays: 1 }).expect(403);
  await d.set({ loanDurationDays: 0 }).expect(400);
  await d.set({ maxConcurrentLoans: 0 }).expect(400);
  await d.set({ loanDurationDays: 7, maxConcurrentLoans: 1 }).expect(200);
  await request(app).post('/api/v1' + d.path + '/loans').expect(401);
  await d.borrow('librarian').expect(403);
  const detail = (await demoRequest('sv1','get',d.path).expect(200)).body.data;
  assert.equal(detail.loanSummary.locked, true);
  assert.equal(detail.accessSummary.effectivePageLimit, 2);
  await request(app).get('/api/v1' + d.path + '/pages/1').expect(200);
  await request(app).get('/api/v1' + d.path + '/pages/2').expect(401);
  await demoRequest('sv1','get',d.path + '/pages/2').expect(200);
  for (const path of ['/pages/3?preview=1', '/pages/3','/pages/7/text', '/progress']) {
    await demoRequest('sv1','get',d.path + path).expect(403);
  }
  await demoRequest('sv1','post',d.path + '/pages/7/text').send({quote:'PCB'}).expect(403);
  await demoRequest('sv1','put',d.path + '/progress').send({lastReadPage:7}).expect(403);
  for (const [op, payload] of [
    ['ask',{question:'PCB là gì?'}], ['summarize-chapter',{chapterIndex:1}], ['summarize-book',{}],
    ['quiz/generate',{count:2}], ['explain-selection',{selectedText:'PCB'}], ['flashcards',{count:2}],
  ]) {
    const res = await demoRequest('sv1','post',d.ai + '/' + op).send(payload).expect(403);
    assert.equal(res.body.errorCode, 'DIGITAL_LOAN_REQUIRED');
  }
  await demoRequest('sv1','get',d.ai + '/history').expect(403);
  await demoRequest('sv1','post','/ai-reader/compare').send({
    documentIds:[other.id,d.id], topic:'Đồng bộ hóa',
  }).expect(403);
  await demoRequest('librarian','get',d.path + '/pages/7/text').expect(200);
  await d.set({loanDurationDays:null}).expect(200);
  await demoRequest('sv1','get',d.path + '/pages/7/text').expect(403);
});

test('[Digital loans] Last slot is exclusive, return releases it, reborrow resumes, stale and foreign returns fail', async () => {
  const d = await lendingSample();
  await d.set({ loanDurationDays: 7, maxConcurrentLoans: 1 }).expect(200);
  const readers = ['sv1','sv3'];
  const results = await Promise.all(readers.map(d.borrow));
  assert.deepEqual(results.map(r=>r.status).sort(), [201,409]);
  const i = results.findIndex(r=>r.status===201);
  const who = readers[i], other = readers[1-i], loan = results[i].body.data;
  assert.equal(results[1-i].body.errorCode,'DIGITAL_NO_SLOTS');
  assert.equal(Date.parse(loan.expiresAt)-Date.parse(loan.borrowedAt),7*86400000);
  await d.borrow(who).expect(409);
  await d.giveBack(other,loan._id).expect(409);
  const summary = (await demoRequest(other,'get',d.path)).body.data.loanSummary;
  assert.equal(summary.remaining,0);
  assert.equal(summary.mine,null);
  await demoRequest(who,'get',d.path+'/pages/7').expect(200);
  await demoRequest(who,'put',d.path+'/progress').send({lastReadPage:7,bookmarks:[{pdfPageNumber:7}]}).expect(200);
  const answer = await demoRequest(who,'post',d.ai+'/ask').send({question:'PCB là gì?'}).expect(200);
  assert.ok(answer.body.data.citations.some(c=>c.pdfPageNumber===7));
  await d.giveBack(who,loan._id).expect(200);
  await demoRequest(who,'get',d.path+'/pages/7').expect(403);
  await demoRequest(who,'get',d.ai+'/history').expect(403);
  const next = (await d.borrow(other).expect(201)).body.data;
  await d.giveBack(other,next._id).expect(200);
  assert.equal((await d.borrow(who).expect(409)).body.errorCode, 'DIGITAL_COOLDOWN');
  await models.DigitalLoan.updateOne({_id:loan._id}, {borrowedAt:new Date(Date.now()-90000000),returnedAt:new Date(Date.now()-86400000)});
  const again = (await d.borrow(who).expect(201)).body.data;
  await d.giveBack(who,loan._id).expect(409);
  const progress = (await demoRequest(who,'get',d.path+'/progress').expect(200)).body.data;
  assert.equal(progress.lastReadPage,7);
  assert.equal(progress.bookmarks[0].pdfPageNumber,7);
  await d.giveBack(who,again._id).expect(200);
  await d.set({loanDurationDays:null}).expect(200);
});

test('[Digital loans] Hard expiry without cron, cutoff, revocation and clock rollback', async () => {
  const d = await lendingSample(1);
  const cutoff = new Date(Date.now()+600000);
  await d.set({ loanDurationDays: 3, maxConcurrentLoans: 1, availableUntil:cutoff }).expect(200);
  const { _id, expiresAt } = (await d.borrow('sv1').expect(201)).body.data;
  assert.equal(expiresAt,cutoff.toISOString());
  await models.DigitalLoan.updateOne({_id},{borrowedAt:new Date(Date.now()+60000)});
  await d.giveBack('sv1',_id).expect(409);
  await demoRequest('sv1','get',d.path+'/pages/1').expect(409);
  await models.DigitalLoan.updateOne({_id},{borrowedAt:new Date(Date.now()-60000),expiresAt:new Date()});
  await demoRequest('sv1','post',d.ai+'/ask').send({question:'Cơ sở dữ liệu?'}).expect(403);
  assert.equal((await models.DigitalLoan.findById(_id)).status,'EXPIRED');
  await demoRequest('sv1','get',d.path+'/pages/3').expect(403);
  assert.equal((await d.borrow('sv1').expect(409)).body.errorCode, 'DIGITAL_COOLDOWN');
  const next = (await d.borrow('sv3').expect(201)).body.data;
  await d.set({isRevoked:true}).expect(200);
  await demoRequest('sv3','get',d.path+'/pages/1').expect(403);
  assert.equal((await models.DigitalLoan.findById(next._id)).status,'EXPIRED');
  await d.set({loanDurationDays:null,availableUntil:null,isRevoked:false}).expect(200);
});

test('[Digital loans] Independent per-reader cap across documents and unlimited concurrent readers', async () => {
  const docs = await Promise.all([lendingSample(2),lendingSample(3)]);
  const policy = n => demoRequest('admin','put','/admin/policies').send({maxDigitalLoansPerReader:n});
  await policy(1).expect(200);
  for (const d of docs) await d.set({loanDurationDays:2,maxConcurrentLoans:null}).expect(200);
  const pair = await Promise.all(docs.map(d=>d.borrow('sv1')));
  assert.deepEqual(pair.map(r=>r.status).sort(),[201,409]);
  assert.equal(pair.find(r=>r.status===409).body.errorCode,'DIGITAL_READER_LIMIT');
  const active = docs[pair.findIndex(r=>r.status===201)];
  await active.borrow('sv3').expect(201);
  await active.set({maxConcurrentLoans:1}).expect(409);
  const mine = (await demoRequest('sv1','get','/digital-loans/mine').expect(200)).body.data;
  assert.equal(mine.limit,1);
  assert.equal(mine.items.length,1);
  assert.equal(mine.items[0].documentId._id,active.id);
  for (const d of docs) {
    await d.set({isRevoked:true}).expect(200);
    await d.set({isRevoked:false,loanDurationDays:null}).expect(200);
  }
  assert.equal((await demoRequest('sv1','get','/digital-loans/mine')).body.data.items.length,0);
  await policy(3).expect(200);
});

test('[Digital loans] Only owner can renew once in final day, from previous expiry, with separate history', async () => {
  const d = await lendingSample();
  await d.set({loanDurationDays:null, maxConcurrentLoans:null}).expect(200);
  const loan = (await d.borrow('sv5').expect(201)).body.data;
  assert.equal(Date.parse(loan.expiresAt)-Date.parse(loan.borrowedAt),7*86400000);
  const renew = who => demoRequest(who,'post',d.path+'/loans/'+loan._id+'/renew');
  const edit = changes => models.DigitalLoan.updateOne({_id:loan._id},{$set:changes});
  const detail = async () => (await demoRequest('sv5','get',d.path).expect(200)).body.data.loanSummary;
  assert.equal((await detail()).mine.renewal.canRenew,false);
  assert.equal((await renew('sv5').expect(409)).body.errorCode,'DIGITAL_RENEW_DENIED');
  const expiresAt = new Date(Date.now()+3600000);
  await edit({borrowedAt:new Date(expiresAt-7*86400000),expiresAt});
  assert.equal((await detail()).mine.renewal.canRenew,true);
  await renew('sv6').expect(409);
  const answers = await Promise.all([renew('sv5'), renew('sv5')]);
  assert.deepEqual(answers.map(r=>r.status).sort(),[200,409]);
  const renewed = answers.find(r=>r.status===200).body.data;
  assert.equal(renewed.renewalCount,1);
  assert.equal(Date.parse(renewed.expiresAt),+expiresAt+7*86400000);
  await edit({renewedAt:new Date(Date.now()+120000)});
  for (const action of [renew('sv5'), d.giveBack('sv5',loan._id), demoRequest('sv5','get',d.path+'/progress')]) {
    assert.equal((await action.expect(409)).body.errorCode,'DIGITAL_TIME_CONFLICT');
  }
  await edit({expiresAt,renewedAt:new Date(Date.now()-60000)});
  assert.equal((await renew('sv5').expect(409)).body.errorCode,'DIGITAL_RENEW_DENIED');
  const returned = (await d.giveBack('sv5',loan._id).expect(200)).body.data;
  const history = (await demoRequest('sv5','get','/digital-loans/mine').expect(200)).body.data.history;
  assert.equal(history[0]._id,loan._id);
  assert.equal(history[0].status,'RETURNED');
  assert.equal(Date.parse(history[0].borrowAgainAt),Date.parse(returned.returnedAt)+86400000);
  assert.equal((await detail()).borrowAgainAt,history[0].borrowAgainAt);
  const foreign = (await demoRequest('sv6','get','/digital-loans/mine').expect(200)).body.data;
  assert.ok(!foreign.history.some(row=>row._id===loan._id));
});

test('[AI spam] Duplicate is throttled per reader, access failures and reading are independent', async () => {
  const d = await lendingSample();
  const ask = who => demoRequest(who,'post',d.ai+'/ask').send({question:'PCB là gì?'});
  await ask('sv6').expect(403);
  const loan = (await d.borrow('sv6').expect(201)).body.data;
  await ask('sv6').expect(200);
  const duplicate = await ask('sv6').expect(429);
  assert.equal(duplicate.body.errorCode,'AI_DUPLICATE');
  assert.ok(Number(duplicate.headers['retry-after'])>0);
  await ask('sv5').expect(403);
  await demoRequest('sv6','get',d.ai+'/history').expect(200);
  await demoRequest('sv6','get',d.path+'/pages/7').expect(200);
  await d.giveBack('sv6',loan._id).expect(200);
});

test('[AI spam] Concurrent calls, burst across books and automatic recovery without daily quota', () => {
  const { throttleAi } = require('../src/shared/middlewares/aiThrottle');
  const { EventEmitter } = require('node:events');
  function call(n) {
    const res = Object.assign(new EventEmitter(),{statusCode:200,writableFinished:true,set(){}});
    const req = { app, user:{_id:'test'}, path:'/ai-reader/'+n+'/ask', body:{question:'Hệ điều hành'} };
    throttleAi(req,res,err=>{ res.failure=err; });
    return res;
  }
  const first = call(0);
  assert.ok(!first.failure);
  assert.equal(call(1).failure.statusCode,429);
  first.emit('finish');
  for (let n=1;n<8;n++) {
    const next = call(n);
    assert.ok(!next.failure);
    next.emit('finish');
  }
  assert.equal(call(8).failure.statusCode,429);
  const state = app.locals.aiWindows.get('test');
  state.starts = state.starts.map(start=>start-10001);
  const recovered = call(8);
  assert.ok(!recovered.failure);
  recovered.emit('finish');
});

test('[Digital loans] A detail view closes an expired loan, and zero cooldown allows an immediate new checkout', async t => {
  const d = await lendingSample(2);
  const update = body => demoRequest('admin','put','/admin/policies').send(body);
  await update({digitalCooldownHours:-1}).expect(400);
  await update({digitalCooldownHours:0, digitalMaxRenewals:0, digitalLoanDays:1}).expect(200);
  t.after(async () => {
    await update({digitalCooldownHours:24, digitalMaxRenewals:1, digitalLoanDays:7}).expect(200);
  });
  const first = (await d.borrow('sv5').expect(201)).body.data;
  assert.equal(Date.parse(first.expiresAt)-Date.parse(first.borrowedAt),86400000);
  await demoRequest('sv5','post',d.path+'/loans/'+first._id+'/renew').expect(409);
  await models.DigitalLoan.updateOne({_id:first._id},{borrowedAt:new Date(Date.now()-86400001),expiresAt:new Date()});
  const detail = (await demoRequest('sv5','get',d.path).expect(200)).body.data;
  assert.ok(detail.loanSummary.locked && detail.accessSummary.isPreviewOnly);
  assert.equal(detail.loanSummary.borrowAgainAt,null);
  assert.equal((await models.DigitalLoan.findById(first._id)).status,'EXPIRED');
  const next = (await d.borrow('sv5').expect(201)).body.data;
  await d.giveBack('sv5',first._id).expect(409);
  await d.giveBack('sv5',next._id).expect(200);
  const again = (await d.borrow('sv5').expect(201)).body.data;
  await d.giveBack('sv5',again._id).expect(200);
});

test('[Digital loans] A library card deadline caps the loan and disallows extensions beyond that date', async t => {
  const d = await lendingSample(3);
  const filter = {_id:ctx.users.sv5._id};
  const previous = (await User.findOne(filter).lean()).cardExpiryDate;
  t.after(async () => {
    await User.updateOne(filter,previous ? {cardExpiryDate:previous} : {$unset:{cardExpiryDate:1}});
  });
  const deadline = new Date(Date.now()+3600000);
  await User.updateOne(filter,{cardExpiryDate:deadline});
  const loan = (await d.borrow('sv5').expect(201)).body.data;
  assert.equal(loan.expiresAt,deadline.toISOString());
  const renew = await demoRequest('sv5','post',d.path+'/loans/'+loan._id+'/renew').expect(409);
  assert.equal(renew.body.errorCode,'DIGITAL_RENEW_DENIED');
  const card = date => demoRequest('admin','patch','/admin/users/' + filter._id + '/status')
    .send({cardExpiryDate:date.toISOString()}).expect(200);
  const earlier = new Date(Date.now()+600000);
  await card(earlier);
  assert.equal(+(await models.DigitalLoan.findById(loan._id)).expiresAt,+earlier);
  await card(new Date(Date.now()-1000));
  await card(deadline);
  assert.equal((await models.DigitalLoan.findById(loan._id)).status,'EXPIRED');
  await demoRequest('sv5','get',d.path + '/pages/3').expect(403);
});

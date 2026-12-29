'use strict';
// Chạy tại thư mục dự án: node demo/On-tap-SmartLib/04-thu-lich.cjs
// Chỉ gọi các hàm nghiệp vụ trong tiến trình này. Không sửa giờ máy, không mở máy chủ.
const path = require('node:path');
const { createRequire } = require('node:module');
const { randomBytes, randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const use = createRequire(path.resolve(__dirname, '../../backend/package.json'));
const db = 'smartlib_rehearsal_' + randomBytes(12).toString('hex');
const uri = 'mongodb://127.0.0.1:27017/' + db;
Object.assign(process.env, {
  MONGO_URI: uri, NODE_ENV: 'test', TZ: 'Asia/Ho_Chi_Minh', DEMO_FAST_TIMERS: 'false',
  GEMINI_API_KEY: '', RESEND_API_KEY: '', IMAGEKIT_PRIVATE_KEY: '', AI_EMBED_MODE: 'local',
  JWT_SECRET: randomUUID(), QR_HMAC_SECRET: randomUUID(), QR_TOKEN_TTL_SECONDS: '60'
});
const env = use('./src/config/env');
const mongoose = use('mongoose');
const { User, BookTitle, BookCopy, LoanItem, FineLedger, SystemPolicy } = use('./src/models');
const { checkoutLoans, returnCopy, renewLoanItem, settleFine } = use('./src/modules/m1-loans/m1.loans.service');
const { markOverdueLoans, remindDueSoonLoans } = use('./src/modules/m1-loans/m1.cron');
const { generateStudentQrToken } = use('./src/shared/utils/qrToken');
const NativeDate = Date;
const instant = (day, time) => new NativeDate('2027-' + day + 'T' + time + ':00+07:00');
const format = d => new NativeDate(d).toLocaleString('vi-VN', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  timeZone: 'Asia/Ho_Chi_Minh'
});
const price = n => n.toLocaleString('vi-VN') + ' đ';
const say = console.log;

// Chỉ mô phỏng đồng hồ lúc gọi nghiệp vụ. Các mốc truyền rõ vào new Date(...) được giữ nguyên.
async function at(t, action) {
  global.Date = new Proxy(NativeDate, {
    get: (target, prop) => prop === 'now' ? () => t.valueOf() : Reflect.get(target, prop),
    construct: (target, args) => Reflect.construct(target, args.length ? args : [t.valueOf()]),
    apply: () => t.toString()
  });
  try { return await action(); } finally { global.Date = NativeDate; }
}

async function person(index, role = 'READER') {
  return User.create({
    studentCode: 'LAB' + index, fullName: 'Tài khoản thử ' + index,
    email: 'lab' + index + '@example.invalid', passwordHash: randomBytes(32).toString('hex'),
    role, status: 'ACTIVE', cardExpiryDate: instant('12-30', '20:30'), qrSecretSeed: randomUUID()
  });
}

async function run() {
  assert.equal(env.mongoUri, uri);
  assert.equal(env.resendApiKey, '');
  assert.equal(instant('01-07', '09:00').getHours(), 9, 'Cần Node hỗ trợ giờ Việt Nam.');
  // Không tái sử dụng kết nối hay cho phép truyền tên cơ sở dữ liệu từ bên ngoài.
  assert.equal(mongoose.connection.readyState, 0);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 4500, autoIndex: false, autoCreate: false });
  const conn = mongoose.connection;
  assert.equal(conn.host, '127.0.0.1');
  assert.equal(conn.name, db);
  assert.equal((await conn.db.listCollections().toArray()).length, 0);
  try {
    await SystemPolicy.create({
      key: 'DEFAULT_POLICY', loanDurationDaysStudent: 1, closingTime: '17:00',
      closedWeekdays: [0], holidays: [{ date: '2027-01-09', name: 'Nghỉ thử nghiệm' }],
      finePerDay: 5000, fineCapPercent: 20, lostFinePercent: 100
    });
    const librarian = await person('LIB', 'LIBRARIAN');
    const book = await BookTitle.create({
      title: 'Thực hành lịch thư viện', isbn: '9780306406157', authors: ['Nhóm thử'],
      category: 'Tin học', defaultShelfLocation: { floor: 1, zone: 'A', rack: '01', shelf: '1' }
    });
    async function lend(id, date) {
      const reader = await person(id);
      const code = 'LAB-2027-00' + id;
      await BookCopy.create({ bookTitleId: book._id, copyCode: code, status: 'AVAILABLE',
        borrowType: 'CIRCULATING', condition: 'GOOD', price: 100000 });
      const result = await at(date, () => checkoutLoans(librarian, {
        studentQrToken: generateStudentQrToken(reader), copyCodes: [code]
      }));
      const item = result.items[0];
      const reload = () => LoanItem.findById(item._id).lean();
      const close = t => at(t, () => returnCopy(librarian, { copyCode: code, conditionIn: 'GOOD' }));
      const renew = t => at(t, () => renewLoanItem(String(item._id), reader));
      const fees = () => FineLedger.find({ loanItemId: item._id }).lean();
      assert.equal(+item.borrowedAt, +date);
      return { item, reload, close, renew, fees };
    }
    say('SMARTLIB AI  |  THỬ LỊCH TRÊN DỮ LIỆU TẠM  |  GIỜ VIỆT NAM');
    say('Mượn 1 ngày, đóng cửa 17 giờ. Nghỉ 09/01/2027 và các Chủ nhật.');
    say('Giá 100.000 đ. Trễ 5.000 đ/ngày mở cửa, trần 20%. Mất đền 100%.');

    const jan7 = instant('01-07','09:00'), jan8 = instant('01-08','09:00');
    const due = instant('01-08','17:00');
    const a = await lend(1, jan8);
    say('\n1. Hạn rơi vào ngày nghỉ');
    say('Mượn', format(a.item.borrowedAt), '→ hạn', format(a.item.dueDate));
    assert.equal(+a.item.dueDate, +instant('01-11','17:00'));
    await a.renew(instant('01-08','10:00'));
    const extended = await a.reload();
    say('Gia hạn ngay ngày mượn → hạn mới', format(extended.dueDate));
    assert.equal(+extended.dueDate, +instant('01-12','17:00'));
    await a.close(instant('01-08','10:10'));

    const b = await lend(2, jan7);
    say('\n2. Nhắc hạn, đúng hạn và trễ một phút');
    say('Mượn', format(b.item.borrowedAt), '→ hạn', format(b.item.dueDate));
    assert.equal(+b.item.dueDate, +due);
    const first = await remindDueSoonLoans(jan8), again = await remindDueSoonLoans(jan8);
    say('Số phiếu được nhắc khi quét hai lần cùng hạn:', first.remindedCount, 'rồi', again.remindedCount);
    assert.deepEqual([first.remindedCount, again.remindedCount], [1, 0]);
    await markOverdueLoans(due);
    const exact = await b.reload();
    assert.equal(exact.status, 'BORROWED');
    await markOverdueLoans(instant('01-08','17:01'));
    const late = await b.reload();
    const dayZero = await b.fees();
    say('17:00', exact.status, '→ 17:01', late.status, '· tiền trễ', price(dayZero.reduce((s, f) => s + f.amount, 0)));
    assert.equal(late.status, 'OVERDUE');
    assert.equal(dayZero.length, 0);

    say('\n3. Tính phạt, chặn thu sớm, chốt khi trả');
    const jan12 = instant('01-12','09:00');
    await markOverdueLoans(jan12);
    await markOverdueLoans(jan12);
    const ledger = await b.fees();
    assert.equal(ledger.length, 1);
    say('Ngày 12/01, quét hai lần →', ledger.length, 'khoản,', ledger[0].overdueDays, 'ngày mở cửa,', price(ledger[0].amount));
    assert.equal(ledger[0].amount, 10000);
    assert.equal(ledger[0].overdueDays, 2);
    await assert.rejects(at(jan12, () => settleFine(String(ledger[0]._id), librarian, 'CASH')), e => {
      say('Thử thu sớm →', e.message);
      return /chưa được hoàn trả/.test(e.message);
    });
    await assert.rejects(b.renew(jan12), e => { say('Thử gia hạn →', e.message); return /quá hạn/.test(e.message); });
    await b.close(jan12);
    const finalFees = await b.fees();
    assert.equal(finalFees.length, 1);
    assert.equal(finalFees[0].amount, 10000);
    say('Trả bình thường →', (await b.reload()).status, '· chốt', price(finalFees[0].amount));

    say('\n4. Trần tiền trễ và mốc 30 ngày');
    const c = await lend(3, jan7);
    await markOverdueLoans(instant('02-07','16:59'));
    const before = await c.reload();
    const cap = (await c.fees())[0];
    say('07/02 lúc 16:59 →', before.status, '·', cap.overdueDays, 'ngày tính phạt ·', price(cap.amount));
    assert.equal(before.status, 'OVERDUE');
    assert.equal(cap.amount, 20000);
    await markOverdueLoans(instant('02-07','17:00'));
    await markOverdueLoans(instant('02-07','17:00'));
    const after = await c.reload(), bills = await c.fees();
    const total = bills.reduce((sum, bill) => sum + bill.amount, 0);
    say('07/02 lúc 17:00 →', after.status, '·', bills.map(f => f.reason + ' ' + price(f.amount)).join(' + '), '=', price(total));
    assert.equal(after.status, 'LOST');
    assert.equal(bills.length, 2);
    assert.equal(total, 120000);

    say('\n5. Lùi đồng hồ máy chủ giả lập trước ngày mượn');
    const d = await lend(4, jan8);
    say('Mượn', format(d.item.borrowedAt), '→ thử trả', format(jan7));
    const expectedConflict = { statusCode: 409, errorCode: 'LOAN_TIME_CONFLICT' };
    const snapshot = async entry => Promise.all([
      entry.reload(), entry.fees(), BookCopy.findById(entry.item.bookCopyId._id).lean(),
      BookTitle.findById(book._id).lean(), User.findById(entry.item.borrowerId).select('unpaidFineTotal').lean(),
    ]);
    const original = await snapshot(d);
    await assert.rejects(d.close(jan7), expectedConflict);
    const returned = await snapshot(d);
    assert.deepEqual(returned, original);
    assert.equal(returned[0].status, 'BORROWED');
    assert.equal(returned[0].returnedAt, null);
    assert.equal(returned[2].status, 'BORROWED');
    assert.equal(returned[1].length, 0);
    say('Đã chặn trả trước thời điểm mượn. Phiếu và bản sách vẫn đang mượn, chưa ghi ngày trả hay tiền phạt.');
    const e = await lend(5, jan8);
    const prior = await snapshot(e);
    await assert.rejects(e.renew(jan7), expectedConflict);
    const renewed = await snapshot(e);
    assert.deepEqual(renewed, prior);
    assert.equal(renewed[0].renewalCount, 0);
    say('Đã chặn gia hạn ngày 07/01 cho phiếu 08/01 →', renewed[0].renewalCount, 'lượt, giữ hạn', format(renewed[0].dueDate));
    const corrected = instant('01-08', '09:01');
    await d.close(corrected);
    await e.renew(corrected);
    const validReturn = await d.reload(), validRenewal = await e.reload();
    assert.equal(+validReturn.returnedAt, +corrected);
    assert.equal(validReturn.status, 'RETURNED');
    assert.equal(validRenewal.renewalCount, 1);
    assert.equal(+validRenewal.dueDate, +instant('01-12', '17:00'));
    say('Khôi phục giờ', format(corrected), '→ phiếu thứ nhất đã trả, phiếu thứ hai gia hạn 1 lần đến', format(validRenewal.dueDate));

    say('\n6. Thẻ hết hạn và một lượt mượn vào ngày thư viện nghỉ');
    const expiredReader = await person(6);
    await User.updateOne({ _id: expiredReader._id }, { cardExpiryDate: jan7 });
    await assert.rejects(at(jan8, () => checkoutLoans(librarian, {
      studentQrToken: generateStudentQrToken(expiredReader), copyCodes: ['LAB-2027-001']
    })), error => { say('Thẻ hết hạn, thử mượn mới →', error.message); return /Thẻ.*hết hạn/.test(error.message); });
    assert.equal(await LoanItem.countDocuments({ borrowerId: expiredReader._id }), 0);
    const closedDay = instant('01-09','09:00');
    const g = await lend(7, closedDay);
    say('Ngày nghỉ', format(g.item.borrowedAt), '→ vẫn lập phiếu, hạn', format(g.item.dueDate));
    assert.equal(+g.item.dueDate, +instant('01-11','17:00'));
    say('Quy tắc nghỉ dùng khi tính hạn và tiền trễ. Cần thống nhất riêng về việc khóa quầy.');
  } finally {
    global.Date = NativeDate;
    if (conn.readyState === 1 && conn.name === db && conn.db.databaseName === db &&
        conn.host === '127.0.0.1' && /^smartlib_rehearsal_[a-f0-9]{24}$/.test(db)) {
      await conn.dropDatabase();
      say('\nĐã dọn cơ sở dữ liệu tạm. Đồng hồ máy không thay đổi.');
    } else {
      throw new Error('Không xác nhận được đúng cơ sở dữ liệu tạm, bỏ qua dọn dữ liệu.');
    }
  }
}

run().catch(e => {
  console.error('Thử lịch chưa hoàn tất. Kiểm tra MongoDB tại 127.0.0.1:27017 và thư mục backend.', e.message);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());

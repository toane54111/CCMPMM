'use strict';
// Chạy tại thư mục dự án: node demo/On-tap-SmartLib/06-thu-ngoai-le.cjs
// Dựa trên dữ liệu giả lập ở demo/On-tap-SmartLib/04-thu-lich.cjs.
// Lỗi tái hiện hoặc thiếu bất kỳ điều kiện đối chứng nào đều làm kiểm thử thất bại.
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
  GEMINI_API_KEY: '', RESEND_API_KEY: '', IMAGEKIT_PRIVATE_KEY: '', AI_EMBED_MODE: 'local', AI_FALLBACK_MODE: 'on',
  JWT_SECRET: randomUUID(), QR_HMAC_SECRET: randomUUID(), QR_TOKEN_TTL_SECONDS: '60'
});
const env = use('./src/config/env');
const mongoose = use('mongoose');
const { User, BookTitle, BookCopy, LoanItem, FineLedger, SystemPolicy } = use('./src/models');
const { checkoutLoans, returnCopy, renewLoanItem, settleFine, revertFineToUnpaid, previewStudentQr, getAllLoans } = use('./src/modules/m1-loans/m1.loans.service');
const { markOverdueLoans } = use('./src/modules/m1-loans/m1.cron');
const { generateStudentQrToken } = use('./src/shared/utils/qrToken');
const NativeDate = Date;
const instant = (day, time) => new NativeDate('2027-' + day + 'T' + time + ':00+07:00');
const format = d => new NativeDate(d).toLocaleString('vi-VN', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  timeZone: 'Asia/Ho_Chi_Minh'
});
let reproduced = 0;
let checks = 0;
function report(label, problem, evidence) {
  checks++;
  if (problem) reproduced++;
  console.log(problem ? '[TÁI HIỆN]' : '[KHÔNG TÁI HIỆN]', label, '·', evidence);
}

async function tryAction(task) {
  try {
    await task();
    return 'thành công';
  } catch (err) {
    if (![400, 403, 409, 422].includes(err.statusCode)) throw err;
    return err.errorCode || err.message;
  }
}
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
  assert.equal(env.geminiApiKey, '');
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
    const { createTicket, updateTicketStatus } = use('./src/modules/m5-syllabus/engagement.service');
    const { updatePoliciesSchema } = use('./src/modules/m5-syllabus/syllabus.validator');
    await Promise.all([User, LoanItem, BookCopy, FineLedger, BookTitle, SystemPolicy].map(m => m.createIndexes()));
    await SystemPolicy.create({
      key: 'DEFAULT_POLICY', loanDurationDaysStudent: 1, closingTime: '17:00',
      closedWeekdays: [0], holidays: [{ date: '2027-01-09', name: 'Nghỉ thử nghiệm' }],
      finePerDay: 5000, fineCapPercent: 20, lostFinePercent: 100, damagedFinePercent: 50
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
      return { item, reload, close, renew, fees, reader, code };
    }

    const issue = instant('01-08', '09:00');
    const earlier = instant('01-08', '10:00');
    const returned = instant('01-08', '11:00');
    const priorDay = instant('01-07', '09:00');
    const pastDue = instant('01-12', '09:00');
    say('Kết quả mô phỏng theo giờ Việt Nam. Các giao dịch dùng tài khoản và sách thử.');

    const first = await lend(1, issue);
    await first.close(returned);
    // Lùi giờ và đổi sang bản khác cùng đầu, dùng QR mới ở mỗi thời điểm.
    const alternate = await BookCopy.create({ bookTitleId: book._id, copyCode: 'LAB-2027-ALT', status: 'AVAILABLE',
      borrowType: 'CIRCULATING', condition: 'GOOD', price: 100000 });
    const lendOther = date => at(date, () => checkoutLoans(librarian, {
      studentQrToken: generateStudentQrToken(first.reader), copyCodes: [alternate.copyCode]
    }));
    const rejected = await tryAction(() => lendOther(earlier));
    assert.equal(rejected, 'LOAN_TIME_CONFLICT');
    assert.equal(await LoanItem.countDocuments({ borrowerId: first.reader._id }), 1);
    assert.equal((await BookCopy.findById(alternate._id)).status, 'AVAILABLE');
    await lendOther(instant('01-08', '11:01'));
    await at(instant('01-08', '11:02'), () => returnCopy(librarian, {copyCode: alternate.copyCode, conditionIn:'GOOD'}));
    report('NV2. Lùi giờ, đổi bản cùng đầu', false, rejected + ', mượn lại sau khi trả thành công');
    const next = await person(2);
    const reissue = await tryAction(() => at(earlier, () => checkoutLoans(librarian, {
      studentQrToken: generateStudentQrToken(next), copyCodes: [first.code]
    })));
    const overlap = await LoanItem.exists({
      bookCopyId: first.item.bookCopyId, borrowerId: next._id, borrowedAt: { $lt: returned }
    });
    report('A1. Cho B mượn trước lúc A trả', Boolean(overlap), 'A trả 11h, B mượn 10h, ' + reissue);
    assert.equal(reissue, 'LOAN_TIME_CONFLICT');
    assert.equal((await BookCopy.findOne({ copyCode: first.code })).status, 'AVAILABLE');
    const other = await BookTitle.create({
      title: 'Đầu sách độc lập', authors: ['Nhóm thử'], isbn: '9780131103627',
      category: book.category, defaultShelfLocation: book.defaultShelfLocation
    });
    const extra = await BookCopy.create({ bookTitleId: other.id, copyCode: 'LAB-EXTRA',
      status: 'AVAILABLE', borrowType: 'CIRCULATING', condition: 'GOOD', price: 100000 });
    await assert.rejects(at(earlier, () => checkoutLoans(librarian, {
      studentQrToken: generateStudentQrToken(next), copyCodes: [extra.copyCode, first.code]
    })), { errorCode: 'LOAN_TIME_CONFLICT' });
    assert.equal((await BookCopy.findById(extra.id)).status, 'AVAILABLE');
    assert.equal(await LoanItem.countDocuments({ borrowerId: next.id }), 0);
    await at(returned, () => checkoutLoans(librarian, {
      studentQrToken: generateStudentQrToken(next), copyCodes: [first.code]
    }));
    await first.close(instant('01-08', '14:00'));

    const renewed = await lend(3, issue);
    const renewalTime = instant('01-11', '10:00');
    await renewed.renew(renewalTime);
    const backReturn = await tryAction(() => renewed.close(earlier));
    const afterRenew = await renewed.reload();
    report('A2. Trả trước lần gia hạn', Boolean(afterRenew.returnedAt && afterRenew.returnedAt < renewalTime),
      'gia hạn ngày 11, trả ngày 08, ' + backReturn);
    assert.equal(backReturn, 'LOAN_TIME_CONFLICT');
    assert.equal(await tryAction(() => renewed.renew(earlier)), 'LOAN_TIME_CONFLICT');
    assert.equal((await renewed.reload()).renewalCount, 1);
    if (!afterRenew.returnedAt) await renewed.close(instant('01-11', '12:00'));

    for (const [id, method] of [[4, 'CASH'], [5, 'VIETQR_MOCK'], [6, 'CASH']]) {
      const loan = await lend(id, issue);
      await at(returned, () => returnCopy(librarian, { copyCode: loan.code, conditionIn: 'DAMAGED' }));
      const fine = (await loan.fees())[0];
      assert.equal(fine.amount, 50000);
      const pay = date => at(date, () => settleFine(String(fine._id),
        method === 'CASH' ? librarian : loan.reader, method));
      if (id !== 6) {
        const outcome = await tryAction(() => pay(priorDay));
        const paid = (await loan.fees())[0];
        assert.equal(outcome, 'FINE_TIME_CONFLICT');
        assert.equal(paid.status, 'UNPAID');
        assert.equal((await User.findById(loan.reader.id)).unpaidFineTotal, 50000);
        report('A3. Thu trước ngày trả qua ' + method, Boolean(paid.paidAt && paid.paidAt < returned),
          'trả 11h ngày 08, thu 09h ngày 07, ' + outcome);
        await pay(returned);
        assert.equal((await loan.fees())[0].status, 'PAID');
      } else {
        await pay(instant('01-08', '11:30'));
        const undo = await tryAction(() => at(earlier, () => revertFineToUnpaid(String(fine._id), librarian)));
        assert.equal(undo, 'FINE_TIME_CONFLICT');
        await assert.rejects(at(instant('01-08', '11:29'), () => revertFineToUnpaid(String(fine._id), librarian)),
          { errorCode: 'FINE_TIME_CONFLICT' });
        assert.equal((await loan.fees())[0].status, 'PAID');
        report('A3. Hoàn tác trước khi thu', (await loan.fees())[0].status === 'UNPAID',
          'thu 11h30, hoàn tác 10h, ' + undo);
        const oldRevision = (await loan.fees())[0].paymentRevision;
        await at(instant('01-08','11:31'), () => revertFineToUnpaid(String(fine._id), librarian, '', oldRevision));
        await at(instant('01-08','11:32'), () => settleFine(String(fine._id), loan.reader, 'VIETQR_MOCK'));
        await assert.rejects(at(instant('01-08','11:33'), () =>
          revertFineToUnpaid(String(fine._id), librarian, '', oldRevision)), { errorCode: 'FINE_CONFLICT' });
        const paidAgain = (await loan.fees())[0];
        assert.equal(paidAgain.paymentRevision, oldRevision + 1);
        assert.equal(paidAgain.status, 'PAID');
        assert.equal(paidAgain.paymentMethod, 'VIETQR_MOCK');
        assert.equal((await User.findById(loan.reader.id)).unpaidFineTotal, 0);
        report('NV3. Quầy cũ hoàn tác nhầm lần thu mới', false, 'Giữ giao dịch VietQR và dư nợ 0đ');
      }
    }

    const admin = use('./src/modules/m5-syllabus/admin.service');
    const late = await lend(7, priorDay);
    await at(instant('01-08', '17:01'), async () => {
      const qr = await previewStudentQr(generateStudentQrToken(late.reader));
      const list = await getAllLoans({ status: 'OVERDUE', search: late.reader.studentCode });
      const count = qr.eligibility.overdueCount;
      assert.equal(count, 1);
      assert.equal(list.items[0].status, 'OVERDUE');
      assert.equal((await getAllLoans({ status: 'BORROWED', search: late.reader.studentCode })).items.length, 0);
      assert.equal((await admin.getAnalyticsDashboard()).kpis.overdueLoans, count);
      const profile = await admin.getStaffUserProfile(late.reader.id);
      assert.equal(profile.activeLoans[0].daysOverdue, 1);
      assert.equal(profile.activeLoans[0].status, 'OVERDUE');
      assert.match((await admin.exportAnalyticsCsv({ type: 'overdue' })).csv, /,1,Quá hạn chưa trả/);
      report('B1. Quét thẻ và danh sách quá hạn khác nhau', count !== list.pagination.total,
        'quét thẻ ' + count + ', danh sách ' + list.pagination.total);
    });
    await at(pastDue, () => markOverdueLoans());
    const debt = async item => (await User.findById(item.reader.id)).unpaidFineTotal;
    assert.equal(await debt(late), 10000);
    await at(pastDue, async () => {
      assert.equal((await admin.getStaffUserProfile(late.reader.id)).activeLoans[0].daysOverdue, 4);
      assert.match((await admin.exportAnalyticsCsv({ type: 'overdue' })).csv, /,4,Quá hạn chưa trả/);
      assert.equal((await late.fees())[0].overdueDays, 2);
    });
    await at(instant('01-11', '10:00'), () => markOverdueLoans());
    assert.equal((await late.fees())[0].amount, 10000);
    await at(earlier, () => markOverdueLoans());
    const before = await debt(late);
    const state = (await late.reload()).status;
    const received = await tryAction(() => late.close(earlier));
    const remaining = await debt(late);
    assert.equal(received, 'LOAN_TIME_CONFLICT');
    assert.equal(state, 'OVERDUE');
    assert.equal(remaining, 10000);
    assert.equal((await late.reload()).returnedAt, null);
    report('A4. Lùi giờ rồi chốt trả làm mất phí đã ghi',
      state === 'OVERDUE' && before === 10000 && remaining === 0 && Boolean((await late.reload()).returnedAt),
      state + ', nợ ' + before + ' → ' + remaining + ' đ, nhận trả ' + received);
    if (!(await late.reload()).returnedAt) await late.close(pastDue);

    async function raceWithDesk(id, alreadyMarked) {
      const race = await lend(id, priorDay);
      if (alreadyMarked) await at(pastDue, () => markOverdueLoans());
      return at(pastDue, async () => {
        // Pause after MongoDB reads the queue, before any lock. Do not stub a write or its outcome.
        const original = LoanItem.find;
        let ran = false;
        LoanItem.find = function (filter, ...rest) {
          const query = original.call(this, filter, ...rest);
          if (!filter?.dueDate?.$lt) return query;
          LoanItem.find = original;
          const exec = query.exec;
          query.exec = async function (...args) {
            const stale = await exec.apply(this, args);
            assert.ok(stale.some(row => String(row._id) === String(race.item._id)));
            await returnCopy(librarian, { copyCode: race.code, conditionIn: 'GOOD' });
            const [fee] = await race.fees();
            await settleFine(String(fee._id), librarian, 'CASH');
            assert.equal(await debt(race), 0);
            ran = true;
            return stale;
          };
          return query;
        };
        try {
          const scan = await markOverdueLoans();
          assert.equal(scan.accruedCount, 0);
        } finally {
          LoanItem.find = original;
        }
        assert.ok(ran, 'Thiếu điểm dừng giữa lúc đọc danh sách và khi quầy nhận trả.');
        assert.equal((await race.reload()).status, 'RETURNED');
        const rows = await race.fees();
        assert.deepEqual(rows.map(f => [f.reason, f.status, f.amount]), [['OVERDUE', 'PAID', 10000]]);
        assert.equal(await debt(race), 0);
        await assert.rejects(settleFine(String(rows[0]._id), librarian, 'CASH'), { errorCode: 'FINE_ALREADY_SETTLED' });
        return (await race.fees()).length;
      });
    }
    const firstScan = await raceWithDesk(8, false);
    const repeatScan = await raceWithDesk(10, true);
    report('A5. Tác vụ tính trễ và quầy cùng xử lý', firstScan !== 1 || repeatScan !== 1,
      'cả hai trạng thái ban đầu đều chỉ thu một lần 10.000 đ và dư nợ 0 đ');

    // Chỉ dùng phân loại câu hỏi cục bộ. Tổng trong câu trả lời phải độc lập với giới hạn bảng.
    const actor = await person('ADMIN', 'ADMIN');
    for (let id = 20; id <= 50; id++) await lend(id, priorDay);
    await at(instant('01-08', '17:01'), async () => {
      await markOverdueLoans();
      const analytics = await admin.runNaturalLanguageAnalyticsQuery({
        query: 'Thống kê sách đang quá hạn và phí phạt chưa thu', user: actor
      });
      assert.equal(analytics.intent, 'OVERDUE_AND_FINES');
      const actual = await LoanItem.countDocuments({ status: 'OVERDUE' });
      assert.equal(actual, 31);
      assert.equal(analytics.rows.length, 30);
      assert.match(analytics.answerMarkdown, /31/);
      report('B2. Số bản quá hạn khi tra cứu', analytics.totalMatched !== actual,
        'phiếu thực tế ' + actual + ', tổng khi hỏi ' + analytics.totalMatched);
    });

    const card = await person(9);
    const token = await at(issue, () => generateStudentQrToken(card));
    const preview = date => tryAction(() => at(date, () => previewStudentQr(token)));
    const after = await preview(new NativeDate(+issue + 61000));
    const beforeIssue = await preview(priorDay);
    assert.equal(await preview(issue), 'thành công');
    assert.equal(after, 'QR_EXPIRED');
    assert.equal(beforeIssue, 'QR_NOT_YET_VALID');
    report('B3. Nhận QR trước thời điểm cấp', beforeIssue === 'thành công',
      'sau 61 giây ' + after + ', lùi về hôm trước ' + beforeIssue);

    const invalid = updatePoliciesSchema.safeParse({
      holidays: [{ date: '2027-02-29', name: 'Ngày không tồn tại' }]
    });
    assert.ok(updatePoliciesSchema.safeParse({ holidays: [{ date: '2028-02-29', name: 'Năm nhuận' }] }).success);
    report('B4. Ngày lễ sai lịch', invalid.success, 'bộ kiểm tra chấp nhận 29/02/2027 = ' + invalid.success);

    // Chỉ cần thông tin tài liệu, không tạo hoặc đọc tệp PDF nào.
    const shelf = use('./src/modules/m5-syllabus/engagement.service');
    const digital = use('./src/modules/m3-digital/m3.service');
    const { DigitalDocument, SupportTicket } = use('./src/models');
    const doc = await DigitalDocument.create({
      title: 'Thử thời hạn', category: 'Công nghệ', fileStorageKey: 'fixture-no-content.pdf',
      originalFileName: 'fixture.pdf', fileHashSha256: randomBytes(32).toString('hex'),
      uploadedById: librarian._id, availableUntil: earlier, pageCount: 2, ingestionStatus: 'READY'
    });
    await at(issue, async () => {
      const saved = await shelf.addToShelf(card._id, { itemType: 'DOCUMENT', targetId: doc.id });
      assert.ok(saved.target.available);
      await shelf.addShelfNote(card.id, saved._id, { text: 'Ghi chú vẫn còn' });
    });
    await at(returned, async () => {
      const list = await shelf.listShelf(card._id);
      const available = Boolean(list.items[0]?.target?.available);
      const open = await tryAction(() => digital.getDigitalDocById(doc.id, card));
      assert.equal(list.items[0].notes[0].text, 'Ghi chú vẫn còn');
      assert.equal(list.items[0].target.href, '');
      assert.equal(open, 'DOC_EXPIRED');
      report('B5. Kệ vẫn cho bấm đọc tài liệu đã hết hạn', available && open === 'DOC_EXPIRED',
        'kệ còn nút đọc = ' + available + ', truy cập ' + open);
    });

    const ticket = await at(returned, () => createTicket(card._id, {
      type: 'SUPPORT', title: 'Thử xin hỗ trợ', description: 'Nhờ thư viện hướng dẫn tìm sách.'
    }));
    const response = await tryAction(() => at(priorDay, () => updateTicketStatus(ticket._id,
      { status: 'RESOLVED', resolutionNote: 'Đã hướng dẫn' }, librarian)));
    const resolved = await SupportTicket.findById(ticket._id).lean();
    assert.equal(response, 'TICKET_TIME_CONFLICT');
    assert.equal(resolved.status, 'NEW');
    await at(returned, () => updateTicketStatus(ticket._id, { status: 'IN_PROGRESS' }, librarian));
    await at(pastDue, () => updateTicketStatus(ticket._id, { status: 'RESOLVED' }, librarian));
    report('B6. Xử lý phiếu hỗ trợ trước ngày tạo',
      Boolean(resolved.resolvedAt && resolved.resolvedAt < resolved.createdAt),
      'tạo ' + format(resolved.createdAt) + ', xử lý ' + (resolved.resolvedAt ? format(resolved.resolvedAt) : response));
    await assert.rejects(at(instant('01-10', '12:00'), () =>
      updateTicketStatus(ticket._id, { status: 'RESOLVED', resolutionNote: 'Thử lùi giờ' }, librarian)
    ), { errorCode: 'TICKET_TIME_CONFLICT' });
    const calendar = use('./src/shared/utils/datePolicy');
    const holidays = Array.from({ length: 13 }, (_, i) => ({
      name: 'Nghỉ thử nghiệm',
      date: calendar.formatLocalDate(new NativeDate(+instant('01-11', '10:00') + i * 7 * 86400000))
    }));
    const special = updatePoliciesSchema.parse({ closedWeekdays: [0, 2, 3, 4, 5, 6], holidays });
    const policy = await admin.updateAdminPolicies(special, actor);
    let due;
    const outcome = await tryAction(async () => { due = (await lend(60, issue)).item.dueDate; });
    assert.equal(+due, +instant('04-12', '17:00'));
    report('B7. Hạn trả rơi vào ngày đóng cửa sau kỳ nghỉ dài',
      Boolean(due && !calendar.isLibraryOpenDay(due, policy)), due ? format(due) : outcome);
    say('Đạt ' + (checks - reproduced) + '/' + checks + ' phép thử. Còn ' + reproduced + ' tình huống tái hiện lỗi.');
    assert.equal(checks, 16);
    assert.equal(reproduced, 0);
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
  console.error('Kiểm thử ngoại lệ chưa đạt.', e.stack);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());

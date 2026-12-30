const { DigitalDocument, DigitalLoan } = require('../../models');
const { AppError } = require('../../shared/utils/apiResponse');
const { getPolicy } = require('../../shared/utils/datePolicy');
const { acquireResourceLock } = require('../../shared/utils/resourceLock');
const { logAudit } = require('../../shared/services/audit.service');
const { getIO } = require('../../shared/services/socket.service');

const DAY_MS = 86400000;
const HOUR_MS = 3600000;
const isTimed = doc => doc && !doc.isPrivate;
const latest = doc => !doc.isArchived && doc.isLatestVersion !== false;
const fromFuture = (loan, now) => loan.borrowedAt > now || loan.renewedAt > now;

function deadline(start, days, doc, user) {
  return new Date(Math.min(
    start.getTime() + days * DAY_MS,
    doc.availableUntil ? new Date(doc.availableUntil).getTime() : Infinity,
    user.cardExpiryDate ? new Date(user.cardExpiryDate).getTime() : Infinity
  ));
}

function cooldownEnd(loan, policy) {
  return new Date((loan.returnedAt || loan.expiresAt).getTime() + policy.digitalCooldownHours * HOUR_MS);
}

function renewalInfo(loan, policy, doc, user, now) {
  const opensAt = new Date(loan.expiresAt.getTime() - policy.digitalRenewalWindowHours * HOUR_MS);
  const newExpiry = deadline(loan.expiresAt, policy.digitalRenewalDays, doc, user);
  let reason = '';
  if (fromFuture(loan, now)) reason = 'Thời gian máy chủ đang trước giao dịch gần nhất';
  else if (loan.expiresAt <= now || doc.isRevoked || !latest(doc)) reason = 'Lượt mượn không còn hiệu lực';
  else if ((loan.renewalCount || 0) >= policy.digitalMaxRenewals) reason = 'Đã hết lượt gia hạn';
  else if (newExpiry <= loan.expiresAt) reason = 'Không thể gia hạn vượt hạn thẻ hoặc tài liệu';
  else if (now < opensAt) reason = 'Chỉ gia hạn trong ' + policy.digitalRenewalWindowHours + ' giờ cuối';
  return { opensAt, newExpiry, reason, canRenew: !reason };
}
const active = { status: 'ACTIVE' };
const timeConflict = () => new AppError('Thời gian hệ thống đang trước giao dịch mượn số. Hãy kiểm tra đồng hồ máy chủ.', 409, 'DIGITAL_TIME_CONFLICT');

function expireLoans(scope = {}, now = new Date()) {
  return DigitalLoan.updateMany(
    { ...scope, ...active, expiresAt: { $lte: now } },
    { $set: { status: 'EXPIRED' } }
  );
}

// Use the same lock as version changes. MongoDB standalone has no transactions.
async function withDocumentLock(documentId, fn) {
  const ref = await DigitalDocument.findById(documentId).select('parentDocumentId').lean();
  if (!ref) throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
  const release = await lock('version:' + (ref.parentDocumentId || ref._id));
  try {
    const doc = await DigitalDocument.findById(documentId).select('-embedding').lean();
    if (!doc) throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
    return await fn(doc);
  } finally {
    await release();
  }
}

async function lock(key) {
  const busy = new AppError('Đang xử lý giao dịch khác. Vui lòng thử lại.', 409, 'DIGITAL_LOAN_BUSY');
  for (let i = 0; ; i++) {
    try { return await acquireResourceLock(key, busy); }
    catch (err) {
      if (err !== busy || i >= 15) throw err;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
}

function notifyChange(documentId) {
  // Invalidate cached availability without announcing who borrowed the book.
  getIO()?.emit('doc:loans_changed', { documentId: String(documentId) });
}

function checkCard(user, now) {
  if (user.cardExpiryDate && new Date(user.cardExpiryDate) <= now) {
    throw new AppError('Thẻ thư viện đã hết hạn.', 403, 'CARD_EXPIRED');
  }
}

async function requireDigitalLoan(doc, user) {
  if (!isTimed(doc) || ['LIBRARIAN', 'ADMIN'].includes(user?.role)) return;
  if (!user?._id) throw new AppError('Vui lòng đăng nhập để mượn tài liệu số.', 401, 'UNAUTHORIZED');
  const now = new Date();
  checkCard(user, now);
  const loan = await DigitalLoan.findOne({ documentId: doc._id, userId: user._id, ...active }).lean();
  if (!loan || doc.isArchived || doc.isLatestVersion === false) {
    throw new AppError('Bạn cần mượn tài liệu này để đọc và dùng Trợ lý AI.', 403, 'DIGITAL_LOAN_REQUIRED');
  }
  if (fromFuture(loan, now)) throw timeConflict();
  if (loan.expiresAt <= now) {
    await expireLoans({ _id: loan._id }, now);
    throw new AppError('Đã hết hạn đọc và dùng AI. Xem thời điểm mượn lại trong lịch sử tài liệu số.', 403, 'DIGITAL_LOAN_EXPIRED');
  }
  return loan;
}

// Fetch inventory and the current reader's recent checkouts in batches.
async function attachLoans(docs, user) {
  const timed = docs.filter(isTimed);
  if (!timed.length) return;
  const now = new Date();
  const scope = { documentId: { $in: timed.map(d => d._id) } };
  // Once observed as expired, a loan must stay closed even after clock rollback.
  const [policy] = await Promise.all([getPolicy(), expireLoans(scope, now)]);
  const since = new Date(now - policy.digitalCooldownHours * HOUR_MS);
  const [loans, recent] = await Promise.all([
    DigitalLoan.find({ ...scope, ...active, expiresAt: { $gt: now } })
      .select('userId documentId borrowedAt expiresAt renewedAt renewalCount').lean(),
    user?.role === 'READER' ? DigitalLoan.find({ ...scope, userId: user._id, $or: [
      { status: 'RETURNED', returnedAt: { $gt: since } },
      { status: { $in: ['ACTIVE','EXPIRED'] }, expiresAt: { $gt: since, $lte: now } },
    ] }).select('documentId expiresAt returnedAt').lean() : [],
  ]);
  const byId = new Map(timed.map(doc => [String(doc._id), doc]));
  for (const doc of timed) {
    doc.loanSummary = {
      durationDays: doc.loanDurationDays ?? policy.digitalLoanDays,
      cooldownHours: policy.digitalCooldownHours, borrowAgainAt: null,
      activeCount: 0, remaining: doc.maxConcurrentLoans ?? null, mine: null,
      locked: !['LIBRARIAN', 'ADMIN'].includes(user?.role), serverNow: now,
    };
  }
  for (const loan of recent) {
    const state = byId.get(String(loan.documentId)).loanSummary;
    const end = cooldownEnd(loan, policy);
    if (!state.borrowAgainAt || end > state.borrowAgainAt) state.borrowAgainAt = end;
  }
  for (const loan of loans) {
    const doc = byId.get(String(loan.documentId));
    const state = doc.loanSummary;
    state.activeCount++;
    if (state.remaining !== null) state.remaining = Math.max(0, state.remaining - 1);
    if (String(loan.userId) === String(user?._id) && !fromFuture(loan, now) && latest(doc) &&
        (!user.cardExpiryDate || new Date(user.cardExpiryDate) > now)) {
      state.mine = { _id: loan._id, borrowedAt: loan.borrowedAt, expiresAt: loan.expiresAt,
        renewalCount: loan.renewalCount || 0, renewal: renewalInfo(loan, policy, doc, user, now) };
      state.locked = false;
    }
  }
}

async function borrow(doc, user, req) {
  if (!isTimed(doc) || doc.isArchived || doc.isLatestVersion === false) {
    throw new AppError('Tài liệu này không áp dụng mượn có hạn hoặc đã có bản mới.', 409, 'DIGITAL_LOAN_DISABLED');
  }
  // Serialize both constraints, including two tabs borrowing different books.
  const release = await lock('digital-reader:' + user._id);
  try {
    const documentId = doc._id;
    const userId = user._id;
    const now = new Date();
    checkCard(user, now);
    const scope = { $or: [{ documentId }, { userId }] };
    await expireLoans(scope, now);
    const [policy, existing, used, total, future, last] = await Promise.all([
      getPolicy(),
      DigitalLoan.exists({ documentId, userId, ...active }),
      DigitalLoan.countDocuments({ documentId, ...active }),
      DigitalLoan.countDocuments({ userId, ...active }),
      DigitalLoan.exists({ ...scope, $and: [{ $or: [
        { borrowedAt: { $gt: now } }, { renewedAt: { $gt: now } }, { returnedAt: { $gt: now } },
        { status: 'EXPIRED', expiresAt: { $gt: now } },
      ] }] }),
      DigitalLoan.findOne({ documentId, userId, status: { $ne: 'ACTIVE' } })
        .sort({ borrowedAt: -1, _id: -1 }).select('expiresAt returnedAt').lean(),
    ]);
    if (future) throw timeConflict();
    if (existing) throw new AppError('Bạn đang mượn tài liệu này.', 409, 'DIGITAL_ALREADY_BORROWED');
    if (last && cooldownEnd(last, policy) > now) {
      const borrowAgainAt = cooldownEnd(last, policy);
      throw new AppError('Có thể mượn lại tài liệu này từ ' +
        borrowAgainAt.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }), 409, 'DIGITAL_COOLDOWN', { borrowAgainAt });
    }
    if (doc.maxConcurrentLoans != null && used >= doc.maxConcurrentLoans) {
      throw new AppError('Tài liệu đã hết suất đọc. Vui lòng thử lại sau.', 409, 'DIGITAL_NO_SLOTS');
    }
    const limit = policy.maxDigitalLoansPerReader ?? 3;
    if (total >= limit) {
      throw new AppError('Bạn đã mượn tối đa ' + limit + ' tài liệu số. Hãy trả bớt trước khi mượn thêm.', 409, 'DIGITAL_READER_LIMIT');
    }
    const expiresAt = deadline(now, doc.loanDurationDays ?? policy.digitalLoanDays, doc, user);
    if (expiresAt <= now) throw new AppError('Tài liệu đã hết hạn.', 403, 'DOC_EXPIRED');
    const loan = await DigitalLoan.create({ documentId, userId, borrowedAt: now, expiresAt });
    await logAudit({ action: 'DIGITAL_BORROW', targetType: 'DigitalDocument', targetId: documentId,
      actorId: userId, metadata: { loanId: loan._id, expiresAt }, req });
    notifyChange(documentId);
    return loan;
  } finally {
    await release();
  }
}

async function renew(doc, loanId, user, req) {
  if (!isTimed(doc) || !latest(doc)) throw new AppError('Tài liệu không còn cho mượn.', 409, 'DIGITAL_LOAN_DISABLED');
  const scope = { _id: loanId, documentId: doc._id, userId: user._id, ...active };
  const [loan, policy] = await Promise.all([DigitalLoan.findOne(scope).lean(), getPolicy()]);
  const now = new Date();
  checkCard(user, now);
  if (!loan || loan.expiresAt <= now) {
    await expireLoans(scope, now);
    throw new AppError('Không còn lượt mượn đang hiệu lực.', 409, 'DIGITAL_LOAN_INACTIVE');
  }
  if (fromFuture(loan, now)) throw timeConflict();
  const info = renewalInfo(loan, policy, doc, user, now);
  if (!info.canRenew) throw new AppError(info.reason, 409, 'DIGITAL_RENEW_DENIED');
  const renewed = await DigitalLoan.findOneAndUpdate(
    { ...scope, expiresAt: loan.expiresAt },
    { $set: { renewedAt: now, expiresAt: info.newExpiry }, $inc: { renewalCount: 1 } },
    { new: true }
  ).lean();
  if (!renewed) throw new AppError('Lượt mượn đã thay đổi. Vui lòng tải lại.', 409, 'DIGITAL_LOAN_INACTIVE');
  await logAudit({ action: 'DIGITAL_RENEW', targetType: 'DigitalDocument', targetId: doc._id,
    actorId: user._id, metadata: { loanId, previousExpiry: loan.expiresAt, expiresAt: renewed.expiresAt }, req });
  notifyChange(doc._id);
  return renewed;
}

async function returnEarly(documentId, loanId, user, req) {
  // The exact loan ID keeps an old tab from closing a subsequent checkout.
  const now = new Date();
  const scope = { _id: loanId, documentId, userId: user._id };
  await expireLoans(scope, now);
  const loan = await DigitalLoan.findOneAndUpdate(
    { ...scope, ...active, borrowedAt: { $lte: now }, expiresAt: { $gt: now },
      $or: [{ renewedAt: null }, { renewedAt: { $lte: now } }] },
    { $set: { status: 'RETURNED', returnedAt: now } }, { new: true }
  ).lean();
  if (!loan) {
    if (await DigitalLoan.exists({ ...scope, ...active, $or: [{ borrowedAt: { $gt: now } }, { renewedAt: { $gt: now } }] })) throw timeConflict();
    throw new AppError('Không có lượt mượn đang hiệu lực để trả.', 409, 'DIGITAL_LOAN_INACTIVE');
  }
  await logAudit({ action: 'DIGITAL_RETURN', targetType: 'DigitalDocument', targetId: documentId,
    actorId: user._id, metadata: { loanId }, req });
  notifyChange(documentId);
  return loan;
}

async function myLoans(user, rawPage) {
  const now = new Date();
  const page = Math.min(100000, Math.max(1, parseInt(rawPage, 10) || 1));
  const limit = 10;
  const historyFilter = { userId: user._id, status: { $in: ['RETURNED', 'EXPIRED'] } };
  await expireLoans({ userId: user._id }, now);
  const [policy, loans, history, total] = await Promise.all([
    getPolicy(),
    DigitalLoan.find({ userId: user._id, ...active }).sort({ expiresAt: 1 })
      .populate('documentId', 'title availableUntil isArchived isLatestVersion isRevoked').lean(),
    DigitalLoan.find(historyFilter).sort({ borrowedAt: -1, _id: -1 }).skip((page-1)*limit).limit(limit)
      .populate('documentId','title').lean(),
    DigitalLoan.countDocuments(historyFilter),
  ]);
  for (const item of loans) {
    if (item.documentId) item.renewal = renewalInfo(item, policy, item.documentId, user, now);
  }
  for (const item of history) item.borrowAgainAt = cooldownEnd(item, policy);
  return { limit: policy.maxDigitalLoansPerReader, cooldownHours: policy.digitalCooldownHours, items: loans,
    history, page, pageSize: limit, total, serverNow: now };
}

async function validatePolicyChange(doc, changes) {
  const next = { ...doc, ...changes };
  if (next.isPrivate || !latest(next)) {
    if (changes.loanDurationDays || changes.maxConcurrentLoans) {
      throw new AppError('Chỉ cho mượn phiên bản mới nhất của tài liệu thư viện.', 400, 'DIGITAL_LOAN_DISABLED');
    }
  }
  if (doc._id && changes.maxConcurrentLoans && !next.isRevoked) {
    const used = await DigitalLoan.countDocuments({ documentId: doc._id, ...active, expiresAt: { $gt: new Date() } });
    if (used > changes.maxConcurrentLoans) throw new AppError('Đang có ' + used + ' lượt mượn. Không thể giảm số suất xuống dưới mức này.', 409, 'DIGITAL_SLOTS_IN_USE');
  }
}

// Shortening a card also releases any seats that would outlive it. Extending a
// card never extends or reopens loans that already have an earlier deadline.
async function syncCardDeadline(userId, cardExpiryDate) {
  if (!cardExpiryDate) return;
  const now = new Date();
  const cutoff = new Date(Math.max(+now, +cardExpiryDate));
  const filter = { userId, ...active, expiresAt: { $gt: cutoff } };
  const affected = await DigitalLoan.distinct('documentId', filter);
  await DigitalLoan.updateMany(filter, { $min: { expiresAt: cutoff } });
  await expireLoans({ userId }, now);
  affected.forEach(notifyChange);
}

async function syncPolicy(doc) {
  const filter = { documentId: doc._id, ...active };
  const now = new Date();
  if (doc.isRevoked || doc.isArchived || !isTimed(doc)) {
    await DigitalLoan.updateMany(filter, { $min: { expiresAt: now }, $set: { status: 'EXPIRED' } });
  } else if (doc.availableUntil) {
    await DigitalLoan.updateMany(filter, { $min: { expiresAt: doc.availableUntil } });
    await expireLoans(filter, now);
  }
  notifyChange(doc._id);
}

module.exports = { expireLoans, withDocumentLock, requireDigitalLoan, attachLoans, borrow, renew, returnEarly, myLoans, validatePolicyChange, syncPolicy, syncCardDeadline };

const crypto = require('crypto');
const { BookTitle, BookCopy, LoanItem, FineLedger, User } = require('../../models');
const { formatLocalDate } = require('../../shared/utils/datePolicy');
const { AppError } = require('../../shared/utils/apiResponse');

const { acquireResourceLock } = require('../../shared/utils/resourceLock');

// Share the same lock with checkout, even on a standalone MongoDB server.
async function lockBorrower(userId) {
  return acquireResourceLock('checkout:' + userId, new AppError(
    'Bạn đọc đang có giao dịch khác. Vui lòng kiểm tra lại.', 409, 'LOAN_BUSY'
  ));
}

async function withBorrowerLock(userId, work) {
  const release = await lockBorrower(userId);
  try { return await work(); } finally { await release(); }
}

// Compare server timestamps, including the time of day. A same-instant action is valid.
function loanTimeError(loanItem, now, action) {
  if (now < loanItem.borrowedAt) {
    return new AppError(
      `Không thể ${action} trước thời điểm mượn. Giờ máy chủ đang sớm hơn giờ ghi trên phiếu.`,
      409,
      'LOAN_TIME_CONFLICT'
    );
  }
  if (now < loanItem.lastRenewedAt) {
    return new AppError('Không thể ' + action + ' trước lần gia hạn gần nhất. Hãy kiểm tra giờ máy chủ.', 409, 'LOAN_TIME_CONFLICT');
  }
  if (now < loanItem.overdueCheckedAt ||
      (loanItem.status === 'OVERDUE' && now <= loanItem.dueDate)) {
    return new AppError('Giờ máy chủ đang sớm hơn lần ghi nhận quá hạn. Hãy kiểm tra lại trước khi ' + action + '.', 409, 'LOAN_TIME_CONFLICT');
  }
  return null;
}

function loanStatusFilter(status, now) {
  if (status === 'OVERDUE') {
    return { $or: [{ status: 'OVERDUE' }, { status: 'BORROWED', dueDate: { $lt: now } }] };
  }
  if (status === 'BORROWED') return { status, dueDate: { $gte: now } };
  if (status === 'DAMAGED') return { conditionIn: status };
  return status && status !== 'ALL' ? { status } : {};
}

function effectiveStatus(item, now) {
  return item.status === 'BORROWED' && item.dueDate < now ? 'OVERDUE' : item.status;
}

// Elapsed time rounded up, distinct from open library days used for fines.
function daysOverdue(item, now) {
  if (effectiveStatus(item, now) !== 'OVERDUE') return 0;
  return Math.max(0, Math.ceil((now - item.dueDate) / 86400000));
}

/**
 * Recompute totalCopies and circulating availableCopies on BookTitle from BookCopy collection.
 */
async function syncBookTitleCounts(bookTitleId, session = null) {
  const [totalCopies, availableCopies] = await Promise.all([
    BookCopy.countDocuments({ bookTitleId }).session(session),
    BookCopy.countDocuments({
      bookTitleId,
      borrowType: 'CIRCULATING',
      status: 'AVAILABLE',
      condition: { $nin: ['LOST', 'DAMAGED'] },
    }).session(session),
  ]);

  await BookTitle.findByIdAndUpdate(
    bookTitleId,
    { $set: { totalCopies, availableCopies } },
    { session }
  );

  return { totalCopies, availableCopies };
}

/**
 * Recompute User.unpaidFineTotal from actual UNPAID FineLedger entries to avoid counter drift.
 */
async function recalculateUserUnpaidFines(userId, session = null) {
  const unpaidRows = await FineLedger.find({ userId, status: 'UNPAID' })
    .select('amount')
    .session(session)
    .lean();

  const total = unpaidRows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  await User.findByIdAndUpdate(
    userId,
    { $set: { unpaidFineTotal: total } },
    { session }
  );
  return total;
}

/**
 * Generate unique LoanTicket code like LT-20261126-A1B2C3.
 */
function generateTicketCode(date = new Date()) {
  const datePart = formatLocalDate(date).replace(/-/g, '');
  const randPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `LT-${datePart}-${randPart}`;
}

/**
 * Check user-level Pre-Loan Guards (Guards 1..4).
 */
async function evaluateUserLoanEligibility(user, policy, now = new Date()) {
  const activeLoans = await LoanItem.find({
    borrowerId: user._id,
    status: { $in: ['BORROWED', 'OVERDUE'] },
  })
    .populate('bookTitleId', 'title authors isbn category coverUrl defaultShelfLocation')
    .populate('bookCopyId', 'copyCode price condition borrowType status')
    .populate('ticketId', 'ticketCode borrowedAt')
    .sort({ dueDate: 1 })
    .lean();

  const maxBorrowBooks = Number(policy?.maxBorrowBooksStudent) || 5;
  const loanDurationDays = Number(policy?.loanDurationDaysStudent) || 14;

  const maxUnpaidFineAllowed =
    policy?.maxUnpaidFineAllowed !== undefined ? Number(policy.maxUnpaidFineAllowed) : 50000;

  for (const item of activeLoans) item.status = effectiveStatus(item, now);
  const overdueItems = activeLoans.filter(item => item.status === 'OVERDUE');

  const reasons = [];

  if (user.status !== 'ACTIVE') {
    reasons.push({
      code: 'USER_SUSPENDED',
      message: 'Tài khoản người mượn đang bị tạm khóa.',
    });
  }

  if (user.cardExpiryDate && new Date(user.cardExpiryDate) < now) {
    reasons.push({
      code: 'CARD_EXPIRED',
      message: `Thẻ bạn đọc đã hết hạn từ ${formatLocalDate(new Date(user.cardExpiryDate))}. Vui lòng gia hạn thẻ tại thư viện.`,
    });
  }

  if (overdueItems.length > 0) {
    reasons.push({
      code: 'HAS_OVERDUE_LOANS',
      message: `Người mượn đang có ${overdueItems.length} cuốn sách quá hạn chưa trả.`,
    });
  }

  if ((Number(user.unpaidFineTotal) || 0) > maxUnpaidFineAllowed) {
    reasons.push({
      code: 'UNPAID_FINE_EXCEEDED',
      message: `Dư nợ phạt ${(user.unpaidFineTotal || 0).toLocaleString('vi-VN')}đ vượt quá ngưỡng cho phép (${maxUnpaidFineAllowed.toLocaleString('vi-VN')}đ).`,
    });
  }

  const remainingQuota = Math.max(0, maxBorrowBooks - activeLoans.length);
  if (remainingQuota <= 0) {
    reasons.push({
      code: 'BORROW_LIMIT_EXCEEDED',
      message: `Đã đạt hạn mức tối đa (${activeLoans.length}/${maxBorrowBooks} cuốn).`,
    });
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    activeLoans,
    overdueCount: overdueItems.length,
    maxBorrowBooks,
    loanDurationDays,
    maxUnpaidFineAllowed,
    remainingQuota,
  };
}

// Settle only the open overdue line. Other charges and payments are immutable here.
async function syncOverdueCharge(item, overdueDays, amount, notes, processedById, session = null) {
  const key = { loanItemId: item._id, reason: 'OVERDUE' };
  const filter = { ...key, status: 'UNPAID' };
  if (amount <= 0) {
    await FineLedger.deleteMany(filter, { session });
    return null;
  }
  const existing = await FineLedger.findOne(key).select('status').session(session).lean();
  if (existing && existing.status !== 'UNPAID') return null;
  const fields = { userId: item.borrowerId, overdueDays, amount, notes };
  if (processedById) fields.processedById = processedById;
  return FineLedger.findOneAndUpdate(filter, { $set: fields }, { upsert: !existing, new: true, session });
}

module.exports = {
  lockBorrower,
  withBorrowerLock,
  effectiveStatus,
  loanStatusFilter,
  daysOverdue,
  loanTimeError,
  syncOverdueCharge,
  syncBookTitleCounts,
  recalculateUserUnpaidFines,
  generateTicketCode,
  evaluateUserLoanEligibility,
};

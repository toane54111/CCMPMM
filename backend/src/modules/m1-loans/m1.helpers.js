const crypto = require('crypto');
const { BookTitle, BookCopy, LoanItem, FineLedger, User } = require('../../models');
const { formatLocalDate } = require('../../shared/utils/datePolicy');
const { AppError } = require('../../shared/utils/apiResponse');

// Compare server timestamps, including the time of day. A same-instant action is valid.
function loanTimeError(loanItem, now, action) {
  if (now < loanItem.borrowedAt) {
    return new AppError(
      `Không thể ${action} trước thời điểm mượn. Giờ máy chủ đang sớm hơn giờ ghi trên phiếu.`,
      409,
      'LOAN_TIME_CONFLICT'
    );
  }
  return null;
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

  const overdueItems = activeLoans.filter(
    (item) => item.status === 'OVERDUE' || new Date(item.dueDate) < now
  );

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
  const filter = { loanItemId: item._id, reason: 'OVERDUE', status: 'UNPAID' };
  if (amount <= 0) {
    await FineLedger.deleteMany(filter, { session });
    return null;
  }
  const fields = { userId: item.borrowerId, overdueDays, amount, notes };
  if (processedById) fields.processedById = processedById;
  return FineLedger.findOneAndUpdate(filter, { $set: fields }, { upsert: true, new: true, session });
}

module.exports = {
  loanTimeError,
  syncOverdueCharge,
  syncBookTitleCounts,
  recalculateUserUnpaidFines,
  generateTicketCode,
  evaluateUserLoanEligibility,
};

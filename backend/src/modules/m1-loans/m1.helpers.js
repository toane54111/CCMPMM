const crypto = require('crypto');
const {
  BookTitle,
  BookCopy,
  BookReservation,
  LoanItem,
  FineLedger,
  User,
} = require('../../models');
const { computeReservationExpiry, formatLocalDate } = require('../../shared/utils/datePolicy');
const { notifyUser } = require('../../shared/services/notification.service');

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
 * Renumber remaining WAITLISTED reservations for a BookTitle sequentially starting at 1.
 */
async function renumberWaitlist(bookTitleId, session = null) {
  const waiting = await BookReservation.find({
    bookTitleId,
    status: 'WAITLISTED',
  })
    .sort({ queuePosition: 1, createdAt: 1 })
    .session(session);

  for (let i = 0; i < waiting.length; i += 1) {
    const nextPos = i + 1;
    if (waiting[i].queuePosition !== nextPos) {
      waiting[i].queuePosition = nextPos;
      await waiting[i].save({ session });
    }
  }
}

/**
 * Release a circulating copy back to AVAILABLE or immediately assign it to the next WAITLISTED reservation.
 * Returns { promotedReservation, copyStatus }.
 */
async function releaseOrPromoteCopy(copyId, bookTitleId, policy, { session = null, now = new Date(), condition = undefined } = {}) {
  const nextWaiting = await BookReservation.findOne({
    bookTitleId,
    status: 'WAITLISTED',
  })
    .sort({ queuePosition: 1, createdAt: 1 })
    .session(session);

  const copyUpdate = {
    status: nextWaiting ? 'RESERVED' : 'AVAILABLE',
  };
  if (condition) {
    copyUpdate.condition = condition;
  }

  const updatedCopy = await BookCopy.findByIdAndUpdate(
    copyId,
    { $set: copyUpdate },
    { new: true, session }
  );

  let promotedReservation = null;
  if (nextWaiting) {
    const expiresAt = computeReservationExpiry(now, policy);
    promotedReservation = await BookReservation.findOneAndUpdate(
      { _id: nextWaiting._id, status: 'WAITLISTED' },
      {
        $set: {
          status: 'HOLDING',
          assignedCopyId: copyId,
          queuePosition: null,
          expiresAt,
        },
      },
      { new: true, session }
    );

    await renumberWaitlist(bookTitleId, session);
  }

  await syncBookTitleCounts(bookTitleId, session);

  return {
    updatedCopy,
    promotedReservation,
    copyStatus: copyUpdate.status,
  };
}

/**
 * Send reservation-ready notification safely outside transaction failure path.
 */
async function notifyPromotedReservation(promotedReservation, bookTitle, copyCode) {
  if (!promotedReservation) return;
  try {
    await notifyUser(promotedReservation.userId, {
      type: 'RESERVATION_READY',
      title: 'Sách đặt chờ đã sẵn sàng nhận',
      message: `Cuốn "${bookTitle?.title || 'Tài liệu'}" (mã ${copyCode}) đã có sẵn và được giữ cho bạn đến ${new Date(
        promotedReservation.expiresAt
      ).toLocaleString('vi-VN')}.`,
      link: '/my-loans',
    });
  } catch (err) {
    console.warn('[m1-loans] Failed to notify promoted reservation:', err.message);
  }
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
    .populate('bookTitleId', 'title isbn category defaultShelfLocation')
    .populate('bookCopyId', 'copyCode price condition borrowType status')
    .populate('ticketId', 'ticketCode borrowedAt')
    .sort({ dueDate: 1 })
    .lean();

  const maxBorrowBooks =
    user.role === 'LECTURER'
      ? Number(policy?.maxBorrowBooksLecturer) || 10
      : Number(policy?.maxBorrowBooksStudent) || 5;

  const loanDurationDays =
    user.role === 'LECTURER'
      ? Number(policy?.loanDurationDaysLecturer) || 30
      : Number(policy?.loanDurationDaysStudent) || 14;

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

module.exports = {
  syncBookTitleCounts,
  renumberWaitlist,
  releaseOrPromoteCopy,
  notifyPromotedReservation,
  recalculateUserUnpaidFines,
  generateTicketCode,
  evaluateUserLoanEligibility,
};

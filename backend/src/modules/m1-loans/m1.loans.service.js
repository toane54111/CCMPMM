const mongoose = require('mongoose');
const { acquireResourceLock } = require('../../shared/utils/resourceLock');
const { withSafeTransaction } = require('../../config/db');
const {
  BookTitle,
  BookCopy,
  LoanTicket,
  LoanItem,
  FineLedger,
  User,
} = require('../../models');
const { AppError } = require('../../shared/utils/apiResponse');
const { verifyStudentQrToken } = require('../../shared/utils/qrToken');
const {
  getPolicy,
  adjustDueDateToOpenDay,
  setTimeOnDate,
  countOpenOverdueDays,
  calculateOverdueFine,
} = require('../../shared/utils/datePolicy');
const { notifyUser } = require('../../shared/services/notification.service');
const { logAudit } = require('../../shared/services/audit.service');
const { formatShelfLocation } = require('../../shared/services/availability.service');
const {
  loanTimeError,
  withBorrowerLock,
  loanStatusFilter,
  effectiveStatus,
  syncBookTitleCounts,
  syncOverdueCharge,
  recalculateUserUnpaidFines,
  generateTicketCode,
  evaluateUserLoanEligibility,
} = require('./m1.helpers');

/**
 * Preview student dynamic QR token and return borrower profile, loans, fines, and Pre-Loan Guard status.
 */
async function previewStudentQr(studentQrToken) {
  const decoded = verifyStudentQrToken(studentQrToken);
  const user = await User.findById(decoded.uid)
    .select('-passwordHash -qrSecretSeed')
    .lean();

  if (!user) {
    throw new AppError('Không tìm thấy tài khoản sinh viên tương ứng với mã QR', 404, 'USER_NOT_FOUND');
  }
  if (user.role !== 'READER') {
    throw new AppError(
      'Mã QR không hợp lệ',
      400,
      'INVALID_QR'
    );
  }

  const policy = await getPolicy();
  const now = new Date();

  const [eligibility, unpaidFines] = await Promise.all([
    evaluateUserLoanEligibility(user, policy, now),
    FineLedger.find({
      userId: user._id,
      status: 'UNPAID',
    })
      .populate({
        path: 'loanItemId',
        select: 'dueDate returnedAt bookTitleId bookCopyId',
        populate: [
          { path: 'bookTitleId', select: 'title' },
          { path: 'bookCopyId', select: 'copyCode' },
        ],
      })
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  return {
    user,
    expiresAt: new Date(decoded.exp * 1000),
    eligibility: {
      eligible: eligibility.eligible,
      reasons: eligibility.reasons,
      overdueCount: eligibility.overdueCount,
      activeLoanCount: eligibility.activeLoans.length,
      maxBorrowBooks: eligibility.maxBorrowBooks,
      remainingQuota: eligibility.remainingQuota,
      loanDurationDays: eligibility.loanDurationDays,
      maxUnpaidFineAllowed: eligibility.maxUnpaidFineAllowed,
    },
    activeLoans: eligibility.activeLoans,
    unpaidFines,
  };
}

/**
 * Checkout physical book copies for a verified student QR token enforcing all 6 Pre-Loan Guards.
 */
async function checkoutLoans(librarianUser, { studentQrToken, copyCodes, notes = '' }) {
  const decoded = verifyStudentQrToken(studentQrToken);
  const release = await acquireResourceLock(
    'checkout:' + decoded.uid,
    new AppError('Bạn đọc đang lập phiếu tại quầy khác. Vui lòng kiểm tra lại.', 409, 'CHECKOUT_IN_PROGRESS')
  );
  try {
    return await checkoutForBorrower(librarianUser, decoded.uid, copyCodes, notes);
  } finally {
    await release();
  }
}

async function checkoutForBorrower(librarianUser, borrowerId, copyCodes, notes) {
  const normalizedCodes = copyCodes.map((c) => String(c).trim().toUpperCase());

  if (new Set(normalizedCodes).size !== normalizedCodes.length) {
    throw new AppError(
      'Danh sách quét có mã bản sao bị trùng lặp',
      400,
      'DUPLICATE_COPY_IN_BASKET'
    );
  }

  const borrower = await User.findById(borrowerId).select('-passwordHash -qrSecretSeed').lean();
  if (!borrower) {
    throw new AppError('Không tìm thấy người mượn', 404, 'USER_NOT_FOUND');
  }
  if (borrower.role !== 'READER') {
    throw new AppError(
      'Mã QR không hợp lệ',
      400,
      'INVALID_QR'
    );
  }

  const policy = await getPolicy();
  const now = new Date();

  const eligibility = await evaluateUserLoanEligibility(borrower, policy, now);
  if (!eligibility.eligible) {
    const first = eligibility.reasons[0];
    throw new AppError(
      first.message,
      first.code === 'USER_SUSPENDED' ? 403 : 400,
      first.code,
      { reasons: eligibility.reasons }
    );
  }

  // Guard 4: Quota check including basket
  if (eligibility.activeLoans.length + normalizedCodes.length > eligibility.maxBorrowBooks) {
    throw new AppError(
      `Vượt quá hạn mức mượn: đang mượn ${eligibility.activeLoans.length} cuốn, thêm ${normalizedCodes.length} cuốn sẽ vượt trần ${eligibility.maxBorrowBooks} cuốn.`,
      400,
      'BORROW_LIMIT_EXCEEDED'
    );
  }

  const copies = await BookCopy.find({ copyCode: { $in: normalizedCodes } })
    .populate('bookTitleId', 'title isbn')
    .lean();

  const copyByCode = new Map(copies.map((c) => [c.copyCode, c]));
  for (const code of normalizedCodes) {
    if (!copyByCode.has(code)) {
      throw new AppError(`Không tìm thấy bản sao sách có mã ${code}`, 404, 'COPY_NOT_FOUND');
    }
  }

  const orderedCopies = normalizedCodes.map((code) => copyByCode.get(code));

  // Guard 5: No duplicate BookTitle in basket or already borrowed
  const activeBookTitleIds = new Set(
    eligibility.activeLoans.map((item) => String(item.bookTitleId?._id || item.bookTitleId))
  );
  const basketTitleIds = new Set();

  for (const copy of orderedCopies) {
    const titleIdStr = String(copy.bookTitleId?._id || copy.bookTitleId);
    const titleName = copy.bookTitleId?.title || titleIdStr;

    if (basketTitleIds.has(titleIdStr)) {
      throw new AppError(
        `Không thể mượn 2 bản sao cùng đầu sách "${titleName}" trong cùng một lượt`,
        400,
        'DUPLICATE_BOOK_TITLE_IN_BASKET'
      );
    }
    if (activeBookTitleIds.has(titleIdStr)) {
      throw new AppError(
        `Người mượn đang giữ một bản sao khác của đầu sách "${titleName}"`,
        409,
        'BOOK_ALREADY_BORROWED'
      );
    }
    basketTitleIds.add(titleIdStr);
  }

  // Guard 6: Each copy must be CIRCULATING and AVAILABLE
  for (const copy of orderedCopies) {
    if (copy.borrowType !== 'CIRCULATING') {
      throw new AppError(
        `Cuốn ${copy.copyCode} là tài liệu đọc tại chỗ, không được phép mượn về`,
        400,
        'REFERENCE_ONLY_BOOK'
      );
    }

    if (copy.status === 'AVAILABLE' && ['LOST', 'DAMAGED'].includes(copy.condition)) {
      throw new AppError('Cần xác nhận lại tình trạng bản sách trước khi cho mượn.', 409, 'COPY_CONDITION_INVALID');
    }
    if (copy.status !== 'AVAILABLE') {
      throw new AppError(
        `Cuốn ${copy.copyCode} hiện không khả dụng (${
          {
            BORROWED: 'đang được mượn',
            RESERVED: 'đang xử lý',
            MAINTENANCE: 'đang bảo trì',
            LOST: 'đã báo mất',
            DAMAGED: 'đang hư hỏng',
          }[copy.status] || 'không sẵn sàng'
        })`,
        409,
        'COPY_NOT_AVAILABLE'
      );
    }
  }

  // Validate the entire basket before creating a ticket, including past closed loans.
  const checkTimeline = async (session = null) => {
    const conflict = await LoanItem.findOne({
      returnedAt: { $gt: now },
      $or: [
        { bookCopyId: { $in: orderedCopies.map(copy => copy._id) } },
        { borrowerId, bookTitleId: { $in: [...basketTitleIds] } },
      ],
    }).select('bookCopyId').session(session).lean();
    if (conflict) {
      const copy = orderedCopies.find(c => c._id.equals(conflict.bookCopyId));
      throw new AppError('Không thể cho mượn ' + (copy?.copyCode || 'đầu sách này') +
        ' trước lần trả gần nhất. Hãy kiểm tra giờ máy chủ.', 409, 'LOAN_TIME_CONFLICT');
    }
  };
  await checkTimeline();

  const rawDueDate = new Date(now);
  rawDueDate.setDate(rawDueDate.getDate() + eligibility.loanDurationDays);
  const dueDate = adjustDueDateToOpenDay(setTimeOnDate(rawDueDate, policy.closingTime || '20:30'), policy);

  const checkoutResult = await withSafeTransaction(async (session) => {
    const mutatedCopies = [];
    const createdItemIds = [];
    const countedTitles = [];
    let createdTicketId = null;

    try {
      const [ticket] = await LoanTicket.create(
        [
          {
            ticketCode: generateTicketCode(now),
            borrowerId: borrower._id,
            issuedByLibrarianId: librarianUser._id,
            borrowedAt: now,
            totalItems: orderedCopies.length,
            notes,
          },
        ],
        { session }
      );
      createdTicketId = ticket._id;

      const createdItems = [];
      for (const copy of orderedCopies) {
        const expectedStatus = copy.status;
        const lockedCopy = await BookCopy.findOneAndUpdate(
          {
            _id: copy._id,
            borrowType: 'CIRCULATING',
            status: expectedStatus,
            condition: { $nin: ['LOST', 'DAMAGED'] },
          },
          { $set: { status: 'BORROWED' } },
          { new: true, session }
        );

        if (!lockedCopy) {
          throw new AppError(
            `Cuốn ${copy.copyCode} vừa thay đổi trạng thái, vui lòng kiểm tra lại`,
            409,
            'COPY_CONFLICT'
          );
        }
        mutatedCopies.push({ copyId: copy._id, previousStatus: expectedStatus });

        const [loanItem] = await LoanItem.create(
          [
            {
              ticketId: ticket._id,
              borrowerId: borrower._id,
              bookTitleId: copy.bookTitleId._id || copy.bookTitleId,
              bookCopyId: copy._id,
              borrowedAt: now,
              dueDate,
              conditionOut: lockedCopy.condition || 'GOOD',
              status: 'BORROWED',
            },
          ],
          { session }
        );
        createdItemIds.push(loanItem._id);

        createdItems.push(loanItem);
      }

      // A return could have completed between the initial check and securing the copies.
      await checkTimeline(session);
      // Count only after every copy is secured. Standalone MongoDB also needs compensation.
      for (const item of createdItems) {
        const title = await BookTitle.findByIdAndUpdate(
          item.bookTitleId, { $inc: { borrowCount: 1 } }, { session }
        );
        if (title) countedTitles.push(item.bookTitleId);
        await syncBookTitleCounts(item.bookTitleId, session);
      }

      return { ticket, createdItems };
    } catch (err) {
      // Compensating rollback for Standalone MongoDB when session is null
      if (!session) {
        for (const id of countedTitles) {
          await BookTitle.updateOne({ _id: id }, { $inc: { borrowCount: -1 } })
            .catch(rollbackError => console.error('[checkout] Failed to undo count for', id, rollbackError.message));
        }
        if (createdItemIds.length > 0) {
          await LoanItem.deleteMany({ _id: { $in: createdItemIds } }).catch(() => {});
        }
        if (createdTicketId) {
          await LoanTicket.deleteOne({ _id: createdTicketId }).catch(() => {});
        }
        for (const entry of mutatedCopies) {
          await BookCopy.findByIdAndUpdate(entry.copyId, {
            $set: { status: entry.previousStatus },
          }).catch(() => {});
        }
        for (const copy of orderedCopies) {
          await syncBookTitleCounts(copy.bookTitleId._id || copy.bookTitleId).catch(() => {});
        }
      }
      throw err;
    }
  });

  const populatedItems = await LoanItem.find({ ticketId: checkoutResult.ticket._id })
    .populate('bookTitleId', 'title authors isbn category coverUrl defaultShelfLocation')
    .populate('bookCopyId', 'copyCode condition price borrowType status')
    .lean();

  await notifyUser(borrower._id, {
    type: 'LOAN_DUE',
    title: `Mượn thành công ${orderedCopies.length} cuốn sách`,
    message: `Phiếu mượn ${checkoutResult.ticket.ticketCode} đã được tạo. Hạn trả: ${dueDate.toLocaleDateString(
      'vi-VN'
    )}.`,
    link: '/my-loans',
  }).catch(() => {});

  return {
    ticket: checkoutResult.ticket.toObject(),
    items: populatedItems,
    borrower,
  };
}

/**
 * Partial item-by-item return by scanning BookCopy QR code (no student QR required).
 */
async function returnCopy(librarianUser, { copyCode, conditionIn, loanItemId, expectedConditionFine, notes = '' }) {
  const code = String(copyCode || '').trim().toUpperCase();
  const copy = await BookCopy.findOne({ copyCode: code })
    .populate('bookTitleId', 'title authors isbn category coverUrl defaultShelfLocation')
    .lean();

  if (!copy) {
    throw new AppError(`Không tìm thấy bản sao sách có mã ${code}`, 404, 'COPY_NOT_FOUND');
  }

  const loanItem = await LoanItem.findOne({
    bookCopyId: copy._id,
    status: { $in: ['BORROWED', 'OVERDUE'] },
  });

  if (!loanItem) {
    throw new AppError(
      `Cuốn sách ${code} hiện không có trong phiếu mượn đang mở`,
      400,
      'ACTIVE_LOAN_NOT_FOUND'
    );
  }

  return withBorrowerLock(loanItem.borrowerId, () => finishReturn(librarianUser, copy, loanItem._id, {
    loanItemId, conditionIn, expectedConditionFine, notes,
  }));
}

async function finishReturn(librarianUser, copy, itemId, { loanItemId, conditionIn, expectedConditionFine, notes }) {
  const code = copy.copyCode;
  const loanItem = await LoanItem.findOne({ _id: itemId, status: { $in: ['BORROWED', 'OVERDUE'] } });
  const policy = await getPolicy();
  const now = new Date();
  if (!loanItem || (loanItemId && String(loanItem._id) !== loanItemId)) {
    throw new AppError('Phiếu mượn đã thay đổi. Hãy kiểm tra lại bản sách.', 409, 'RETURN_LOAN_CHANGED');
  }
  const timeError = loanTimeError(loanItem, now, 'trả sách');
  if (timeError) throw timeError;

  const nextCondition = conditionIn || copy.condition || 'GOOD';
  const isLost = nextCondition === 'LOST';
  const isDamaged = nextCondition === 'DAMAGED';

  const overdueDays = countOpenOverdueDays(loanItem.dueDate, now, policy);
  const overdueFine = calculateOverdueFine(overdueDays, copy.price, policy);

  let conditionFine = 0;
  if (isLost) {
    const lostPercent = policy?.lostFinePercent !== undefined ? Number(policy.lostFinePercent) : 100;
    conditionFine = Math.round((Number(copy.price) * lostPercent) / 100);
  } else if (isDamaged) {
    const damagedPercent =
      policy?.damagedFinePercent !== undefined ? Number(policy.damagedFinePercent) : 50;
    conditionFine = Math.round((Number(copy.price) * damagedPercent) / 100);
  }

  if (expectedConditionFine !== undefined && conditionFine !== expectedConditionFine) {
    throw new AppError('Mức phạt đã thay đổi. Hãy kiểm tra lại trước khi xác nhận.', 409, 'RETURN_FINE_CHANGED');
  }
  const result = await withSafeTransaction(async (session) => {
    const updatedItem = await LoanItem.findOneAndUpdate(
      { _id: loanItem._id, status: { $in: ['BORROWED', 'OVERDUE'] } },
      {
        $set: {
          status: isLost ? 'LOST' : 'RETURNED',
          returnedAt: now,
          returnedByLibrarianId: librarianUser._id,
          conditionIn: nextCondition,
        },
      },
      { new: true, session }
    );

    if (!updatedItem) {
      throw new AppError('Bản ghi mượn đã được trả trước đó', 409, 'LOAN_ALREADY_RETURNED');
    }

    let updatedCopy;

    if (isLost) {
      updatedCopy = await BookCopy.findByIdAndUpdate(
        copy._id,
        { $set: { status: 'LOST', condition: 'LOST', notes: notes || copy.notes } },
        { new: true, session }
      );
      await syncBookTitleCounts(copy.bookTitleId._id || copy.bookTitleId, session);
    } else if (isDamaged) {
      updatedCopy = await BookCopy.findByIdAndUpdate(
        copy._id,
        { $set: { status: 'MAINTENANCE', condition: 'DAMAGED', notes: notes || copy.notes } },
        { new: true, session }
      );
      await syncBookTitleCounts(copy.bookTitleId._id || copy.bookTitleId, session);
    } else {
      updatedCopy = await BookCopy.findByIdAndUpdate(
        copy._id,
        { $set: { status: 'AVAILABLE', condition: nextCondition } },
        { new: true, session }
      );
      await syncBookTitleCounts(copy.bookTitleId._id || copy.bookTitleId, session);
    }

    const finesCreated = [];
    const accrued = await syncOverdueCharge(
      loanItem, overdueDays, overdueFine, notes || `Trễ hạn ${overdueDays} ngày mở cửa thư viện`,
      librarianUser._id, session
    );
    if (accrued) finesCreated.push(accrued.toObject());

    if (conditionFine > 0) {
      const [fine] = await FineLedger.create(
        [
          {
            userId: loanItem.borrowerId,
            loanItemId: loanItem._id,
            reason: isLost ? 'LOST' : 'DAMAGED',
            overdueDays: 0,
            amount: conditionFine,
            status: 'UNPAID',
            processedById: librarianUser._id,
            notes:
              notes ||
              (isLost
                ? `Làm mất bản sao ${copy.copyCode}`
                : `Làm hư hỏng bản sao ${copy.copyCode}`),
          },
        ],
        { session }
      );
      finesCreated.push(fine.toObject());
    }

    const updatedUnpaidTotal = await recalculateUserUnpaidFines(loanItem.borrowerId, session);

    return {
      loanItem: updatedItem.toObject(),
      copy: updatedCopy.toObject(),
      finesCreated,
      overdueDays,
      overdueFine,
      conditionFine,
      totalFineAdded: overdueFine + conditionFine,
      borrowerUnpaidFineTotal: updatedUnpaidTotal,
    };
  });

  if (result.totalFineAdded > 0) {
    await notifyUser(loanItem.borrowerId, {
      type: 'SYSTEM',
      title: 'Phát sinh phí phạt thư viện',
      message: `Trả sách ${copy.copyCode} ("${
        copy.bookTitleId?.title || ''
      }") phát sinh khoản phạt ${result.totalFineAdded.toLocaleString(
        'vi-VN'
      )}đ. Bạn có thể thanh toán trực tuyến qua VietQR hoặc tại quầy.`,
      link: '/my-loans',
    }).catch(() => {});
  }

  return result;
}

function renewalError(loanItem, borrower, policy, now) {
  const timeError = loanTimeError(loanItem, now, 'gia hạn');
  if (timeError) return timeError;

  if (loanItem.status !== 'BORROWED' || new Date(loanItem.dueDate) < now) {
    return new AppError(
      'Sách đã quá hạn hoặc đã trả, không thể gia hạn',
      400,
      'CANNOT_RENEW_OVERDUE'
    );
  }

  const maxRenewals = policy?.maxRenewals !== undefined ? Number(policy.maxRenewals) : 2;
  if (loanItem.renewalCount >= maxRenewals) {
    return new AppError(
      `Đã đạt số lần gia hạn tối đa (${maxRenewals} lần)`,
      400,
      'MAX_RENEWALS_REACHED'
    );
  }

  if (!borrower || borrower.status !== 'ACTIVE') {
    return new AppError('Tài khoản đang bị tạm khóa', 403, 'USER_SUSPENDED');
  }

  const maxUnpaidFineAllowed =
    policy?.maxUnpaidFineAllowed !== undefined ? Number(policy.maxUnpaidFineAllowed) : 50000;
  if ((borrower.unpaidFineTotal || 0) > maxUnpaidFineAllowed) {
    return new AppError(
      'Dư nợ phạt vượt ngưỡng cho phép, vui lòng thanh toán trước khi gia hạn',
      400,
      'UNPAID_FINE_EXCEEDED'
    );
  }

  return null;
}

/**
 * Renew an active LoanItem if not overdue, below maxRenewals, and fines are within policy.
 */
async function renewLoanItem(itemId, currentUser) {
  if (!mongoose.Types.ObjectId.isValid(itemId)) {
    throw new AppError('ID mục mượn không hợp lệ', 400, 'INVALID_LOAN_ITEM_ID');
  }

  const target = await LoanItem.findById(itemId).select('borrowerId').lean();
  if (!target) throw new AppError('Không tìm thấy thông tin mượn sách', 404, 'LOAN_ITEM_NOT_FOUND');
  return withBorrowerLock(target.borrowerId, () => renewLocked(itemId, currentUser));
}

async function renewLocked(itemId, currentUser) {
  const loanItem = await LoanItem.findById(itemId).populate('bookTitleId', 'title');
  if (!loanItem) {
    throw new AppError('Không tìm thấy thông tin mượn sách', 404, 'LOAN_ITEM_NOT_FOUND');
  }

  const isStaff = ['LIBRARIAN', 'ADMIN'].includes(currentUser.role);
  if (!isStaff && String(loanItem.borrowerId) !== String(currentUser._id)) {
    throw new AppError('Bạn không có quyền gia hạn cuốn sách này', 403, 'FORBIDDEN');
  }

  const now = new Date();
  const [policy, borrower] = await Promise.all([
    getPolicy(),
    User.findById(loanItem.borrowerId).select('status unpaidFineTotal').lean(),
  ]);
  const blocked = renewalError(loanItem, borrower, policy, now);
  if (blocked) throw blocked;

  const durationDays = Number(policy?.loanDurationDaysStudent) || 14;

  const baseDate = new Date(Math.max(now.getTime(), new Date(loanItem.dueDate).getTime()));
  baseDate.setDate(baseDate.getDate() + durationDays);
  const nextDueDate = adjustDueDateToOpenDay(setTimeOnDate(baseDate, policy.closingTime || '20:30'), policy);

  const renewed = await LoanItem.findOneAndUpdate(
    { _id: loanItem._id, status: 'BORROWED', dueDate: loanItem.dueDate, renewalCount: loanItem.renewalCount },
    { $set: { dueDate: nextDueDate, lastRenewedAt: now, dueSoonReminderSentAt: null }, $inc: { renewalCount: 1 } }
  );
  if (!renewed) {
    throw new AppError('Phiếu mượn vừa thay đổi, vui lòng tải lại.', 409, 'RENEWAL_CONFLICT');
  }

  const populated = await LoanItem.findById(loanItem._id)
    .populate('bookTitleId', 'title authors isbn category coverUrl defaultShelfLocation')
    .populate('bookCopyId', 'copyCode condition price')
    .populate('ticketId', 'ticketCode borrowedAt')
    .lean();

  return populated;
}

async function getMyLoans(userId, query = {}) {
  const now = new Date();
  const filter = { borrowerId: userId, ...loanStatusFilter(query.status, now) };

  const [items, policy, borrower] = await Promise.all([
    LoanItem.find(filter)
      .populate('bookTitleId', 'title authors isbn category coverUrl defaultShelfLocation')
      .populate('bookCopyId', 'copyCode condition price status')
      .populate('ticketId', 'ticketCode borrowedAt')
      .sort({ createdAt: -1 })
      .lean(),
    getPolicy(),
    User.findById(userId).select('status unpaidFineTotal').lean(),
  ]);

  const maxRenewals = policy?.maxRenewals !== undefined ? Number(policy.maxRenewals) : 2;

  const enriched = items.map((item) => {
    const blocked = renewalError(item, borrower, policy, now);
    return {
      ...item,
      status: effectiveStatus(item, now),
      canRenew: !blocked,
      renewDisabledReason: blocked?.message || '',
      renewDisabledCode: blocked?.errorCode || '',
      maxRenewals,
      shelfLocationLabel: formatShelfLocation(item.bookTitleId?.defaultShelfLocation),
    };
  });

  return enriched;
}

async function getAllLoans(query = {}) {
  const { status, search, page = 1, limit = 30 } = query;
  const now = new Date();
  const filter = loanStatusFilter(status, now);

  const pageNum = Math.max(1, Number(page) || 1);
  const limitNum = Math.min(100, Math.max(1, Number(limit) || 30));

  const needle = String(search || '').trim();
  if (needle) {
    const match = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const [copyIds, borrowerIds, bookIds, ticketIds] = await Promise.all([
      BookCopy.distinct('_id', { copyCode: match }),
      User.distinct('_id', { $or: [{ studentCode: match }, { fullName: match }] }),
      BookTitle.distinct('_id', { title: match }),
      LoanTicket.distinct('_id', { ticketCode: match }),
    ]);
    filter.$and = [{ $or: [
      { bookCopyId: { $in: copyIds } }, { borrowerId: { $in: borrowerIds } },
      { bookTitleId: { $in: bookIds } }, { ticketId: { $in: ticketIds } },
    ] }];
  }
  const items = await LoanItem.find(filter)
    .populate('borrowerId', 'studentCode fullName email role unpaidFineTotal')
    .populate('bookTitleId', 'title authors isbn category coverUrl')
    .populate('bookCopyId', 'copyCode condition price status')
    .populate('ticketId', 'ticketCode borrowedAt')
    .sort({ createdAt: -1, _id: -1 })
    .limit(limitNum)
    .skip((pageNum - 1) * limitNum)
    .lean();

  for (const item of items) item.status = effectiveStatus(item, now);
  const total = await LoanItem.countDocuments(filter);
  return {
    items,
    pagination: {
      page: pageNum,
      limit: limitNum,
      total,
      totalPages: Math.max(1, Math.ceil(total / limitNum)),
    },
  };
}

async function getMyFines(userId) {
  const [fines, user] = await Promise.all([
    FineLedger.find({ userId })
      .populate({
        path: 'loanItemId',
        select: 'status conditionIn borrowedAt dueDate returnedAt bookTitleId bookCopyId',
        populate: [
          { path: 'bookTitleId', select: 'title authors isbn category coverUrl' },
          { path: 'bookCopyId', select: 'copyCode price status condition' },
        ],
      })
      .sort({ createdAt: -1 })
      .lean(),
    User.findById(userId).select('unpaidFineTotal').lean(),
  ]);

  return {
    items: fines,
    unpaidFineTotal: user?.unpaidFineTotal || 0,
  };
}

async function getAllFines(query = {}) {
  const { status, reason, search } = query;
  const filter = {};
  if (status && status !== 'ALL') {
    filter.status = status;
  }
  if (reason && reason !== 'ALL') {
    filter.reason = reason;
  }

  let fines = await FineLedger.find(filter)
    .populate('userId', 'studentCode fullName email role unpaidFineTotal')
    .populate({
      path: 'loanItemId',
      select: 'status borrowedAt dueDate returnedAt bookTitleId bookCopyId',
      populate: [
        { path: 'bookTitleId', select: 'title authors isbn category coverUrl' },
        { path: 'bookCopyId', select: 'copyCode' },
      ],
    })
    .sort({ createdAt: -1 })
    .lean();

  if (search && String(search).trim()) {
    const needle = String(search).trim().toLowerCase();
    fines = fines.filter((f) => {
      const studentCode = (f.userId?.studentCode || '').toLowerCase();
      const fullName = (f.userId?.fullName || '').toLowerCase();
      const copyCode = (f.loanItemId?.bookCopyId?.copyCode || '').toLowerCase();
      const title = (f.loanItemId?.bookTitleId?.title || '').toLowerCase();
      return (
        studentCode.includes(needle) ||
        fullName.includes(needle) ||
        copyCode.includes(needle) ||
        title.includes(needle)
      );
    });
  }

  return fines;
}

async function withFineLock(fineId, work) {
  if (!mongoose.Types.ObjectId.isValid(fineId)) {
    throw new AppError('ID khoản phạt không hợp lệ', 400, 'INVALID_FINE_ID');
  }
  const target = await FineLedger.findById(fineId).select('userId').lean();
  if (!target) throw new AppError('Không tìm thấy khoản phạt', 404, 'FINE_NOT_FOUND');
  return withBorrowerLock(target.userId, async () => {
    const fine = await FineLedger.findById(fineId).lean();
    if (!fine) throw new AppError('Khoản phạt đã thay đổi. Hãy tải lại.', 409, 'FINE_CONFLICT');
    return work(fine);
  });
}

async function settleFine(fineId, currentUser, method, notes = '') {
  return withFineLock(fineId, fine => settleLocked(fine, currentUser, method, notes));
}

async function settleLocked(existing, currentUser, method, notes) {
  const isStaff = ['LIBRARIAN', 'ADMIN'].includes(currentUser.role);
  if (method === 'VIETQR_MOCK' && !isStaff && String(existing.userId) !== String(currentUser._id)) {
    throw new AppError('Bạn không có quyền thanh toán khoản phạt này', 403, 'FORBIDDEN');
  }

  if (existing.status !== 'UNPAID') {
    throw new AppError('Khoản phạt này đã được xử lý trước đó', 400, 'FINE_ALREADY_SETTLED');
  }

  const relatedLoan = await LoanItem.findById(existing.loanItemId)
    .select('status returnedAt')
    .lean();
  if (
    relatedLoan &&
    ['BORROWED', 'OVERDUE'].includes(relatedLoan.status) &&
    !relatedLoan.returnedAt
  ) {
    throw new AppError(
      'Sách vẫn chưa được hoàn trả tại quầy. Vui lòng hoàn trả sách để chốt số ngày trễ hạn trước khi thanh toán phạt.',
      400,
      'LOAN_NOT_RETURNED_YET'
    );
  }

  const now = new Date();
  if (now < existing.createdAt || now < relatedLoan?.returnedAt || now < existing.lastRevertedAt) {
    throw new AppError('Giờ máy chủ sớm hơn thời điểm chốt phạt hoặc hoàn tác. Chưa thu tiền.', 409, 'FINE_TIME_CONFLICT');
  }
  const result = await withSafeTransaction(async (session) => {
    const updated = await FineLedger.findOneAndUpdate(
      { _id: existing._id, status: 'UNPAID' },
      {
        $set: {
          status: 'PAID',
          paymentRevision: (existing.paymentRevision || 0) + 1,
          paymentMethod: method,
          paidAt: now,
          processedById: currentUser._id,
          notes: notes || existing.notes,
        },
      },
      { new: true, session }
    );

    if (!updated) {
      throw new AppError('Khoản phạt đã được thanh toán trước đó', 409, 'FINE_CONFLICT');
    }

    const unpaidFineTotal = await recalculateUserUnpaidFines(existing.userId, session);
    return {
      fine: updated.toObject(),
      unpaidFineTotal,
    };
  });

  await notifyUser(existing.userId, {
    type: 'SYSTEM',
    title: 'Thanh toán phí phạt thành công',
    message: `Khoản phạt ${existing.amount.toLocaleString('vi-VN')}đ đã được thanh toán (${
      method === 'VIETQR_MOCK' ? 'VietQR' : 'Tiền mặt'
    }). Dư nợ còn lại: ${result.unpaidFineTotal.toLocaleString('vi-VN')}đ.`,
    link: '/my-loans',
  }).catch(() => {});

  await logAudit({
    actorId: currentUser._id,
    action: method === 'CASH' ? 'FINE_PAY_CASH' : 'FINE_PAY_VIETQR',
    targetType: 'FineLedger',
    targetId: existing._id,
    metadata: {
      borrowerId: String(existing.userId),
      amount: existing.amount,
      paymentMethod: method,
      notes: notes || '',
    },
  });

  return result;
}

async function revertFineToUnpaid(fineId, currentUser, notes = '', expectedRevision) {
  return withFineLock(fineId, fine => revertLocked(fine, currentUser, notes, expectedRevision));
}

async function revertLocked(existing, currentUser, notes, expectedRevision) {
  if (existing.status !== 'PAID') {
    throw new AppError('Khoản phạt này chưa được đánh dấu đã thu', 400, 'FINE_NOT_PAID');
  }

  const now = new Date();
  if (now < existing.paidAt || now < existing.createdAt) {
    throw new AppError('Không thể hoàn tác trước thời điểm thu tiền. Hãy kiểm tra giờ máy chủ.', 409, 'FINE_TIME_CONFLICT');
  }
  if ((existing.paymentRevision || 0) !== expectedRevision) {
    throw new AppError('Lần thu đã thay đổi. Hãy kiểm tra lại trước khi hoàn tác.', 409, 'FINE_CONFLICT');
  }
  const result = await withSafeTransaction(async (session) => {
    const updated = await FineLedger.findOneAndUpdate(
      { _id: existing._id, status: 'PAID', paymentRevision: expectedRevision || { $in: [null, 0] } },
      {
        $set: {
          status: 'UNPAID',
          paymentMethod: null,
          paidAt: null,
          lastRevertedAt: now,
          processedById: currentUser._id,
          notes: notes || existing.notes,
        },
      },
      { new: true, session }
    );

    if (!updated) {
      throw new AppError('Không thể hoàn tác trạng thái khoản phạt', 409, 'FINE_CONFLICT');
    }

    const unpaidFineTotal = await recalculateUserUnpaidFines(existing.userId, session);
    return {
      fine: updated.toObject(),
      unpaidFineTotal,
    };
  });

  await logAudit({
    actorId: currentUser._id,
    action: 'FINE_REVERT_UNPAID',
    targetType: 'FineLedger',
    targetId: existing._id,
    metadata: {
      borrowerId: String(existing.userId),
      amount: existing.amount,
      notes: notes || 'Thủ thư hoàn tác về chưa thu tiền',
    },
  });

  return result;
}

module.exports = {
  previewStudentQr,
  checkoutLoans,
  returnCopy,
  renewLoanItem,
  getMyLoans,
  getAllLoans,
  getMyFines,
  getAllFines,
  settleFine,
  revertFineToUnpaid,
};

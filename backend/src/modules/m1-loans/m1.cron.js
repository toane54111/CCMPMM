const cron = require('node-cron');
const env = require('../../config/env');
const { withSafeTransaction } = require('../../config/db');
const { BookReservation, BookTitle, LoanItem } = require('../../models');
const { getPolicy } = require('../../shared/utils/datePolicy');
const { notifyUser } = require('../../shared/services/notification.service');
const { releaseOrPromoteCopy, notifyPromotedReservation } = require('./m1.helpers');

let cronRegistered = false;

/**
 * Expire overdue HOLDING reservations, release their BookCopy (or promote next WAITLISTED), and notify users.
 */
async function expireOverdueReservations(now = new Date()) {
  const expiredList = await BookReservation.find({
    status: 'HOLDING',
    expiresAt: { $lte: now },
  })
    .populate('bookTitleId', 'title')
    .lean();

  if (expiredList.length === 0) {
    return { expiredCount: 0, promotedCount: 0 };
  }

  const policy = await getPolicy();
  let expiredCount = 0;
  let promotedCount = 0;

  for (const item of expiredList) {
    try {
      const outcome = await withSafeTransaction(async (session) => {
        const updated = await BookReservation.findOneAndUpdate(
          { _id: item._id, status: 'HOLDING' },
          { $set: { status: 'EXPIRED' } },
          { new: true, session }
        );
        if (!updated) return null;

        let promoted = null;
        if (item.assignedCopyId) {
          promoted = await releaseOrPromoteCopy(
            item.assignedCopyId,
            item.bookTitleId?._id || item.bookTitleId,
            policy,
            { session, now }
          );
        }
        return promoted;
      });

      if (outcome !== null) {
        expiredCount += 1;
        await notifyUser(item.userId, {
          type: 'RESERVATION_EXPIRED',
          title: 'Phiếu giữ sách đã hết hạn',
          message: `Thời gian giữ sách "${item.bookTitleId?.title || ''}" đã kết thúc và bản sao đã được trả lại kệ.`,
          link: '/my-loans',
        }).catch(() => {});

        if (outcome?.promotedReservation) {
          promotedCount += 1;
          const book =
            item.bookTitleId?.title
              ? item.bookTitleId
              : await BookTitle.findById(item.bookTitleId).select('title').lean();
          await notifyPromotedReservation(
            outcome.promotedReservation,
            book,
            outcome.updatedCopy?.copyCode || ''
          );
        }
      }
    } catch (err) {
      console.error(`[m1-cron] Failed to expire reservation ${item._id}:`, err.message);
    }
  }

  return { expiredCount, promotedCount };
}

/**
 * Mark active BORROWED LoanItems past dueDate as OVERDUE and notify borrowers.
 */
async function markOverdueLoans(now = new Date()) {
  const dueItems = await LoanItem.find({
    status: 'BORROWED',
    dueDate: { $lt: now },
  })
    .populate('bookTitleId', 'title')
    .populate('bookCopyId', 'copyCode')
    .lean();

  if (dueItems.length === 0) {
    return { markedCount: 0 };
  }

  let markedCount = 0;
  for (const item of dueItems) {
    try {
      const updated = await LoanItem.findOneAndUpdate(
        { _id: item._id, status: 'BORROWED' },
        { $set: { status: 'OVERDUE' } },
        { new: true }
      );
      if (updated) {
        markedCount += 1;
        await notifyUser(item.borrowerId, {
          type: 'LOAN_DUE',
          title: 'Cảnh báo sách mượn quá hạn',
          message: `Cuốn "${item.bookTitleId?.title || ''}" (${
            item.bookCopyId?.copyCode || ''
          }) đã quá hạn trả. Vui lòng hoàn trả sớm để tránh phát sinh thêm phí phạt.`,
          link: '/my-loans',
        }).catch(() => {});
      }
    } catch (err) {
      console.error(`[m1-cron] Failed to mark loan item ${item._id} overdue:`, err.message);
    }
  }

  return { markedCount };
}

/**
 * Send one-time 24h due-soon reminder for active BORROWED LoanItems due within the next 24 hours.
 */
async function remindDueSoonLoans(now = new Date()) {
  const windowEnd = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const dueSoonItems = await LoanItem.find({
    status: 'BORROWED',
    dueSoonReminderSentAt: null,
    dueDate: { $gt: now, $lte: windowEnd },
  })
    .populate('bookTitleId', 'title')
    .populate('bookCopyId', 'copyCode')
    .lean();

  if (dueSoonItems.length === 0) {
    return { remindedCount: 0 };
  }

  let remindedCount = 0;
  for (const item of dueSoonItems) {
    try {
      const updated = await LoanItem.findOneAndUpdate(
        { _id: item._id, status: 'BORROWED', dueSoonReminderSentAt: null },
        { $set: { dueSoonReminderSentAt: now } },
        { new: true }
      );
      if (updated) {
        remindedCount += 1;
        await notifyUser(item.borrowerId, {
          type: 'LOAN_DUE_SOON',
          title: 'Nhắc hạn trả sách (còn dưới 24 giờ)',
          message: `Cuốn "${item.bookTitleId?.title || ''}" (${
            item.bookCopyId?.copyCode || ''
          }) sẽ đến hạn trả vào ${new Date(item.dueDate).toLocaleString('vi-VN')}. Bạn có thể gia hạn trực tuyến nếu cần.`,
          link: '/my-loans',
        }).catch(() => {});
      }
    } catch (err) {
      console.error(`[m1-cron] Failed due-soon reminder for ${item._id}:`, err.message);
    }
  }

  return { remindedCount };
}

function registerCronJobs() {
  if (cronRegistered) return;
  cronRegistered = true;

  const holdExpirySchedule = env.demoFastTimers ? '* * * * *' : '*/5 * * * *';
  cron.schedule(holdExpirySchedule, () => {
    expireOverdueReservations().catch((err) => {
      console.error('[m1-cron] expireOverdueReservations error:', err.message);
    });
    remindDueSoonLoans().catch((err) => {
      console.error('[m1-cron] remindDueSoonLoans error:', err.message);
    });
  });

  cron.schedule('5 0 * * *', () => {
    markOverdueLoans().catch((err) => {
      console.error('[m1-cron] markOverdueLoans error:', err.message);
    });
  });
}

module.exports = {
  registerCronJobs,
  expireOverdueReservations,
  markOverdueLoans,
  remindDueSoonLoans,
};

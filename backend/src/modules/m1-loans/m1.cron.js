const cron = require('node-cron');
const { BookCopy, FineLedger, LoanItem, User } = require('../../models');
const { notifyUser } = require('../../shared/services/notification.service');
const { sendEmail } = require('../../shared/services/email.service');
const {
  calculateOverdueFine,
  countOpenOverdueDays,
  getPolicy,
} = require('../../shared/utils/datePolicy');
const {
  recalculateUserUnpaidFines,
  syncBookTitleCounts,
} = require('./m1.helpers');

let cronRegistered = false;

const LONG_OVERDUE_CALENDAR_DAYS = 30;

/**
 * Sync overdue LoanItems (Koha / Alma standard workflow):
 * 1) Flip BORROWED -> OVERDUE when past dueDate and send one-time overdue alert.
 * 2) Upsert daily accruing UNPAID OVERDUE FineLedger record (locked from payment until check-in).
 * 3) Auto-transition long-overdue items (>= 30 calendar days past dueDate) to LOST with replacement fine.
 */
async function markOverdueLoans(now = new Date()) {
  const policy = await getPolicy();
  const pastDueItems = await LoanItem.find({
    status: { $in: ['BORROWED', 'OVERDUE'] },
    dueDate: { $lt: now },
  })
    .populate('bookTitleId', 'title')
    .populate('bookCopyId', 'copyCode price status')
    .lean();

  if (pastDueItems.length === 0) {
    return { markedCount: 0, accruedCount: 0, autoLostCount: 0 };
  }

  let markedCount = 0;
  let accruedCount = 0;
  let autoLostCount = 0;
  const affectedUsers = new Set();

  for (const item of pastDueItems) {
    try {
      const borrowerKey = String(item.borrowerId);
      const copyPrice = Number(item.bookCopyId?.price) || 0;
      const copyCode = item.bookCopyId?.copyCode || '';
      const bookTitle = item.bookTitleId?.title || '';
      const calendarDaysLate = Math.floor(
        (now.getTime() - new Date(item.dueDate).getTime()) / (24 * 60 * 60 * 1000)
      );

      // Long-overdue (>= 30 days): auto-declare LOST and issue replacement fine + accrued overdue fine
      if (calendarDaysLate >= LONG_OVERDUE_CALENDAR_DAYS) {
        const lostUpdated = await LoanItem.findOneAndUpdate(
          { _id: item._id, status: { $in: ['BORROWED', 'OVERDUE'] } },
          {
            $set: {
              status: 'LOST',
              returnedAt: now,
              conditionIn: 'LOST',
            },
          },
          { new: true }
        );

        if (lostUpdated) {
          autoLostCount += 1;
          if (item.bookCopyId?._id) {
            await BookCopy.findByIdAndUpdate(item.bookCopyId._id, {
              $set: {
                status: 'LOST',
                condition: 'LOST',
                notes: `Quá hạn trên ${LONG_OVERDUE_CALENDAR_DAYS} ngày không hoàn trả — hệ thống tự động chuyển mất sách`,
              },
            });
            if (item.bookTitleId?._id) {
              await syncBookTitleCounts(item.bookTitleId._id);
            }
          }

          const overdueDays = countOpenOverdueDays(item.dueDate, now, policy);
          const overdueFine = calculateOverdueFine(overdueDays, copyPrice, policy);
          if (overdueFine > 0) {
            await FineLedger.findOneAndUpdate(
              { loanItemId: item._id, reason: 'OVERDUE', status: 'UNPAID' },
              {
                $set: {
                  userId: item.borrowerId,
                  overdueDays,
                  amount: overdueFine,
                  notes: `Trễ hạn ${overdueDays} ngày mở cửa trước khi chuyển mất sách tự động`,
                },
              },
              { upsert: true, new: true }
            );
          }

          const lostPercent =
            policy?.lostFinePercent !== undefined ? Number(policy.lostFinePercent) : 100;
          const lostFineAmount = Math.round((copyPrice * lostPercent) / 100);
          if (lostFineAmount > 0) {
            const existingLost = await FineLedger.findOne({
              loanItemId: item._id,
              reason: 'LOST',
            }).lean();
            if (!existingLost) {
              await FineLedger.create({
                userId: item.borrowerId,
                loanItemId: item._id,
                reason: 'LOST',
                overdueDays: 0,
                amount: lostFineAmount,
                status: 'UNPAID',
                notes: `Quá hạn quá ${LONG_OVERDUE_CALENDAR_DAYS} ngày không hoàn trả — đền bù mất sách (${copyCode})`,
              });
            }
          }

          affectedUsers.add(borrowerKey);
          await notifyUser(item.borrowerId, {
            type: 'LOAN_DUE',
            title: 'Sách quá hạn dài hạn — Đã chuyển đền bù mất sách',
            message: `Cuốn "${bookTitle}" (${copyCode}) đã quá hạn trên ${LONG_OVERDUE_CALENDAR_DAYS} ngày không hoàn trả nên được chuyển sang diện đền bù mất sách.`,
            link: '/my-loans',
          }).catch(() => {});
        }
        continue;
      }

      // Standard overdue: flip BORROWED -> OVERDUE once
      if (item.status === 'BORROWED') {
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
            message: `Cuốn "${bookTitle}" (${copyCode}) đã quá hạn trả. Phí phạt đang cộng dồn theo ngày mở cửa, vui lòng mang sách đến quầy hoàn trả sớm.`,
            link: '/my-loans',
          }).catch(() => {});
        }
      }

      // Daily accruing overdue fine (upserted on single UNPAID OVERDUE ledger row per loanItem)
      const overdueDays = countOpenOverdueDays(item.dueDate, now, policy);
      const overdueFine = calculateOverdueFine(overdueDays, copyPrice, policy);
      if (overdueFine > 0) {
        await FineLedger.findOneAndUpdate(
          { loanItemId: item._id, reason: 'OVERDUE', status: 'UNPAID' },
          {
            $set: {
              userId: item.borrowerId,
              overdueDays,
              amount: overdueFine,
              notes: `Đang quá hạn ${overdueDays} ngày mở cửa (cộng dồn hàng ngày — chốt khi hoàn trả sách)`,
            },
          },
          { upsert: true, new: true }
        );
        accruedCount += 1;
        affectedUsers.add(borrowerKey);
      }
    } catch (err) {
      console.error(`[m1-cron] Failed to process overdue loan item ${item._id}:`, err.message);
    }
  }

  for (const uid of affectedUsers) {
    try {
      await recalculateUserUnpaidFines(uid);
    } catch (err) {
      console.error(`[m1-cron] Failed to recalculate unpaid fines for user ${uid}:`, err.message);
    }
  }

  return { markedCount, accruedCount, autoLostCount };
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
        const reminderMessage = `Cuốn "${item.bookTitleId?.title || ''}" (${
          item.bookCopyId?.copyCode || ''
        }) sẽ đến hạn trả vào ${new Date(item.dueDate).toLocaleString('vi-VN')}. Bạn có thể gia hạn trực tuyến nếu cần.`;
        await notifyUser(item.borrowerId, {
          type: 'LOAN_DUE_SOON',
          title: 'Nhắc hạn trả sách (còn dưới 24 giờ)',
          message: reminderMessage,
          link: '/my-loans',
        }).catch(() => {});
        const borrower = await User.findById(item.borrowerId).select('email fullName').lean();
        if (borrower?.email) {
          await sendEmail({
            to: borrower.email,
            subject: '[SmartLib AI] Nhắc hạn trả sách còn dưới 24 giờ',
            text: `Xin chào ${borrower.fullName || 'bạn'},\n\n${reminderMessage}\n\nTrân trọng,\nSmartLib AI`,
          }).catch(() => {});
        }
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

  // Sync overdue statuses & accruing fines immediately upon server startup
  markOverdueLoans().catch((err) => {
    console.error('[m1-cron] initial markOverdueLoans error:', err.message);
  });

  cron.schedule('*/5 * * * *', () => {
    remindDueSoonLoans().catch((err) => {
      console.error('[m1-cron] remindDueSoonLoans error:', err.message);
    });
  });

  cron.schedule('*/15 * * * *', () => {
    markOverdueLoans().catch((err) => {
      console.error('[m1-cron] markOverdueLoans error:', err.message);
    });
  });
}

module.exports = {
  registerCronJobs,
  markOverdueLoans,
  remindDueSoonLoans,
};

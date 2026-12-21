const cron = require('node-cron');
const { LoanItem, User } = require('../../models');
const { notifyUser } = require('../../shared/services/notification.service');
const { sendEmail } = require('../../shared/services/email.service');

let cronRegistered = false;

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

  cron.schedule('*/5 * * * *', () => {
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
  markOverdueLoans,
  remindDueSoonLoans,
};

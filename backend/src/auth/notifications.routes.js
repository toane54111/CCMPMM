const express = require('express');
const { Notification } = require('../models');
const { authenticate } = require('../shared/middlewares/auth.middleware');
const { AppError, sendSuccess, asyncHandler } = require('../shared/utils/apiResponse');

const router = express.Router();

router.use(authenticate);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const [items, unreadCount] = await Promise.all([
      Notification.find({ userId: req.user._id })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      Notification.countDocuments({ userId: req.user._id, isRead: false }),
    ]);

    return sendSuccess(res, { items, unreadCount }, 'Lấy danh sách thông báo thành công');
  })
);

router.patch(
  '/read-all',
  asyncHandler(async (req, res) => {
    const result = await Notification.updateMany(
      { userId: req.user._id, isRead: false },
      { $set: { isRead: true } }
    );

    return sendSuccess(
      res,
      { modifiedCount: result.modifiedCount || 0 },
      'Đã đánh dấu tất cả thông báo là đã đọc'
    );
  })
);

router.patch(
  '/:id/read',
  asyncHandler(async (req, res) => {
    const updated = await Notification.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      { $set: { isRead: true } },
      { new: true }
    );

    if (!updated) {
      throw new AppError('Không tìm thấy thông báo', 404, 'NOTIFICATION_NOT_FOUND');
    }

    return sendSuccess(res, updated, 'Đã đánh dấu đã đọc');
  })
);

module.exports = router;

const { Notification } = require('../../models');
const { emitNotificationToUser } = require('./socket.service');

/**
 * Persist a notification in MongoDB and push realtime event to the target user room.
 */
async function notifyUser(userId, { type = 'SYSTEM', title, message, link = '' }) {
  if (!userId || !title || !message) {
    return null;
  }

  const notification = await Notification.create({
    userId,
    type,
    title,
    message,
    link,
  });

  emitNotificationToUser(userId, {
    _id: notification._id,
    userId: notification.userId,
    type: notification.type,
    title: notification.title,
    message: notification.message,
    link: notification.link,
    isRead: notification.isRead,
    createdAt: notification.createdAt,
  });

  return notification;
}

module.exports = {
  notifyUser,
};

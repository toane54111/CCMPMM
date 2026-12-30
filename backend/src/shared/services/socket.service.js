const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const env = require('../../config/env');

let ioInstance = null;

/**
 * Initialize Socket.IO on the HTTP server and configure rooms for users & documents.
 */
function initSocket(httpServer) {
  ioInstance = new Server(httpServer, {
    cors: {
      origin: env.clientOrigin,
      credentials: true,
    },
  });

  ioInstance.use(async (socket, next) => {
    try {
      const token =
        socket.handshake.auth?.token ||
        (typeof socket.handshake.query?.token === 'string' ? socket.handshake.query.token : '');
      if (token) {
        const decoded = jwt.verify(token, env.jwtSecret);
        const user = await require('../../models').User.findById(decoded.sub || decoded.id);
        if (user?.status === 'ACTIVE' && require('../middlewares/auth.middleware').sessionValid(user, decoded)) {
          socket.userId = String(user._id);
        }
      }
    } catch (err) {
      // Allow anonymous socket connections for public map/kiosk views
    }
    next();
  });

  ioInstance.on('connection', (socket) => {
    if (socket.userId) {
      socket.join(`user:${socket.userId}`);
    }

    socket.on('join:user', (userId) => {
      if (userId && String(userId) === socket.userId) {
        socket.join(`user:${String(userId)}`);
      }
    });

    socket.on('join:doc', (docId) => {
      if (docId) {
        socket.join(`doc:${String(docId)}`);
      }
    });
  });

  return ioInstance;
}

function getIO() {
  return ioInstance;
}

function emitDocIngestionUpdated(payload = {}) {
  if (!ioInstance) return;
  ioInstance.emit('doc:ingestion_updated', payload);
}

function emitNotificationToUser(userId, payload = {}) {
  if (!ioInstance || !userId) return;
  ioInstance.to(`user:${String(userId)}`).emit('notification:new', payload);
}

module.exports = {
  initSocket,
  getIO,
  emitDocIngestionUpdated,
  emitNotificationToUser,
};

const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const env = require('../../config/env');

let ioInstance = null;

/**
 * Initialize Socket.IO on the HTTP server and configure rooms for user & space maps.
 */
function initSocket(httpServer) {
  ioInstance = new Server(httpServer, {
    cors: {
      origin: env.clientOrigin,
      credentials: true,
    },
  });

  ioInstance.use((socket, next) => {
    try {
      const token =
        socket.handshake.auth?.token ||
        (typeof socket.handshake.query?.token === 'string' ? socket.handshake.query.token : '');
      if (token) {
        const decoded = jwt.verify(token, env.jwtSecret);
        socket.userId = String(decoded.sub || decoded.id);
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
      if (userId) {
        socket.join(`user:${String(userId)}`);
      }
    });

    socket.on('join:space_map', ({ date, shiftId } = {}) => {
      if (date && shiftId) {
        socket.join(`space_map:${date}:${shiftId}`);
      }
    });

    socket.on('leave:space_map', ({ date, shiftId } = {}) => {
      if (date && shiftId) {
        socket.leave(`space_map:${date}:${shiftId}`);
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

function emitSpaceStatusChanged(payload = {}) {
  if (!ioInstance) return;
  if (payload.bookingDate && payload.shiftId) {
    ioInstance
      .to(`space_map:${payload.bookingDate}:${payload.shiftId}`)
      .emit('space:status_changed', payload);
  } else {
    ioInstance.emit('space:status_changed', payload);
  }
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
  emitSpaceStatusChanged,
  emitDocIngestionUpdated,
  emitNotificationToUser,
};

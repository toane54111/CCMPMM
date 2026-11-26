const mongoose = require('mongoose');

const bookReservationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    bookTitleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BookTitle',
      required: true,
      index: true,
    },
    assignedCopyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BookCopy',
      default: null,
      index: true,
    },
    status: {
      type: String,
      enum: ['HOLDING', 'WAITLISTED', 'FULFILLED', 'EXPIRED', 'CANCELLED'],
      default: 'HOLDING',
      index: true,
    },
    queuePosition: {
      type: Number,
      default: null,
    },
    expiresAt: {
      type: Date,
      default: null,
      index: true,
    },
    fulfilledAt: {
      type: Date,
      default: null,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

// Prevent the same user from holding or waitlisting the same book title twice concurrently
bookReservationSchema.index(
  { userId: 1, bookTitleId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['HOLDING', 'WAITLISTED'] } },
  }
);

module.exports = mongoose.model('BookReservation', bookReservationSchema);

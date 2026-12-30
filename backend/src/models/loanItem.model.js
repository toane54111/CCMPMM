const mongoose = require('mongoose');

const loanItemSchema = new mongoose.Schema(
  {
    ticketId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'LoanTicket',
      required: true,
      index: true,
    },
    borrowerId: {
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
    bookCopyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BookCopy',
      required: true,
    },
    borrowedAt: {
      type: Date,
      default: Date.now,
    },
    dueDate: {
      type: Date,
      required: true,
      index: true,
    },
    lastRenewedAt: { type: Date, default: null },
    overdueCheckedAt: { type: Date, default: null },
    dueSoonReminderSentAt: {
      type: Date,
      default: null,
    },
    returnedAt: {
      type: Date,
      default: null,
    },
    returnedByLibrarianId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    renewalCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    conditionOut: {
      type: String,
      enum: ['NEW', 'GOOD', 'WORN', 'DAMAGED', 'LOST'],
      default: 'GOOD',
    },
    conditionIn: {
      type: String,
      enum: ['NEW', 'GOOD', 'WORN', 'DAMAGED', 'LOST', null],
      default: null,
    },
    status: {
      type: String,
      enum: ['BORROWED', 'OVERDUE', 'RETURNED', 'LOST'],
      default: 'BORROWED',
      index: true,
    },
  },
  { timestamps: true }
);

loanItemSchema.index({ bookCopyId: 1, returnedAt: -1 });

// Storage-engine guard 1: One physical copy cannot be actively lent to 2 tickets simultaneously
loanItemSchema.index(
  { bookCopyId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['BORROWED', 'OVERDUE'] } },
  }
);

// Storage-engine guard 2: One borrower cannot hold 2 active copies of the same BookTitle simultaneously
loanItemSchema.index(
  { borrowerId: 1, bookTitleId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['BORROWED', 'OVERDUE'] } },
  }
);

module.exports = mongoose.model('LoanItem', loanItemSchema);

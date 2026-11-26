const mongoose = require('mongoose');

const fineLedgerSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    loanItemId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'LoanItem',
      required: true,
      index: true,
    },
    reason: {
      type: String,
      enum: ['OVERDUE', 'DAMAGED', 'LOST'],
      required: true,
    },
    overdueDays: {
      type: Number,
      default: 0,
      min: 0,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    status: {
      type: String,
      enum: ['UNPAID', 'PAID', 'WAIVED'],
      default: 'UNPAID',
      index: true,
    },
    paymentMethod: {
      type: String,
      enum: ['CASH', 'VIETQR_MOCK', 'WAIVED', null],
      default: null,
    },
    paidAt: {
      type: Date,
      default: null,
    },
    processedById: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    notes: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('FineLedger', fineLedgerSchema);

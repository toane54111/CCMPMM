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
    paymentRevision: { type: Number, default: 0 },
    paymentMethod: {
      type: String,
      enum: ['CASH', 'VIETQR_MOCK', 'WAIVED', null],
      default: null,
    },
    lastRevertedAt: { type: Date, default: null },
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

// A paid overdue charge still belongs to the loan. It must never be recreated by a scan.
fineLedgerSchema.index({ loanItemId: 1, reason: 1 }, {
  unique: true, partialFilterExpression: { reason: 'OVERDUE' },
});

module.exports = mongoose.model('FineLedger', fineLedgerSchema);

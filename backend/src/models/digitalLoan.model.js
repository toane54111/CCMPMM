const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  documentId: { type: mongoose.Schema.Types.ObjectId, ref: 'DigitalDocument', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  borrowedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  returnedAt: { type: Date, default: null },
  renewedAt: { type: Date, default: null },
  renewalCount: { type: Number, default: 0, min: 0 },
  status: { type: String, enum: ['ACTIVE', 'RETURNED', 'EXPIRED'], default: 'ACTIVE', required: true },
}, { timestamps: true });

// History stays intact when the same reader borrows again.
schema.index({ userId: 1, documentId: 1 }, {
  unique: true, partialFilterExpression: { status: 'ACTIVE' },
});
schema.index({ documentId: 1, status: 1, expiresAt: 1 });
schema.index({ userId: 1, status: 1, expiresAt: 1 });
schema.index({ status: 1, expiresAt: 1 });
schema.index({ userId: 1, status: 1, borrowedAt: -1 });

module.exports = mongoose.model('DigitalLoan', schema);

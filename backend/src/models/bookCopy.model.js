const mongoose = require('mongoose');

const bookCopySchema = new mongoose.Schema(
  {
    bookTitleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BookTitle',
      required: true,
      index: true,
    },
    copyCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
    condition: {
      type: String,
      enum: ['NEW', 'GOOD', 'WORN', 'DAMAGED', 'LOST'],
      default: 'GOOD',
    },
    borrowType: {
      type: String,
      enum: ['CIRCULATING', 'REFERENCE_ONLY'],
      default: 'CIRCULATING',
      index: true,
    },
    status: {
      type: String,
      enum: ['AVAILABLE', 'RESERVED', 'BORROWED', 'MAINTENANCE', 'LOST'],
      default: 'AVAILABLE',
      index: true,
    },
    price: {
      type: Number,
      required: true,
      default: 120000,
      min: 1000,
    },
    shelfOverride: {
      floor: { type: Number },
      zone: { type: String, trim: true },
      rack: { type: String, trim: true },
      shelf: { type: String, trim: true },
    },
    notes: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

bookCopySchema.index({ bookTitleId: 1, status: 1, borrowType: 1 });

module.exports = mongoose.model('BookCopy', bookCopySchema);

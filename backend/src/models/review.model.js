const mongoose = require('mongoose');

const reviewSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    itemType: {
      type: String,
      enum: ['BOOK', 'DOCUMENT'],
      required: true,
    },
    targetKey: {
      type: String,
      required: true,
    },
    bookTitleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BookTitle',
      default: null,
    },
    digitalDocumentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DigitalDocument',
      default: null,
    },
    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
    },
    comment: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: '',
    },
    isHidden: {
      type: Boolean,
      default: false,
      index: true,
    },
    hiddenReason: {
      type: String,
      trim: true,
      default: '',
    },
    hiddenById: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    hiddenAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

reviewSchema.index({ userId: 1, targetKey: 1 }, { unique: true });
reviewSchema.index({ itemType: 1, bookTitleId: 1, isHidden: 1, createdAt: -1 });
reviewSchema.index({ itemType: 1, digitalDocumentId: 1, isHidden: 1, createdAt: -1 });

module.exports = mongoose.model('Review', reviewSchema);

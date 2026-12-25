const mongoose = require('mongoose');

const shelfNoteSchema = new mongoose.Schema(
  {
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 5000,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: true }
);

const shelfItemSchema = new mongoose.Schema(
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
    notes: {
      type: [shelfNoteSchema],
      default: [],
    },
  },
  { timestamps: true }
);

shelfItemSchema.index({ userId: 1, targetKey: 1 }, { unique: true });
shelfItemSchema.index({ userId: 1, updatedAt: -1 });

module.exports = mongoose.model('ShelfItem', shelfItemSchema);

const mongoose = require('mongoose');

const bookmarkSchema = new mongoose.Schema(
  {
    pdfPageNumber: { type: Number, required: true, min: 1 },
    label: { type: String, trim: true, default: '' },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const highlightSchema = new mongoose.Schema(
  {
    pdfPageNumber: { type: Number, required: true, min: 1 },
    quoteSnippet: { type: String, required: true },
    note: { type: String, default: '' },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const readingProgressSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DigitalDocument',
      required: true,
      index: true,
    },
    lastReadPage: {
      type: Number,
      default: 1,
      min: 1,
    },
    bookmarks: {
      type: [bookmarkSchema],
      default: [],
    },
    highlights: {
      type: [highlightSchema],
      default: [],
    },
    lastReadAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

readingProgressSchema.index({ userId: 1, documentId: 1 }, { unique: true });

module.exports = mongoose.model('ReadingProgress', readingProgressSchema);

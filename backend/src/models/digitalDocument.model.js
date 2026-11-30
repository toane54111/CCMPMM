const mongoose = require('mongoose');

const chapterSchema = new mongoose.Schema(
  {
    chapterIndex: { type: Number, required: true },
    title: { type: String, required: true, trim: true },
    pdfPageStart: { type: Number, required: true, min: 1 },
    pdfPageEnd: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const digitalDocumentSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },
    authors: {
      type: [String],
      default: [],
    },
    docType: {
      type: String,
      enum: ['TEXTBOOK', 'THESIS', 'LECTURE_NOTES', 'REFERENCE'],
      default: 'TEXTBOOK',
      index: true,
    },
    category: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    publishYear: {
      type: Number,
    },
    description: {
      type: String,
      default: '',
    },
    keywords: {
      type: [String],
      default: [],
    },
    linkedBookTitleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BookTitle',
      default: null,
      index: true,
    },
    fileStorageKey: {
      type: String,
      required: true,
    },
    cloudPdfUrl: {
      type: String,
      default: '',
    },
    originalFileName: {
      type: String,
      required: true,
    },
    fileSizeBytes: {
      type: Number,
      default: 0,
    },
    fileHashSha256: {
      type: String,
      required: true,
      unique: true,
    },
    pageCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    accessLevel: {
      type: String,
      enum: ['PUBLIC_PREVIEW', 'STREAM_ONLY', 'ALLOW_DOWNLOAD'],
      default: 'STREAM_ONLY',
      index: true,
    },
    previewPageLimit: {
      type: Number,
      default: 10,
      min: 1,
    },
    chapters: {
      type: [chapterSchema],
      default: [],
    },
    ingestionStatus: {
      type: String,
      enum: ['PENDING', 'PROCESSING', 'READY', 'FAILED'],
      default: 'PENDING',
      index: true,
    },
    ingestionError: {
      type: String,
      default: '',
    },
    viewCount: {
      type: Number,
      default: 0,
    },
    uploadedById: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    embedding: {
      type: [Number],
      default: [],
    },
    textSearchLang: {
      type: String,
      default: 'none',
      select: false,
    },
  },
  { timestamps: true }
);

digitalDocumentSchema.index(
  { title: 'text', authors: 'text', category: 'text', keywords: 'text', description: 'text' },
  { default_language: 'none', language_override: 'textSearchLang' }
);

module.exports = mongoose.model('DigitalDocument', digitalDocumentSchema);

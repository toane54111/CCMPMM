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
      enum: [
        'TEXTBOOK',
        'THESIS',
        'LECTURE_NOTES',
        'REFERENCE',
        'LAB_MANUAL',
        'RESEARCH_PAPER',
        'STANDARD',
      ],
      default: 'TEXTBOOK',
      index: true,
    },
    faculty: {
      type: String,
      trim: true,
      default: 'Khoa Công nghệ Thông tin',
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
    isbn: {
      type: String,
      default: '',
      trim: true,
    },
    publisher: {
      type: String,
      default: '',
      trim: true,
    },
    coverUrl: {
      type: String,
      default: '',
      trim: true,
    },
    language: {
      type: String,
      default: 'vi',
      trim: true,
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
      enum: ['PUBLIC_PREVIEW', 'STREAM_ONLY'],
      default: 'STREAM_ONLY',
      index: true,
    },
    // Null inherits the library duration. Personal uploads are exempt.
    loanDurationDays: { type: Number, min: 1, max: 365, default: null },
    maxConcurrentLoans: { type: Number, min: 1, default: null },
    previewPageLimit: {
      type: Number,
      default: 10,
      min: 1,
    },
    versionNumber: {
      type: Number,
      default: 1,
      min: 1,
    },
    versionNote: {
      type: String,
      default: '',
    },
    parentDocumentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DigitalDocument',
      default: null,
      index: true,
    },
    previousVersionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DigitalDocument',
      default: null,
    },
    isLatestVersion: {
      type: Boolean,
      default: true,
      index: true,
    },
    isArchived: {
      type: Boolean,
      default: false,
      index: true,
    },
    isPrivate: {
      type: Boolean,
      default: false,
      index: true,
    },
    isRevoked: {
      type: Boolean,
      default: false,
      index: true,
    },
    revokedReason: {
      type: String,
      default: '',
    },
    availableFrom: {
      type: Date,
      default: null,
    },
    availableUntil: {
      type: Date,
      default: null,
    },
    allowedRoles: {
      type: [String],
      default: [],
    },
    allowedDepartments: {
      type: [String],
      default: [],
    },
    qualityDiagnostics: {
      textCoverageRatio: { type: Number, default: 1 },
      emptyPageCount: { type: Number, default: 0 },
      isLikelyScannedPdf: { type: Boolean, default: false },
      requiresOcr: { type: Boolean, default: false },
      warningMessage: { type: String, default: '' },
    },
    indexMetadata: {
      indexVersion: { type: Number, default: 1 },
      chunkStrategy: { type: String, default: 'single-page-v2' },
      embeddingProvider: { type: String, default: 'local' },
      embeddingModel: { type: String, default: 'local-trigram-256' },
      embeddingDimension: { type: Number, default: 256 },
      degradedFromGemini: { type: Boolean, default: false },
      degradedReason: { type: String, default: '' },
      indexedAt: { type: Date, default: null },
    },
    chapters: {
      type: [chapterSchema],
      default: [],
    },
    ingestionStatus: {
      type: String,
      enum: ['PENDING', 'PROCESSING', 'READY', 'NO_TEXT', 'FAILED'],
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

const mongoose = require('mongoose');

const aiChapterCacheSchema = new mongoose.Schema(
  {
    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DigitalDocument',
      required: true,
      index: true,
    },
    chapterIndex: {
      type: Number,
      required: true,
    },
    chapterTitle: {
      type: String,
      required: true,
    },
    overview: {
      type: String,
      required: true,
    },
    keyPoints: [
      {
        point: { type: String, required: true },
        pdfPageNumber: { type: Number, required: true },
      },
    ],
    keyTerms: [
      {
        term: { type: String, required: true },
        definition: { type: String, required: true },
        pdfPageNumber: { type: Number, required: true },
      },
    ],
    selfCheckQuestions: {
      type: [String],
      default: [],
    },
    generatedByModel: {
      type: String,
      default: 'local-deterministic-fallback',
    },
    aiSource: {
      type: String,
      enum: ['gemini', 'local'],
      default: 'local',
    },
    usedFallback: {
      type: Boolean,
      default: false,
    },
    indexVersion: {
      type: Number,
      default: 2,
    },
    verificationVersion: {
      type: Number,
      default: 1,
    },
  },
  { timestamps: true }
);

aiChapterCacheSchema.index({ documentId: 1, chapterIndex: 1 }, { unique: true });

module.exports = mongoose.model('AiChapterCache', aiChapterCacheSchema);

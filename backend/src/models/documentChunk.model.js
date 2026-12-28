const mongoose = require('mongoose');

const documentChunkSchema = new mongoose.Schema(
  {
    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DigitalDocument',
      required: true,
      index: true,
    },
    chapterIndex: {
      type: Number,
      default: 0,
      index: true,
    },
    chunkIndex: {
      type: Number,
      required: true,
    },
    pdfPageStart: {
      type: Number,
      required: true,
      min: 1,
    },
    pdfPageEnd: {
      type: Number,
      required: true,
      min: 1,
    },
    printedPageLabel: {
      type: String,
      default: '',
    },
    content: {
      type: String,
      required: true,
    },
    tokenEstimate: {
      type: Number,
      default: 0,
    },
    embedding: {
      type: [Number],
      default: [],
    },
    indexVersion: {
      type: Number,
      default: 2,
    },
    embeddingProvider: {
      type: String,
      default: 'local',
    },
    embeddingModel: {
      type: String,
      default: 'local-trigram-256',
    },
    embeddingDimension: {
      type: Number,
      default: 0,
    },
    textSearchLang: {
      type: String,
      default: 'none',
      select: false,
    },
  },
  { timestamps: true }
);

documentChunkSchema.index({ documentId: 1, chunkIndex: 1 }, { unique: true });
documentChunkSchema.index(
  { content: 'text' },
  { default_language: 'none', language_override: 'textSearchLang' }
);

module.exports = mongoose.model('DocumentChunk', documentChunkSchema);

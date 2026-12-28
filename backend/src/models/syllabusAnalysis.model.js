const mongoose = require('mongoose');

const recommendationSchema = new mongoose.Schema(
  {
    bookTitleId: { type: mongoose.Schema.Types.ObjectId, ref: 'BookTitle', default: null },
    digitalDocumentId: { type: mongoose.Schema.Types.ObjectId, ref: 'DigitalDocument', default: null },
    matchedTitle: { type: String, required: true },
    matchedCategory: { type: String, default: '' },
    coverUrl: { type: String, default: '' },
    matchSource: { type: String, enum: ['EXPLICIT_REFERENCE', 'TOPIC_SEMANTIC'], required: true },
    relevantWeeks: { type: [String], default: [] },
    relevanceScore: { type: Number, default: 0 },
    aiReason: { type: String, default: '' },
    availabilityStatus: {
      type: String,
      enum: ['IN_STOCK', 'OUT_OF_STOCK', 'DIGITAL_ONLY'],
      required: true,
    },
    availableCopiesSnapshot: { type: Number, default: 0 },
    shelfLocationLabel: { type: String, default: '' },
    earliestReturnDate: { type: Date, default: null },
    substituteBooks: [
      {
        bookTitleId: { type: mongoose.Schema.Types.ObjectId, ref: 'BookTitle' },
        title: { type: String },
        coverUrl: { type: String, default: '' },
        availableCopies: { type: Number },
        shelfLocationLabel: { type: String },
      },
    ],
  },
  { _id: false }
);

const syllabusAnalysisSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    sourceFileName: {
      type: String,
      default: 'syllabus-text',
    },
    courseCode: {
      type: String,
      trim: true,
      default: '',
    },
    courseName: {
      type: String,
      trim: true,
      default: '',
    },
    extractedReferences: [
      {
        rawTitle: { type: String, required: true },
        authors: { type: String, default: '' },
        publishYear: { type: Number, default: null },
        isbn: { type: String, default: '' },
        matchedInLibrary: { type: Boolean, default: false },
      },
    ],
    weeklyTopics: [
      {
        weekLabel: { type: String, required: true },
        topicTitle: { type: String, required: true },
        keywords: { type: [String], default: [] },
      },
    ],
    matchedRecommendations: {
      type: [recommendationSchema],
      default: [],
    },
    unmatchedTopics: {
      type: [
        {
          topicTitle: { type: String, required: true },
          suggestedPurchaseTitle: { type: String, default: '' },
        },
      ],
      default: [],
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('SyllabusAnalysis', syllabusAnalysisSchema);

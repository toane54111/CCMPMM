const mongoose = require('mongoose');

const citationSchema = new mongoose.Schema(
  {
    pdfPageNumber: { type: Number, required: true, min: 1 },
    printedPageLabel: { type: String, default: '' },
    quoteSnippet: { type: String, default: '' },
  },
  { _id: false }
);

const messageSchema = new mongoose.Schema(
  {
    messageId: { type: String, default: '' },
    role: { type: String, enum: ['USER', 'ASSISTANT'], required: true },
    mode: { type: String, enum: ['QA', 'EXPLAIN_SELECTION', 'QUIZ'], default: 'QA' },
    content: { type: String, required: true },
    isAnsweredInBook: { type: Boolean, default: true },
    citations: { type: [citationSchema], default: [] },
    suggestedFollowUps: { type: [String], default: [] },
    explanationLevel: {
      type: String,
      enum: ['BASIC', 'INTERMEDIATE', 'ADVANCED'],
      default: 'INTERMEDIATE',
    },
    confidenceLevel: {
      type: String,
      enum: ['HIGH', 'MEDIUM', 'LOW', 'NONE'],
      default: 'HIGH',
    },
    confidenceScore: { type: Number, default: null },
    aiSource: {
      type: String,
      enum: ['gemini', 'local', 'none'],
      default: 'local',
    },
    generatedByModel: { type: String, default: '' },
    usedFallback: { type: Boolean, default: false },
    retrievalWarning: { type: String, default: '' },
    feedback: {
      rating: { type: String, enum: ['UP', 'DOWN', null], default: null },
      issueType: {
        type: String,
        enum: ['WRONG_CITATION', 'INCOMPLETE', 'INACCURATE', 'OTHER', null],
        default: null,
      },
      comment: { type: String, default: '' },
      updatedAt: { type: Date, default: null },
    },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const quizAttemptSchema = new mongoose.Schema(
  {
    chapterIndex: { type: Number, default: null },
    questions: [
      {
        questionId: { type: String, required: true },
        prompt: { type: String, required: true },
        options: { type: [String], required: true },
        correctOptionIndex: { type: Number, required: true },
        selectedOptionIndex: { type: Number, default: null },
        explanation: { type: String, default: '' },
        sourcePdfPage: { type: Number, required: true, min: 1 },
        quoteSnippet: { type: String, default: '' },
      },
    ],
    score: { type: Number, default: null },
    totalQuestions: { type: Number, default: 0 },
    submittedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const aiReadingSessionSchema = new mongoose.Schema(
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
    messages: {
      type: [messageSchema],
      default: [],
    },
    quizAttempts: {
      type: [quizAttemptSchema],
      default: [],
    },
  },
  { timestamps: true }
);

aiReadingSessionSchema.index({ userId: 1, documentId: 1 }, { unique: true });

module.exports = mongoose.model('AiReadingSession', aiReadingSessionSchema);

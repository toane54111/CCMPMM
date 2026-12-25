const mongoose = require('mongoose');

const supportTicketSchema = new mongoose.Schema(
  {
    ticketCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ['ERROR', 'SUPPORT'],
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 3000,
    },
    itemType: {
      type: String,
      enum: ['BOOK', 'DOCUMENT'],
      default: null,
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
    relatedLabel: {
      type: String,
      trim: true,
      default: '',
    },
    attachment: {
      fileName: { type: String, trim: true, default: '' },
      mimeType: { type: String, trim: true, default: '' },
      sizeBytes: { type: Number, default: 0 },
      dataBase64: { type: String, default: '' },
    },
    status: {
      type: String,
      enum: ['NEW', 'IN_PROGRESS', 'RESOLVED'],
      default: 'NEW',
      index: true,
    },
    handledById: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    resolutionNote: {
      type: String,
      trim: true,
      default: '',
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

supportTicketSchema.index({ status: 1, createdAt: -1 });
supportTicketSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('SupportTicket', supportTicketSchema);

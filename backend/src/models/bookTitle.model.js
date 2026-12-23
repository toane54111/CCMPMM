const mongoose = require('mongoose');

const shelfLocationSchema = new mongoose.Schema(
  {
    floor: { type: Number, required: true, default: 1 },
    zone: { type: String, required: true, trim: true, default: 'Khu A' },
    rack: { type: String, required: true, trim: true, default: 'Kệ 01' },
    shelf: { type: String, required: true, trim: true, default: 'Ngăn 1' },
  },
  { _id: false }
);

const bookTitleSchema = new mongoose.Schema(
  {
    isbn: {
      type: String,
      trim: true,
      index: true,
      sparse: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    authors: {
      type: [String],
      default: [],
    },
    publisher: {
      type: String,
      trim: true,
      default: '',
    },
    publishYear: {
      type: Number,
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
    bookType: {
      type: String,
      enum: [
        'TEXTBOOK',
        'LECTURE_NOTES',
        'LAB_MANUAL',
        'THESIS',
        'RESEARCH_PAPER',
        'STANDARD',
        'REFERENCE',
      ],
      default: 'TEXTBOOK',
      index: true,
    },
    keywords: {
      type: [String],
      default: [],
    },
    description: {
      type: String,
      default: '',
    },
    tableOfContents: {
      type: String,
      default: '',
    },
    coverUrl: {
      type: String,
      default: '',
    },
    defaultShelfLocation: {
      type: shelfLocationSchema,
      default: () => ({ floor: 1, zone: 'Khu CNTT', rack: 'Kệ 01', shelf: 'Ngăn 1' }),
    },
    totalCopies: {
      type: Number,
      default: 0,
      min: 0,
    },
    availableCopies: {
      type: Number,
      default: 0,
      min: 0,
    },
    borrowCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    demandMissCount: {
      type: Number,
      default: 0,
      min: 0,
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

bookTitleSchema.index(
  { title: 'text', authors: 'text', category: 'text', keywords: 'text', description: 'text' },
  { default_language: 'none', language_override: 'textSearchLang' }
);

module.exports = mongoose.model('BookTitle', bookTitleSchema);

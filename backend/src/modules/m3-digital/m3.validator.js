const mongoose = require('mongoose');
const { z } = require('zod');

const objectIdSchema = z
  .string()
  .trim()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), {
    message: 'Mã định danh không hợp lệ',
  });

const docIdParamSchema = z.object({
  id: objectIdSchema,
});

const listDocsQuerySchema = z.object({
  docType: z.enum(['TEXTBOOK', 'THESIS', 'LECTURE_NOTES', 'REFERENCE']).optional(),
  category: z.string().trim().optional(),
  accessLevel: z.enum(['PUBLIC_PREVIEW', 'STREAM_ONLY', 'ALLOW_DOWNLOAD']).optional(),
  search: z.string().trim().optional(),
  linkedBookTitleId: objectIdSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const bookmarkItemSchema = z.object({
  pdfPageNumber: z.coerce.number().int().min(1),
  label: z.string().trim().max(200).optional().default(''),
  createdAt: z.coerce.date().optional(),
});

const highlightItemSchema = z.object({
  pdfPageNumber: z.coerce.number().int().min(1),
  quoteSnippet: z.string().trim().min(1).max(2000),
  note: z.string().trim().max(1000).optional().default(''),
  createdAt: z.coerce.date().optional(),
});

const updateProgressSchema = z.object({
  lastReadPage: z.coerce.number().int().min(1).optional(),
  bookmarks: z.array(bookmarkItemSchema).max(200).optional(),
  highlights: z.array(highlightItemSchema).max(500).optional(),
});

const createDocBodySchema = z.object({
  title: z.string().trim().min(2, 'Tiêu đề tài liệu phải có ít nhất 2 ký tự').max(300),
  authors: z.any().optional(),
  docType: z.enum(['TEXTBOOK', 'THESIS', 'LECTURE_NOTES', 'REFERENCE']).default('TEXTBOOK'),
  category: z.string().trim().min(1, 'Vui lòng nhập danh mục tài liệu').max(120),
  publishYear: z
    .union([z.coerce.number().int().min(1900).max(2100), z.literal('')])
    .optional(),
  description: z.string().trim().max(4000).optional().default(''),
  keywords: z.any().optional(),
  linkedBookTitleId: z.union([objectIdSchema, z.literal(''), z.null()]).optional(),
  accessLevel: z.enum(['PUBLIC_PREVIEW', 'STREAM_ONLY', 'ALLOW_DOWNLOAD']).default('STREAM_ONLY'),
  previewPageLimit: z.coerce.number().int().min(1).max(100).default(10),
});

module.exports = {
  docIdParamSchema,
  listDocsQuerySchema,
  updateProgressSchema,
  createDocBodySchema,
};

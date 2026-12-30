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

const docPageParamSchema = z.object({
  id: objectIdSchema,
  page: z.coerce.number().int().min(1),
});

const optionalDateSchema = z.union([z.null(), z.literal(''), z.coerce.date()]).optional();
const loanNumber = max => z.union([z.number(), z.string().trim().regex(/^\d+$/)])
  .pipe(z.coerce.number().int().min(1).max(max)).nullable().optional();
const lendingFields = { loanDurationDays: loanNumber(365), maxConcurrentLoans: loanNumber(100000) };

const DOC_TYPE_ENUM = z.enum([
  'TEXTBOOK',
  'THESIS',
  'LECTURE_NOTES',
  'REFERENCE',
  'LAB_MANUAL',
  'RESEARCH_PAPER',
  'STANDARD',
]);

const listDocsQuerySchema = z.object({
  docType: DOC_TYPE_ENUM.optional(),
  faculty: z.string().trim().optional(),
  category: z.string().trim().optional(),
  accessLevel: z.enum(['PUBLIC_PREVIEW', 'STREAM_ONLY']).optional(),
  search: z.string().trim().optional(),
  linkedBookTitleId: objectIdSchema.optional(),
  language: z.string().trim().optional(),
  includeArchived: z.string().optional(),
  includeRevoked: z.string().optional(),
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
  ...lendingFields,
  title: z.string().trim().min(2, 'Tiêu đề tài liệu phải có ít nhất 2 ký tự').max(300),
  authors: z.any().optional(),
  docType: DOC_TYPE_ENUM.default('TEXTBOOK'),
  faculty: z.string().trim().max(140).optional().default(''),
  category: z.string().trim().min(1, 'Vui lòng nhập danh mục tài liệu').max(120),
  publishYear: z
    .union([z.null(), z.literal(''), z.coerce.number().int().min(1900).max(2100)])
    .optional(),
  description: z.string().trim().max(4000).optional().default(''),
  keywords: z.any().optional(),
  isbn: z.string().trim().max(40).optional().default(''),
  publisher: z.string().trim().max(200).optional().default(''),
  language: z.string().trim().max(30).optional().default('vi'),
  linkedBookTitleId: z.union([objectIdSchema, z.literal(''), z.null()]).optional(),
  accessLevel: z.enum(['PUBLIC_PREVIEW', 'STREAM_ONLY']).default('STREAM_ONLY'),
  isPrivate: z
    .union([z.boolean(), z.literal('true'), z.literal('false')])
    .optional()
    .default(false),
  previewPageLimit: z.coerce.number().int().min(1).max(100).default(10),
  allowedRoles: z.any().optional(),
  allowedDepartments: z.any().optional(),
  availableFrom: optionalDateSchema,
  availableUntil: optionalDateSchema,
  versionNote: z.string().trim().max(500).optional().default(''),
});

const updateDocBodySchema = z.object({
  ...lendingFields,
  title: z.string().trim().min(2, 'Tiêu đề tài liệu phải có ít nhất 2 ký tự').max(300).optional(),
  authors: z.any().optional(),
  docType: DOC_TYPE_ENUM.optional(),
  faculty: z.string().trim().max(140).optional(),
  category: z.string().trim().min(1, 'Vui lòng nhập danh mục tài liệu').max(120).optional(),
  publishYear: z
    .union([z.null(), z.literal(''), z.coerce.number().int().min(1900).max(2100)])
    .optional(),
  description: z.string().trim().max(4000).optional(),
  keywords: z.any().optional(),
  isbn: z.string().trim().max(40).optional(),
  publisher: z.string().trim().max(200).optional(),
  language: z.string().trim().max(30).optional(),
  linkedBookTitleId: z.union([objectIdSchema, z.literal(''), z.null()]).optional(),
  accessLevel: z.enum(['PUBLIC_PREVIEW', 'STREAM_ONLY']).optional(),
  previewPageLimit: z.union([z.null(), z.literal(''), z.coerce.number().int().min(1).max(100)]).optional(),
  versionNote: z.string().trim().max(500).optional(),
  allowedRoles: z.any().optional(),
  allowedDepartments: z.any().optional(),
  availableFrom: optionalDateSchema,
  availableUntil: optionalDateSchema,
  isRevoked: z.boolean().optional(),
  revokedReason: z.string().trim().max(500).optional(),
});

const createVersionBodySchema = z.object({
  title: z
    .union([z.literal(''), z.string().trim().min(2, 'Tiêu đề tài liệu phải có ít nhất 2 ký tự').max(300)])
    .optional(),
  versionNote: z.string().trim().max(500).optional().default(''),
  accessLevel: z
    .union([z.literal(''), z.enum(['PUBLIC_PREVIEW', 'STREAM_ONLY'])])
    .optional(),
  previewPageLimit: z
    .union([z.null(), z.literal(''), z.coerce.number().int().min(1).max(100)])
    .optional(),
});

module.exports = {
  docIdParamSchema,
  returnLoanParamSchema: docIdParamSchema.extend({ loanId: objectIdSchema }),
  docPageParamSchema,
  listDocsQuerySchema,
  updateProgressSchema,
  createDocBodySchema,
  updateDocBodySchema,
  createVersionBodySchema,
};

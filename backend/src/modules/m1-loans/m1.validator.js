const { z } = require('zod');

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, 'ID không đúng định dạng ObjectId');

const shelfLocationSchema = z.object({
  floor: z.coerce.number().int().min(1).max(20).default(1),
  zone: z.string().trim().min(1).max(80).default('Khu CNTT'),
  rack: z.string().trim().min(1).max(80).default('Kệ 01'),
  shelf: z.string().trim().min(1).max(80).default('Ngăn 1'),
});

const createBookSchema = z.object({
  isbn: z.string().trim().max(40).optional().default(''),
  title: z.string().trim().min(1, 'Tên sách không được để trống').max(300),
  authors: z
    .union([z.array(z.string().trim().min(1)), z.string().trim()])
    .optional()
    .transform((val) => {
      if (Array.isArray(val)) return val.filter(Boolean);
      if (typeof val === 'string') {
        return val
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      }
      return [];
    }),
  publisher: z.string().trim().max(200).optional().default(''),
  publishYear: z.coerce.number().int().min(1800).max(2100).optional(),
  faculty: z.string().trim().max(140).optional().default(''),
  category: z.string().trim().min(1, 'Thể loại không được để trống').max(120),
  bookType: z
    .enum([
      'TEXTBOOK',
      'LECTURE_NOTES',
      'LAB_MANUAL',
      'THESIS',
      'RESEARCH_PAPER',
      'STANDARD',
      'REFERENCE',
    ])
    .optional()
    .default('TEXTBOOK'),
  keywords: z
    .union([z.array(z.string().trim().min(1)), z.string().trim()])
    .optional()
    .transform((val) => {
      if (Array.isArray(val)) return val.filter(Boolean);
      if (typeof val === 'string') {
        return val
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      }
      return [];
    }),
  description: z.string().trim().max(4000).optional().default(''),
  tableOfContents: z.string().trim().max(6000).optional().default(''),
  coverUrl: z.string().trim().max(500).optional().default(''),
  defaultShelfLocation: shelfLocationSchema.optional(),
});

const updateBookSchema = createBookSchema.partial();

const createCopiesSchema = z
  .object({
    copyCode: z.string().trim().min(2).max(60).optional(),
    count: z.coerce.number().int().min(1).max(50).optional().default(1),
    prefix: z.string().trim().min(2).max(30).optional(),
    condition: z.enum(['NEW', 'GOOD', 'WORN', 'DAMAGED', 'LOST']).optional().default('GOOD'),
    borrowType: z.enum(['CIRCULATING', 'REFERENCE_ONLY']).optional().default('CIRCULATING'),
    price: z.coerce.number().min(1000, 'Giá sách tối thiểu 1.000đ').optional().default(120000),
    shelfOverride: z
      .object({
        floor: z.coerce.number().int().min(1).max(20).optional(),
        zone: z.string().trim().max(80).optional(),
        rack: z.string().trim().max(80).optional(),
        shelf: z.string().trim().max(80).optional(),
      })
      .optional(),
    notes: z.string().trim().max(500).optional().default(''),
  })
  .refine((data) => Boolean(data.copyCode || data.count >= 1), {
    message: 'Cần cung cấp mã bản sao hoặc số lượng bản sao cần tạo',
  });

const updateCopySchema = z.object({
  condition: z.enum(['NEW', 'GOOD', 'WORN', 'DAMAGED', 'LOST']).optional(),
  borrowType: z.enum(['CIRCULATING', 'REFERENCE_ONLY']).optional(),
  status: z.enum(['AVAILABLE', 'RESERVED', 'BORROWED', 'MAINTENANCE', 'LOST']).optional(),
  price: z.coerce.number().min(1000).optional(),
  shelfOverride: z
    .object({
      floor: z.coerce.number().int().min(1).max(20).optional(),
      zone: z.string().trim().max(80).optional(),
      rack: z.string().trim().max(80).optional(),
      shelf: z.string().trim().max(80).optional(),
    })
    .optional(),
  notes: z.string().trim().max(500).optional(),
});

const stocktakeSchema = z.object({
  scannedCodes: z.array(z.string().trim().min(1)).max(5000).default([]),
  note: z.string().trim().max(500).optional().default(''),
});

const previewStudentQrSchema = z.object({
  studentQrToken: z.string().trim().min(1, 'Vui lòng cung cấp mã QR sinh viên'),
});

const checkoutSchema = z.object({
  studentQrToken: z.string().trim().min(1, 'Vui lòng quét mã QR sinh viên'),
  copyCodes: z
    .array(z.string().trim().min(1, 'Mã bản sao không hợp lệ'))
    .min(1, 'Vui lòng quét ít nhất 1 cuốn sách'),
  notes: z.string().trim().max(500).optional().default(''),
});

const returnCopySchema = z.object({
  loanItemId: objectIdSchema.optional(),
  expectedConditionFine: z.number().int().nonnegative().optional(),
  copyCode: z.string().trim().min(1, 'Vui lòng quét mã QR cuốn sách'),
  conditionIn: z.enum(['NEW', 'GOOD', 'WORN', 'DAMAGED', 'LOST']).optional(),
  notes: z.string().trim().max(500).optional().default(''),
});

const finePaymentSchema = z.object({
  notes: z.string().trim().max(500).optional().default(''),
});

const aiAutofillBookSchema = z.object({
  title: z.string().trim().min(2, 'Vui lòng nhập tên sách để AI gợi ý').max(300),
  authors: z
    .union([z.array(z.string().trim()), z.string().trim()])
    .optional()
    .default(''),
  isbn: z.string().trim().max(40).optional().default(''),
  publisher: z.string().trim().max(200).optional().default(''),
  description: z.string().trim().max(4000).optional().default(''),
});

module.exports = {
  objectIdSchema,
  createBookSchema,
  updateBookSchema,
  createCopiesSchema,
  updateCopySchema,
  stocktakeSchema,
  previewStudentQrSchema,
  checkoutSchema,
  returnCopySchema,
  finePaymentSchema,
  revertPaymentSchema: finePaymentSchema.extend({ expectedRevision: z.number().int().nonnegative() }),
  aiAutofillBookSchema,
};

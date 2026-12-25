const { z } = require('zod');

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'ID không hợp lệ');

const itemTypeSchema = z.enum(['BOOK', 'DOCUMENT']);

const shelfAddSchema = z.object({
  itemType: itemTypeSchema,
  targetId: objectIdSchema,
});

const shelfLookupQuerySchema = z.object({
  itemType: itemTypeSchema,
  targetId: objectIdSchema,
});

const shelfNoteSchema = z.object({
  text: z.string().trim().min(1, 'Nội dung ghi chú không được để trống').max(5000),
});

const reviewUpsertSchema = z.object({
  itemType: itemTypeSchema,
  targetId: objectIdSchema,
  rating: z.coerce.number().int().min(1, 'Vui lòng chọn từ 1 đến 5 sao').max(5, 'Vui lòng chọn từ 1 đến 5 sao'),
  comment: z.string().trim().max(1000, 'Nhận xét tối đa 1000 ký tự').optional().default(''),
});

const reviewListQuerySchema = z.object({
  itemType: itemTypeSchema,
  targetId: objectIdSchema,
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

const staffReviewQuerySchema = z.object({
  itemType: z.union([itemTypeSchema, z.literal('')]).optional(),
  hidden: z.union([z.enum(['true', 'false']), z.literal('')]).optional(),
  search: z.string().trim().max(200).optional().default(''),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

const reviewModerateSchema = z.object({
  hidden: z.boolean(),
  reason: z.string().trim().max(300).optional().default(''),
});

const ticketCreateSchema = z
  .object({
    type: z.enum(['ERROR', 'SUPPORT']),
    title: z.string().trim().min(3, 'Tiêu đề phải có ít nhất 3 ký tự').max(200),
    description: z.string().trim().min(5, 'Mô tả phải có ít nhất 5 ký tự').max(3000),
    itemType: itemTypeSchema.optional(),
    targetId: objectIdSchema.optional(),
    relatedLabel: z.string().trim().max(300).optional().default(''),
  })
  .refine((data) => Boolean(data.itemType) === Boolean(data.targetId), {
    message: 'Tài liệu liên quan không hợp lệ',
    path: ['targetId'],
  });

const ticketStatusSchema = z.object({
  status: z.enum(['NEW', 'IN_PROGRESS', 'RESOLVED']),
  resolutionNote: z.string().trim().max(1000).optional().default(''),
});

const staffTicketQuerySchema = z.object({
  status: z.union([z.enum(['NEW', 'IN_PROGRESS', 'RESOLVED']), z.literal('')]).optional().default(''),
  type: z.union([z.enum(['ERROR', 'SUPPORT']), z.literal('')]).optional().default(''),
  search: z.string().trim().max(200).optional().default(''),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

module.exports = {
  shelfAddSchema,
  shelfLookupQuerySchema,
  shelfNoteSchema,
  reviewUpsertSchema,
  reviewListQuerySchema,
  staffReviewQuerySchema,
  reviewModerateSchema,
  ticketCreateSchema,
  ticketStatusSchema,
  staffTicketQuerySchema,
};

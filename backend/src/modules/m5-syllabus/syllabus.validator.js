const { z } = require('zod');

const holidayItemSchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày lễ phải có định dạng YYYY-MM-DD')
    .refine(value => {
      const date = new Date(value + 'T00:00:00Z');
      return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    }, 'Ngày lễ không tồn tại trên lịch'),
  name: z.string().trim().min(1, 'Tên ngày lễ không được để trống').max(120),
});

const updatePoliciesSchema = z.object({
  maxBorrowBooksStudent: z.coerce.number().int().min(1).max(50).optional(),
  maxDigitalLoansPerReader: z.coerce.number().int().min(1).max(50).optional(),
  digitalLoanDays: z.number().int().min(1).max(365).optional(),
  digitalRenewalDays: z.number().int().min(1).max(365).optional(),
  digitalMaxRenewals: z.number().int().min(0).max(10).optional(),
  digitalRenewalWindowHours: z.number().int().min(1).max(168).optional(),
  digitalCooldownHours: z.number().int().min(0).max(168).optional(),

  loanDurationDaysStudent: z.coerce.number().int().min(1).max(180).optional(),

  maxRenewals: z.coerce.number().int().min(0).max(10).optional(),
  finePerDay: z.coerce.number().min(0).max(500000).optional(),
  fineCapPercent: z.coerce.number().min(10).max(300).optional(),
  maxUnpaidFineAllowed: z.coerce.number().min(0).max(5000000).optional(),
  damagedFinePercent: z.coerce.number().min(10).max(100).optional(),
  lostFinePercent: z.coerce.number().min(50).max(200).optional(),

  openingTime: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Giờ mở cửa phải theo định dạng HH:mm')
    .optional(),
  closingTime: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Giờ đóng cửa phải theo định dạng HH:mm')
    .optional(),
  closedWeekdays: z.array(z.coerce.number().int().min(0).max(6)).refine(days => new Set(days).size < 7, 'Cần ít nhất một ngày mở cửa trong tuần').optional(),
  holidays: z.array(holidayItemSchema).optional(),
});

const updateUserStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  reason: z.string().trim().max(300).optional(),
  renewCard: z.boolean().optional(),
  cardExpiryDate: z.string().datetime().nullable().optional(),
});

const naturalQuerySchema = z.object({
  query: z.string().trim().min(2, 'Vui lòng nhập câu hỏi tra cứu').max(400),
});

module.exports = {
  updatePoliciesSchema,
  updateUserStatusSchema,
  naturalQuerySchema,
};

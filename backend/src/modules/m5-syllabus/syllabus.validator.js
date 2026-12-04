const { z } = require('zod');

const holidayItemSchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày lễ phải có định dạng YYYY-MM-DD'),
  name: z.string().trim().min(1, 'Tên ngày lễ không được để trống').max(120),
});

const updatePoliciesSchema = z.object({
  maxBorrowBooksStudent: z.coerce.number().int().min(1).max(50).optional(),
  maxBorrowBooksLecturer: z.coerce.number().int().min(1).max(100).optional(),
  loanDurationDaysStudent: z.coerce.number().int().min(1).max(180).optional(),
  loanDurationDaysLecturer: z.coerce.number().int().min(1).max(365).optional(),
  maxRenewals: z.coerce.number().int().min(0).max(10).optional(),
  reservationHoldHours: z.coerce.number().int().min(1).max(72).optional(),
  finePerDay: z.coerce.number().min(0).max(500000).optional(),
  fineCapPercent: z.coerce.number().min(10).max(300).optional(),
  maxUnpaidFineAllowed: z.coerce.number().min(0).max(5000000).optional(),
  damagedFinePercent: z.coerce.number().min(10).max(100).optional(),
  lostFinePercent: z.coerce.number().min(50).max(200).optional(),

  openingTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/, 'Giờ mở cửa phải theo định dạng HH:mm')
    .optional(),
  closingTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/, 'Giờ đóng cửa phải theo định dạng HH:mm')
    .optional(),
  closedWeekdays: z.array(z.coerce.number().int().min(0).max(6)).optional(),
  holidays: z.array(holidayItemSchema).optional(),

  maxAdvanceBookingDays: z.coerce.number().int().min(1).max(60).optional(),
  maxSeatBookingsPerDay: z.coerce.number().int().min(1).max(10).optional(),
  maxGroupBookingsPerDay: z.coerce.number().int().min(1).max(10).optional(),
  maxGroupBookingsPerWeek: z.coerce.number().int().min(1).max(30).optional(),
  checkinGraceMinutes: z.coerce.number().int().min(1).max(60).optional(),
  groupRoomMinCheckinCount: z.coerce.number().int().min(1).max(10).optional(),
  noShowPenaltyPoints: z.coerce.number().int().min(0).max(100).optional(),
  earlyCheckoutBonusPoints: z.coerce.number().int().min(0).max(50).optional(),
  minReputationToBook: z.coerce.number().int().min(0).max(100).optional(),
  bookingBanDays: z.coerce.number().int().min(1).max(90).optional(),
});

const updateUserStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED']),
  reason: z.string().trim().max(300).optional(),
});

const updateUserReputationSchema = z
  .object({
    delta: z.coerce.number().int().min(-100).max(100).optional(),
    reputationScore: z.coerce.number().int().min(0).max(100).optional(),
    reason: z.string().trim().min(2, 'Vui lòng nhập lý do điều chỉnh uy tín').max(300),
    clearBan: z.boolean().optional(),
  })
  .refine((val) => val.delta !== undefined || val.reputationScore !== undefined, {
    message: 'Cần cung cấp delta hoặc reputationScore',
  });

const naturalQuerySchema = z.object({
  query: z.string().trim().min(2, 'Vui lòng nhập câu hỏi tra cứu').max(400),
});

module.exports = {
  updatePoliciesSchema,
  updateUserStatusSchema,
  updateUserReputationSchema,
  naturalQuerySchema,
};

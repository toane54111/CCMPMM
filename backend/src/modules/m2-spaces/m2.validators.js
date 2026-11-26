const { z } = require('zod');

const objectIdRegex = /^[0-9a-fA-F]{24}$/;
const ymdRegex = /^\d{4}-\d{2}-\d{2}$/;
const hhmmRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

const createShiftSchema = z.object({
  shiftCode: z.string().trim().min(2, 'Mã ca học phải có ít nhất 2 ký tự').max(30),
  name: z.string().trim().min(2, 'Tên ca học không được để trống').max(100),
  startTime: z.string().regex(hhmmRegex, 'Giờ bắt đầu phải theo định dạng HH:mm'),
  endTime: z.string().regex(hhmmRegex, 'Giờ kết thúc phải theo định dạng HH:mm'),
  order: z.coerce.number().int().min(1).max(50).optional().default(1),
  isActive: z.boolean().optional().default(true),
});

const createSpaceSchema = z
  .object({
    code: z.string().trim().min(2, 'Mã không gian phải có ít nhất 2 ký tự').max(30),
    name: z.string().trim().min(2, 'Tên không gian không được để trống').max(120),
    type: z.enum(['INDIVIDUAL_SEAT', 'GROUP_ROOM'], {
      errorMap: () => ({ message: 'Loại không gian phải là INDIVIDUAL_SEAT hoặc GROUP_ROOM' }),
    }),
    floor: z.coerce.number().int().min(1).max(50),
    zone: z.string().trim().min(1, 'Khu vực không được để trống').max(80),
    mapCoordinates: z
      .object({
        x: z.coerce.number().min(0).default(0),
        y: z.coerce.number().min(0).default(0),
        width: z.coerce.number().min(10).default(60),
        height: z.coerce.number().min(10).default(60),
      })
      .optional()
      .default({ x: 40, y: 40, width: 60, height: 60 }),
    minCapacity: z.coerce.number().int().min(1).default(1),
    maxCapacity: z.coerce.number().int().min(1).default(1),
    amenities: z.array(z.string().trim()).optional().default([]),
    status: z.enum(['ACTIVE', 'MAINTENANCE']).optional().default('ACTIVE'),
    maintenanceReason: z.string().trim().max(300).optional().default(''),
  })
  .refine((data) => data.maxCapacity >= data.minCapacity, {
    message: 'Sức chứa tối đa phải lớn hơn hoặc bằng sức chứa tối thiểu',
    path: ['maxCapacity'],
  });

const toggleMaintenanceSchema = z.object({
  status: z.enum(['ACTIVE', 'MAINTENANCE']).optional(),
  maintenanceReason: z.string().trim().max(300).optional().default(''),
});

const mapQuerySchema = z.object({
  date: z.string().regex(ymdRegex, 'Ngày phải theo định dạng YYYY-MM-DD').optional(),
  shiftId: z.string().regex(objectIdRegex, 'shiftId không hợp lệ').optional(),
  floor: z.coerce.number().int().min(1).optional(),
});

const createBookingSchema = z.object({
  spaceId: z.string().regex(objectIdRegex, 'spaceId không hợp lệ'),
  bookingDate: z.string().regex(ymdRegex, 'Ngày đặt chỗ phải theo định dạng YYYY-MM-DD'),
  shiftId: z.string().regex(objectIdRegex, 'shiftId không hợp lệ'),
  memberStudentCodes: z.array(z.string().trim().min(1)).optional().default([]),
  memberUserIds: z.array(z.string().regex(objectIdRegex, 'memberUserId không hợp lệ')).optional().default([]),
  purpose: z.string().trim().max(250).optional(),
});

const respondInviteSchema = z
  .object({
    response: z.enum(['ACCEPTED', 'DECLINED']).optional(),
    status: z.enum(['ACCEPTED', 'DECLINED']).optional(),
    action: z.enum(['ACCEPTED', 'DECLINED']).optional(),
  })
  .refine((d) => Boolean(d.response || d.status || d.action), {
    message: 'Vui lòng chọn ACCEPTED hoặc DECLINED',
    path: ['response'],
  });

const addMemberSchema = z
  .object({
    studentCode: z.string().trim().min(1).optional(),
    userId: z.string().regex(objectIdRegex).optional(),
  })
  .refine((d) => Boolean(d.studentCode || d.userId), {
    message: 'Vui lòng cung cấp mã sinh viên hoặc userId',
  });

const checkinQrSchema = z.object({
  studentQrToken: z.string().trim().optional(),
  bookingCode: z.string().trim().optional(),
  userId: z.string().regex(objectIdRegex).optional(),
  bypassWindow: z.boolean().optional().default(false),
});

const runNoShowSweepSchema = z.object({
  bookingId: z.string().regex(objectIdRegex).optional(),
  includeCurrentShift: z.boolean().optional().default(false),
});

module.exports = {
  createShiftSchema,
  createSpaceSchema,
  toggleMaintenanceSchema,
  mapQuerySchema,
  createBookingSchema,
  respondInviteSchema,
  addMemberSchema,
  checkinQrSchema,
  runNoShowSweepSchema,
};

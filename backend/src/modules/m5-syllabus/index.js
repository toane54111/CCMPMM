const fs = require('fs');
const path = require('path');
const express = require('express');
const multer = require('multer');
const env = require('../../config/env');
const { sendSuccess, asyncHandler, AppError } = require('../../shared/utils/apiResponse');
const { authenticate } = require('../../shared/middlewares/auth.middleware');
const { authorize } = require('../../shared/middlewares/rbac.middleware');
const { validate } = require('../../shared/middlewares/validate.middleware');
const {
  updatePoliciesSchema,
  updateUserStatusSchema,
  naturalQuerySchema,
} = require('./syllabus.validator');
const syllabusService = require('./syllabus.service');
const adminService = require('./admin.service');

if (!fs.existsSync(env.uploadsDir)) {
  fs.mkdirSync(env.uploadsDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, env.uploadsDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;
    cb(null, unique);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (['.pdf', '.docx', '.txt', '.md'].includes(ext)) {
      return cb(null, true);
    }
    return cb(new AppError('Chỉ hỗ trợ file .pdf, .docx, .txt hoặc .md', 400, 'INVALID_FILE_TYPE'));
  },
});

const router = express.Router();

// ==========================================
// M5 - AI Syllabus Matcher Endpoints
// ==========================================
router.post(
  '/syllabus/analyze',
  authenticate,
  authorize('READER'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const result = await syllabusService.analyzeAndMatchSyllabus({
      userId: req.user._id,
      user: req.user,
      file: req.file || null,
      syllabusText: req.body?.syllabusText || '',
      courseCode: req.body?.courseCode || '',
      courseName: req.body?.courseName || '',
    });
    return sendSuccess(res, result, 'Phân tích đề cương và đối chiếu kho sách thành công', 201);
  })
);

router.get(
  '/syllabus/history',
  authenticate,
  authorize('READER'),
  asyncHandler(async (req, res) => {
    const items = await syllabusService.getSyllabusHistory(req.user, {
      limit: req.query.limit,
    });
    return sendSuccess(res, items, 'Lấy lịch sử phân tích đề cương thành công');
  })
);

router.delete(
  '/syllabus/history',
  authenticate,
  authorize('READER'),
  asyncHandler(async (req, res) => {
    const result = await syllabusService.clearMySyllabusHistory(req.user);
    return sendSuccess(res, result, 'Đã xóa toàn bộ lịch sử gợi ý đề cương');
  })
);

router.get(
  '/syllabus/:id',
  authenticate,
  authorize('READER'),
  asyncHandler(async (req, res) => {
    const item = await syllabusService.getSyllabusById(req.params.id, req.user);
    return sendSuccess(res, item, 'Lấy chi tiết phân tích đề cương thành công');
  })
);

router.delete(
  '/syllabus/:id',
  authenticate,
  authorize('READER'),
  asyncHandler(async (req, res) => {
    const result = await syllabusService.deleteSyllabusById(req.params.id, req.user);
    return sendSuccess(res, result, 'Đã xóa lịch sử gợi ý đề cương');
  })
);

// ==========================================
// M5 - Admin Policies, Users & Analytics
// ==========================================
router.get(
  '/admin/policies',
  authenticate,
  authorize('ADMIN'),
  asyncHandler(async (_req, res) => {
    const policy = await adminService.getAdminPolicies();
    return sendSuccess(res, policy, 'Lấy chính sách hệ thống thành công');
  })
);

router.put(
  '/admin/policies',
  authenticate,
  authorize('ADMIN'),
  validate(updatePoliciesSchema),
  asyncHandler(async (req, res) => {
    const updated = await adminService.updateAdminPolicies(req.body, req.user, req);
    return sendSuccess(res, updated, 'Cập nhật chính sách hệ thống thành công');
  })
);

router.get(
  '/admin/audit-logs',
  authenticate,
  authorize('ADMIN'),
  asyncHandler(async (req, res) => {
    const data = await adminService.getAdminAuditLogs(req.query);
    return sendSuccess(res, data, 'Lấy nhật ký kiểm toán hệ thống thành công');
  })
);

router.get(
  '/admin/users',
  authenticate,
  authorize('ADMIN'),
  asyncHandler(async (req, res) => {
    const data = await adminService.listAdminUsers(req.query);
    return sendSuccess(res, data, 'Lấy danh sách người dùng thành công');
  })
);

router.patch(
  '/admin/users/:id/status',
  authenticate,
  authorize('ADMIN'),
  validate(updateUserStatusSchema),
  asyncHandler(async (req, res) => {
    const updated = await adminService.updateAdminUserStatus(req.params.id, req.body, req.user, req);
    return sendSuccess(res, updated, 'Cập nhật trạng thái tài khoản thành công');
  })
);

router.get(
  '/admin/users/:id/profile',
  authenticate,
  authorize('ADMIN', 'LIBRARIAN'),
  asyncHandler(async (req, res) => {
    const data = await adminService.getStaffUserProfile(req.params.id);
    return sendSuccess(res, data, 'Lấy hồ sơ người dùng thành công');
  })
);

router.get(
  '/admin/analytics/dashboard',
  authenticate,
  authorize('ADMIN', 'LIBRARIAN'),
  asyncHandler(async (req, res) => {
    const data = await adminService.getAnalyticsDashboard({ days: req.query.days });
    return sendSuccess(res, data, 'Lấy dữ liệu thống kê điều hành thành công');
  })
);

router.post(
  '/admin/analytics/natural-query',
  authenticate,
  authorize('ADMIN', 'LIBRARIAN'),
  validate(naturalQuerySchema),
  asyncHandler(async (req, res) => {
    const data = await adminService.runNaturalLanguageAnalyticsQuery({
      query: req.body.query,
      user: req.user,
      req,
    });
    return sendSuccess(res, data, 'Tra cứu số liệu bằng ngôn ngữ tự nhiên thành công');
  })
);

router.get(
  '/admin/analytics/export-csv',
  authenticate,
  authorize('ADMIN', 'LIBRARIAN'),
  asyncHandler(async (req, res) => {
    const reqType = String(req.query.type || 'restock').trim().toLowerCase();
    if (reqType === 'audit' && req.user?.role !== 'ADMIN') {
      throw new AppError('Chỉ Quản trị viên mới có quyền xuất nhật ký kiểm toán', 403, 'FORBIDDEN');
    }
    const exported = await adminService.exportAnalyticsCsv({
      type: reqType,
      format: req.query.format || 'csv',
    });
    res.setHeader('Content-Type', exported.contentType || 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${exported.fileName}"`);
    return res.status(200).send(exported.xlsxBuffer || exported.csv);
  })
);

module.exports = {
  router,
};

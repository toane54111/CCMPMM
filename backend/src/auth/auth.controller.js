const crypto = require('crypto');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const env = require('../config/env');
const { User } = require('../models');
const { AppError, sendSuccess, asyncHandler } = require('../shared/utils/apiResponse');
const { generateStudentQrToken } = require('../shared/utils/qrToken');
const { uploadImageToImageKit } = require('../shared/services/imagekit.service');

const loginSchema = z
  .object({
    emailOrCode: z.string().trim().optional(),
    email: z.string().trim().optional(),
    studentCode: z.string().trim().optional(),
    password: z.string().min(1, 'Vui lòng nhập mật khẩu'),
  })
  .refine((data) => Boolean(data.emailOrCode || data.email || data.studentCode), {
    message: 'Vui lòng nhập email hoặc mã sinh viên',
    path: ['emailOrCode'],
  });

const registerSchema = z.object({
  studentCode: z.string().trim().min(3, 'Mã sinh viên phải có ít nhất 3 ký tự').max(30),
  fullName: z.string().trim().min(2, 'Họ tên phải có ít nhất 2 ký tự').max(100),
  email: z.string().trim().email('Email không đúng định dạng'),
  password: z.string().min(6, 'Mật khẩu phải có ít nhất 6 ký tự').max(100),
  department: z.string().trim().max(120).optional(),
});

const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2, 'Họ tên tối thiểu 2 ký tự').max(100),
  department: z.string().trim().max(120).optional().default(''),
});

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Vui lòng nhập mật khẩu hiện tại'),
    newPassword: z.string().min(6, 'Mật khẩu mới phải có ít nhất 6 ký tự').max(100),
  })
  .refine((d) => d.currentPassword !== d.newPassword, {
    message: 'Mật khẩu mới phải khác mật khẩu hiện tại',
    path: ['newPassword'],
  });

function signAuthJwt(user) {
  return jwt.sign(
    {
      sub: String(user._id),
      role: user.role,
      studentCode: user.studentCode,
    },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn }
  );
}

function sanitizeUser(userDoc) {
  const obj = typeof userDoc.toObject === 'function' ? userDoc.toObject() : { ...userDoc };
  delete obj.passwordHash;
  delete obj.qrSecretSeed;
  return obj;
}

const login = asyncHandler(async (req, res) => {
  const identifier = (
    req.body.emailOrCode ||
    req.body.email ||
    req.body.studentCode ||
    ''
  ).trim();

  const user = await User.findOne({
    $or: [
      { email: identifier.toLowerCase() },
      { studentCode: identifier.toUpperCase() },
    ],
  }).select('+passwordHash');

  if (!user) {
    throw new AppError('Email/Mã số hoặc mật khẩu không chính xác', 401, 'INVALID_CREDENTIALS');
  }

  const isMatch = await bcrypt.compare(req.body.password, user.passwordHash);
  if (!isMatch) {
    throw new AppError('Email/Mã số hoặc mật khẩu không chính xác', 401, 'INVALID_CREDENTIALS');
  }

  if (user.status === 'SUSPENDED') {
    throw new AppError('Tài khoản đang bị tạm khóa. Vui lòng liên hệ Quản trị viên.', 403, 'ACCOUNT_SUSPENDED');
  }

  const token = signAuthJwt(user);
  return sendSuccess(
    res,
    {
      token,
      user: sanitizeUser(user),
    },
    'Đăng nhập thành công'
  );
});

const register = asyncHandler(async (req, res) => {
  const { studentCode, fullName, email, password, department } = req.body;
  const normalizedEmail = email.toLowerCase();
  const normalizedCode = studentCode.toUpperCase();

  const existing = await User.findOne({
    $or: [{ email: normalizedEmail }, { studentCode: normalizedCode }],
  }).lean();

  if (existing) {
    if (existing.email === normalizedEmail) {
      throw new AppError('Email đã được đăng ký', 409, 'EMAIL_EXISTS');
    }
    throw new AppError('Mã sinh viên đã tồn tại', 409, 'STUDENT_CODE_EXISTS');
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const qrSecretSeed = crypto.randomBytes(16).toString('hex');

  const user = await User.create({
    studentCode: normalizedCode,
    fullName,
    email: normalizedEmail,
    passwordHash,
    role: 'STUDENT',
    department: department || 'Khoa Công nghệ Thông tin',
    qrSecretSeed,
  });

  const token = signAuthJwt(user);
  return sendSuccess(
    res,
    {
      token,
      user: sanitizeUser(user),
    },
    'Đăng ký tài khoản thành công',
    201
  );
});

const getMe = asyncHandler(async (req, res) => {
  const freshUser = await User.findById(req.user._id).select('-passwordHash -qrSecretSeed');
  return sendSuccess(res, { user: freshUser }, 'Lấy thông tin tài khoản thành công');
});

const updateMe = asyncHandler(async (req, res) => {
  const user = await User.findByIdAndUpdate(
    req.user._id,
    {
      $set: {
        fullName: req.body.fullName,
        department: req.body.department ?? '',
      },
    },
    { new: true }
  ).select('-passwordHash -qrSecretSeed');

  if (!user) {
    throw new AppError('Không tìm thấy tài khoản', 404, 'USER_NOT_FOUND');
  }
  return sendSuccess(res, { user: sanitizeUser(user) }, 'Cập nhật hồ sơ thành công');
});

const uploadAvatar = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw new AppError('Vui lòng chọn ảnh đại diện', 400, 'FILE_REQUIRED');
  }

  const roleFolder = String(req.user.role || 'student').toLowerCase();
  const ext = path.extname(req.file.originalname || '').toLowerCase() || '.jpg';
  const uploaded = await uploadImageToImageKit({
    buffer: req.file.buffer,
    originalname: req.file.originalname,
    mimetype: req.file.mimetype,
    folder: `/SmartLib/avatars/${roleFolder}`,
    fileName: `avatar_${req.user._id}${ext}`,
    useUniqueFileName: false,
    overwriteFile: true,
  });

  // Append version param so browsers immediately refresh overwritten avatar
  const versionedUrl = `${uploaded.url}?v=${Date.now()}`;
  const updatedUser = await User.findByIdAndUpdate(
    req.user._id,
    { $set: { avatarUrl: versionedUrl } },
    { new: true }
  ).select('-passwordHash -qrSecretSeed');

  return sendSuccess(
    res,
    {
      avatarUrl: versionedUrl,
      user: sanitizeUser(updatedUser),
    },
    'Cập nhật ảnh đại diện thành công'
  );
});

const getQrToken = asyncHandler(async (req, res) => {
  const ttlSeconds = env.qrTokenTtlSeconds;
  const token = generateStudentQrToken(req.user, ttlSeconds);
  const decoded = jwt.decode(token);
  const expiresAt = decoded?.exp ? new Date(decoded.exp * 1000).toISOString() : null;

  return sendSuccess(
    res,
    {
      token,
      ttlSeconds,
      expiresAt,
      studentCode: req.user.studentCode,
      fullName: req.user.fullName,
    },
    'Cấp mã QR động thành công'
  );
});

const getDemoPicker = asyncHandler(async (req, res) => {
  const filter = { status: 'ACTIVE' };
  if (req.user?.role !== 'ADMIN') {
    filter.role = { $ne: 'ADMIN' };
  }

  const users = await User.find(filter)
    .select('_id studentCode fullName email role department reputationScore unpaidFineTotal')
    .sort({ role: 1, studentCode: 1 })
    .limit(20)
    .lean();

  const items = users.map((u) => ({
    ...u,
    qrToken: generateStudentQrToken(u, env.qrTokenTtlSeconds),
  }));

  return sendSuccess(res, items, 'Lấy danh sách tài khoản demo thành công');
});

const changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const user = await User.findById(req.user._id).select('+passwordHash');
  if (!user) {
    throw new AppError('Không tìm thấy tài khoản', 404, 'USER_NOT_FOUND');
  }

  const isMatch = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!isMatch) {
    throw new AppError('Mật khẩu hiện tại không chính xác', 400, 'INVALID_CURRENT_PASSWORD');
  }

  user.passwordHash = await bcrypt.hash(newPassword, 10);
  await user.save();

  return sendSuccess(res, { updated: true }, 'Đổi mật khẩu thành công');
});

module.exports = {
  loginSchema,
  registerSchema,
  updateProfileSchema,
  changePasswordSchema,
  login,
  register,
  getMe,
  updateMe,
  changePassword,
  uploadAvatar,
  getQrToken,
  getDemoPicker,
};

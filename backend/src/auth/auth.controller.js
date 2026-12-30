const school = require('./school');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const env = require('../config/env');
const { User } = require('../models');
const { AppError, sendSuccess, asyncHandler } = require('../shared/utils/apiResponse');
const { generateStudentQrToken, verifyStudentQrToken } = require('../shared/utils/qrToken');
const { uploadImageToImageKit } = require('../shared/services/imagekit.service');

const loginSchema = z
  .object({
    emailOrCode: z.string().trim().optional(),
    email: z.string().trim().optional(),
    studentCode: z.string().trim().optional(),
    password: z.string().min(1, 'Vui lòng nhập mật khẩu'),
  })
  .refine((data) => Boolean(data.emailOrCode || data.email || data.studentCode), {
    message: 'Vui lòng nhập email hoặc mã thư viện',
    path: ['emailOrCode'],
  });

const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2, 'Họ tên tối thiểu 2 ký tự').max(100),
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

function signAuthJwt(user, demo = false) {
  return jwt.sign(
    {
      sub: String(user._id),
      version: user.sessionVersion || 0,
      demo,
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
  delete obj.googleSub;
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

  if (!user?.passwordHash || user.authProvider === 'GOOGLE' ||
      user.role === 'READER' || (/@smartlib\.edu\.vn$/i.test(user.email) && !allowDemo(req))) {
    throw new AppError('Email/Mã số hoặc mật khẩu không chính xác', 401, 'INVALID_CREDENTIALS');
  }

  const isMatch = await bcrypt.compare(req.body.password, user.passwordHash);
  if (!isMatch) {
    throw new AppError('Email/Mã số hoặc mật khẩu không chính xác', 401, 'INVALID_CREDENTIALS');
  }

  if (user.status === 'SUSPENDED') {
    throw new AppError('Tài khoản đang bị tạm khóa. Vui lòng liên hệ Quản trị viên.', 403, 'ACCOUNT_SUSPENDED');
  }

  const token = signAuthJwt(user, /@smartlib\.edu\.vn$/i.test(user.email));
  return sendSuccess(
    res,
    {
      token,
      user: sanitizeUser(user),
    },
    'Đăng nhập thành công'
  );
});

const demoAccounts = {
  admin: ['ADM001','ADMIN'], staff: ['LIB001','LIBRARIAN'], reader: ['23110001','READER'],
  second: [{ $in: ['GV001','23110004'] },'READER'],
};

function allowDemo(req) {
  return env.localDemo && env.nodeEnv === 'development' && ['::1','127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
    !req.headers['x-forwarded-for'] && (!req.headers.origin || req.headers.origin === env.clientOrigin);
}

const options = (req, res) => sendSuccess(res, { clientId: env.googleClientId, demo: allowDemo(req) });

const demo = asyncHandler(async (req, res) => {
  const key = req.body?.account;
  if (!allowDemo(req) || !Object.hasOwn(demoAccounts, key)) throw new AppError('Chỉ dùng trên máy demo', 403, 'DEMO_DISABLED');
  const [studentCode, role] = demoAccounts[key];
  const user = await User.findOne({ studentCode, role, email: /@smartlib\.edu\.vn$/i, authProvider: { $ne: 'GOOGLE' } });
  if (!user) throw new AppError('Không tìm thấy tài khoản mẫu.', 404, 'NO_DEMO');
  school.ensureActive(user);
  return sendSuccess(res, { user: sanitizeUser(user), token: signAuthJwt(user, true) }, 'Đăng nhập bản demo');
});

const googleLogin = asyncHandler(async (req, res) => {
  const user = await school.signIn(req.body.credential);
  return sendSuccess(res, { user: sanitizeUser(user), token: signAuthJwt(user) }, 'Đăng nhập thành công');
});

const getMe = asyncHandler(async (req, res) => {
  const freshUser = await User.findById(req.user._id).select('-passwordHash -qrSecretSeed');
  return sendSuccess(res, { user: freshUser }, 'Lấy thông tin tài khoản thành công');
});

const updateMe = asyncHandler(async (req, res) => {
  if (req.user.authProvider === 'GOOGLE') throw new AppError('Liên hệ thư viện để sửa hồ sơ.', 403, 'SCHOOL_MANAGED');
  const user = await User.findByIdAndUpdate(
    req.user._id,
    {
      $set: {
        fullName: req.body.fullName,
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
  const decoded = verifyStudentQrToken(token);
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

const changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const user = await User.findById(req.user._id).select('+passwordHash');
  if (!user) {
    throw new AppError('Không tìm thấy tài khoản', 404, 'USER_NOT_FOUND');
  }

  if (!user.passwordHash || user.role === 'READER' || user.authProvider === 'GOOGLE') throw new AppError('Chỉ tài khoản nhân viên sử dụng mật khẩu thư viện.', 403, 'SCHOOL_MANAGED');
  const isMatch = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!isMatch) {
    throw new AppError('Mật khẩu hiện tại không chính xác', 400, 'INVALID_CURRENT_PASSWORD');
  }

  user.passwordHash = await bcrypt.hash(newPassword, 10);
  user.sessionVersion = (user.sessionVersion || 0) + 1;
  await user.save();

  return sendSuccess(res, { updated: true }, 'Đổi mật khẩu thành công');
});

module.exports = {
  loginSchema,
  options, demo, googleLogin,
  updateProfileSchema,
  changePasswordSchema,
  login,
  getMe,
  updateMe,
  changePassword,
  uploadAvatar,
  getQrToken,
};

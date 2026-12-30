const crypto = require('node:crypto');
const { OAuth2Client } = require('google-auth-library');
const { z } = require('zod');
const env = require('../config/env');
const { facultyLabels, programsByMajorAndFaculty } = require('../config/school2023.json');
const { User } = require('../models');
const { AppError, sendSuccess, asyncHandler } = require('../shared/utils/apiResponse');
const { logAudit } = require('../shared/services/audit.service');

const DOMAIN = 'student.hcmute.edu.vn';
const google = new OAuth2Client();

// For shared majors the primary faculty runs the standard program (e.g. 23110).
// Do not infer a particular program such as CLC or FIE from the student ID.
const defaultFacultyByMajor = {};
for (const [major, programs] of Object.entries(programsByMajorAndFaculty)) {
  const codes = Object.keys(programs);
  const primary = codes.length === 1 ? codes : codes.filter(code => programs[code].includes('23' + major));
  if (primary.length === 1) defaultFacultyByMajor[major] = primary[0];
}

function conflict() {
  return new AppError('Mã sinh viên hoặc email đang gắn với hồ sơ khác. Vui lòng liên hệ thư viện.', 409, 'IDENTITY_CONFLICT');
}

function ensureActive(user) {
  if (user.status !== 'ACTIVE') throw new AppError('Tài khoản đang bị khóa.', 403, 'ACCOUNT_SUSPENDED');
  if (user.authProvider === 'GOOGLE' && (!user.cardExpiryDate || user.cardExpiryDate <= new Date())) {
    throw new AppError('Thẻ đã hết hạn. Liên hệ thư viện để gia hạn hoặc trả sách.', 403, 'CARD_EXPIRED');
  }
}

// Match the library's one-year term, through the end of the local day in Vietnam.
function initialExpiry() {
  const local = new Date(Date.now() + 7 * 3600000);
  const month = local.getUTCMonth();
  local.setUTCFullYear(local.getUTCFullYear() + 1);
  if (local.getUTCMonth() !== month) local.setUTCDate(0);
  local.setUTCHours(16, 59, 59, 999);
  return local;
}

function programsFor(studentCode) {
  return studentCode.startsWith('23') ? programsByMajorAndFaculty[studentCode.slice(2, 5)] : undefined;
}

function departmentName(code) {
  return (code === '08' ? '' : 'Khoa ') + facultyLabels[code];
}

function inferFaculty(studentCode) {
  const facultyCode = programsFor(studentCode) && defaultFacultyByMajor[studentCode.slice(2, 5)];
  if (!facultyCode) return { department: '' };
  return { facultyCode, department: departmentName(facultyCode) };
}

async function signIn(credential) {
  if (!env.googleClientId) throw new AppError('Chưa cấu hình Google trên máy chủ.', 503, 'GOOGLE_DISABLED');
  let profile;
  try {
    const ticket = await google.verifyIdToken({ idToken: credential, audience: env.googleClientId });
    profile = ticket.getPayload();
  } catch {
    throw new AppError('Không xác minh được tài khoản Google. Kiểm tra kết nối và thử lại.', 401, 'GOOGLE_INVALID');
  }
  const email = String(profile?.email || '').toLowerCase();
  const [studentCode] = email.split('@');
  const sub = profile?.sub;
  if (typeof sub !== 'string' || !sub.trim() || profile.email_verified !== true ||
      !/^\d{8}$/.test(studentCode) || email !== studentCode + '@' + DOMAIN) {
    throw new AppError('Chọn tài khoản sinh viên dạng MSSV@student.hcmute.edu.vn do trường cấp.', 403, 'SCHOOL_EMAIL_REQUIRED');
  }
  if (!profile.hd || profile.hd.toLowerCase() !== env.googleHostedDomain) {
    throw new AppError('Miền Google Workspace không khớp với cấu hình của trường.', 403, 'SCHOOL_EMAIL_REQUIRED');
  }

  const identity = { email, studentCode, googleSub: sub, role: 'READER', authProvider: 'GOOGLE' };
  const lookup = () => User.find({ $or: [{ googleSub: sub }, { studentCode }, { email }] }).select('+googleSub');
  let matches = await lookup();
  if (!matches.length) {
    try {
      const user = await User.create({
        ...identity,
        fullName: String(profile.name || '').trim().slice(0, 100) || studentCode,
        status: 'ACTIVE',
        ...inferFaculty(studentCode),
        cardExpiryDate: initialExpiry(),
        qrSecretSeed: crypto.randomBytes(16).toString('hex'),
      });
      await logAudit({ actorId: user._id, action: 'SCHOOL_JOIN', targetType: 'User', targetId: user._id });
      return user;
    } catch (err) {
      if (err.code !== 11000) throw err;
      // Two tabs may complete the same first sign-in at the same time.
      matches = await lookup();
    }
  }
  let [user] = matches;
  if (matches.length !== 1 || user.role !== 'READER' || user.email !== email ||
      user.studentCode !== studentCode || (user.googleSub && user.googleSub !== sub)) throw conflict();
  ensureActive(user);
  if (user.authProvider !== 'GOOGLE') {
    // Preserve history and the original expiry, but never trust a legacy self-declared faculty.
    if (user.googleSub) throw conflict();
    if (user.cardExpiryDate && user.cardExpiryDate <= new Date()) {
      throw new AppError('Thẻ đã hết hạn. Liên hệ thư viện để gia hạn hoặc trả sách.', 403, 'CARD_EXPIRED');
    }
    const faculty = inferFaculty(studentCode);
    const linked = await User.findOneAndUpdate({
      _id: user._id, email, studentCode, role: 'READER', status: 'ACTIVE',
      authProvider: { $ne: 'GOOGLE' }, googleSub: { $exists: false }, cardExpiryDate: user.cardExpiryDate,
    }, {
      $set: { ...identity, ...faculty, cardExpiryDate: user.cardExpiryDate || initialExpiry(),
        fullName: String(profile.name || '').trim().slice(0, 100) || user.fullName,
        qrSecretSeed: crypto.randomBytes(16).toString('hex') },
      $unset: { passwordHash: 1, programCode: 1, ...(!faculty.facultyCode && { facultyCode: 1 }) },
      $inc: { sessionVersion: 1 },
    }, { new: true });
    user = linked || await User.findOne(identity);
    if (!user) throw conflict();
    if (linked) await logAudit({ actorId: user._id, action: 'SCHOOL_LINK', targetType: 'User', targetId: user._id });
  } else if (!user.googleSub) {
    // Existing school records created before the switch to automatic sign-in.
    user = await User.findOneAndUpdate({
      _id: user._id, role: 'READER', authProvider: 'GOOGLE', email, studentCode,
      status: 'ACTIVE', $or: [{ googleSub: { $exists: false } }, { googleSub: sub }],
    }, { $set: { googleSub: sub } }, { new: true });
    if (!user) throw conflict();
  }
  // Fill old empty profiles only. A concurrent admin correction always wins.
  if (!user.facultyCode && !user.department && !user.programCode) {
    const faculty = inferFaculty(studentCode);
    if (faculty.facultyCode) {
      const blank = { $in: [null, ''] };
      user = await User.findOneAndUpdate({
        ...identity, _id: user._id, status: 'ACTIVE',
        facultyCode: blank, department: blank, programCode: blank,
      }, { $set: faculty }, { new: true }) || await User.findOne(identity);
      if (!user) throw conflict();
    }
  }
  ensureActive(user);
  return user;
}

const facultySchema = z.object({
  studentCode: z.string().regex(/^\d{8}$/),
  facultyCode: z.string().regex(/^\d{2}$/).refine(v => Object.hasOwn(facultyLabels, v)),
  programCode: z.string().trim().toUpperCase().regex(/^[0-9A-Z]{5,20}$/).optional(),
}).strict();

function list(req, res) {
  return sendSuccess(res, { facultyLabels, programsByMajorAndFaculty, defaultFacultyByMajor });
}

const updateFaculty = asyncHandler(async (req, res) => {
  const { studentCode, facultyCode, programCode } = req.body;
  const programs = programsFor(studentCode);
  if (programs && (!programs[facultyCode] || (programCode && !programs[facultyCode].includes(programCode))) ||
      (programCode && !programCode.startsWith(studentCode.slice(0, 5)))) {
    throw new AppError('Chương trình không khớp mã sinh viên hoặc khoa.', 400, 'PROGRAM_MISMATCH');
  }
  const user = await User.findOneAndUpdate({
    studentCode, email: studentCode + '@' + DOMAIN, role: 'READER', authProvider: 'GOOGLE',
  }, {
    $set: { facultyCode, department: departmentName(facultyCode), ...(programCode && { programCode }) },
    ...(!programCode && { $unset: { programCode: 1 } }),
  }, { new: true });
  if (!user) throw new AppError('Không tìm thấy hồ sơ sinh viên trường.', 404, 'USER_NOT_FOUND');
  await logAudit({ action: 'SCHOOL_FACULTY', targetType: 'User', targetId: user._id, metadata: { facultyCode, programCode }, req });
  return sendSuccess(res, { studentCode, facultyCode }, 'Đã cập nhật khoa');
});

module.exports = { signIn, list, updateFaculty, facultySchema, ensureActive, inferFaculty };

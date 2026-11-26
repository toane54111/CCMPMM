const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../../config/env');
const { AppError } = require('./apiResponse');

/**
 * Generate a short-lived HMAC-SHA256 JWT token for dynamic student QR card.
 */
function generateStudentQrToken(user, ttlSeconds = env.qrTokenTtlSeconds) {
  if (!user || (!user._id && !user.id)) {
    throw new AppError('Thông tin người dùng không hợp lệ để tạo mã QR', 400, 'INVALID_USER');
  }

  const ttl = Number(ttlSeconds) > 0 ? Number(ttlSeconds) : env.qrTokenTtlSeconds;
  const payload = {
    uid: String(user._id || user.id),
    studentCode: user.studentCode,
    nonce: crypto.randomBytes(8).toString('hex'),
  };

  return jwt.sign(payload, env.qrHmacSecret, {
    algorithm: 'HS256',
    expiresIn: ttl,
  });
}

/**
 * Extract raw token string from string, JSON payload, or object wrapper.
 */
function normalizeRawQrInput(input) {
  let token = input;
  if (token && typeof token === 'object' && token.token) {
    token = token.token;
  }
  if (typeof token !== 'string') {
    return '';
  }

  const trimmed = token.trim();
  if (!trimmed) {
    return '';
  }

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed.token === 'string') {
        return parsed.token.trim();
      }
    } catch (err) {
      // Ignore invalid JSON and verify raw string directly
    }
  }

  if (trimmed.startsWith('SMARTLIB_QR:')) {
    return trimmed.slice('SMARTLIB_QR:'.length).trim();
  }

  return trimmed;
}

/**
 * Verify dynamic student QR token. Throws 400 QR_EXPIRED when expired or invalid.
 */
function verifyStudentQrToken(rawToken) {
  const token = normalizeRawQrInput(rawToken);
  if (!token) {
    throw new AppError('Mã QR sinh viên trống hoặc không hợp lệ', 400, 'QR_EXPIRED');
  }

  try {
    const decoded = jwt.verify(token, env.qrHmacSecret, { algorithms: ['HS256'] });
    if (!decoded || !decoded.uid) {
      throw new AppError('Mã QR sinh viên không hợp lệ', 400, 'QR_EXPIRED');
    }
    return decoded;
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(
      'Mã QR sinh viên đã hết hạn (quá 60 giây) hoặc không hợp lệ. Vui lòng làm mới thẻ QR.',
      400,
      'QR_EXPIRED'
    );
  }
}

module.exports = {
  generateStudentQrToken,
  verifyStudentQrToken,
};

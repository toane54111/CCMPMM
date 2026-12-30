const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../../config/env');
const { AppError } = require('./apiResponse');

function computeCompactSig(payloadPart, secret) {
  const mac = crypto.createHmac('sha256', secret).update(payloadPart).digest();
  return mac.readBigUInt64BE(0).toString(36).toUpperCase().padStart(13, '0');
}

/**
 * Generate a short-lived compact uppercase-alphanumeric HMAC-SHA256 token (47 chars -> QR Version 2, 25x25).
 * Falls back to HS256 JWT only if user ID is not a 24-char hex ObjectId.
 */
function generateStudentQrToken(user, ttlSeconds = env.qrTokenTtlSeconds) {
  if (!user || (!user._id && !user.id)) {
    throw new AppError('Thông tin người dùng không hợp lệ để tạo mã QR', 400, 'INVALID_USER');
  }

  const uid = String(user._id || user.id).trim();
  const ttl = Number(ttlSeconds) > 0 ? Number(ttlSeconds) : env.qrTokenTtlSeconds;

  // Compact tokens use the library's fixed lifetime. For custom lifetimes JWT carries iat.
  if (/^[0-9a-fA-F]{24}$/.test(uid) && ttl === env.qrTokenTtlSeconds) {
    const uidHex = uid.toUpperCase();
    const expSec = Math.floor(Date.now() / 1000) + Math.round(ttl);
    const exp36 = expSec.toString(36).toUpperCase().padStart(7, '0');
    const nonceHex = crypto.randomBytes(2).toString('hex').toUpperCase().slice(0, 3);
    const payloadPart = `${uidHex}${exp36}${nonceHex}`;
    const sig36 = computeCompactSig(payloadPart, env.qrHmacSecret);
    return `${payloadPart}${sig36}`;
  }

  const payload = {
    uid,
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

  // Compact 47-char uppercase alphanumeric HMAC-SHA256 token: [24 uidHex][7 exp36][3 nonceHex][13 sig36]
  if (/^[0-9A-Z]{47}$/.test(token)) {
    const uidHex = token.slice(0, 24);
    const exp36 = token.slice(24, 31);
    const payloadPart = token.slice(0, 34);
    const sigPart = token.slice(34, 47);

    if (!/^[0-9A-F]{24}$/.test(uidHex)) {
      throw new AppError('Mã QR sinh viên không hợp lệ', 400, 'QR_EXPIRED');
    }

    const expectedSig = computeCompactSig(payloadPart, env.qrHmacSecret);
    const sigOk = crypto.timingSafeEqual(
      Buffer.from(sigPart, 'ascii'),
      Buffer.from(expectedSig, 'ascii')
    );
    if (!sigOk) {
      throw new AppError(
        'Mã QR sinh viên đã hết hạn (quá 60 giây) hoặc không hợp lệ. Vui lòng làm mới thẻ QR.',
        400,
        'QR_EXPIRED'
      );
    }

    const expSec = parseInt(exp36, 36);
    const nowSec = Math.floor(Date.now() / 1000);
    if (nowSec < expSec - Math.round(env.qrTokenTtlSeconds)) {
      throw new AppError('Mã QR chưa đến thời điểm cấp. Hãy kiểm tra giờ máy chủ.', 400, 'QR_NOT_YET_VALID');
    }
    if (!Number.isFinite(expSec) || nowSec >= expSec) {
      throw new AppError(
        'Mã QR sinh viên đã hết hạn (quá 60 giây) hoặc không hợp lệ. Vui lòng làm mới thẻ QR.',
        400,
        'QR_EXPIRED'
      );
    }

    return { uid: uidHex.toLowerCase(), exp: expSec };
  }

  try {
    const decoded = jwt.verify(token, env.qrHmacSecret, { algorithms: ['HS256'] });
    if (decoded?.iat > Math.floor(Date.now() / 1000)) {
      throw new AppError('Mã QR chưa đến thời điểm cấp. Hãy kiểm tra giờ máy chủ.', 400, 'QR_NOT_YET_VALID');
    }
    if (!decoded || !decoded.uid || !Number.isFinite(decoded.iat) || !Number.isFinite(decoded.exp)) {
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

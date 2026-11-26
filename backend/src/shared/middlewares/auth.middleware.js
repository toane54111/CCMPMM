const jwt = require('jsonwebtoken');
const env = require('../../config/env');
const { User } = require('../../models');
const { AppError } = require('../utils/apiResponse');

function extractBearerOrQueryToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (req.query && typeof req.query.token === 'string' && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return '';
}

/**
 * Require valid JWT from Authorization Bearer header or ?token= query parameter.
 */
async function authenticate(req, res, next) {
  try {
    const token = extractBearerOrQueryToken(req);
    if (!token) {
      return next(new AppError('Vui lòng đăng nhập để tiếp tục', 401, 'UNAUTHORIZED'));
    }

    let decoded;
    try {
      decoded = jwt.verify(token, env.jwtSecret);
    } catch (err) {
      return next(new AppError('Phiên đăng nhập không hợp lệ hoặc đã hết hạn', 401, 'TOKEN_INVALID'));
    }

    const user = await User.findById(decoded.sub || decoded.id).select('-passwordHash');
    if (!user) {
      return next(new AppError('Tài khoản không tồn tại', 401, 'UNAUTHORIZED'));
    }
    if (user.status === 'SUSPENDED') {
      return next(new AppError('Tài khoản của bạn đang bị tạm khóa', 403, 'ACCOUNT_SUSPENDED'));
    }

    req.user = user;
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Attach req.user if a valid token is present; silently continue as anonymous otherwise.
 */
async function optionalAuthenticate(req, res, next) {
  try {
    const token = extractBearerOrQueryToken(req);
    if (!token) {
      req.user = null;
      return next();
    }

    const decoded = jwt.verify(token, env.jwtSecret);
    const user = await User.findById(decoded.sub || decoded.id).select('-passwordHash');
    if (user && user.status !== 'SUSPENDED') {
      req.user = user;
    } else {
      req.user = null;
    }
    return next();
  } catch (err) {
    req.user = null;
    return next();
  }
}

module.exports = {
  authenticate,
  optionalAuthenticate,
};

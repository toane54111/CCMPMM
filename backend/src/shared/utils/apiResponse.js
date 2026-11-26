class AppError extends Error {
  /**
   * Operational application error with HTTP status code and machine-readable errorCode.
   */
  constructor(message, statusCode = 400, errorCode = 'BAD_REQUEST', details = undefined) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

function sendSuccess(res, data = null, message = 'Thành công', statusCode = 200) {
  return res.status(statusCode).json({
    success: true,
    data,
    message,
  });
}

function sendError(res, { statusCode = 500, errorCode = 'INTERNAL_ERROR', message = 'Lỗi hệ thống', details = undefined } = {}) {
  const payload = {
    success: false,
    errorCode,
    message,
  };
  if (details !== undefined) {
    payload.details = details;
  }
  return res.status(statusCode).json(payload);
}

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

module.exports = {
  AppError,
  sendSuccess,
  sendError,
  asyncHandler,
};

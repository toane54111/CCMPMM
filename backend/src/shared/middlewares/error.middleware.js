const { ZodError } = require('zod');
const mongoose = require('mongoose');
const { AppError, sendError } = require('../utils/apiResponse');

function formatDuplicateKeyMessage(err) {
  const keyPattern = err.keyPattern || {};
  const keys = Object.keys(keyPattern);
  const msg = String(err.message || '');

  if (
    (keys.includes('spaceId') && keys.includes('bookingDate') && keys.includes('shiftId')) ||
    msg.includes('spaceId_1_bookingDate_1_shiftId_1')
  ) {
    return {
      errorCode: 'SPACE_ALREADY_BOOKED',
      message: 'Không gian học này đã được đặt trong ca học bạn chọn',
    };
  }
  if (
    (keys.includes('participantIds') && keys.includes('bookingDate') && keys.includes('shiftId')) ||
    msg.includes('participantIds_1_bookingDate_1_shiftId_1')
  ) {
    return {
      errorCode: 'PARTICIPANT_SHIFT_CONFLICT',
      message: 'Bạn hoặc thành viên trong nhóm đã có lịch đặt chỗ khác trùng ca học này',
    };
  }
  if (keys.includes('bookCopyId') || msg.includes('bookCopyId_1')) {
    return {
      errorCode: 'COPY_ALREADY_BORROWED',
      message: 'Bản sao sách vật lý này hiện đang được mượn',
    };
  }
  if (
    (keys.includes('borrowerId') && keys.includes('bookTitleId')) ||
    msg.includes('borrowerId_1_bookTitleId_1')
  ) {
    return {
      errorCode: 'BOOK_ALREADY_BORROWED',
      message: 'Bạn đang mượn một bản sao khác của đầu sách này',
    };
  }
  if (
    (keys.includes('userId') && keys.includes('bookTitleId')) ||
    msg.includes('userId_1_bookTitleId_1')
  ) {
    return {
      errorCode: 'RESERVATION_DUPLICATE',
      message: 'Bạn đã đặt giữ hoặc đang xếp hàng chờ cho đầu sách này',
    };
  }
  if (keys.includes('email') || msg.includes('email_1')) {
    return {
      errorCode: 'EMAIL_EXISTS',
      message: 'Email đã được sử dụng trong hệ thống',
    };
  }
  if (keys.includes('studentCode') || msg.includes('studentCode_1')) {
    return {
      errorCode: 'STUDENT_CODE_EXISTS',
      message: 'Mã sinh viên / cán bộ đã tồn tại trong hệ thống',
    };
  }
  if (keys.includes('fileHashSha256') || msg.includes('fileHashSha256_1')) {
    return {
      errorCode: 'DUPLICATE_FILE',
      message: 'Tài liệu PDF này đã tồn tại trong kho số',
    };
  }

  const FIELD_LABELS = {
    isbn: 'ISBN',
    copyCode: 'mã bản sao',
    ticketCode: 'mã phiếu mượn',
    email: 'email',
    studentCode: 'mã thư viện',
  };
  const mappedFields = keys.map((k) => FIELD_LABELS[k]).filter(Boolean);
  return {
    errorCode: 'DUPLICATE_KEY',
    message:
      mappedFields.length > 0
        ? `Thông tin ${mappedFields.join(', ')} đã tồn tại trong hệ thống`
        : 'Dữ liệu đã tồn tại trong hệ thống (trùng lặp)',
  };
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    return sendError(res, {
      statusCode: err.statusCode,
      errorCode: err.errorCode,
      message: err.message,
      details: err.details,
    });
  }

  if (err instanceof ZodError) {
    const details = err.errors.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    return sendError(res, {
      statusCode: 400,
      errorCode: 'VALIDATION_ERROR',
      message: 'Dữ liệu đầu vào không hợp lệ',
      details,
    });
  }

  if (err && (err.code === 11000 || (err.name === 'MongoServerError' && err.code === 11000))) {
    const dup = formatDuplicateKeyMessage(err);
    return sendError(res, {
      statusCode: 409,
      errorCode: dup.errorCode,
      message: dup.message,
      details: err.keyValue || undefined,
    });
  }

  if (err instanceof mongoose.Error.ValidationError) {
    const details = Object.values(err.errors).map((item) => ({
      path: item.path,
      message: item.message,
    }));
    return sendError(res, {
      statusCode: 400,
      errorCode: 'MONGOOSE_VALIDATION_ERROR',
      message: 'Dữ liệu không thỏa mãn ràng buộc hệ thống',
      details,
    });
  }

  if (err instanceof mongoose.Error.CastError) {
    return sendError(res, {
      statusCode: 400,
      errorCode: 'INVALID_ID',
      message: 'Định dạng mã định danh không hợp lệ',
    });
  }

  if (err && err.name === 'MulterError') {
    return sendError(res, {
      statusCode: 400,
      errorCode: 'FILE_UPLOAD_ERROR',
      message: `Lỗi tải tệp lên: ${err.message}`,
    });
  }

  console.error('[UnhandledError]', err);
  return sendError(res, {
    statusCode: err?.statusCode || 500,
    errorCode: err?.errorCode || 'INTERNAL_ERROR',
    message: err?.message || 'Đã xảy ra lỗi hệ thống',
  });
}

function notFoundHandler(req, res) {
  return sendError(res, {
    statusCode: 404,
    errorCode: 'NOT_FOUND',
    message: 'Không tìm thấy đường dẫn hoặc tính năng yêu cầu',
  });
}

module.exports = {
  errorHandler,
  notFoundHandler,
};

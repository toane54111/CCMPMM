const { AppError } = require('../utils/apiResponse');

/**
 * Restrict endpoint access to one or more user roles.
 */
function authorize(...roles) {
  const allowed = roles.flat();
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError('Vui lòng đăng nhập để tiếp tục', 401, 'UNAUTHORIZED'));
    }
    if (allowed.length > 0 && !allowed.includes(req.user.role)) {
      return next(
        new AppError(
          'Bạn không có quyền thực hiện thao tác này',
          403,
          'FORBIDDEN',
          { requiredRoles: allowed, currentRole: req.user.role }
        )
      );
    }
    return next();
  };
}

module.exports = {
  authorize,
};

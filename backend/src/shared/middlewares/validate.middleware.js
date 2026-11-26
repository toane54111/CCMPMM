const { ZodError } = require('zod');
const { AppError } = require('../utils/apiResponse');

/**
 * Validate req[source] ('body' | 'query' | 'params') with a Zod schema.
 */
function validate(schema, source = 'body') {
  return (req, res, next) => {
    try {
      const parsed = schema.parse(req[source] || {});
      req[source] = parsed;
      return next();
    } catch (err) {
      if (err instanceof ZodError) {
        const details = err.errors.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        }));
        return next(
          new AppError('Dữ liệu đầu vào không hợp lệ', 400, 'VALIDATION_ERROR', details)
        );
      }
      return next(err);
    }
  };
}

module.exports = {
  validate,
};

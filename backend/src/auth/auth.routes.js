const express = require('express');
const multer = require('multer');
const path = require('path');
const { AppError } = require('../shared/utils/apiResponse');
const { authenticate } = require('../shared/middlewares/auth.middleware');
const { validate } = require('../shared/middlewares/validate.middleware');
const authController = require('./auth.controller');

const router = express.Router();

const uploadAvatarMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const allowedExt = ['.jpg', '.jpeg', '.png', '.webp'];
    const isImageMime = String(file.mimetype || '').startsWith('image/');
    if (!allowedExt.includes(ext) && !isImageMime) {
      return cb(new AppError('Chỉ hỗ trợ ảnh JPG, PNG hoặc WebP (tối đa 2MB)', 400, 'INVALID_IMAGE'));
    }
    return cb(null, true);
  },
});

router.post('/login', validate(authController.loginSchema), authController.login);
router.post('/register', validate(authController.registerSchema), authController.register);
router.get('/me', authenticate, authController.getMe);
router.patch('/me', authenticate, validate(authController.updateProfileSchema), authController.updateMe);
router.patch(
  '/change-password',
  authenticate,
  validate(authController.changePasswordSchema),
  authController.changePassword
);
router.post(
  '/avatar',
  authenticate,
  uploadAvatarMiddleware.single('avatar'),
  authController.uploadAvatar
);
router.get('/qr-token', authenticate, authController.getQrToken);
router.get('/demo-picker', authController.getDemoPicker);

module.exports = router;

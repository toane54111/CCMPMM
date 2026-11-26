const express = require('express');
const { authenticate } = require('../shared/middlewares/auth.middleware');
const { validate } = require('../shared/middlewares/validate.middleware');
const authController = require('./auth.controller');

const router = express.Router();

router.post('/login', validate(authController.loginSchema), authController.login);
router.post('/register', validate(authController.registerSchema), authController.register);
router.get('/me', authenticate, authController.getMe);
router.get('/qr-token', authenticate, authController.getQrToken);
router.get('/demo-picker', authController.getDemoPicker);

module.exports = router;

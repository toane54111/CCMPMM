const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const multer = require('multer');
const env = require('../../config/env');
const { AppError } = require('../../shared/utils/apiResponse');
const { authenticate, optionalAuthenticate } = require('../../shared/middlewares/auth.middleware');
const { authorize } = require('../../shared/middlewares/rbac.middleware');
const { validate } = require('../../shared/middlewares/validate.middleware');
const {
  docIdParamSchema,
  returnLoanParamSchema,
  docPageParamSchema,
  listDocsQuerySchema,
  updateProgressSchema,
} = require('./m3.validator');
const controller = require('./m3.controller');

fs.mkdirSync(env.storagePdfsDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.mkdirSync(env.storagePdfsDir, { recursive: true });
    cb(null, env.storagePdfsDir);
  },
  filename: (req, file, cb) => {
    const unique = `${Date.now()}-${crypto.randomUUID()}.pdf`;
    cb(null, unique);
  },
});

const uploadPdf = multer({
  storage,
  limits: {
    fileSize: 50 * 1024 * 1024,
  },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const isPdfMime =
      file.mimetype === 'application/pdf' || file.mimetype === 'application/x-pdf';
    if (ext !== '.pdf' && !isPdfMime) {
      return cb(new AppError('Chỉ chấp nhận tệp định dạng .pdf', 400, 'INVALID_FILE_TYPE'));
    }
    return cb(null, true);
  },
});

const PDF_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const PDF_RATE_LIMIT_MAX_REQUESTS = 45;
const pdfAccessWindows = new Map();

function rateLimitPdfAccess(req, res, next) {
  if (process.env.NODE_ENV === 'test' && req.headers['x-test-ratelimit'] !== '1') {
    return next();
  }

  const now = Date.now();
  const windowStart = now - PDF_RATE_LIMIT_WINDOW_MS;
  const identity = req.user?._id
    ? `u:${String(req.user._id)}`
    : `ip:${String(req.ip || req.socket?.remoteAddress || 'unknown')}`;

  // A page needs both an image and a text layout. Allow 45 of each per reader per minute.
  const key = identity + (req.route.path.endsWith('/text') ? ':layout' : ':image');
  if (pdfAccessWindows.size > 5000) {
    for (const [entryKey, timestamps] of pdfAccessWindows.entries()) {
      const active = timestamps.filter((ts) => ts > windowStart);
      if (active.length === 0) {
        pdfAccessWindows.delete(entryKey);
      } else {
        pdfAccessWindows.set(entryKey, active);
      }
    }
  }

  const recent = (pdfAccessWindows.get(key) || []).filter((ts) => ts > windowStart);
  if (recent.length >= PDF_RATE_LIMIT_MAX_REQUESTS) {
    pdfAccessWindows.set(key, recent);
    res.setHeader('Retry-After', String(Math.ceil((recent[0] + PDF_RATE_LIMIT_WINDOW_MS - now) / 1000)));
    return next(
      new AppError(
        'Bạn truy cập tệp PDF quá nhiều lần trong thời gian ngắn. Vui lòng thử lại sau 1 phút.',
        429,
        'RATE_LIMITED'
      )
    );
  }

  recent.push(now);
  pdfAccessWindows.set(key, recent);
  return next();
}

const router = express.Router();

router.get('/digital-loans/mine', authenticate, authorize('READER'), controller.myLoans);
router.post('/digital-docs/:id/loans', authenticate, authorize('READER'),
  validate(docIdParamSchema, 'params'), controller.borrowDoc);
router.post('/digital-docs/:id/loans/:loanId/return', authenticate, authorize('READER'),
  validate(returnLoanParamSchema, 'params'), controller.returnDoc);
router.post('/digital-docs/:id/loans/:loanId/renew', authenticate, authorize('READER'),
  validate(returnLoanParamSchema, 'params'), controller.renewDoc);

router.get(
  '/digital-docs',
  optionalAuthenticate,
  validate(listDocsQuerySchema, 'query'),
  controller.listDocs
);

router.get(
  '/digital-docs/book-options',
  authenticate,
  authorize('LIBRARIAN'),
  controller.getBookOptions
);

router.post(
  '/digital-docs',
  authenticate,
  authorize('LIBRARIAN', 'READER'),
  uploadPdf.single('file'),
  controller.uploadDoc
);

router.get(
  '/digital-docs/:id',
  optionalAuthenticate,
  validate(docIdParamSchema, 'params'),
  controller.getDocDetail
);

router.patch(
  '/digital-docs/:id',
  authenticate,
  authorize('LIBRARIAN'),
  validate(docIdParamSchema, 'params'),
  controller.updateDoc
);

router.get(
  '/digital-docs/:id/versions',
  optionalAuthenticate,
  validate(docIdParamSchema, 'params'),
  controller.listDocVersions
);

router.post(
  '/digital-docs/:id/versions',
  authenticate,
  authorize('LIBRARIAN'),
  validate(docIdParamSchema, 'params'),
  uploadPdf.single('file'),
  controller.uploadDocVersion
);

router.get(
  '/digital-docs/:id/access-logs',
  authenticate,
  authorize('LIBRARIAN'),
  validate(docIdParamSchema, 'params'),
  controller.getDocAccessLogs
);

// Citation text belongs in a POST body, not in request logs or browser history.
router.post(
  '/digital-docs/:id/pages/:page/text',
  authenticate,
  rateLimitPdfAccess,
  validate(docPageParamSchema, 'params'),
  controller.getDocPageText
);

router.get(
  '/digital-docs/:id/pages/:page/text',
  optionalAuthenticate,
  rateLimitPdfAccess,
  validate(docPageParamSchema, 'params'),
  controller.getDocPageText
);

router.get(
  '/digital-docs/:id/pages/:page',
  optionalAuthenticate,
  rateLimitPdfAccess,
  validate(docPageParamSchema, 'params'),
  controller.getDocPage
);

router.get(
  '/digital-docs/:id/progress',
  authenticate,
  validate(docIdParamSchema, 'params'),
  controller.getProgress
);

router.put(
  '/digital-docs/:id/progress',
  authenticate,
  validate(docIdParamSchema, 'params'),
  validate(updateProgressSchema, 'body'),
  controller.updateProgress
);

module.exports = {
  router,
  registerCronJobs() {
    const { expireLoans } = require('./digitalLoan.service');
    require('node-cron').schedule('* * * * *', () => {
      expireLoans().catch(err => console.error('[Digital loans] Expiration failed', err.message));
    });
  },
  rateLimitPdfAccess,
};

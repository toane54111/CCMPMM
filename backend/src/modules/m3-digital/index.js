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

const router = express.Router();

router.get(
  '/digital-docs',
  optionalAuthenticate,
  validate(listDocsQuerySchema, 'query'),
  controller.listDocs
);

router.get(
  '/digital-docs/book-options',
  authenticate,
  authorize('LIBRARIAN', 'ADMIN', 'LECTURER'),
  controller.getBookOptions
);

router.post(
  '/digital-docs',
  authenticate,
  authorize('LIBRARIAN', 'ADMIN', 'LECTURER'),
  uploadPdf.single('file'),
  controller.uploadDoc
);

router.get(
  '/digital-docs/:id',
  optionalAuthenticate,
  validate(docIdParamSchema, 'params'),
  controller.getDocDetail
);

router.get(
  '/digital-docs/:id/stream',
  optionalAuthenticate,
  validate(docIdParamSchema, 'params'),
  controller.streamDoc
);

router.get(
  '/digital-docs/:id/download',
  authenticate,
  validate(docIdParamSchema, 'params'),
  controller.downloadDoc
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
};

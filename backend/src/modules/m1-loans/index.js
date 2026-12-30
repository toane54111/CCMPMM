const express = require('express');
const multer = require('multer');
const path = require('path');
const { AppError } = require('../../shared/utils/apiResponse');
const { authenticate, optionalAuthenticate } = require('../../shared/middlewares/auth.middleware');
const { authorize } = require('../../shared/middlewares/rbac.middleware');
const { validate } = require('../../shared/middlewares/validate.middleware');
const controller = require('./m1.controller');
const validator = require('./m1.validator');
const { registerCronJobs } = require('./m1.cron');

const router = express.Router();

const uploadCover = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const allowedExt = ['.jpg', '.jpeg', '.png', '.webp'];
    const isImageMime = String(file.mimetype || '').startsWith('image/');
    if (!allowedExt.includes(ext) && !isImageMime) {
      return cb(new AppError('Chỉ hỗ trợ ảnh bìa định dạng JPG, PNG hoặc WebP', 400, 'INVALID_IMAGE'));
    }
    return cb(null, true);
  },
});

const uploadCsv = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ext !== '.csv') {
      return cb(new AppError('Chỉ chấp nhận tệp định dạng .csv', 400, 'INVALID_CSV_TYPE'));
    }
    return cb(null, true);
  },
});

// Catalog & Inventory
router.get('/books', optionalAuthenticate, controller.listBooks);
router.post(
  '/books/import-csv',
  authenticate,
  authorize('LIBRARIAN'),
  uploadCsv.single('file'),
  controller.importBooksCsv
);
router.post(
  '/inventory/stocktake',
  authenticate,
  authorize('LIBRARIAN'),
  validate(validator.stocktakeSchema),
  controller.stocktakeInventory
);
router.get('/books/recommendations', authenticate, authorize('READER'), controller.getBookRecommendations);
router.post(
  '/books/ai-autofill',
  authenticate,
  authorize('LIBRARIAN'),
  validate(validator.aiAutofillBookSchema),
  require('../../shared/middlewares/aiThrottle').throttleAi,
  controller.aiAutofillBookMetadata
);
router.get('/books/:id', optionalAuthenticate, controller.getBookDetail);
router.post(
  '/books/upload-cover',
  authenticate,
  authorize('LIBRARIAN'),
  uploadCover.single('cover'),
  controller.uploadBookCover
);
router.post(
  '/books',
  authenticate,
  authorize('LIBRARIAN'),
  validate(validator.createBookSchema),
  controller.createBook
);
router.put(
  '/books/:id',
  authenticate,
  authorize('LIBRARIAN'),
  validate(validator.updateBookSchema),
  controller.updateBook
);
router.post(
  '/books/:id/copies',
  authenticate,
  authorize('LIBRARIAN'),
  validate(validator.createCopiesSchema),
  controller.createBookCopies
);
router.get(
  '/books/:id/copies/qr-sheet',
  authenticate,
  authorize('LIBRARIAN'),
  controller.getBookCopiesQrSheet
);
router.patch(
  '/copies/:copyId',
  authenticate,
  authorize('LIBRARIAN'),
  validate(validator.updateCopySchema),
  controller.updateBookCopy
);
router.get(
  '/copies/picker',
  authenticate,
  authorize('LIBRARIAN'),
  controller.listCopiesPicker
);
router.get(
  '/copies/by-code/:code',
  authenticate,
  authorize('LIBRARIAN'),
  controller.lookupCopyByCode
);

// Loans & POS
router.post(
  '/loans/preview-student-qr',
  authenticate,
  authorize('LIBRARIAN'),
  validate(validator.previewStudentQrSchema),
  controller.previewStudentQr
);
router.post(
  '/loans/checkout',
  authenticate,
  authorize('LIBRARIAN'),
  validate(validator.checkoutSchema),
  controller.checkoutLoans
);
router.post(
  '/loans/return-copy',
  authenticate,
  authorize('LIBRARIAN'),
  validate(validator.returnCopySchema),
  controller.returnCopy
);
router.post('/loans/items/:itemId/renew', authenticate, authorize('READER'), controller.renewLoanItem);
router.get('/loans/my', authenticate, authorize('READER'), controller.getMyLoans);
router.get('/loans/all', authenticate, authorize('LIBRARIAN'), controller.getAllLoans);

// Fines
router.get('/fines/my', authenticate, authorize('READER'), controller.getMyFines);
router.get('/fines/all', authenticate, authorize('LIBRARIAN'), controller.getAllFines);
router.post(
  '/fines/:id/pay-vietqr-mock',
  authenticate,
  authorize('READER'),
  validate(validator.finePaymentSchema),
  controller.payFineVietQrMock
);
router.post(
  '/fines/:id/pay-cash',
  authenticate,
  authorize('LIBRARIAN'),
  validate(validator.finePaymentSchema),
  controller.payFineCash
);
router.post(
  '/fines/:id/revert-unpaid',
  authenticate,
  authorize('LIBRARIAN'),
  validate(validator.revertPaymentSchema),
  controller.revertFineUnpaid
);

module.exports = {
  router,
  registerCronJobs,
};

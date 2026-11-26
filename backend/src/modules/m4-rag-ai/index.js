const express = require('express');
const { authenticate, optionalAuthenticate } = require('../../shared/middlewares/auth.middleware');
const { authorize } = require('../../shared/middlewares/rbac.middleware');
const { validate } = require('../../shared/middlewares/validate.middleware');
const { asyncHandler } = require('../../shared/utils/apiResponse');
const controller = require('./m4.controller');
const validator = require('./m4.validator');
const { triggerDocumentIngestion } = require('./ingestion.service');

const router = express.Router();

router.post(
  '/ai-reader/:docId/reindex',
  authenticate,
  authorize('LIBRARIAN', 'ADMIN', 'LECTURER'),
  validate(validator.docIdParamsSchema, 'params'),
  validate(validator.reindexBodySchema, 'body'),
  asyncHandler(controller.reindexDocument)
);

router.get(
  '/ai-reader/:docId/status',
  optionalAuthenticate,
  validate(validator.docIdParamsSchema, 'params'),
  asyncHandler(controller.getIngestionStatus)
);

router.post(
  '/ai-reader/:docId/summarize-chapter',
  authenticate,
  validate(validator.docIdParamsSchema, 'params'),
  validate(validator.summarizeChapterSchema, 'body'),
  asyncHandler(controller.summarizeChapter)
);

router.post(
  '/ai-reader/:docId/ask',
  authenticate,
  validate(validator.docIdParamsSchema, 'params'),
  validate(validator.askSchema, 'body'),
  asyncHandler(controller.askQuestion)
);

router.post(
  '/ai-reader/:docId/explain-selection',
  authenticate,
  validate(validator.docIdParamsSchema, 'params'),
  validate(validator.explainSelectionSchema, 'body'),
  asyncHandler(controller.explainSelection)
);

router.post(
  '/ai-reader/:docId/quiz/generate',
  authenticate,
  validate(validator.docIdParamsSchema, 'params'),
  validate(validator.generateQuizSchema, 'body'),
  asyncHandler(controller.generateQuiz)
);

router.post(
  '/ai-reader/:docId/quiz/submit',
  authenticate,
  validate(validator.docIdParamsSchema, 'params'),
  validate(validator.submitQuizSchema, 'body'),
  asyncHandler(controller.submitQuiz)
);

router.get(
  '/ai-reader/:docId/history',
  authenticate,
  validate(validator.docIdParamsSchema, 'params'),
  asyncHandler(controller.getHistory)
);

module.exports = {
  router,
  triggerDocumentIngestion,
};

const express = require('express');
const { authenticate, optionalAuthenticate } = require('../../shared/middlewares/auth.middleware');
const { authorize } = require('../../shared/middlewares/rbac.middleware');
const { validate } = require('../../shared/middlewares/validate.middleware');
const { asyncHandler } = require('../../shared/utils/apiResponse');
const controller = require('./m4.controller');
const validator = require('./m4.validator');
const { triggerDocumentIngestion } = require('./ingestion.service');

const { throttleAi } = require('../../shared/middlewares/aiThrottle');
const router = express.Router();

// Register static /ai-reader/compare BEFORE parameterized /ai-reader/:docId/... routes
router.post(
  '/ai-reader/compare',
  authenticate,
  validate(validator.compareDocsSchema, 'body'),
  throttleAi,
  asyncHandler(controller.compareDocs)
);

router.post(
  '/ai-reader/:docId/reindex',
  authenticate,
  authorize('LIBRARIAN'),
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
  throttleAi,
  asyncHandler(controller.summarizeChapter)
);

router.post(
  '/ai-reader/:docId/summarize-book',
  authenticate,
  validate(validator.docIdParamsSchema, 'params'),
  throttleAi,
  asyncHandler(controller.summarizeBook)
);

router.post(
  '/ai-reader/:docId/ask',
  authenticate,
  validate(validator.docIdParamsSchema, 'params'),
  validate(validator.askSchema, 'body'),
  throttleAi,
  asyncHandler(controller.askQuestion)
);

router.post(
  '/ai-reader/:docId/explain-selection',
  authenticate,
  validate(validator.docIdParamsSchema, 'params'),
  validate(validator.explainSelectionSchema, 'body'),
  throttleAi,
  asyncHandler(controller.explainSelection)
);

router.post(
  '/ai-reader/:docId/feedback',
  authenticate,
  authorize('READER'),
  validate(validator.docIdParamsSchema, 'params'),
  validate(validator.feedbackSchema, 'body'),
  asyncHandler(controller.submitFeedback)
);

router.post(
  '/ai-reader/:docId/flashcards',
  authenticate,
  authorize('READER'),
  validate(validator.docIdParamsSchema, 'params'),
  validate(validator.flashcardsSchema, 'body'),
  throttleAi,
  asyncHandler(controller.generateFlashcards)
);

router.post(
  '/ai-reader/:docId/quiz/generate',
  authenticate,
  authorize('READER'),
  validate(validator.docIdParamsSchema, 'params'),
  validate(validator.generateQuizSchema, 'body'),
  throttleAi,
  asyncHandler(controller.generateQuiz)
);

router.post(
  '/ai-reader/:docId/quiz/submit',
  authenticate,
  authorize('READER'),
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

router.delete(
  '/ai-reader/:docId/history',
  authenticate,
  validate(validator.docIdParamsSchema, 'params'),
  asyncHandler(controller.clearHistory)
);

module.exports = {
  router,
  triggerDocumentIngestion,
};

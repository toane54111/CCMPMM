const { DigitalDocument, DocumentChunk } = require('../../models');
const { AppError, sendSuccess } = require('../../shared/utils/apiResponse');
const { triggerDocumentIngestion } = require('./ingestion.service');
const { enforceDocumentAccess, enforceReadingAccess } = require('../m3-digital/m3.service');
const ragService = require('./rag.service');

async function reindexDocument(req, res) {
  const { docId } = req.params;
  const doc = await DigitalDocument.findById(docId).select('-embedding').lean();
  if (!doc) throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  enforceDocumentAccess(doc, req.user);
  const sync = req.body?.sync !== undefined ? Boolean(req.body.sync) : true;
  const result = await triggerDocumentIngestion(docId, { sync });
  return sendSuccess(
    res,
    result,
    sync ? 'Đã lập chỉ mục AI hoàn tất' : 'Đã đưa tài liệu vào hàng đợi lập chỉ mục AI'
  );
}

async function getIngestionStatus(req, res) {
  const { docId } = req.params;
  const doc = await DigitalDocument.findById(docId)
    .select(
      'title pageCount chapters ingestionStatus ingestionError qualityDiagnostics indexMetadata updatedAt accessLevel isRevoked revokedReason availableFrom availableUntil allowedRoles allowedDepartments uploadedById isPrivate loanDurationDays isArchived isLatestVersion'
    )
    .lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }
  await enforceReadingAccess(doc, req.user || null);
  const chunksCount = await DocumentChunk.countDocuments({ documentId: doc._id });

  return sendSuccess(res, {
    documentId: String(doc._id),
    title: doc.title,
    ingestionStatus: doc.ingestionStatus,
    ingestionError: doc.ingestionError || '',
    qualityDiagnostics: doc.qualityDiagnostics || null,
    indexMetadata: doc.indexMetadata || null,
    pageCount: doc.pageCount || 0,
    chaptersCount: Array.isArray(doc.chapters) ? doc.chapters.length : 0,
    chapters: doc.chapters || [],
    chunksCount,
    updatedAt: doc.updatedAt,
  });
}

async function summarizeChapter(req, res) {
  const { docId } = req.params;
  const { chapterIndex, force } = req.body;
  const summary = await ragService.summarizeChapter({
    docId,
    chapterIndex,
    force: Boolean(force),
    user: req.user,
  });
  return sendSuccess(
    res,
    summary,
    summary.fromCache ? 'Tải tóm tắt chương từ bộ nhớ đệm' : 'Đã tạo tóm tắt chương'
  );
}

async function askQuestion(req, res) {
  const { docId } = req.params;
  const { question, chapterIndex, level } = req.body;
  const result = await ragService.askDocumentQuestion({
    userId: req.user._id,
    docId,
    question,
    chapterIndex,
    level,
    user: req.user,
  });
  return sendSuccess(res, result, 'Đã trả lời câu hỏi dựa trên tài liệu');
}

async function explainSelection(req, res) {
  const { docId } = req.params;
  const { selectedText, wordRange, pdfPageNumber, level } = req.body;
  const result = await ragService.explainSelection({
    userId: req.user._id,
    docId,
    selectedText,
    wordRange,
    pdfPageNumber,
    level,
    user: req.user,
  });
  return sendSuccess(res, result, 'Đã giải thích đoạn văn bản được chọn');
}

async function submitFeedback(req, res) {
  const { docId } = req.params;
  const { messageId, messageIndex, rating, issueType, comment } = req.body;
  const result = await ragService.submitMessageFeedback({
    userId: req.user._id,
    docId,
    messageId,
    messageIndex,
    rating,
    issueType,
    comment,
    user: req.user,
  });
  return sendSuccess(res, result, 'Đã ghi nhận phản hồi chất lượng AI');
}

async function summarizeBook(req, res) {
  const { docId } = req.params;
  const result = await ragService.summarizeWholeBook({ docId, user: req.user });
  return sendSuccess(res, result, 'Đã tạo tóm tắt tổng quan toàn sách');
}

async function generateFlashcards(req, res) {
  const { docId } = req.params;
  const { chapterIndex, count } = req.body;
  const result = await ragService.generateFlashcards({
    docId,
    chapterIndex,
    count,
    user: req.user,
  });
  return sendSuccess(res, result, 'Đã tạo bộ thẻ flashcard ôn tập');
}

async function compareDocs(req, res) {
  const { documentIds, topic } = req.body;
  const result = await ragService.compareDocuments({
    user: req.user,
    documentIds,
    topic,
  });
  return sendSuccess(res, result, 'Đã đối chiếu đa tài liệu thành công');
}

async function generateQuiz(req, res) {
  const { docId } = req.params;
  const { chapterIndex, count, basedOnChat } = req.body;
  const result = await ragService.generateQuiz({
    userId: req.user._id,
    docId,
    chapterIndex,
    count,
    basedOnChat: Boolean(basedOnChat),
    user: req.user,
  });
  return sendSuccess(res, result, 'Đã tạo bộ câu hỏi ôn tập', 201);
}

async function submitQuiz(req, res) {
  const { docId } = req.params;
  const { attemptId, answers } = req.body;
  const result = await ragService.submitQuiz({
    userId: req.user._id,
    docId,
    attemptId,
    answers,
    user: req.user,
  });
  return sendSuccess(res, result, 'Đã chấm điểm bài quiz ôn tập');
}

async function getHistory(req, res) {
  const { docId } = req.params;
  const result = await ragService.getSessionHistory({
    userId: req.user._id,
    docId,
    user: req.user,
  });
  return sendSuccess(res, result, 'Lịch sử học tập AI');
}

async function clearHistory(req, res) {
  const { docId } = req.params;
  const result = await ragService.clearSessionHistory({
    userId: req.user._id,
    docId,
    user: req.user,
  });
  return sendSuccess(res, result, 'Đã xóa lịch sử trò chuyện AI');
}

module.exports = {
  reindexDocument,
  getIngestionStatus,
  summarizeChapter,
  summarizeBook,
  askQuestion,
  explainSelection,
  submitFeedback,
  generateFlashcards,
  compareDocs,
  generateQuiz,
  submitQuiz,
  getHistory,
  clearHistory,
};
